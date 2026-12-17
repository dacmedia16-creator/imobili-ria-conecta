import { createServerFn } from "@tanstack/react-start";
import { assertNotImpersonating } from "@/lib/impersonation-guard";
import { entrarComoLideresLigado } from "@/lib/user-management-policy";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { OrgAdminClient } from "@/lib/org-scope";

const startSchema = z.object({ targetUserId: z.string().uuid() });
const auditSchema = z.object({ auditId: z.string().uuid() });

type ImpersonationSessionRow = {
  id: string;
  actor_user_id: string;
  target_user_id: string;
  auth_session_id: string | null;
  status: string;
  requested_at: string;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
};

type ImpersonationDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables"> & {
    Tables: Database["public"]["Tables"] & {
      operational_impersonation_sessions: {
        Row: ImpersonationSessionRow;
        Insert: Pick<ImpersonationSessionRow, "actor_user_id" | "target_user_id"> &
          Partial<Omit<ImpersonationSessionRow, "actor_user_id" | "target_user_id">>;
        Update: Partial<ImpersonationSessionRow>;
        Relationships: [];
      };
    };
  };
};

type ImpersonationClient = SupabaseClient<ImpersonationDatabase>;

/**
 * Vencimento no servidor (F1, D5): roda no início de TODA chamada do "entrar como". Só toca linhas com
 * validade (líder); as da plataforma (sem `expires_at`) ficam como antes. Erro = recusa (falha fechada).
 */
async function expirar(admin: OrgAdminClient) {
  const { error } = await admin.rpc("impersonation_expirar" as never);
  if (error) throw new Error("Não foi possível verificar a sessão. Tente de novo.");
}

/** Caminho da plataforma: com a chave DESLIGADA, nada muda (nem a chamada de vencimento). */
async function expirarSeLigado(admin: OrgAdminClient) {
  const { entrarComoLideresLigado } = await import("@/lib/user-management-policy");
  if (entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES)) await expirar(admin);
}

/**
 * "Entrar como" da PLATAFORMA — caminho anterior intacto (decisão de Denis, 21/10/2026 — cartão
 * t_44d957b1). Papel de agência, inclusive "Administrador principal" (super_admin), é recusado aqui; o
 * líder (gestor/TL) usa `iniciarEntradaLider`. Erro de leitura = recusa (falha fechada).
 */
async function requirePlatformSuperAdmin(admin: OrgAdminClient, userId: string) {
  const { data, error } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  const { decideImpersonationActor } = await import("@/lib/user-management-policy");
  const d = decideImpersonationActor({ isPlatformAdmin: !error && Boolean(data) });
  if (!d.allowed) throw new Error(d.reason);
}

/**
 * Linha de líder = o ator NÃO é administrador da plataforma. Desde t_954c72ae toda linha tem validade
 * (inclusive a da plataforma), então `expires_at` já não distingue uma da outra. Só os fluxos de líder
 * (bind/prova de retorno) tocam na linha de líder. Erro de leitura = trata como líder (falha fechada).
 */
async function linhaDeLider(admin: ImpersonationClient, row: { actor_user_id: string }) {
  const { data, error } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", row.actor_user_id)
    .maybeSingle();
  return Boolean(error) || !data;
}

export const startOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => startSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId: actorUserId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirarSeLigado(supabaseAdmin as unknown as OrgAdminClient);
    await requirePlatformSuperAdmin(supabaseAdmin as unknown as OrgAdminClient, actorUserId);
    if (data.targetUserId === actorUserId) throw new Error("Escolha outro usuário.");

    // A plataforma não é membro de imobiliária: a agência vem SÓ do contexto ativo (Painel da
    // Plataforma → entrar na imobiliária), validado no banco por platform_current_org (sessão de
    // login + validade). Sem contexto, recusa — nunca usa agência escolhida pelo navegador.
    const { currentContextOrg } = await import("@/lib/org-scope");
    const orgId = await currentContextOrg(supabase);
    if (!orgId) {
      throw new Error(
        'Entre na imobiliária pelo Painel da Plataforma antes de usar "Entrar como".',
      );
    }
    const { data: profile, error: profileError } = await (
      supabaseAdmin as unknown as OrgAdminClient
    )
      .from("profiles")
      .select("id, nome, email, ativo")
      .eq("organization_id", orgId)
      .eq("id", data.targetUserId)
      .maybeSingle();
    if (profileError || !profile) throw new Error("Usuário não encontrado.");
    if (profile.ativo === false) throw new Error("Não é possível entrar como um usuário inativo.");
    // Contas mais poderosas nunca são alvo de "entrar como" (revisão de segurança 12/10/2026):
    // administrador da plataforma (acesso a todas as imobiliárias) e super admin da agência.
    const { assertImpersonationTargetAllowed } = await import("@/lib/user-management.server");
    await assertImpersonationTargetAllowed(
      supabaseAdmin as unknown as OrgAdminClient,
      orgId,
      data.targetUserId,
    );

    const { data: targetAuth, error: targetError } = await admin.auth.admin.getUserById(
      data.targetUserId,
    );
    if (targetError || !targetAuth?.user?.email)
      throw new Error("O usuário não possui um acesso válido.");

    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: targetAuth.user.email,
    });
    if (linkError || !generated?.properties?.hashed_token) {
      throw new Error(linkError?.message ?? "Não foi possível criar a sessão operacional.");
    }

    const { data: audit, error: auditError } = await (supabaseAdmin as unknown as OrgAdminClient)
      .from("operational_impersonation_sessions")
      .insert({
        organization_id: orgId,
        actor_user_id: actorUserId,
        target_user_id: data.targetUserId,
        status: "pending",
      })
      .select("id")
      .single();
    if (auditError || !audit)
      throw new Error(
        mensagemEntradaBanco(auditError) ?? auditError?.message ?? "Falha ao iniciar auditoria.",
      );

    return {
      auditId: audit.id as string,
      tokenHash: generated.properties.hashed_token as string,
      target: { id: profile.id, name: profile.nome ?? profile.email, email: targetAuth.user.email },
    };
  });

/** Só para o fluxo da PLATAFORMA. Linha de líder é vinculada pelo servidor (bind F2b), nunca aqui. */
export const finalizeOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirarSeLigado(supabaseAdmin as unknown as OrgAdminClient);
    const { data: row } = await admin
      .from("operational_impersonation_sessions")
      .select("id, actor_user_id, target_user_id, status, expires_at")
      .eq("id", data.auditId)
      .maybeSingle();
    if (
      !row ||
      row.target_user_id !== targetUserId ||
      row.status !== "pending" ||
      (await linhaDeLider(admin, row))
    ) {
      throw new Error("Solicitação de acesso operacional inválida ou expirada.");
    }
    const { error } = await admin
      .from("operational_impersonation_sessions")
      .update({
        status: "active",
        auth_session_id: authSessionId,
        started_at: new Date().toISOString(),
      })
      .eq("id", data.auditId)
      .eq("status", "pending");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const endOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirarSeLigado(supabaseAdmin as unknown as OrgAdminClient);
    const { error } = await admin
      .from("operational_impersonation_sessions")
      .update({ status: "ended", ended_at: new Date().toISOString() })
      .eq("id", data.auditId)
      .eq("target_user_id", targetUserId)
      .eq("auth_session_id", authSessionId)
      .eq("status", "active");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * Volta da PLATAFORMA (caminho anterior, inclusive as janelas de 10 min). Linha de líder NUNCA volta por
 * aqui: a volta do líder é só pela prova one-shot (`voltarDaEntradaLider`); um pending de líder sem sid
 * não comprova que a sessão de quem chama pertence à entrada.
 */
export const restoreOperationalImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { userId: targetUserId, claims } = context;
    const authSessionId = typeof claims.session_id === "string" ? claims.session_id : null;
    if (!authSessionId) throw new Error("Sessão autenticada sem identificador de auditoria.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as ImpersonationClient;
    await expirarSeLigado(supabaseAdmin as unknown as OrgAdminClient);
    const { data: row, error: rowError } = await admin
      .from("operational_impersonation_sessions")
      .select(
        "id, actor_user_id, target_user_id, auth_session_id, status, requested_at, ended_at, expires_at",
      )
      .eq("id", data.auditId)
      .maybeSingle();
    if (rowError || !row) throw new Error("Sessão operacional não encontrada.");
    if (await linhaDeLider(admin, row)) throw new Error("Sessão operacional inválida ou expirada.");

    const currentTargetSession =
      row.target_user_id === targetUserId &&
      ((row.status === "pending" &&
        Date.now() - new Date(row.requested_at).getTime() <= 10 * 60 * 1000) ||
        (row.status === "active" && row.auth_session_id === authSessionId));
    const recentEndedRetry =
      row.target_user_id === targetUserId &&
      row.status === "ended" &&
      row.ended_at !== null &&
      Date.now() - new Date(row.ended_at).getTime() <= 10 * 60 * 1000;
    if (!currentTargetSession && !recentEndedRetry) {
      throw new Error("Sessão operacional inválida ou expirada.");
    }

    const { data: actorAuth, error: actorError } = await admin.auth.admin.getUserById(
      row.actor_user_id,
    );
    if (actorError || !actorAuth?.user?.email) {
      throw new Error("O usuário administrativo não possui um acesso válido.");
    }
    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: actorAuth.user.email,
    });
    if (linkError || !generated?.properties?.hashed_token) {
      throw new Error(linkError?.message ?? "Não foi possível restaurar a sessão administrativa.");
    }

    if (row.status !== "ended") {
      const { data: ended, error: endError } = await admin
        .from("operational_impersonation_sessions")
        .update({ status: "ended", ended_at: new Date().toISOString() })
        .eq("id", data.auditId)
        .eq("target_user_id", targetUserId)
        .in("status", ["pending", "active"])
        .select("id")
        .maybeSingle();
      if (endError || !ended) throw new Error(endError?.message ?? "Falha ao encerrar auditoria.");
    }
    return { tokenHash: generated.properties.hashed_token as string };
  });

// ───────────────────────── Líder (gestor/TL) — SPEC t_00bd5f3c + adendo #3344 ─────────────────────────
// Só com ENTRAR_COMO_LIDERES=on. Regra ÚNICA = impersonation_pode_entrar no banco (D4); org = a validada
// pelo banco (user_org do ator), nunca a do navegador. Reserva ANTES do link; o servidor consome o OTP num
// cliente isolado e só entrega tokens depois do bind (F2b). Nenhum aviso/e-mail (D8). Mensagens fixas.

export const MSG_LIDER = {
  negado: 'Você só pode "entrar como" corretores da sua equipe.',
  desligado: 'Somente o super-admin da plataforma pode "entrar como" outro usuário.',
  emSessao: "Disponível só na sua conta. Volte para a sua conta para fazer isso.",
  siMesmo: "Escolha outro usuário.",
  unidade: 'Para usar "Entrar como", volte para a sua unidade de origem.',
  ocupado: "Essa pessoa já está sendo acessada agora. Tente de novo em alguns minutos.",
  falha: "Não foi possível entrar agora. Tente de novo.",
  voltar: "Não foi possível voltar automaticamente. Entre de novo com a sua conta Google.",
} as const;

/**
 * Texto em português para o erro técnico do banco na entrada da PLATAFORMA (t_954c72ae). Nada de "não foi
 * possível" genérico: cada recusa da regra de entrada diz o que aconteceu e o que fazer. Mensagem que não é
 * da regra segue pelo tradutor único (`errorMessage`).
 */
export const MSG_ENTRADA_BANCO: Record<string, string> = {
  impersonacao_em_cadeia:
    "Você ainda está com outra entrada aberta (ou essa pessoa está sendo usada para entrar em outra conta). Volte para a sua conta e tente de novo.",
  impersonacao_alvo_ocupado:
    "Essa pessoa já está sendo acessada agora. Tente de novo em alguns minutos.",
  impersonacao_so_plataforma:
    'Só o administrador da plataforma (ou o gestor/líder da equipe, quando liberado) pode usar "Entrar como" nesta pessoa.',
  impersonacao_expirada: "Essa entrada venceu (limite de 30 minutos). Peça de novo em Entrar como.",
};
export function mensagemEntradaBanco(erro: unknown): string | null {
  const m =
    typeof erro === "string" ? erro : ((erro as { message?: unknown } | null)?.message ?? "");
  if (typeof m !== "string") return null;
  const achou = Object.keys(MSG_ENTRADA_BANCO).find((k) => m.includes(k));
  return achou ? MSG_ENTRADA_BANCO[achou] : null;
}

/**
 * Cookie da prova de retorno: `__Host-` (Secure, Path=/, sem Domain), HttpOnly, SameSite=Strict.
 * UM cookie POR ENTRADA (nome = prefixo + auditId): duas entradas sobrepostas no mesmo navegador nunca
 * sobrescrevem a prova uma da outra, e a volta consome só a prova da entrada pedida.
 */
export const COOKIE_RETORNO_PREFIXO = "__Host-entrar-como-retorno-";
export const cookieRetorno = (auditId: string) => `${COOKIE_RETORNO_PREFIXO}${auditId}`;
const JANELA_RETORNO_S = 24 * 60 * 60;
/**
 * Teto entre o início do registro da intenção e o fim do generateLink. Defesa adicional (reduz a exposição de
 * uma emissão lenta); NÃO é condição de segurança da revogação (decisão #3433: a varredura é permanente).
 */
export const EMISSAO_MAX_MS = 60_000;
const COOKIE_OPTS = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function b64urlDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** Prova = sha256(segredo). Vai ao banco como bytea; o segredo nunca sai do cookie/servidor. */
async function provaDe(segredo: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(segredo)));
  return `\\x${hex(digest)}`;
}

/** `session_id` e `sub` do access token recém-emitido pelo GoTrue ao PRÓPRIO servidor. */
function sessaoDoToken(accessToken: string): { sid: string; sub: string } | null {
  const parte = accessToken.split(".")[1];
  const bytes = parte ? b64urlDecode(parte) : null;
  if (!bytes) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(bytes)) as {
      session_id?: unknown;
      sub?: unknown;
    };
    if (typeof p.session_id !== "string" || !UUID_RE.test(p.session_id)) return null;
    if (typeof p.sub !== "string") return null;
    return { sid: p.session_id, sub: p.sub };
  } catch {
    return null;
  }
}

/**
 * Mesmo transporte do middleware: chave nova (sb_*) vai só em `apikey`, nunca como Bearer. Com `marca`, o
 * User-Agent vira `entrar-como/<marca>`: o GoTrue grava esse texto em auth.sessions.user_agent na MESMA
 * transação em que cria a sessão, e o reconciliador do banco (20270414120000) acha e revoga a sessão por ele.
 */
function fetchComChave(chave: string, marca?: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (
      /^sb_(publishable|secret)_/.test(chave) &&
      headers.get("Authorization") === `Bearer ${chave}`
    )
      headers.delete("Authorization");
    headers.set("apikey", chave);
    if (marca) headers.set("user-agent", `entrar-como/${marca}`);
    return fetch(input, { ...init, headers });
  };
}

/** Chamada de RPC F2b com resposta {ok, motivo}; erro de transporte = recusa com motivo fixo. */
async function rpcJson(
  admin: OrgAdminClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; motivo: string; [k: string]: unknown }> {
  const { data, error } = await admin.rpc(fn as never, args as never);
  if (error || !data || typeof data !== "object") return { ok: false, motivo: "erro" };
  const r = data as { ok?: unknown; motivo?: unknown };
  return {
    ...(data as Record<string, unknown>),
    ok: r.ok === true,
    motivo: typeof r.motivo === "string" ? r.motivo : "erro",
  };
}

export const iniciarEntradaLider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => startSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId: actorUserId } = context;
    const { entrarComoLideresLigado } = await import("@/lib/user-management-policy");
    // Chave desligada: nenhum acesso ao banco/Auth; a plataforma segue pelo caminho anterior.
    if (!entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES))
      throw new Error(MSG_LIDER.desligado);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const service = supabaseAdmin as unknown as OrgAdminClient;
    await expirar(service);
    const { assertNotImpersonating } = await import("@/lib/impersonation-guard");
    // Quem já está "como outro" (qualquer sessão marcada, de líder ou plataforma) não inicia outra.
    await assertNotImpersonating(context);
    if (data.targetUserId === actorUserId) throw new Error(MSG_LIDER.siMesmo);

    // Fonte única (D4): plataforma, papel, equipe, alvo corretor puro, ativo, mesma org — tudo no banco.
    const { impersonationPodeEntrar } = await import("@/lib/user-management.server");
    const pode = await impersonationPodeEntrar(service, actorUserId, data.targetUserId);
    const { decideImpersonationActor } = await import("@/lib/user-management-policy");
    const d = decideImpersonationActor({
      isPlatformAdmin: false,
      lideresLigado: true,
      liderPodeEntrar: pode,
    });
    if (!d.allowed) throw new Error(MSG_LIDER.negado);

    // Org ÚNICA: a que o banco validou (user_org do ator, a mesma da reserva e do bind). Em multiunidade,
    // se a unidade ativa da sessão (JWT) for outra, recusa — nunca audita na 2ª unidade só pelo JWT.
    const { data: orgValidada, error: orgError } = await service.rpc(
      "user_org" as never,
      { _user: actorUserId } as never,
    );
    if (orgError || typeof orgValidada !== "string") throw new Error(MSG_LIDER.falha);
    const { resolveActiveOrg } = await import("@/lib/org-scope");
    const orgAtiva = await resolveActiveOrg(service, actorUserId, supabase).catch(() => null);
    if (orgAtiva !== orgValidada) throw new Error(MSG_LIDER.unidade);

    const { data: profile, error: profileError } = await service
      .from("profiles")
      .select("id, nome")
      .eq("organization_id", orgValidada)
      .eq("id", data.targetUserId)
      .maybeSingle();
    if (profileError || !profile) throw new Error(MSG_LIDER.negado);

    // 1) Reserva ANTES de qualquer efeito no Auth (o banco arbitra D9 e revalida a política).
    const reserva = await rpcJson(service, "impersonation_reservar", {
      _ator: actorUserId,
      _alvo: data.targetUserId,
    });
    if (!reserva.ok || typeof reserva.sessao_id !== "string") {
      if (reserva.motivo === "alvo_ocupado") throw new Error(MSG_LIDER.ocupado);
      if (reserva.motivo === "em_cadeia") throw new Error(MSG_LIDER.emSessao);
      if (reserva.motivo === "sem_permissao" || reserva.motivo === "so_lider")
        throw new Error(MSG_LIDER.negado);
      throw new Error(MSG_LIDER.falha);
    }
    const sessaoId = reserva.sessao_id;
    const admin = supabaseAdmin as ImpersonationClient;

    // Estado da tentativa, para a compensação ÚNICA (qualquer falha/exceção depois da reserva passa por ela).
    const t: Tentativa = { sessaoId, actorUserId, accessToken: null, sid: null, segredo: null };
    try {
      // 1a) F5: vencimento CANÔNICO da reserva (expires_at, imutável, gravado pelo banco na reserva). A faixa
      //     da tela conta até ele, não a partir do fim do handoff. Ilegível/ausente/vencido = falha fechada
      //     (ainda sem efeito no Auth: a compensação só fecha a reserva).
      const { data: reservaLida, error: reservaErro } = await admin
        .from("operational_impersonation_sessions")
        .select("expires_at")
        .eq("id", sessaoId)
        .maybeSingle();
      const vence = Date.parse(String(reservaLida?.expires_at ?? ""));
      if (reservaErro || !Number.isFinite(vence) || vence <= Date.now())
        throw new FalhaEntrada(MSG_LIDER.falha);
      const expiresAt = new Date(vence).toISOString();

      // 1b) Intenção DURÁVEL de revogar, gravada ANTES de existir sessão Auth (20270414120000). A marca vai
      //     no User-Agent do verifyOtp; o GoTrue a grava em auth.sessions junto com a sessão, e o
      //     reconciliador do banco revoga por ela mesmo que nada mais seja gravado depois. Sem intenção
      //     confirmada, não há verifyOtp.
      //     A cobertura não depende de prazo (decisão #3433): o reconciliador revoga PARA SEMPRE qualquer
      //     sessão com esta marca. Como defesa adicional, o link só é consumido se a emissão terminar até
      //     EMISSAO_MAX_MS depois do início do registro; senão aborta sem verifyOtp.
      const inicioRegistro = Date.now();
      const intencao = await rpcJson(service, "impersonation_revogar_registrar", {
        _sessao: sessaoId,
        _ator: actorUserId,
      });
      const marca = intencao.ok && typeof intencao.marca === "string" ? intencao.marca : null;
      if (!marca || !UUID_RE.test(marca)) throw new FalhaEntrada(MSG_LIDER.falha);

      // 2) Link de uso único do alvo (Admin API: não envia e-mail).
      const { data: targetAuth, error: targetError } = await admin.auth.admin.getUserById(
        data.targetUserId,
      );
      const email = targetError ? null : targetAuth?.user?.email;
      const link = email
        ? await admin.auth.admin.generateLink({ type: "magiclink", email })
        : { data: null, error: true };
      const tokenHash = link.error ? null : link.data?.properties?.hashed_token;
      if (!tokenHash) throw new FalhaEntrada(MSG_LIDER.falha);
      if (Date.now() - inicioRegistro > EMISSAO_MAX_MS) throw new FalhaEntrada(MSG_LIDER.falha);

      // 3) Consumo do OTP NO SERVIDOR, em cliente isolado por requisição (sem persistir/renovar).
      const { createClient } = await import("@supabase/supabase-js");
      const chave = process.env.SUPABASE_PUBLISHABLE_KEY as string;
      const isolado = createClient(process.env.SUPABASE_URL as string, chave, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: fetchComChave(chave, marca) },
      });
      const { data: verificado, error: otpError } = await isolado.auth.verifyOtp({
        token_hash: tokenHash,
        type: "magiclink",
      });
      const sessao = otpError ? null : verificado?.session;
      if (sessao?.access_token) t.accessToken = sessao.access_token;
      if (!sessao?.access_token || !sessao.refresh_token) throw new FalhaEntrada(MSG_LIDER.falha);
      const doToken = sessaoDoToken(sessao.access_token);
      if (doToken && doToken.sub === data.targetUserId) t.sid = doToken.sid;
      if (!doToken || doToken.sub !== data.targetUserId) throw new FalhaEntrada(MSG_LIDER.falha);

      // 4) Bind atômico no banco (F2b): sid+alvo em auth.sessions, líder/org/prazo revalidados. O segredo
      //    fica registrado ANTES da chamada: se a confirmação se perder depois do commit, a compensação
      //    encerra a linha pela própria prova (impersonation_retorno_consumir).
      t.segredo = crypto.getRandomValues(new Uint8Array(32));
      const vinculo = await rpcJson(service, "impersonation_vincular", {
        _sessao: sessaoId,
        _sid: doToken.sid,
        _alvo: data.targetUserId,
        _prova: await provaDe(t.segredo),
      });
      if (!vinculo.ok) {
        if (vinculo.motivo === "alvo_ocupado") throw new FalhaEntrada(MSG_LIDER.ocupado);
        if (vinculo.motivo === "sem_permissao" || vinculo.motivo === "org_divergente")
          throw new FalhaEntrada(MSG_LIDER.negado);
        throw new FalhaEntrada(MSG_LIDER.falha);
      }

      // 5) Só agora: prova de retorno no cookie DESTA entrada (só o servidor lê) e tokens para a tela.
      const { setCookie } = await import("@tanstack/react-start/server");
      setCookie(cookieRetorno(sessaoId), `${sessaoId}.${b64urlEncode(t.segredo)}`, {
        ...COOKIE_OPTS,
        maxAge: JANELA_RETORNO_S,
      });
      return {
        auditId: sessaoId,
        session: {
          access_token: sessao.access_token,
          refresh_token: sessao.refresh_token,
        },
        target: { id: profile.id as string, name: (profile.nome as string | null) ?? null },
        expiresAt,
      };
    } catch (e) {
      await compensar(service, admin, t);
      throw new Error(e instanceof FalhaEntrada ? e.message : MSG_LIDER.falha);
    }
  });

/** Erro com mensagem fixa já escolhida (nunca o texto bruto do Auth/PostgREST). */
class FalhaEntrada extends Error {}

type Tentativa = {
  sessaoId: string;
  actorUserId: string;
  accessToken: string | null;
  /** session_id da sessão Auth que o PRÓPRIO verifyOtp do servidor criou (nunca do navegador). */
  sid: string | null;
  segredo: Uint8Array | null;
};

/** Estados terminais da linha de auditoria (nada aberto). */
const TERMINAIS = new Set(["failed", "ended", "expired"]);

/**
 * Compensação ÚNICA da entrada que falhou depois da reserva. Nada é devolvido ao navegador (nem tokens,
 * nem cookie). Passos, cada um com o resultado CONFERIDO:
 *  a) revoga SÓ a sessão Auth recém-criada (logout scope=local com o próprio token; 2 tentativas). A sessão
 *     normal do corretor, se existir, não é tocada;
 *  b) fecha a PRÓPRIA reserva: `pending` sem sid → `failed`; se o bind já tinha sido gravado (confirmação
 *     perdida), consome a própria prova → `ended` e apaga auth.sessions(sid, alvo);
 *  c) relê a linha e confere que ficou em estado terminal.
 * Revogação DURÁVEL (20270414120000): antes de existir sessão Auth, a intenção de revogar já está gravada
 * e a sessão nasce no GoTrue com a marca no user_agent. Por isso a reserva pode ser fechada mesmo quando o
 * logout falha: o reconciliador do banco (chamada imediata aqui + cron de 1 min, com retentativa) apaga a
 * sessão marcada e só conclui a intenção depois de RELER auth.sessions sem ela. Não há "estacionar" nem
 * dependência de gravação posterior. Se a revogação não for confirmada agora, fica só um código fixo no log
 * (sem ids, tokens ou dados pessoais) e o cron continua tentando.
 * Devolve o resultado para quem precisar provar o estado final (testes).
 */
export type ResultadoCompensacao = {
  revogada: boolean | null;
  reconciliada: boolean;
  linha: string | null;
};
async function compensar(
  service: OrgAdminClient,
  admin: ImpersonationClient,
  t: Tentativa,
): Promise<ResultadoCompensacao> {
  let revogada: boolean | null = null;
  if (t.accessToken) {
    revogada = false;
    for (let i = 0; i < 2 && !revogada; i++) {
      const r = await admin.auth.admin
        .signOut(t.accessToken, "local")
        .catch(() => ({ error: true }));
      revogada = !r.error;
    }
  }
  // Fecha a PRÓPRIA reserva (pending sem sid → failed). Seguro mesmo com a sessão Auth viva: a intenção
  // durável continua aberta até o reconciliador confirmar a revogação no Auth.
  const cancel = await rpcJson(service, "impersonation_cancelar_reserva", {
    _sessao: t.sessaoId,
    _ator: t.actorUserId,
  }).catch(() => ({ ok: false, motivo: "erro" }));
  if (!cancel.ok && cancel.motivo !== "ja_encerrada" && t.segredo) {
    // Bind gravado e confirmação perdida: a linha está 'active' com o sid; fecha pela própria prova.
    await rpcJson(service, "impersonation_retorno_consumir", {
      _sessao: t.sessaoId,
      _prova: await provaDe(t.segredo),
    }).catch(() => undefined);
  }
  const { data: row } = await service
    .from("operational_impersonation_sessions")
    .select("status")
    .eq("id", t.sessaoId)
    .maybeSingle()
    .then(
      (r) => r,
      () => ({ data: null }),
    );
  const linha = (row as { status?: string } | null)?.status ?? null;
  const fechada = !!linha && TERMINAIS.has(linha);
  // Reconciliação imediata desta entrada (a mesma do cron): revoga a sessão marcada e confirma no Auth.
  // A varredura é permanente (#3433): mesmo com a intenção marcada como concluída, o cron revoga qualquer
  // sessão marcada que surja depois; aqui só importa se, nesta leitura de auth.sessions, não sobrou sessão
  // marcada (sem_confirmacao = 0).
  const rec: Record<string, unknown> = await rpcJson(service, "impersonation_revogar_reconciliar", {
    _sessao: t.sessaoId,
  }).catch(() => ({ ok: false, motivo: "erro" }));
  // Falha de transporte não traz sem_confirmacao (rpcJson devolve só {ok:false, motivo:"erro"}).
  const reconciliada = typeof rec.sem_confirmacao === "number" && rec.sem_confirmacao === 0;
  if (!fechada || !(revogada !== false || reconciliada))
    console.error("[entrar-como] compensacao_pendente_reconciliador");
  return { revogada, reconciliada, linha };
}

/** Origin igual ao do próprio servidor; Sec-Fetch-Site, se vier, tem de ser same-origin. */
function mesmaOrigem(request: Request | undefined): boolean {
  if (!request?.headers) return false;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin")) return false;
  try {
    return new URL(request.url).origin === origin;
  } catch {
    return false;
  }
}

/**
 * Volta do líder para a própria conta, SEM senha e SEM depender do JWT do alvo (funciona com
 * auth.sessions já apagada, inclusive depois de vencer). Recebe o `auditId` da entrada a encerrar e exige
 * a prova one-shot DESSA entrada (cookie `__Host-` próprio, nunca só o auditId), Origin do próprio site,
 * e consome a prova no banco (sem replay). Provas de outras entradas no mesmo navegador não são lidas nem
 * apagadas. Não reavalia acesso ao alvo: emite acesso só ao próprio ator. Sem prova válida: login Google.
 */
export const voltarDaEntradaLider = createServerFn({ method: "POST" })
  .validator((input: unknown) => auditSchema.parse(input))
  .handler(async ({ data }) => {
    const { getRequest, getCookie, setCookie } = await import("@tanstack/react-start/server");
    const nome = cookieRetorno(data.auditId);
    const limpar = () => setCookie(nome, "", { ...COOKIE_OPTS, maxAge: 0 });
    if (!mesmaOrigem(getRequest())) throw new Error(MSG_LIDER.voltar);
    const bruto = getCookie(nome) ?? "";
    const [sessaoId, segredoB64, ...resto] = bruto.split(".");
    const segredo = segredoB64 ? b64urlDecode(segredoB64) : null;
    if (resto.length || sessaoId !== data.auditId || segredo?.length !== 32) {
      if (bruto) limpar();
      throw new Error(MSG_LIDER.voltar);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const service = supabaseAdmin as unknown as OrgAdminClient;
    await expirar(service);
    const r = await rpcJson(service, "impersonation_retorno_consumir", {
      _sessao: sessaoId,
      _prova: await provaDe(segredo),
    }).catch(() => ({ ok: false, motivo: "erro" }) as Awaited<ReturnType<typeof rpcJson>>);
    // Falha transitória (RPC/transporte sem resposta do banco): NÃO é resultado. A prova continua no cookie
    // para a próxima tentativa (volta ou recuperação da inicialização); nada é dado como encerrado.
    if (!r.ok && r.motivo === "erro") throw new Error(MSG_LIDER.voltar);
    limpar(); // one-shot: consumida ou recusada pelo banco (terminal), este cookie não serve mais.
    if (!r.ok || typeof r.ator !== "string") throw new Error(MSG_LIDER.voltar);

    const admin = supabaseAdmin as ImpersonationClient;
    const { data: actorAuth, error: actorError } = await admin.auth.admin.getUserById(r.ator);
    const email = actorError ? null : actorAuth?.user?.email;
    const link = email
      ? await admin.auth.admin.generateLink({ type: "magiclink", email })
      : { data: null, error: true };
    const tokenHash = link.error ? null : link.data?.properties?.hashed_token;
    if (!tokenHash) throw new Error(MSG_LIDER.voltar);
    return { tokenHash };
  });

/**
 * F3c (devolução 1): fecha, pela credencial de retorno, as entradas de líder deste navegador que foram
 * INTERROMPIDAS (recarga/aba fechada/falha local durante a troca), sem precisar dos metadados da tela. Lê só
 * os cookies `__Host-` desta origem; pula os auditIds em `manter` (entradas vivas em outra aba). Cada prova é
 * consumida no banco (one-shot) e o cookie é apagado. Não emite link nem token: o navegador já está na conta
 * do líder (a sessão do corretor ficava só na memória da aba). Origin do próprio site, como a volta.
 */
const encerrarSchema = z.object({ manter: z.array(z.string().uuid()).max(20) });
export const encerrarEntradasInterrompidas = createServerFn({ method: "POST" })
  .validator((input: unknown) => encerrarSchema.parse(input))
  .handler(async ({ data }) => {
    const { getRequest, getCookies, setCookie } = await import("@tanstack/react-start/server");
    if (!mesmaOrigem(getRequest())) throw new Error(MSG_LIDER.voltar);
    const manter = new Set(data.manter);
    const todos = Object.entries(getCookies() ?? {}).filter(([n]) =>
      n.startsWith(COOKIE_RETORNO_PREFIXO),
    );
    const fechadas: string[] = [];
    let pendentes = 0;
    let restam = Math.max(0, todos.length - 20); // além do teto desta chamada: ficam para a próxima
    let service: OrgAdminClient | null = null;
    for (const [nome, bruto] of todos.slice(0, 20)) {
      const auditId = nome.slice(COOKIE_RETORNO_PREFIXO.length);
      if (manter.has(auditId)) {
        restam++;
        continue;
      }
      const [sessaoId, segredoB64, ...resto] = String(bruto ?? "").split(".");
      const segredo = segredoB64 ? b64urlDecode(segredoB64) : null;
      if (
        !UUID_RE.test(auditId) ||
        resto.length ||
        sessaoId !== auditId ||
        segredo?.length !== 32
      ) {
        setCookie(nome, "", { ...COOKIE_OPTS, maxAge: 0 });
        continue;
      }
      if (!service) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        service = supabaseAdmin as unknown as OrgAdminClient;
      }
      const prova = await provaDe(segredo);
      const r = await rpcJson(service, "impersonation_retorno_consumir", {
        _sessao: sessaoId,
        _prova: prova,
      }).catch(() => ({ ok: false, motivo: "erro" }));
      // Transporte falhou: NÃO é resultado. Mantém o cookie e avisa a tela (pendentes) para que ela
      // mantenha os gatilhos e a próxima carga tente de novo.
      if (!r.ok && r.motivo === "erro") {
        pendentes++;
        restam++;
        continue;
      }
      // Terminal: consumida (ok) ou recusada pelo banco (já usada/vencida/inválida).
      setCookie(nome, "", { ...COOKIE_OPTS, maxAge: 0 });
      if (r.ok) fechadas.push(auditId);
    }
    // `pendentes` > 0 = recuperação INCOMPLETA (a tela mantém os gatilhos). `restantes` = credenciais que
    // continuam neste navegador (entradas vivas, pendentes ou além do teto); 0 = nada mais a fechar aqui.
    return { encerradas: fechadas.length, fechadas, pendentes, restantes: restam };
  });

/**
 * F4 (SPEC t_00bd5f3c §7): em QUAIS linhas da lista o líder vê o botão "Entrar como". A tela só esconde; a
 * decisão é a MESMA regra única do banco (`impersonation_pode_entrar`, D4), perguntada aqui para cada id que a
 * tela já carregou (o servidor não lista ninguém além disso). Chave ENTRAR_COMO_LIDERES desligada: lista vazia
 * sem tocar no banco (a plataforma segue pelo botão anterior). Unidade ativa diferente da validada pelo banco:
 * recusa legítima (lista vazia). Erro de LEITURA (plataforma, unidade ou a própria regra): `falha: true` — a
 * tela não mostra botão para quem não foi confirmado e oferece "Tentar de novo"; nada além disso é revelado.
 * O pedido leva até `ALVOS_MAX_PEDIDO` ids; a tela manda TODOS os ativos carregados em pedidos sucessivos.
 */
export const ALVOS_MAX_PEDIDO = 100;
const alvosSchema = z.object({ ids: z.array(z.string().uuid()).max(ALVOS_MAX_PEDIDO) });
export const ALVOS_LOTE = 10;
export type RespostaAlvosLider = { ligado: boolean; alvos: string[]; falha: boolean };
export const alvosEntrarComoLider = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => alvosSchema.parse(input))
  .handler(async ({ data, context }): Promise<RespostaAlvosLider> => {
    await assertNotImpersonating(context);
    if (!entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES))
      return { ligado: false, alvos: [], falha: false };
    const vazio: RespostaAlvosLider = { ligado: true, alvos: [], falha: false };
    const falhou: RespostaAlvosLider = { ligado: true, alvos: [], falha: true };
    const { supabase, userId: ator } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const service = supabaseAdmin as unknown as OrgAdminClient;
    // A plataforma entra pelo caminho anterior (botão próprio); aqui nunca. Erro de leitura ≠ "não é".
    const { data: plat, error: platError } = await service
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", ator)
      .maybeSingle();
    if (platError) return falhou;
    if (plat) return vazio;
    // Mesma unidade que a entrada exige (iniciarEntradaLider): senão o botão levaria sempre a uma recusa.
    const { data: orgValidada, error: orgError } = await service.rpc(
      "user_org" as never,
      { _user: ator } as never,
    );
    if (orgError) return falhou;
    if (typeof orgValidada !== "string") return vazio;
    const { resolveActiveOrg } = await import("@/lib/org-scope");
    const orgAtiva = await resolveActiveOrg(service, ator, supabase).catch(() => undefined);
    if (orgAtiva === undefined) return falhou;
    if (orgAtiva !== orgValidada) return vazio;
    const ids = [...new Set(data.ids)].filter((id) => id !== ator);
    const alvos: string[] = [];
    let falha = false;
    for (let i = 0; i < ids.length; i += ALVOS_LOTE) {
      const lote = ids.slice(i, i + ALVOS_LOTE);
      const pode = await Promise.all(
        lote.map(async (id) => {
          const { data: sim, error } = await service.rpc(
            "impersonation_pode_entrar" as never,
            { _ator: ator, _alvo: id } as never,
          );
          return error ? "erro" : sim === true;
        }),
      );
      lote.forEach((id, k) => {
        if (pode[k] === "erro") falha = true;
        else if (pode[k] === true) alvos.push(id);
      });
    }
    return { ligado: true, alvos, falha };
  });
