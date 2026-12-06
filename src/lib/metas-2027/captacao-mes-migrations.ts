/**
 * Só para testes (PR3a, SPEC t_9394be96): lê a ÚLTIMA definição de uma função nas migrations (a que vale no banco
 * depois do `db push`). Não é importado pelo site.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "supabase/migrations");

/** Corpo da última `CREATE OR REPLACE FUNCTION public.<nome>(` nas migrations, até o `$function$`/`$$` de fecho. */
export function ultimaDefinicao(nome: string): { arquivo: string; corpo: string } {
  const re = new RegExp(`CREATE OR REPLACE FUNCTION public\\.${nome}\\(`, "i");
  let achado: { arquivo: string; corpo: string } | null = null;
  for (const arquivo of readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const txt = readFileSync(join(DIR, arquivo), "utf8");
    const i = txt.search(re);
    if (i < 0) continue;
    const resto = txt.slice(i);
    const fim = resto.search(/\n\$(function)?\$/);
    achado = { arquivo, corpo: fim > 0 ? resto.slice(0, fim) : resto };
  }
  if (!achado) throw new Error(`função ${nome} não encontrada`);
  return achado;
}

/**
 * Ordem do coalesce de exclusive_aprovada_em na última migration: "assinatura" quando signed_on vem primeiro
 * (regra do PR3a), "aprovacao" quando o evento 'aprovar' vem primeiro (regra antiga).
 */
export function ordemDataDaCaptacao(): "assinatura" | "aprovacao" {
  const { corpo } = ultimaDefinicao("exclusive_aprovada_em");
  const sql = corpo.replace(/--[^\n]*/g, "");
  const iSigned = sql.search(/SELECT\s+c\.signed_on\s+FROM\s+public\.exclusive_captures/i);
  const iAprovar = sql.search(/h\.action\s*=\s*'aprovar'/i);
  if (iSigned < 0 || iAprovar < 0)
    throw new Error("exclusive_aprovada_em sem signed_on ou sem 'aprovar'");
  return iSigned < iAprovar ? "assinatura" : "aprovacao";
}
