/**
 * Guarda "dentro da conta de outro" (SPEC t_00bd5f3c, D6 + F3 + adendo #3344). Só as server functions
 * PRIVILEGIADAS que usam service_role chamam `assertNotImpersonating(context)` ANTES de ler ou gravar:
 * gestão de usuários, papéis e convites, plataforma e dados sensíveis do perfil/marca. O uso normal da
 * conta (banners, avisos de venda, locação, leads etc.) NÃO é barrado e continua auditado pelos gatilhos
 * da F2.
 *
 * Com a chave ENTRAR_COMO_LIDERES desligada, a guarda não faz nada (comportamento igual ao anterior).
 * Ligada: se o `session_id` do JWT é a sessão de um "entrar como" (qualquer status; o token em mãos vale
 * até o `exp`), recusa com uma saída simples ("volte para a sua conta"). Erro ao ler = recusa (falha
 * fechada). JWT sem `session_id` não pode ser sessão de "entrar como" (o vínculo exige o sid), então segue.
 *
 * Arquivo sem `.server`: importado estaticamente pelos *.functions.ts; o cliente service_role só é
 * carregado dentro da função (import dinâmico), nunca no pacote do navegador.
 * A cobertura é conferida POR FUNÇÃO, com lista fechada e cada exceção justificada, em
 * `user-impersonation.route.test.ts`.
 */
import { REASONS, entrarComoLideresLigado } from "@/lib/user-management-policy";

export class ImpersonationBlockedError extends Error {}

type GuardContext = { claims?: Record<string, unknown> | null };

export function sessionIdOf(context: GuardContext): string | null {
  const sid = context.claims?.session_id;
  return typeof sid === "string" && sid ? sid : null;
}

export async function assertNotImpersonating(context: GuardContext): Promise<void> {
  if (!entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES)) return;
  const sid = sessionIdOf(context);
  if (!sid) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
  const { data, error } = await admin
    .from("operational_impersonation_sessions")
    .select("id")
    .eq("auth_session_id", sid)
    .limit(1);
  if (error) throw new ImpersonationBlockedError(REASONS.impersonatingBlocked);
  if ((data ?? []).length > 0) throw new ImpersonationBlockedError(REASONS.impersonatingBlocked);
}

/** Folga antes do fim do prazo: cobre os passos de uma operação (listar, remover, gravar) sem atravessar
 *  a virada de 30 min no meio dela. */
export const FOLGA_PRAZO_MS = 60_000;
export const MSG_SESSAO_ENCERRADA =
  "Este acesso já foi encerrado ou está no fim do prazo. Volte para a sua conta.";

const comoOutro = new WeakMap<object, boolean>();
/** `true` só depois de `assertSessaoPodeAgir(context)` ter visto uma sessão de "entrar como" vigente. */
export function comoOutroNestaChamada(context: GuardContext): boolean {
  return comoOutro.get(context) === true;
}

/**
 * Uso NORMAL da conta (o líder pode agir, D7) com efeito do servidor (service_role, Storage, envio externo):
 * chamada ANTES do primeiro efeito. Sessão comum (sem vínculo de "entrar como") passa sem mudança. Sessão de
 * "entrar como" só passa se estiver `active` e, quando tem prazo, com mais de FOLGA_PRAZO_MS até vencer —
 * encerrada, vencida ou pendente é recusada antes de remover arquivo, enviar mensagem ou gravar com
 * service_role (a escrita com JWT seria recusada pelo banco depois, mas o efeito anterior não voltaria).
 * Chave desligada: não faz nada (comportamento anterior). Erro de leitura = recusa (falha fechada).
 * Além de recusar, registra no próprio `context` da chamada se ela vem de uma sessão de "entrar como"
 * vigente (`comoOutroNestaChamada`), para o chamador escolher uma ordem em que a escrita com JWT — que o
 * banco revalida na hora — venha antes de qualquer efeito privilegiado. Sem consulta extra.
 */
export async function assertSessaoPodeAgir(context: GuardContext): Promise<void> {
  if (!entrarComoLideresLigado(process.env.ENTRAR_COMO_LIDERES)) return;
  const sid = sessionIdOf(context);
  if (!sid) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
  const { data, error } = await admin
    .from("operational_impersonation_sessions")
    .select("status, expires_at")
    .eq("auth_session_id", sid)
    .limit(2);
  if (error) throw new ImpersonationBlockedError(MSG_SESSAO_ENCERRADA);
  const linhas = (data ?? []) as { status: string; expires_at: string | null }[];
  if (linhas.length === 0) return;
  const vigente =
    linhas.length === 1 &&
    linhas[0].status === "active" &&
    (linhas[0].expires_at === null ||
      Date.parse(linhas[0].expires_at) - Date.now() > FOLGA_PRAZO_MS);
  if (!vigente) throw new ImpersonationBlockedError(MSG_SESSAO_ENCERRADA);
  comoOutro.set(context, true);
}
