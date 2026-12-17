/**
 * "Entrar como" — fluxo de TELA (F3c, SPEC t_00bd5f3c + adendo #3344). Usado por `admin.usuarios.tsx`
 * (`dispararEntrarComo`) e pela inicialização do app (`recuperarEntradaLiderInterrompida`).
 *
 * Líder (gestor/TL, chave ENTRAR_COMO_LIDERES no servidor):
 *   1. chama `iniciarEntradaLider` (F3). O servidor reserva, consome o link NO SERVIDOR, faz o bind no banco
 *      (F2b) e SÓ ENTÃO devolve access/refresh + grava a prova de retorno no cookie `__Host-` HttpOnly;
 *   2. a tela confere se a resposta é a de uma entrada vinculada (auditId, os dois tokens, alvo pedido e o
 *      `sub` do token = alvo). Qualquer outra resposta: nada de `setSession`, nada guardado;
 *   3. a sessão do corretor é instalada com `supabase.auth.setSession(...)` SÓ EM MEMÓRIA da aba
 *      (`sessao-lider-memoria.ts`): nunca no localStorage, nunca avisada a outras abas; a sessão do líder fica
 *      intacta no localStorage. Os avisos ao app só saem depois do sucesso completo;
 *   4. depois do sucesso, guarda SÓ metadados (auditId, ids, nome exibido, início, modo) — nunca token,
 *      e-mail ou prova. Nada de `verifyOtp` nem `finalize` no navegador para entrar.
 *   Falha em qualquer passo (servidor ou exceção local): mensagem fixa, memória descartada (o navegador volta
 *   a ser o líder) e, se a entrada chegou a ser vinculada, ela é fechada pela credencial de retorno (cookie).
 *
 * Recarga/aba fechada no meio: a memória some, o navegador volta a ser o líder (sem senha). Na inicialização,
 * `recuperarEntradaLiderInterrompida` fecha pela credencial HttpOnly as entradas deste navegador que não estão
 * vivas em nenhuma aba (Web Locks), sem precisar dos metadados. Sem credencial: nada a fechar no navegador; o
 * banco vence a entrada (adendo #3344).
 *
 * Plataforma (`entrarComoPlataformaNaTela`): o fluxo anterior, movido sem mudança de lógica
 * (start → metadados → verifyOtp → finalize → /dashboard; recuperação por restore).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { errorMessage } from "@/lib/errors";
import {
  IMPERSONATION_STORAGE_KEY,
  readOperationalImpersonation,
  writeOperationalImpersonation,
} from "@/lib/user-impersonation";
import { MSG_LIDER, mensagemEntradaBanco } from "@/lib/user-impersonation.functions";
import {
  avisarSessaoAtual,
  desligarSessaoEmMemoria,
  entradasVivas,
  definirEntradaDaAba,
  liberarAvisos,
  ligarSessaoEmMemoria,
  marcarEntradaViva,
  sessaoEmMemoriaLigada,
  soltarEntradaViva,
} from "@/lib/sessao-lider-memoria";

type Auth = Pick<SupabaseClient["auth"], "getSession" | "setSession" | "verifyOtp">;
type ServerFn<I, O> = (a: { data: I }) => Promise<O>;
export type Resultado = { ok: true } | { ok: false; mensagem: string };

/** Mensagem ÚNICA de falha da entrada do líder (cartão F3c / SPEC §7). */
export const MSG_ENTRAR_FALHA = MSG_LIDER.falha;
const FALHA: Resultado = { ok: false, mensagem: MSG_ENTRAR_FALHA };

/**
 * AVISO do NAVEGADOR (cookie comum, valor fixo "1": nenhum id, nome, token ou prova) de que este navegador
 * recebeu uma credencial de retorno de líder que ainda pode estar aberta. Diferente do sessionStorage, vale
 * para TODAS as abas e sobrevive ao fechamento da aba: uma aba nova sabe que deve pedir ao servidor o
 * fechamento pela credencial HttpOnly. Gravado só depois que o servidor devolveu um auditId (o cookie
 * HttpOnly já existe); apagado só quando o servidor confirma que não resta credencial a fechar.
 * Não fica no localStorage (lá só metadados, e só após sucesso).
 */
export const AVISO_TROCA = "adm-max-entrar-como-aviso";
const AVISO_MAX_S = 24 * 60 * 60; // mesma janela da credencial de retorno
function gravarAviso(valor: "1" | null) {
  if (typeof document === "undefined") return;
  const seguro =
    typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AVISO_TROCA}=${valor ?? ""}; Path=/; SameSite=Strict; Max-Age=${valor ? AVISO_MAX_S : 0}${seguro}`;
}
const marcarTroca = () => gravarAviso("1");
const limparAviso = () => {
  try {
    gravarAviso(null);
  } catch {
    /* sem cookies: nada a limpar */
  }
};
export const temAvisoTroca = () => {
  try {
    return (
      typeof document !== "undefined" &&
      document.cookie.split(";").some((c) => c.trim() === `${AVISO_TROCA}=1`)
    );
  } catch {
    return false;
  }
};
/** Apaga o aviso só se nada mais deste navegador pode precisar dele (outra entrada viva ou metadados). */
async function limparAvisoSeSozinho(auditId: string) {
  const vivas = await entradasVivas();
  if (!vivas || vivas.some((x) => x !== auditId)) return;
  if (readOperationalImpersonation()) return;
  limparAviso();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `sub` do access token (só leitura do payload; a validade quem confere é o Auth no setSession). */
function subDoToken(token: string): string | null {
  const parte = token.split(".")[1];
  if (!parte || !/^[A-Za-z0-9_-]+$/.test(parte)) return null;
  try {
    const b64 = parte.replace(/-/g, "+").replace(/_/g, "/");
    const p = JSON.parse(atob(b64 + "===".slice((b64.length + 3) % 4))) as { sub?: unknown };
    return typeof p.sub === "string" ? p.sub : null;
  } catch {
    return null;
  }
}

type RespostaVinculada = {
  auditId: string;
  session: { access_token: string; refresh_token: string };
  target: { id: string; name: string | null };
  /** Vencimento canônico da reserva (expires_at do banco), ISO. */
  expiresAt: string;
};

/** Resposta de entrada VINCULADA (o servidor só a monta depois do bind). Qualquer falta = não é. */
function respostaVinculada(r: unknown, alvo: string): RespostaVinculada | null {
  if (!r || typeof r !== "object") return null;
  const x = r as Partial<RespostaVinculada>;
  const s = x.session;
  if (typeof x.auditId !== "string" || !UUID_RE.test(x.auditId)) return null;
  if (!s || typeof s.access_token !== "string" || typeof s.refresh_token !== "string") return null;
  if (!s.access_token || !s.refresh_token) return null;
  if (!x.target || x.target.id !== alvo || subDoToken(s.access_token) !== alvo) return null;
  if (typeof x.expiresAt !== "string" || !Number.isFinite(Date.parse(x.expiresAt))) return null;
  return x as RespostaVinculada;
}

export type DepsLider = {
  supabase: { auth: Auth };
  iniciar: ServerFn<{ targetUserId: string }, unknown>;
  voltar: ServerFn<{ auditId: string }, unknown>;
  irPara: (url: string) => void;
};

/** Entrada do LÍDER. Nunca lança: qualquer falha devolve a mensagem fixa (a tela só mostra). */
export async function entrarComoLiderNaTela(
  alvo: { id: string; nome: string | null },
  d: DepsLider,
): Promise<Resultado> {
  let ator: string | undefined;
  let auditId: string | null = null;
  try {
    const { data: atual } = await d.supabase.auth.getSession();
    ator = atual.session?.user.id;
    if (!ator || sessaoEmMemoriaLigada()) return FALHA;

    let r: unknown;
    try {
      r = await d.iniciar({ data: { targetUserId: alvo.id } });
    } catch {
      return FALHA;
    }
    const id = (r as { auditId?: unknown } | null)?.auditId;
    if (typeof id === "string" && UUID_RE.test(id)) {
      auditId = id;
      marcarEntradaViva(id); // trava desta aba: outra aba não fecha esta entrada enquanto ela viver
      marcarTroca(); // aviso do navegador: sobrevive se esta aba fechar no meio da troca
    }
    const v = respostaVinculada(r, alvo.id);
    if (!v) throw new Error("resposta sem vínculo"); // nenhum token entra no navegador

    await ligarSessaoEmMemoria(d.supabase.auth);
    const { data, error } = await d.supabase.auth.setSession({
      access_token: v.session.access_token,
      refresh_token: v.session.refresh_token,
    });
    if (error || data.session?.user.id !== alvo.id) throw new Error("setSession");
    // Só metadados, e só depois do sucesso: ids, nome exibido, início e o modo (a volta do líder é pela
    // credencial de retorno). Nunca token, e-mail ou a prova de retorno (que fica no cookie HttpOnly).
    const entrada = {
      auditId: v.auditId,
      actorUserId: ator,
      actorEmail: "",
      targetUserId: v.target.id,
      targetName: v.target.name ?? alvo.nome ?? "",
      targetEmail: "",
      startedAt: new Date().toISOString(),
      modo: "lider" as const,
      expiresAt: v.expiresAt, // F5: prazo do SERVIDOR (reserva), não o fim do handoff
    };
    // F5: a entrada viva DESTA aba (a faixa e a volta usam esta, nunca o slot compartilhado do localStorage).
    definirEntradaDaAba(entrada);
    writeOperationalImpersonation(entrada);
  } catch {
    // Volta ao líder (a sessão dele ficou intacta no localStorage; o app nunca viu o corretor, porque os
    // avisos estavam segurados) e fecha a entrada pela credencial de retorno.
    desligarSessaoEmMemoria();
    try {
      if (readOperationalImpersonation()?.auditId === auditId) writeOperationalImpersonation(null);
    } catch {
      /* sem armazenamento: não há metadados */
    }
    if (auditId) {
      soltarEntradaViva(auditId);
      const fechou = await fecharPelaCredencial(auditId, d).catch(() => false);
      // Sem confirmação do fechamento, o aviso fica: a próxima carga (qualquer aba) tenta de novo.
      if (fechou) await limparAvisoSeSozinho(auditId).catch(() => undefined);
    }
    return FALHA;
  }
  // Entrada concluída (sessão instalada e metadados gravados): daqui em diante nada a desfaz.
  await liberarAvisos(); // só agora o app passa a ver a identidade do corretor
  try {
    d.irPara("/dashboard");
  } catch {
    /* navegação é cosmética: a entrada já está valendo e indicada */
  }
  return { ok: true };
}

/** Fecha a entrada pela credencial de retorno SEM trocar de conta (o navegador já é o líder). */
async function fecharPelaCredencial(
  auditId: string,
  d: Pick<DepsLider, "voltar">,
): Promise<boolean> {
  const r = (await d.voltar({ data: { auditId } })) as { tokenHash?: unknown } | null;
  return typeof r?.tokenHash === "string" && !!r.tokenHash;
}

/**
 * Volta do líder para a própria conta, SEM senha, só pela credencial de retorno desta entrada (cookie
 * HttpOnly lido pelo servidor). Funciona mesmo com a sessão do alvo já apagada no Auth (vencida, cron):
 * não passa pelo JWT do alvo. Sem credencial válida: mensagem fixa (entrar de novo pelo Google).
 */
export async function voltarDaEntradaLiderNaTela(
  entrada: { auditId: string; actorUserId: string },
  d: Pick<DepsLider, "supabase" | "voltar">,
): Promise<Resultado> {
  try {
    const r = (await d.voltar({ data: { auditId: entrada.auditId } })) as { tokenHash?: unknown };
    if (typeof r?.tokenHash !== "string" || !r.tokenHash) throw new Error("x");
    // A sessão do corretor estava só na memória da aba: desligar devolve a do líder (intacta no
    // localStorage). Se ela não valer mais, entra pelo link de uso único do próprio líder.
    const emMemoria = sessaoEmMemoriaLigada();
    desligarSessaoEmMemoria();
    soltarEntradaViva(entrada.auditId);
    const { data: atual } = await d.supabase.auth.getSession();
    if (atual.session?.user.id === entrada.actorUserId) {
      if (emMemoria) await avisarSessaoAtual(d.supabase.auth);
    } else {
      const { data, error } = await d.supabase.auth.verifyOtp({
        token_hash: r.tokenHash,
        type: "magiclink",
      });
      if (error || data.session?.user.id !== entrada.actorUserId) throw new Error("x");
    }
    // Só apaga os metadados se forem DESTA entrada: outra aba pode ter aberto outra entrada depois.
    if (readOperationalImpersonation()?.auditId === entrada.auditId)
      writeOperationalImpersonation(null);
    await limparAvisoSeSozinho(entrada.auditId).catch(() => undefined);
    return { ok: true };
  } catch {
    return { ok: false, mensagem: MSG_LIDER.voltar };
  }
}

/**
 * Inicialização do app (uma vez por carga de página, em QUALQUER aba). Só age se o navegador tem o aviso
 * de troca (cookie sem dados) ou metadados de uma entrada de líder que não está viva em nenhuma aba: sem
 * isso, nenhuma chamada de rede (login normal e plataforma não mudam). Nesta carga a memória da aba está
 * vazia, então ela já é o líder; o SERVIDOR identifica as entradas só pelas credenciais HttpOnly deste
 * navegador e fecha as que não estão vivas em outra aba (Web Locks).
 *  - falha transitória (rede/RPC sem resposta: `pendentes`) = recuperação INCOMPLETA: aviso e metadados
 *    ficam e a próxima carga tenta de novo;
 *  - encerramento confirmado de uma troca interrompida (entrada que não é a dos metadados) → "troca" e a
 *    mensagem fixa; aviso sem credencial nenhuma e sem metadados (troca interrompida cuja credencial não
 *    existe mais) → "troca" e a mensagem fixa, nada a fechar (o banco vence a entrada, adendo #3344);
 *  - só a entrada dos metadados fechada → "entrada".
 */
export async function recuperarEntradaLiderInterrompida(d: {
  encerrar: ServerFn<{ manter: string[] }, unknown>;
  avisar?: (mensagem: string) => void;
}): Promise<"nada" | "pendente" | "troca" | "entrada"> {
  if (typeof window === "undefined" || sessaoEmMemoriaLigada()) return "nada";
  const aviso = temAvisoTroca();
  const meta = readOperationalImpersonation();
  const lider = meta?.modo === "lider" ? meta : null;
  if (!aviso && !lider) return "nada";
  const vivas = await entradasVivas();
  if (!vivas) return "nada"; // sem como saber o que está vivo: o banco vence a entrada (≤ 30 min)
  const metaMorta = !!lider && !vivas.includes(lider.auditId);
  if (!aviso && !metaMorta) return "nada";
  let r: { fechadas: string[]; pendentes: number; restantes: number };
  try {
    const x = (await d.encerrar({
      data: { manter: vivas.filter((v) => UUID_RE.test(v)).slice(0, 20) },
    })) as {
      fechadas?: unknown;
      pendentes?: unknown;
      restantes?: unknown;
    } | null;
    if (
      !Array.isArray(x?.fechadas) ||
      typeof x?.pendentes !== "number" ||
      typeof x?.restantes !== "number"
    )
      throw new Error("x");
    r = { fechadas: x.fechadas.map(String), pendentes: x.pendentes, restantes: x.restantes };
  } catch {
    // Sem resposta: nada é apagado nem dado como encerrado; a pessoa já vê a frase fixa nesta carga e a
    // próxima carga tenta de novo.
    d.avisar?.(MSG_ENTRAR_FALHA);
    return "pendente";
  }
  // Recuperação incompleta: nenhum gatilho é apagado (o servidor manteve a credencial); aviso já agora.
  if (r.pendentes > 0) {
    d.avisar?.(MSG_ENTRAR_FALHA);
    return "pendente";
  }
  if (metaMorta && readOperationalImpersonation()?.auditId === lider!.auditId)
    writeOperationalImpersonation(null);
  if (r.restantes === 0) limparAviso();
  const trocaFechada = r.fechadas.some((id) => id !== lider?.auditId);
  const trocaSemCredencial = aviso && !lider && r.fechadas.length === 0 && r.restantes === 0;
  if (trocaFechada || trocaSemCredencial) {
    d.avisar?.(MSG_ENTRAR_FALHA);
    return "troca";
  }
  return r.fechadas.length ? "entrada" : "nada";
}

export type DepsPlataforma = {
  supabase: { auth: Auth };
  start: ServerFn<
    { targetUserId: string },
    { auditId: string; tokenHash: string; target: { id: string; name: string; email: string } }
  >;
  finalize: ServerFn<{ auditId: string }, unknown>;
  restore: ServerFn<{ auditId: string }, { tokenHash: string }>;
  irPara: (url: string) => void;
};

/** Entrada da PLATAFORMA: fluxo anterior de `admin.usuarios.tsx`, sem mudança de lógica. */
export async function entrarComoPlataformaNaTela(
  target: { id: string },
  d: DepsPlataforma,
): Promise<Resultado> {
  const supabase = d.supabase;
  let saved = false;
  let switchedToTarget = false;
  let auditId: string | null = null;
  try {
    const { data: current } = await supabase.auth.getSession();
    if (!current.session) throw new Error("Sua sessão da plataforma expirou.");
    const result = await d.start({ data: { targetUserId: target.id } });
    auditId = result.auditId;
    writeOperationalImpersonation({
      auditId: result.auditId,
      actorUserId: current.session.user.id,
      actorEmail: current.session.user.email ?? "Plataforma",
      targetUserId: result.target.id,
      targetName: result.target.name,
      targetEmail: result.target.email,
      startedAt: new Date().toISOString(),
    });
    saved = true;
    const { error } = await supabase.auth.verifyOtp({
      token_hash: result.tokenHash,
      type: "magiclink",
    });
    if (error) throw error;
    switchedToTarget = true;
    await d.finalize({ data: { auditId: result.auditId } });
    d.irPara("/dashboard");
    return { ok: true };
  } catch (error: unknown) {
    let restored = false;
    if (saved && switchedToTarget && auditId) {
      // Finalization can fail after the target session is established. Use
      // the same server-side handoff to recover without browser credentials.
      try {
        const result = await d.restore({ data: { auditId } });
        const { error: restoreError } = await supabase.auth.verifyOtp({
          token_hash: result.tokenHash,
          type: "magiclink",
        });
        if (restoreError) throw restoreError;
        restored = true;
      } catch {
        // Keep the metadata when restoration fails so the target session can
        // retry the server-side handoff instead of silently continuing.
      }
    }
    if (!saved || !switchedToTarget || restored) {
      writeOperationalImpersonation(null);
    }
    return {
      ok: false,
      mensagem:
        mensagemEntradaBanco(error) ??
        errorMessage(error, "Não foi possível entrar como esse usuário."),
    };
  }
}

/** Texto da confirmação do líder (SPEC §7, maquete): o aviso é ao líder, nunca ao corretor. */
export const textoConfirmarLider = (nome: string | null | undefined) =>
  `Você vai usar o sistema como ${nome || "esta pessoa"} por até 30 minutos. O que você fizer fica registrado.`;

/** Alvo como a página conhece (linha da lista de usuários). */
export type AlvoPagina = {
  id: string;
  nome: string | null;
  email: string | null;
  ativo?: boolean | null;
};

/**
 * O DISPARO da página (`enterAsUser` de admin.usuarios.tsx): confirmação, estado "Entrando…", escolha do
 * caminho (plataforma = fluxo anterior; demais = líder) e o aviso de erro. Para o líder, a espera SEMPRE
 * termina e a falha mostra só a mensagem fixa, inclusive em exceção local.
 */
export async function dispararEntrarComo(
  target: AlvoPagina,
  p: {
    userId: string | null;
    isPlatformInOrg: boolean;
    confirmar: (texto: string) => boolean;
    setEnteringAs: (id: string | null) => void;
    erro: (mensagem: string) => void;
    plataforma: DepsPlataforma;
    lider: DepsLider;
  },
): Promise<void> {
  if (!p.userId || target.id === p.userId || target.ativo === false) return;
  if (p.isPlatformInOrg) {
    const confirmed = p.confirmar(
      `Entrar como ${target.nome || target.email}?\n\nVocê terá exatamente as permissões desse usuário. Criações, edições e exclusões afetarão dados reais e serão auditadas.`,
    );
    if (!confirmed) return;
    p.setEnteringAs(target.id);
    const r = await entrarComoPlataformaNaTela(target, p.plataforma);
    if (!r.ok) {
      p.erro(r.mensagem);
      p.setEnteringAs(null);
    }
    return;
  }
  let ok = false;
  try {
    const confirmed = p.confirmar(textoConfirmarLider(target.nome));
    if (!confirmed) return;
    p.setEnteringAs(target.id);
    ok = (await entrarComoLiderNaTela({ id: target.id, nome: target.nome }, p.lider)).ok;
  } catch {
    ok = false;
  }
  if (!ok) {
    p.erro(MSG_ENTRAR_FALHA);
    p.setEnteringAs(null);
  }
}

/** Para testes: chave dos metadados (a mesma do app). */
export const CHAVE_METADADOS = IMPERSONATION_STORAGE_KEY;
