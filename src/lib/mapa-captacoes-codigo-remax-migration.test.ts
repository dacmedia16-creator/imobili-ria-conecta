import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_5b3078d4: mapa_captacoes_v2 ganha codigo_remax sem mudar o resto (nem policy).
const V = "20270110120000_mapa_captacoes_codigo_remax";
const ler = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const migration = ler(`supabase/migrations/${V}.sql`);
const rollback = ler(`docs/sql/rollback/${V}.rollback.sql`);
const anterior = ler("supabase/migrations/20261008190000_captacao_virou_venda.sql");

const funcao = (sql: string) => {
  const i = sql.indexOf("CREATE FUNCTION public.mapa_captacoes_v2()");
  return sql.slice(i, sql.indexOf("END $function$;", i) + "END $function$;".length);
};

describe("migration do código RE/MAX no mapa", () => {
  it("só acrescenta a coluna codigo_remax ao retorno", () => {
    const nova = funcao(migration);
    expect(nova).toContain("  pode_virar_venda boolean,\n  codigo_remax text\n )");
    expect(nova).toContain("upper(left(d.id::text, 8))");
    expect(nova).toContain(
      "LEFT JOIN public.mapa_captacoes_codigos_remax(_org) anu ON anu.capture_id = d.id",
    );
  });

  it("código vem do vínculo ativo ou aguardando o gestor (Denis 29/11)", () => {
    expect(migration).toContain("l.status IN ('ativo', 'aguardando_gestor')");
    expect(migration).toContain("WHERE l.organization_id = _org");
  });

  it("auxiliar fechado para corretor/anon; nenhuma policy muda", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) FROM PUBLIC, anon, authenticated;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.mapa_captacoes_codigos_remax(uuid) TO service_role, mt_1b_definer;",
    );
    expect(migration).not.toMatch(/(CREATE|ALTER|DROP)\s+POLICY|ROW LEVEL SECURITY/i);
    expect(migration).toContain(
      "ALTER FUNCTION public.mapa_captacoes_v2() OWNER TO mt_1b_definer;",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.mapa_captacoes_v2() TO authenticated, service_role;",
    );
  });

  it("rollback devolve exatamente a função da 20261008190000 e remove o auxiliar", () => {
    expect(funcao(rollback)).toBe(funcao(anterior));
    expect(rollback).toContain("FUNCTION IF EXISTS public.mapa_captacoes_codigos_remax(uuid);");
  });
});
