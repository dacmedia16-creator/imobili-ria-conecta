import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { CallerRpcClient, OrgAdminClient } from "@/lib/org-scope";
import { CONTRACT_ROLES } from "@/lib/user-management-policy";
import { cruzarPlanilha, type PessoaAdm, type Previa } from "@/lib/contrato-planilha";

/**
 * Contrato do corretor v2 — F4 (spec t_3fcef02a §6/§7): PRÉVIA da importação da data de início.
 * SOMENTE LEITURA: só GET nas tabelas (service_role, filtrado pela imobiliária atual) e nenhuma RPC de
 * escrita. Quem pode: Administrador principal (super_admin) da imobiliária atual, ou a plataforma em
 * "Entrar como" (papel virtual de super_admin). A gravação é a F5, depois do "sim" de Denis.
 * A resposta traz só contagens e números de linha da planilha — nunca nome/CRECI/telefone do ADM MAX.
 */

export const SEM_PERMISSAO_PREVIA = "Só o Administrador principal pode ver a prévia da planilha.";
export const ERRO_LEITURA_PREVIA = "Não foi possível ler o cadastro agora. Tente de novo.";

const linhaSchema = z.object({
  linha: z.number().int().min(1).max(1_048_576),
  nome: z.string().trim().min(1).max(200),
  creci: z
    .string()
    .regex(/^\d{1,20}$/)
    .nullable(),
  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});
const entradaSchema = z.object({ linhas: z.array(linhaSchema).min(1).max(2000) });
export type EntradaPrevia = z.infer<typeof entradaSchema>;

type Linha = Record<string, unknown>;
/** Toda leitura é conferida: erro ou resposta sem lista = erro (nunca vira "ninguém no cadastro"). */
async function ler(consulta: PromiseLike<{ data: unknown; error: unknown }>): Promise<Linha[]> {
  const { data, error } = await consulta;
  if (error || !Array.isArray(data)) throw new Error(ERRO_LEITURA_PREVIA);
  return data as Linha[];
}

export const previaPlanilhaContratos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => entradaSchema.parse(input))
  .handler(async ({ data, context }): Promise<Previa> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const scope = await import("@/lib/org-scope");
    const admin = supabaseAdmin as unknown as OrgAdminClient;
    const user = context.supabase as CallerRpcClient;
    const { orgId, inPlatformContext } = await scope.resolveCallerScope(
      user,
      admin,
      context.userId,
    );
    if (!inPlatformContext) {
      const papeis = await ler(
        admin
          .from("user_roles")
          .select("role")
          .eq("organization_id", orgId)
          .eq("user_id", context.userId),
      );
      if (!papeis.some((p) => p.role === "super_admin")) throw new Error(SEM_PERMISSAO_PREVIA);
    }

    const [membros, papeis, plataforma, contratos] = await Promise.all([
      ler(
        admin
          .from("organization_members")
          .select("user_id")
          .eq("organization_id", orgId)
          .eq("ativo", true),
      ),
      ler(
        admin
          .from("user_roles")
          .select("user_id,role")
          .eq("organization_id", orgId)
          .in("role", CONTRACT_ROLES),
      ),
      ler(admin.from("platform_admins").select("user_id")),
      ler(
        admin
          .from("corretor_contratos")
          .select("user_id,data_contrato")
          .eq("organization_id", orgId),
      ),
    ]);
    const ativos = new Set(membros.map((m) => String(m.user_id)));
    const fora = new Set(plataforma.map((p) => String(p.user_id)));
    const alvo = [...new Set(papeis.map((p) => String(p.user_id)))].filter(
      (u) => ativos.has(u) && !fora.has(u),
    );
    const perfis = alvo.length
      ? await ler(
          admin.from("profiles").select("id,nome,creci,ativo").in("id", alvo).eq("ativo", true),
        )
      : [];
    const dataPor = new Map(contratos.map((c) => [String(c.user_id), c.data_contrato]));
    const pessoas: PessoaAdm[] = perfis.map((p) => ({
      id: String(p.id),
      nome: typeof p.nome === "string" ? p.nome : "",
      creci: typeof p.creci === "string" ? p.creci : null,
      data_contrato:
        typeof dataPor.get(String(p.id)) === "string" ? String(dataPor.get(String(p.id))) : null,
    }));
    return cruzarPlanilha(data.linhas, pessoas);
  });
