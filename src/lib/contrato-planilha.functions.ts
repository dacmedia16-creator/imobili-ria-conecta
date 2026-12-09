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
type Resposta = { data: unknown; error: unknown };
/** Consulta montada até o filtro; recebe cursor, ordem pela chave única e limite a cada página. */
type Consulta = {
  eq: (col: string, v: unknown) => Consulta;
  gt: (col: string, v: unknown) => Consulta;
  in: (col: string, v: readonly unknown[]) => Consulta;
  order: (col: string, o?: { ascending?: boolean }) => Consulta;
  limit: (n: number) => PromiseLike<Resposta>;
};

/** Tamanho de página pedido; o servidor pode devolver menos (teto do PostgREST), e isso é tratado. */
export const PAGINA_PREVIA = 1000;
/** Lote de ids por pedido em `in(...)` (URL curta). */
export const LOTE_IDS_PREVIA = 100;

/**
 * Lê a tabela INTEIRA por CURSOR na chave única (`chave > última lida`), nunca por posição (offset):
 * uma linha que entra ou sai antes do corte não desloca a fronteira nem faz pular uma linha intacta
 * (revisão 2 do PR #577). Só termina com uma página VAZIA — página curta não é fim, porque o servidor
 * pode devolver menos que o pedido (teto do PostgREST). Falha fechada: erro em qualquer página,
 * resposta sem lista ou chave ausente/repetida/fora de ordem = erro, nunca contagem parcial.
 */
async function lerTudo(montar: () => Consulta, chave: string): Promise<Linha[]> {
  const todas: Linha[] = [];
  let cursor: string | null = null;
  for (let voltas = 0; voltas < 10_000; voltas++) {
    let q = montar();
    if (cursor !== null) q = q.gt(chave, cursor);
    const { data, error } = await q.order(chave, { ascending: true }).limit(PAGINA_PREVIA);
    if (error || !Array.isArray(data)) throw new Error(ERRO_LEITURA_PREVIA);
    if (data.length === 0) return todas;
    for (const l of data as Linha[]) {
      const k = l[chave];
      if (typeof k !== "string" || !k || (cursor !== null && !(k > cursor)))
        throw new Error(ERRO_LEITURA_PREVIA);
      cursor = k;
      todas.push(l);
    }
  }
  throw new Error(ERRO_LEITURA_PREVIA);
}

/** Lê por lotes de ids (cada lote também paginado por cursor e conferido). */
async function lerPorIds(
  ids: string[],
  montar: (lote: string[]) => Consulta,
  chave: string,
): Promise<Linha[]> {
  const saida: Linha[] = [];
  for (let i = 0; i < ids.length; i += LOTE_IDS_PREVIA) {
    const lote = ids.slice(i, i + LOTE_IDS_PREVIA);
    saida.push(...(await lerTudo(() => montar(lote), chave)));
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
      (admin.from(nome) as unknown as { select: (c: string) => Consulta }).select(cols);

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
        lerTudo(() => tabela("profiles", "id").eq("id", context.userId).eq("ativo", true), "id"),
        lerTudo(
          () =>
            tabela("user_roles", "id,role")
              .eq("organization_id", orgId)
              .eq("user_id", context.userId),
          "id",
        ),
      ]);
      if (perfil.length !== 1) throw new Error(SEM_PERMISSAO_PREVIA);
      if (!papeis.some((p) => p.role === "super_admin")) throw new Error(SEM_PERMISSAO_PREVIA);
    }

    // Lê o cadastro da unidade (vínculos, papéis, plataforma, contratos e perfis dos alvos).
    const lerCadastro = async () => {
      const [membros, papeis, plataforma, contratos] = await Promise.all([
        lerTudo(
          () =>
            tabela("organization_members", "user_id")
              .eq("organization_id", orgId)
              .eq("ativo", true),
          "user_id",
        ),
        lerTudo(
          () =>
            tabela("user_roles", "id,user_id,role")
              .eq("organization_id", orgId)
              .in("role", CONTRACT_ROLES),
          "id",
        ),
        lerTudo(() => tabela("platform_admins", "user_id"), "user_id"),
        lerTudo(
          () => tabela("corretor_contratos", "user_id,data_contrato").eq("organization_id", orgId),
          "user_id",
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
        "id",
      );
      return { membros, papeis, plataforma, contratos, perfis };
    };
    // Leitura COERENTE: o cadastro é lido duas vezes, inteiro, e as duas leituras têm de ser iguais.
    // Se alguém foi ativado/desativado, mudou de papel ou ganhou data no meio da leitura (em qualquer
    // tabela e em qualquer página), as leituras divergem e a resposta é erro com "Tentar de novo" —
    // nunca um resumo montado com metade antes e metade depois da mudança.
    const leitura = await lerCadastro();
    const conferencia = await lerCadastro();
    if (JSON.stringify(leitura) !== JSON.stringify(conferencia))
      throw new Error(ERRO_LEITURA_PREVIA);
    const { contratos, perfis } = leitura;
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
