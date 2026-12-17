import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_ada20b60 (17/12/2026): o "Enviar" da Reativação estourava o limite de 8 s do banco (57014) e nada era gravado.
// Falha antes (a migration não existe) e passa depois. A prova no banco (fichas idênticas antes/depois, enviar(50)
// com a coorte real de 300 em ~2,4 s sob o papel authenticated com limite de 8 s, tudo em transação desfeita) está
// no comentário de entrega do cartão.
const nome = "20270514120000_reativo_enviar_rapido";
const ler = (u: URL) => (existsSync(u) ? readFileSync(u, "utf8") : "");
const mig = ler(new URL(`../../supabase/migrations/${nome}.sql`, import.meta.url)).replace(/^\s*--.*$/gm, "");
const rb = ler(new URL(`../../docs/sql/rollback/${nome}.rollback.sql`, import.meta.url));

function corpo(sql: string, cab: string): string {
  const i = sql.indexOf(cab);
  if (i < 0) return "";
  const f = sql.indexOf("\n$$;", i);
  return f < 0 ? "" : sql.slice(i, f);
}

describe("Reativação: Enviar rápido (t_ada20b60)", () => {
  it("existe migration e rollback, sem mexer em statement_timeout nem em dados de clientes", () => {
    expect(mig).not.toBe("");
    expect(rb).not.toBe("");
    expect(mig).not.toMatch(/statement_timeout/i);
    expect(mig).not.toMatch(/\b(DELETE FROM|TRUNCATE|DROP TABLE|UPDATE public\.leads)\b/i);
  });

  it("enviar() lê fichas uma única vez no caminho normal e não usa mais previa() nem preparar_canal_modelo()", () => {
    const env = corpo(mig, "CREATE OR REPLACE FUNCTION reativo_lote.enviar(");
    expect(env).not.toBe("");
    expect(env).not.toContain("reativo_lote.previa(o,ids)");
    expect(env).not.toContain("preparar_canal_modelo(");
    expect(env).toContain("reativo_lote.previa_leve(o,ids)");
    // 2 leituras no total: a normal e a releitura rara (só quando um modelo novo foi aprovado agora)
    expect(env.split("FROM reativo_lote.fichas(o,t)").length - 1).toBe(2);
    expect(env).toContain("IF nmod>0 THEN");
  });

  it("previa_leve só lê as fichas dos ids escolhidos e fica fechada para o navegador", () => {
    const pl = corpo(mig, "CREATE OR REPLACE FUNCTION reativo_lote.previa_leve(");
    expect(pl).toContain("reativo_lote.fichas(o,t,ids)");
    expect(mig).toContain("REVOKE ALL ON FUNCTION reativo_lote.previa_leve(uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;");
  });

  it("fone() deixa de chamar lead_ia_contatos e de fixar search_path (o Postgres embute a conta)", () => {
    const f = corpo(mig, "CREATE OR REPLACE FUNCTION reativo_lote.fone(").split("$function$")[1] ?? "";
    expect(f).toContain("regexp_replace(");
    expect(f).not.toContain("lead_ia_contatos");
    expect(mig).toContain("IMMUTABLE AS $function$");
  });

  it("elegível: dois EXISTS e índice GIN de contatos; migration idempotente e travada pelo md5 de produção", () => {
    expect(mig).toContain("CREATE INDEX IF NOT EXISTS leads_contatos_gin ON public.leads USING gin (public.lead_ia_contatos(telefone, email))");
    expect(mig).toContain("md5(original)<>'ee5ae7856d9db5052278580643684226'");
    expect(mig).toContain("IF position(b IN original)>0 THEN RETURN; END IF;");
  });

  it("rollback devolve fone, elegível e enviar e remove previa_leve e o índice", () => {
    expect(rb).toContain("CREATE OR REPLACE FUNCTION reativo_lote.fone(");
    expect(rb).toContain("lead_ia_contatos(t,NULL)");
    expect(rb).toContain("CREATE OR REPLACE FUNCTION reativo_lote.enviar(");
    expect(rb).toContain("reativo_lote.previa(o,ids)");
    expect(rb).toContain("DROP FUNCTION IF EXISTS reativo_lote.previa_leve(uuid,uuid[]);");
    expect(rb).toContain("DROP INDEX IF EXISTS public.leads_contatos_gin;");
  });
});
