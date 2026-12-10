import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CallerRpcClient, OrgAdminClient } from "@/lib/org-scope";
import { isAdminLevel, type ManagedRole } from "@/lib/user-management-policy";
import { avisoDoPrazo, isoValida, type LinhaPrazo } from "@/lib/contrato-aviso-prazo";

/**
 * F3 do contrato do corretor (spec t_3fcef02a §9; cartão t_64a1823a): avisos de vencimento do prazo final.
 *
 * Quem vê = quem tem a permissão de criar/editar o contrato (admin e super_admin da imobiliária atual e a
 * plataforma no contexto de uma imobiliária) — mesma regra de contrato_corretor_percentual_salvar (F1).
 * Gestor, team leader, staff, corretor e quem está sem login: recusados ANTES de chamar o banco.
 * A imobiliária vem só da sessão (current_org_id no banco); nada no corpo escolhe a imobiliária.
 *
 * Devolve só o necessário para o aviso: id da pessoa, percentual (60/70) e prazo final. Sem nome, e-mail
 * ou telefone. Resposta incompleta ou incoerente com a regra do banco = erro (nunca "nenhum aviso").
 * Nenhum envio externo (WhatsApp/e-mail): é só leitura.
 */
export type AvisosContratoResposta = { hoje: string; linhas: LinhaPrazo[] };

const ERRO_LEITURA = "Não foi possível conferir os prazos dos contratos. Tente de novo.";

async function papeisDeQuemChama(callerId: string, user: CallerRpcClient) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const scope = await import("@/lib/org-scope");
  const policy = await import("@/lib/user-management.server");
  const admin = supabaseAdmin as unknown as OrgAdminClient;
  const { orgId, inPlatformContext } = await scope.resolveCallerScope(user, admin, callerId);
  if (inPlatformContext) return ["super_admin", "admin"] as ManagedRole[];
  return (await policy.loadActor(admin, orgId, callerId)).roles;
}

type LinhaBanco = {
  user_id?: unknown;
  percentual?: unknown;
  prazo_final?: unknown;
  aviso_prazo?: unknown;
};

/** Confere cada campo usado; a regra local tem de bater com a do banco no mesmo dia. */
export function linhasDeAviso(data: unknown): AvisosContratoResposta {
  const r = data as { hoje?: unknown; corretores?: unknown } | null;
  if (!r || !isoValida(r.hoje) || !Array.isArray(r.corretores)) throw new Error(ERRO_LEITURA);
  const hoje = r.hoje;
  const linhas: LinhaPrazo[] = [];
  for (const bruto of r.corretores as LinhaBanco[]) {
    if (!bruto || typeof bruto.user_id !== "string" || !bruto.user_id)
      throw new Error(ERRO_LEITURA);
    const pct = bruto.percentual;
    if (pct !== null && pct !== 40 && pct !== 45 && pct !== 60 && pct !== 70)
      throw new Error(ERRO_LEITURA);
    const prazo = bruto.prazo_final;
    if (prazo !== null && !isoValida(prazo)) throw new Error(ERRO_LEITURA);
    const aviso = bruto.aviso_prazo;
    if (aviso !== null && aviso !== "aviso_60" && aviso !== "aviso_30" && aviso !== "vencido")
      throw new Error(ERRO_LEITURA);
    if (avisoDoPrazo(pct, prazo, hoje) !== aviso) throw new Error(ERRO_LEITURA);
    if ((pct === 60 || pct === 70) && typeof prazo === "string")
      linhas.push({ user_id: bruto.user_id, percentual: pct, prazo_final: prazo });
  }
  return { hoje, linhas };
}

export const listContractDeadlineAlerts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AvisosContratoResposta> => {
    const roles = await papeisDeQuemChama(context.userId, context.supabase);
    if (!isAdminLevel(roles)) throw new Error("Sem permissão para ver os avisos de contrato.");
    const { data, error } = await (
      context.supabase as {
        rpc: (name: string) => PromiseLike<{ data: unknown; error: unknown }>;
      }
    ).rpc("contratos_corretores_listar");
    if (error) throw new Error(ERRO_LEITURA);
    return linhasDeAviso(data);
  });
