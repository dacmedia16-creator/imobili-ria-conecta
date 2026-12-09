/**
 * "Entrar como" — fluxo de TELA (F3c, SPEC t_00bd5f3c + adendo #3344). Usado por `admin.usuarios.tsx`.
 *
 * Líder (gestor/TL, chave ENTRAR_COMO_LIDERES no servidor):
 *   1. chama `iniciarEntradaLider` (F3). O servidor reserva, consome o link NO SERVIDOR, faz o bind no banco
 *      (F2b) e SÓ ENTÃO devolve access/refresh + grava a prova de retorno no cookie `__Host-` HttpOnly;
 *   2. a tela confere se a resposta é a de uma entrada vinculada (auditId, os dois tokens, alvo pedido e o
 *      `sub` do token = alvo). Qualquer outra resposta: nada de `setSession`, nada guardado;
 *   3. guarda SÓ metadados (auditId, ids, nome exibido, início, modo) — nunca token, e-mail ou prova;
 *   4. `supabase.auth.setSession(...)` com os tokens recebidos. Nada de `verifyOtp` nem `finalize` no
 *      navegador para entrar: auditoria e prazo são do banco.
 *   Falha em qualquer passo: mensagem fixa e, se a entrada chegou a ser vinculada, ela é fechada pela
 *   credencial de retorno (cookie), nunca por `finalize` nem por pending sem sid.
 *
 * Volta do líder (`voltarDaEntradaLiderNaTela`): só pela credencial de retorno (`voltarDaEntradaLider`, sem
 * depender do JWT do alvo, que pode já não valer). O servidor devolve um link de uso único da conta do
 * PRÓPRIO líder, consumido aqui (é a conta dele, não a do corretor).
 *
 * Plataforma (`entrarComoPlataformaNaTela`): o fluxo anterior, movido sem mudança de lógica
 * (start → metadados → verifyOtp → finalize → /dashboard; recuperação por restore).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { errorMessage } from "@/lib/errors";
import { writeOperationalImpersonation } from "@/lib/user-impersonation";
import { MSG_LIDER } from "@/lib/user-impersonation.functions";

type Auth = Pick<SupabaseClient["auth"], "getSession" | "setSession" | "verifyOtp">;
type ServerFn<I, O> = (a: { data: I }) => Promise<O>;
export type Resultado = { ok: true } | { ok: false; mensagem: string };

/** Mensagem padrão de falha da entrada (SPEC §7). */
export const MSG_ENTRAR_FALHA = MSG_LIDER.falha;

/** Mensagens fixas do servidor que podem aparecer na tela; qualquer outro texto vira a padrão. */
const MENSAGENS_LIDER = new Set<string>([
  MSG_LIDER.negado,
  MSG_LIDER.desligado,
  MSG_LIDER.emSessao,
  MSG_LIDER.siMesmo,
  MSG_LIDER.unidade,
  MSG_LIDER.ocupado,
  MSG_LIDER.falha,
]);
function mensagemFixa(e: unknown): string {
  const m = e instanceof Error ? e.message : null;
  return m && MENSAGENS_LIDER.has(m) ? m : MSG_ENTRAR_FALHA;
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
  return x as RespostaVinculada;
}

export type DepsLider = {
  supabase: { auth: Auth };
  iniciar: ServerFn<{ targetUserId: string }, unknown>;
  voltar: ServerFn<{ auditId: string }, unknown>;
  irPara: (url: string) => void;
};

/** Entrada do LÍDER. Devolve a mensagem fixa em caso de falha (a tela só mostra). */
export async function entrarComoLiderNaTela(
  alvo: { id: string; nome: string | null },
  d: DepsLider,
): Promise<Resultado> {
  const { data: atual } = await d.supabase.auth.getSession();
  const ator = atual.session?.user.id;
  if (!ator) return { ok: false, mensagem: MSG_ENTRAR_FALHA };

  let r: unknown;
  try {
    r = await d.iniciar({ data: { targetUserId: alvo.id } });
  } catch (e) {
    return { ok: false, mensagem: mensagemFixa(e) };
  }
  const v = respostaVinculada(r, alvo.id);
  if (!v) {
    // Resposta incompleta: nenhum token entra no navegador. Se veio um auditId, fecha a entrada pela
    // credencial de retorno (o cookie é da própria entrada).
    const auditId = (r as { auditId?: unknown } | null)?.auditId;
    if (typeof auditId === "string" && UUID_RE.test(auditId))
      await fecharSemTrocar(auditId, ator, d);
    return { ok: false, mensagem: MSG_ENTRAR_FALHA };
  }

  const { data, error } = await d.supabase.auth
    .setSession({
      access_token: v.session.access_token,
      refresh_token: v.session.refresh_token,
    })
    .catch(() => ({ data: { session: null }, error: true }));
  if (error || data.session?.user.id !== alvo.id) {
    await fecharSemTrocar(v.auditId, ator, d);
    return { ok: false, mensagem: MSG_ENTRAR_FALHA };
  }
  // Só metadados, e só depois do sucesso: ids, nome exibido, início e o modo (a volta do líder é pela
  // credencial de retorno). Nunca token, e-mail ou a prova de retorno (que fica no cookie HttpOnly).
  writeOperationalImpersonation({
    auditId: v.auditId,
    actorUserId: ator,
    actorEmail: "",
    targetUserId: v.target.id,
    targetName: v.target.name ?? alvo.nome ?? "",
    targetEmail: "",
    startedAt: new Date().toISOString(),
    modo: "lider",
  });
  d.irPara("/dashboard");
  return { ok: true };
}

/** Fecha a entrada pela credencial de retorno; se o navegador já não estiver na conta do líder, volta. */
async function fecharSemTrocar(auditId: string, ator: string, d: DepsLider) {
  await voltarDaEntradaLiderNaTela({ auditId, actorUserId: ator }, d).catch(() => undefined);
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
    const { data: atual } = await d.supabase.auth.getSession();
    if (atual.session?.user.id !== entrada.actorUserId) {
      const { data, error } = await d.supabase.auth.verifyOtp({
        token_hash: r.tokenHash,
        type: "magiclink",
      });
      if (error || data.session?.user.id !== entrada.actorUserId) throw new Error("x");
    }
    writeOperationalImpersonation(null);
    return { ok: true };
  } catch {
    return { ok: false, mensagem: MSG_LIDER.voltar };
  }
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
      mensagem: errorMessage(error, "Não foi possível entrar como esse usuário."),
    };
  }
}
