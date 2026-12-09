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
