// Filtro "Equipe" da tela Vendas passava do limite de 8 s (57014) — t_c0541034 (diagnóstico t_c53d36a1).
// Causa: `exists (select 1 from unnest(_corretor_ids) c where public.is_sale_corretor(c, s.id))` faz 1 chamada
// SECURITY DEFINER por venda × pessoa da equipe. A correção troca SÓ esse trecho, nas duas RPCs da lista,
// pela mesma regra de public.sale_corretores escrita em linha.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const V = "20270122120000_vendas_filtro_equipe_rapido";
const MIG = resolve(process.cwd(), `supabase/migrations/${V}.sql`);
const RB = resolve(process.cwd(), `docs/sql/rollback/${V}.rollback.sql`);
const FNS = ["list_vendas_comerciais_paginadas", "list_vendas_comerciais_paginadas_fila"] as const;

const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const semComentario = (s: string) => s.replace(/--.*$/gm, "");
const norm = (s: string) => semComentario(s).replace(/\s+/g, " ").trim().toLowerCase();

/** Corpo de `CREATE OR REPLACE FUNCTION public.<fn>(` até o `$function$;` que fecha. */
function corpo(sql: string, fn: string): string {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  if (ini < 0) return "";
  const fim = sql.indexOf("$function$;", sql.indexOf("$function$", ini) + 10);
  return sql.slice(ini, fim + "$function$;".length);
}

/** Trecho do filtro por pessoas: de `(_corretor_ids is null` até a linha antes de `_midia is null`. */
function filtro(c: string): string {
  const n = norm(c);
  const ini = n.indexOf("(_corretor_ids is null");
  const fim = n.indexOf("(_midia is null");
  return ini < 0 || fim < 0 ? "" : n.slice(ini, fim);
}

describe("Vendas — filtro Equipe sem 1 chamada por venda × pessoa (migration)", () => {
  const mig = ler(MIG);
  const rb = ler(RB);

  it("a migration redefine as duas RPCs da lista", () => {
    for (const fn of FNS) expect(corpo(mig, fn), fn).not.toBe("");
  });

  it("o filtro por pessoas não chama mais is_sale_corretor por pessoa (causa do timeout)", () => {
    for (const fn of FNS) {
      const f = filtro(corpo(mig, fn));
      expect(f, fn).not.toBe("");
      expect(f, fn).not.toContain("is_sale_corretor");
      expect(f, fn).not.toContain("unnest(_corretor_ids)");
    }
  });

  it("não chama public.sale_corretores, que não tem EXECUTE para authenticated (daria 42501 na RPC invoker)", () => {
    for (const fn of FNS) expect(norm(corpo(mig, fn)), fn).not.toMatch(/public\.sale_corretores\(/);
  });

  it("usa a mesma regra de participantes de sale_corretores: captador, vendedor, extras corretor_* e corretor_id só sem nenhum", () => {
    for (const fn of FNS) {
      const f = filtro(corpo(mig, fn));
      expect(f).toContain("s.corretor_captador_id = any(_corretor_ids)");
      expect(f).toContain("s.corretor_vendedor_id = any(_corretor_ids)");
      expect(f).toContain("e.papel in ('corretor_captador', 'corretor_vendedor')");
      expect(f).toContain("e.user_id = any(_corretor_ids)");
      expect(f).toContain(
        "s.corretor_id = any(_corretor_ids) and s.corretor_captador_id is null and s.corretor_vendedor_id is null and not exists",
      );
      expect(f).toContain("e.user_id is not null");
    }
  });

  it("nenhuma outra linha muda: fora do filtro, o corpo novo é igual ao corpo de produção do rollback", () => {
    for (const fn of FNS) {
      const novo = norm(corpo(mig, fn));
      const antigo = norm(corpo(rb, fn));
      expect(antigo, fn).not.toBe("");
      const fNovo = filtro(corpo(mig, fn));
      const fAntigo = filtro(corpo(rb, fn));
      expect(novo.replace(fNovo, "<FILTRO>"), fn).toBe(antigo.replace(fAntigo, "<FILTRO>"));
    }
  });

  it("não mexe em permissão, dono, assinatura nem dados", () => {
    const s = norm(mig);
    expect(s).not.toMatch(
      /\b(grant|revoke|alter function|alter table|drop|insert|update|delete|security definer)\b/,
    );
    expect(s.match(/create or replace function/g)?.length).toBe(2);
  });

  it("rollback volta exatamente o trecho antigo nas duas RPCs, só com CREATE OR REPLACE", () => {
    for (const fn of FNS) {
      expect(filtro(corpo(rb, fn)), fn).toContain(
        "exists ( select 1 from unnest(_corretor_ids) c where public.is_sale_corretor(c, s.id) )",
      );
    }
    const s = norm(rb);
    expect(s.match(/create or replace function/g)?.length).toBe(2);
    expect(s).not.toMatch(/\b(grant|revoke|drop|insert|update|delete)\b/);
  });
});
