/**
 * Guarda "dentro da conta de outro" (SPEC t_00bd5f3c, D6 + F3): toda server function que usa o
 * service_role para gestão de usuários, plataforma ou perfil chama `assertNotImpersonating(context)`
 * ANTES de qualquer leitura/escrita. Se o `session_id` do JWT de quem chama é a sessão de um
 * "entrar como" (qualquer status: ativa, encerrada ou vencida — o token em mãos continua valendo até
 * o `exp`), a chamada é recusada com uma saída simples ("volte para a sua conta").
 *
 * Falha fechada: erro ao ler a tabela de sessões = recusa. JWT sem `session_id` não pode ser uma sessão
 * de "entrar como" (o finalize exige o `session_id` para marcar a sessão), então segue.
 *
 * Arquivo sem `.server`: é importado estaticamente pelos *.functions.ts; o cliente service_role só é
 * carregado dentro da função (import dinâmico), nunca no pacote do navegador.
 * A cobertura (toda server function com supabaseAdmin chama esta guarda ou está numa lista de exceções
 * justificada) é conferida em `user-impersonation.route.test.ts`.
 */
import { REASONS } from "@/lib/user-management-policy";

export class ImpersonationBlockedError extends Error {}

type GuardContext = { claims?: Record<string, unknown> | null };

export function sessionIdOf(context: GuardContext): string | null {
  const sid = context.claims?.session_id;
  return typeof sid === "string" && sid ? sid : null;
}

export async function assertNotImpersonating(context: GuardContext): Promise<void> {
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
