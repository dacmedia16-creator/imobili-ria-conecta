// Lentidão da Visão Executiva (Resumo) e do Feedback ao proprietário — t_b1b6f187 (varredura t_dc81342e).
// 1) resumo_desempenho_periodo: lateral `(select calcular_distribuicao_venda(s.id) as valor) d` era achatado pelo
//    Postgres e a função pesada rodava 1 vez por uso de d.valor (7x por venda). `offset 0` faz rodar 1 vez por venda.
//    comissoes_carteira_periodo recebe o mesmo `offset 0` (preventivo).
// 2) RLS portal_snap_read: is_lead_of(uid, broker_id) rodava 1 vez por linha; passa a ser broker_id IN (membros de
//    equipe com is_lead_of), calculado 1 vez por consulta. Mesma regra.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const V = "20270123120000_visao_executiva_feedback_rapido";
const MIG = resolve(process.cwd(), `supabase/migrations/${V}.sql`);
const RB = resolve(process.cwd(), `docs/sql/rollback/${V}.rollback.sql`);
const FNS = ["resumo_desempenho_periodo", "comissoes_carteira_periodo"] as const;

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

/** Bloco `CREATE POLICY portal_snap_read ... );` */
function politica(sql: string): string {
  const ini = sql.indexOf("CREATE POLICY portal_snap_read");
  if (ini < 0) return "";
  return sql.slice(ini, sql.indexOf("\n  );", ini) + 5);
}

/** O lateral de calcular_distribuicao_venda, normalizado. */
function lateral(c: string): string {
  const m = norm(c).match(
    /cross join lateral \( ?select public\.calcular_distribuicao_venda\([^)]*\) as \w+[^)]*\) d/,
  );
  return m ? m[0] : "";
}

describe("Visão Executiva + Feedback ao proprietário sem cálculo repetido (migration)", () => {
  const mig = ler(MIG);
  const rb = ler(RB);

  it("calcular_distribuicao_venda roda 1 vez por venda: o lateral tem `offset 0` nas duas RPCs", () => {
    for (const fn of FNS) {
      const l = lateral(corpo(mig, fn));
      expect(l, fn).not.toBe("");
      expect(l, fn).toMatch(/offset 0 ?\) d$/);
    }
  });

  it("a RLS portal_snap_read não chama is_lead_of com broker_id (1 chamada por linha)", () => {
    const p = norm(politica(mig));
    expect(p).not.toBe("");
    expect(p).not.toMatch(/is_lead_of\(\(? ?select auth\.uid\(\) ?\)?, broker_id\)/);
    expect(p).toContain(
      "broker_id in (select tm.membro_id from public.team_members tm where public.is_lead_of((select auth.uid()), tm.membro_id))",
    );
  });

  it("nenhuma outra linha muda: fora do trecho corrigido, tudo é igual ao corpo/política de produção do rollback", () => {
    for (const fn of FNS) {
      const novo = norm(corpo(mig, fn));
      const antigo = norm(corpo(rb, fn));
      expect(antigo, fn).not.toBe("");
      expect(novo.replace(" offset 0", ""), fn).toBe(antigo);
    }
    const pNovo = norm(politica(mig)).replace(
      "broker_id in (select tm.membro_id from public.team_members tm where public.is_lead_of((select auth.uid()), tm.membro_id))",
      "public.is_lead_of((select auth.uid()), broker_id)",
    );
    expect(pNovo).toBe(norm(politica(rb)));
  });

  it("não mexe em permissão, dono, assinatura nem dados", () => {
    const s = norm(mig);
    expect(s).not.toMatch(
      /\b(grant|revoke|alter function|alter table|insert|update|delete|security definer|truncate)\b/,
    );
    expect(s.match(/create or replace function/g)?.length).toBe(2);
    expect(s.match(/drop policy/g)?.length).toBe(1);
    expect(s).toContain(
      "drop policy if exists portal_snap_read on public.portal_listing_snapshots",
    );
  });

  it("rollback volta o trecho antigo (sem offset 0; is_lead_of por linha)", () => {
    for (const fn of FNS) expect(lateral(corpo(rb, fn)), fn).not.toContain("offset 0");
    expect(norm(politica(rb))).toContain("public.is_lead_of((select auth.uid()), broker_id)");
    const s = norm(rb);
    expect(s.match(/create or replace function/g)?.length).toBe(2);
    expect(s).not.toMatch(/\b(grant|revoke|insert|update|delete|truncate)\b/);
  });
});
