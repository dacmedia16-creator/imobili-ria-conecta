// t_15752e22 (F4a): chave de API do C2S POR imobiliária (cofre = Supabase Vault) + assinatura dos eventos.
//  - A chave nunca volta ao navegador, nunca entra em log, erro, auditoria nem resposta.
//  - A lógica fica aqui (dependências injetadas) e a server function (leads-c2s-chave.functions.ts) só liga o login.
//  - Doc oficial (docs-api-leads.c2sapp.com, openapi): POST {base}/api/subscribe, cabeçalho `Authorization: Bearer <chave>`,
//    corpo {hook_action, hook_url}; 200 {success:true}; 403 {error:"not_authorized"}. 1 endpoint POR CHAVE: assinar outro
//    endpoint apaga o anterior (por isso rotacionar o link = assinar de novo). Os 3 gatilhos no mesmo endpoint = 1 POST por ação.
//    A doc não diz que assinar a mesma URL duas vezes duplica: tratamos como idempotente e fazemos 1 POST por ação.
import { createHash, randomBytes } from "node:crypto";
import { C2S_API_BASE } from "@/lib/leads-c2s.server";

export const ACOES_C2S = ["on_create_lead", "on_update_lead", "on_close_lead"] as const;
export type AcaoC2s = (typeof ACOES_C2S)[number];
export const TIMEOUT_C2S_MS = 20_000;

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
export type DepsChave = {
  /** Cliente com o JWT de quem chama (só para confirmar que é administrador). */
  usuario: { rpc: Rpc };
  /** service_role. */
  admin: { rpc: Rpc };
  userId: string;
  fetchFn: typeof fetch;
  /** Origem pública do app (APP_URL), sem a barra final. */
  origem: string;
  requestId: string;
  agora?: () => number;
};

export class ErroChaveC2s extends Error {
  constructor(
    message: string,
    readonly codigo:
      | "sem_permissao"
      | "sem_chave"
      | "chave_invalida"
      | "c2s_falhou"
      | "valor_invalido"
      | "sem_origem"
      | "confirmar_rotacao"
      | "erro",
  ) {
    super(message);
  }
}

function log(d: DepsChave, operacao: string, org: string | null, resultado: string, t0: number) {
  // Só rótulos: sem chave, link, nome, telefone ou e-mail.
  console.info(
    JSON.stringify({
      evento: "leads_c2s_chave",
      operacao,
      req: d.requestId,
      org,
      resultado,
      ms: (d.agora ?? Date.now)() - t0,
    }),
  );
}

async function orgDoAdmin(d: DepsChave): Promise<string> {
  const r = await d.usuario.rpc("lead_c2s_chave_autorizar", {});
  if (r.error || typeof r.data !== "string") {
    throw new ErroChaveC2s(
      "Apenas o administrador da imobiliária mexe na chave do C2S.",
      "sem_permissao",
    );
  }
  return r.data;
}

const falhaBanco = () => new ErroChaveC2s("Não foi possível salvar agora. Tente de novo.", "erro");
export const MSG_SEM_PERMISSAO_CHAVE =
  "Apenas o administrador desta imobiliária pode mexer na chave do C2S.";
/** 42501 do banco (ator não é admin da org nem da plataforma) → mensagem certa, em vez da genérica. */
const falhaRpc = (e: { code?: string } | null) =>
  e?.code === "42501" ? new ErroChaveC2s(MSG_SEM_PERMISSAO_CHAVE, "sem_permissao") : falhaBanco();

export async function gravarChaveC2s(d: DepsChave, valor: string): Promise<{ ok: true }> {
  const t0 = (d.agora ?? Date.now)();
  let org: string | null = null;
  try {
    org = await orgDoAdmin(d);
    const v = valor.trim();
    if (v.length < 16 || v.length > 512 || /\s/.test(v)) {
      throw new ErroChaveC2s(
        "A chave do C2S parece incompleta. Copie de novo, sem espaços.",
        "valor_invalido",
      );
    }
    const r = await d.admin.rpc("lead_c2s_chave_gravar", {
      _org: org,
      _actor: d.userId,
      _valor: v,
    });
    if (r.error) throw falhaRpc(r.error);
    log(d, "gravar", org, "ok", t0);
    return { ok: true };
  } catch (e) {
    log(d, "gravar", org, e instanceof ErroChaveC2s ? e.codigo : "erro", t0);
    throw e;
  }
}

export async function removerChaveC2s(d: DepsChave): Promise<{ removida: boolean }> {
  const t0 = (d.agora ?? Date.now)();
  let org: string | null = null;
  try {
    org = await orgDoAdmin(d);
    const r = await d.admin.rpc("lead_c2s_chave_remover", { _org: org, _actor: d.userId });
    if (r.error) throw falhaRpc(r.error);
    log(d, "remover", org, "ok", t0);
    return { removida: r.data === true };
  } catch (e) {
    log(d, "remover", org, e instanceof ErroChaveC2s ? e.codigo : "erro", t0);
    throw e;
  }
}

/** POST /subscribe de UMA ação. Devolve "ok" | "chave_invalida" | "falhou". Nunca lança, nunca loga corpo. */
export async function assinarAcao(
  fetchFn: typeof fetch,
  chave: string,
  acao: AcaoC2s,
  hookUrl: string,
): Promise<"ok" | "chave_invalida" | "falhou"> {
  try {
    const r = await fetchFn(`${C2S_API_BASE}/api/subscribe`, {
      method: "POST",
      headers: { authorization: `Bearer ${chave}`, "content-type": "application/json" },
      body: JSON.stringify({ hook_action: acao, hook_url: hookUrl }),
      signal: AbortSignal.timeout(TIMEOUT_C2S_MS),
    });
    if (r.status === 401 || r.status === 403) return "chave_invalida";
    return r.ok ? "ok" : "falhou";
  } catch {
    return "falhou";
  }
}

export type PedidoLink = { acompanhar: boolean; confirmarRotacao: boolean };
export type ResultadoLink = { link: string; assinadas: AcaoC2s[]; faltaram: AcaoC2s[] };

/**
 * Gera o link do webhook e assina os eventos no C2S com a chave DA IMOBILIÁRIA.
 * O banco guarda só o hash, então a assinatura acontece aqui, no único instante em que o link completo existe.
 * - falha na 1ª chamada (chave recusada, 4xx, timeout): NADA é gravado (o link antigo continua valendo);
 * - falha depois de a 1ª ter dado certo: o C2S já aponta para o link novo, então o hash novo é gravado e o resultado
 *   fica "parcial" (o admin vê quais eventos faltam e repete "gerar novo link e assinar").
 */
export async function gerarLinkEAssinarC2s(
  d: DepsChave,
  pedido: PedidoLink,
): Promise<ResultadoLink> {
  const t0 = (d.agora ?? Date.now)();
  let org: string | null = null;
  try {
    org = await orgDoAdmin(d);
    if (!d.origem) throw new ErroChaveC2s("Endereço do sistema não configurado.", "sem_origem");
    const st = await d.admin.rpc("lead_c2s_chave_status", { _org: org });
    const status = (st.data ?? {}) as { configurada?: boolean; link_ativo?: boolean };
    if (st.error) throw falhaRpc(st.error);
    if (!status.configurada)
      throw new ErroChaveC2s(
        "Cadastre primeiro a chave de API do C2S desta imobiliária.",
        "sem_chave",
      );
    if (status.link_ativo && !pedido.confirmarRotacao) {
      throw new ErroChaveC2s(
        "Já existe um link ativo. Gerar outro faz o link antigo parar de valer: confirme para continuar.",
        "confirmar_rotacao",
      );
    }
    const k = await d.admin.rpc("lead_c2s_chave_da_org", { _org: org, _actor: d.userId });
    if (k.error?.code === "42501") throw falhaRpc(k.error);
    if (k.error || typeof k.data !== "string" || !k.data)
      throw new ErroChaveC2s(
        "Cadastre primeiro a chave de API do C2S desta imobiliária.",
        "sem_chave",
      );
    const chave = k.data;

    const token = randomBytes(32).toString("base64url"); // 43 caracteres, igual ao token gerado no banco
    const hash = createHash("sha256").update(token).digest("hex");
    const hookUrl = `${d.origem.replace(/\/+$/, "")}/api/leads/c2s/${token}`;
    const acoes: AcaoC2s[] = pedido.acompanhar ? [...ACOES_C2S] : ["on_create_lead"];

    const feitas: AcaoC2s[] = [];
    for (const a of acoes) {
      const r = await assinarAcao(d.fetchFn, chave, a, hookUrl);
      if (r === "ok") {
        feitas.push(a);
        continue;
      }
      if (feitas.length === 0) {
        if (r === "chave_invalida") {
          await d.admin.rpc("lead_c2s_assinatura_registrar", {
            _org: org,
            _actor: d.userId,
            _acoes: [],
            _resultado: "chave_invalida",
          });
          throw new ErroChaveC2s(
            "O C2S recusou a chave desta imobiliária. Confira a chave e cadastre de novo.",
            "chave_invalida",
          );
        }
        throw new ErroChaveC2s(
          "O C2S não respondeu agora. Nada foi alterado; tente de novo em instantes.",
          "c2s_falhou",
        );
      }
      break; // parcial: para na primeira falha e registra o que já foi
    }
    const dt = await d.admin.rpc("lead_c2s_token_definir", {
      _org: org,
      _actor: d.userId,
      _hash: hash,
    });
    if (dt.error) throw falhaRpc(dt.error);
    const faltaram = acoes.filter((a) => !feitas.includes(a));
    await d.admin.rpc("lead_c2s_assinatura_registrar", {
      _org: org,
      _actor: d.userId,
      _acoes: feitas,
      _resultado: faltaram.length ? "parcial" : "ok",
    });
    log(d, "gerar_link_e_assinar", org, faltaram.length ? "parcial" : "ok", t0);
    return { link: hookUrl, assinadas: feitas, faltaram };
  } catch (e) {
    log(d, "gerar_link_e_assinar", org, e instanceof ErroChaveC2s ? e.codigo : "erro", t0);
    throw e;
  }
}

// ------------------------------------------------------------------ GET /leads/:id (webhook)
export type EscolhaChave =
  { fonte: "propria"; chave: string } | { fonte: "servidor" } | { fonte: "nenhuma" };

/** Escolhe a chave pela imobiliária dona do token da URL. Nunca cai na chave global de outra imobiliária. */
export async function resolverBuscaC2s(
  token: string,
  env: Record<string, string | undefined>,
  obter: (token: string) => Promise<EscolhaChave | null>,
  fetchFn: typeof fetch = fetch,
): Promise<((id: string) => Promise<Record<string, unknown> | null>) | undefined> {
  const e = await obter(token).catch(() => null);
  let chave: string | undefined;
  if (e?.fonte === "propria") chave = e.chave;
  else if (e?.fonte === "servidor") chave = env["C2S_API_TOKEN"]?.trim() || undefined;
  if (!chave) return undefined;
  const k = chave;
  return async (id) => {
    const r = await fetchFn(`${C2S_API_BASE}/leads/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${k}` },
      signal: AbortSignal.timeout(TIMEOUT_C2S_MS),
    });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  };
}

/** RPC real (service_role) lead_c2s_chave_obter. */
export async function obterChaveC2sReal(): Promise<
  (token: string) => Promise<EscolhaChave | null>
> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as { rpc: Rpc };
  return async (token) => {
    const r = await db.rpc("lead_c2s_chave_obter", { _token: token });
    if (r.error) return null;
    return r.data as EscolhaChave;
  };
}
