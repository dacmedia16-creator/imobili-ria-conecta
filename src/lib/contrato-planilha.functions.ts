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
type Resposta = { data: unknown; error: unknown; count?: number | null };
/** Consulta montada até o filtro; recebe ordem estável, total exato e intervalo a cada página. */
type Consulta = {
  eq: (col: string, v: unknown) => Consulta;
  in: (col: string, v: readonly unknown[]) => Consulta;
  order: (col: string, o?: { ascending?: boolean }) => Consulta;
  range: (de: number, ate: number) => PromiseLike<Resposta>;
};

/** Tamanho de página pedido; o servidor pode devolver menos (teto do PostgREST), e isso é tratado. */
export const PAGINA_PREVIA = 1000;
/** Lote de ids por pedido em `in(...)` (URL curta). */
export const LOTE_IDS_PREVIA = 100;

/**
 * Lê a tabela INTEIRA, em páginas ordenadas, conferindo o total exato do servidor.
 * Qualquer erro, página sem lista, página vazia antes do total ou total que muda no meio = erro
 * (falha fechada: nunca publica contagem com parte do cadastro).
 */
async function lerTudo(montar: () => Consulta, ordem: string[]): Promise<Linha[]> {
  const todas: Linha[] = [];
  let total: number | null = null;
  for (let voltas = 0; voltas < 10_000; voltas++) {
    let q = montar();
    for (const c of ordem) q = q.order(c, { ascending: true });
    const { data, error, count } = await q.range(todas.length, todas.length + PAGINA_PREVIA - 1);
    if (error || !Array.isArray(data) || typeof count !== "number" || count < 0)
      throw new Error(ERRO_LEITURA_PREVIA);
    if (total === null) total = count;
    else if (count !== total) throw new Error(ERRO_LEITURA_PREVIA);
    todas.push(...(data as Linha[]));
    if (todas.length === total) return todas;
    if (data.length === 0 || todas.length > total) throw new Error(ERRO_LEITURA_PREVIA);
  }
  throw new Error(ERRO_LEITURA_PREVIA);
}

/** Lê por lotes de ids (cada lote também paginado e conferido). */
async function lerPorIds(
  ids: string[],
  montar: (lote: string[]) => Consulta,
  ordem: string[],
): Promise<Linha[]> {
  const saida: Linha[] = [];
  for (let i = 0; i < ids.length; i += LOTE_IDS_PREVIA) {
    const lote = ids.slice(i, i + LOTE_IDS_PREVIA);
    saida.push(...(await lerTudo(() => montar(lote), ordem)));
  }
  return saida;
}

type Rpc = (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;

export const previaPlanilhaContratos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => entradaSchema.parse(input))
  .handler(async ({ data, context }): Promise<Previa> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const scope = await import("@/lib/org-scope");
    const admin = supabaseAdmin as unknown as OrgAdminClient;
    const user = context.supabase as CallerRpcClient;
    const tabela = (nome: string, cols: string): Consulta =>
      (admin.from(nome) as unknown as { select: (c: string, o: object) => Consulta }).select(cols, {
        count: "exact",
      });

    // Guarda canônica (a mesma do banco): a unidade vem de current_org_id() com o JWT de quem chama,
    // que já exige perfil ATIVO, vínculo ativo em organização ativa, unidade da sessão em multiunidade
    // e o contexto "Entrar como" da plataforma. Sem unidade = nega, antes de ler o cadastro.
    const ctxOrg = await scope.currentContextOrg(user);
    const { data: canon, error: erroCanon } = await ((user as { rpc: Rpc }).rpc as Rpc).call(
      user,
      "current_org_id",
    );
    if (erroCanon) throw new Error(ERRO_LEITURA_PREVIA);
    if (typeof canon !== "string" || !canon) throw new Error(SEM_PERMISSAO_PREVIA);
    let orgId: string;
    if (ctxOrg) {
      // Plataforma em "Entrar como" (papel virtual de super_admin): o banco tem de concordar.
      if (canon !== ctxOrg) throw new Error(SEM_PERMISSAO_PREVIA);
      orgId = ctxOrg;
    } else {
      let ativa: string;
      try {
        ativa = await scope.resolveActiveOrg(admin, context.userId, user);
      } catch {
        throw new Error(SEM_PERMISSAO_PREVIA);
      }
      if (ativa !== canon) throw new Error(SEM_PERMISSAO_PREVIA);
      orgId = ativa;
      const [perfil, papeis] = await Promise.all([
        lerTudo(() => tabela("profiles", "id").eq("id", context.userId).eq("ativo", true), ["id"]),
        lerTudo(
          () =>
            tabela("user_roles", "role").eq("organization_id", orgId).eq("user_id", context.userId),
          ["role"],
        ),
      ]);
      if (perfil.length !== 1) throw new Error(SEM_PERMISSAO_PREVIA);
      if (!papeis.some((p) => p.role === "super_admin")) throw new Error(SEM_PERMISSAO_PREVIA);
    }

    const [membros, papeis, plataforma, contratos] = await Promise.all([
      lerTudo(
        () =>
          tabela("organization_members", "user_id").eq("organization_id", orgId).eq("ativo", true),
        ["user_id"],
      ),
      lerTudo(
        () =>
          tabela("user_roles", "user_id,role")
            .eq("organization_id", orgId)
            .in("role", CONTRACT_ROLES),
        ["user_id", "role"],
      ),
      lerTudo(() => tabela("platform_admins", "user_id"), ["user_id"]),
      lerTudo(
        () => tabela("corretor_contratos", "user_id,data_contrato").eq("organization_id", orgId),
        ["user_id"],
      ),
    ]);
    const ativos = new Set(membros.map((m) => String(m.user_id)));
    const fora = new Set(plataforma.map((p) => String(p.user_id)));
    const alvo = [...new Set(papeis.map((p) => String(p.user_id)))]
      .filter((u) => ativos.has(u) && !fora.has(u))
      .sort();
    const perfis = await lerPorIds(
      alvo,
      (lote) => tabela("profiles", "id,nome,creci,ativo").in("id", lote).eq("ativo", true),
      ["id"],
    );
    const dataPor = new Map<string, unknown>();
    for (const c of contratos) {
      const u = String(c.user_id);
      // Duas linhas para a mesma pessoa não deveriam existir (chave única); se vier, falha fechada.
      if (dataPor.has(u)) throw new Error(ERRO_LEITURA_PREVIA);
      dataPor.set(u, c.data_contrato);
    }
    const pessoas: PessoaAdm[] = perfis.map((p) => ({
      id: String(p.id),
      nome: typeof p.nome === "string" ? p.nome : "",
      creci: typeof p.creci === "string" ? p.creci : null,
      data_contrato:
        typeof dataPor.get(String(p.id)) === "string" ? String(dataPor.get(String(p.id))) : null,
    }));
    return cruzarPlanilha(data.linhas, pessoas);
  });
