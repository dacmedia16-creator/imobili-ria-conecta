import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_16345bf2 (revisão t_a5e4ec7a item 1): a leitura do conector (só 30d) não apaga 180d/total do mesmo dia.
// Conferência estática no CI. A prova no banco, com os dois produtores no mesmo dia e nas duas ordens, é a suíte SQL
// supabase/tests/portal_ingest_preserva.sql (runner do kit, run-portal-ingest-preserva.sh: 12/12; MODO=antes 9/12).
const nome = "20270415150000_portal_ingest_preserva_180d_total";
const ler = (rel: string) => {
  const u = new URL(rel, import.meta.url);
  return existsSync(u) ? readFileSync(u, "utf8") : "";
};
const mig = ler(`../../supabase/migrations/${nome}.sql`);
const rb = ler(`../../supabase/rollback/${nome}.sql`);
const f1 = ler("../../supabase/migrations/20270415130000_portal_imovelweb_180d_total.sql");
const CAB =
  "CREATE OR REPLACE FUNCTION public.portal_ingest(_org uuid, _portal text, _on date, _window text,\n" +
  "  _items jsonb, _total integer, _started timestamptz)\n" +
  "RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$";
const REVOKE =
  "REVOKE ALL ON FUNCTION public.portal_ingest(uuid, text, date, text, jsonb, integer, timestamptz) FROM PUBLIC, anon, authenticated;";
const corpo = (sql: string) => {
  const i = sql.indexOf(CAB);
  const f = sql.indexOf(REVOKE, i);
  return i < 0 || f < 0 ? "" : sql.slice(i, f + REVOKE.length);
};
const semComentario = (s: string) => s.replace(/--.*$/gm, "");

describe("portal_ingest preserva 180d/total do mesmo dia (t_16345bf2)", () => {
  it("mesma assinatura, SECURITY DEFINER, search_path vazio e REVOKE; nada além da função", () => {
    expect(corpo(mig)).not.toBe("");
    const sql = semComentario(mig);
    expect(sql).not.toMatch(/ALTER TABLE|CREATE TABLE|POLICY|DROP |GRANT /i);
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
  });

  it("janela ausente no item usa só o anúncio do MESMO org/portal/dia; item com a janela a substitui inteira", () => {
    const sql = semComentario(corpo(mig));
    expect(sql).toMatch(
      /WHERE s\.organization_id = _org AND s\.portal = _portal AND s\.collected_on = _on;\s*DELETE FROM public\.portal_listing_snapshots/,
    );
    expect(sql).toContain(
      "e.item ?| ARRAY['views_180d','impressions_180d','contacts_180d','window_180_from','window_180_to','error_180d']",
    );
    expect(sql).toContain(
      "e.item ?| ARRAY['views_total','impressions_total','contacts_total','error_total']",
    );
    expect(sql).toContain("_prev -> i.code");
    // 30d continua vindo só do item novo
    expect(sql).toContain("CASE WHEN i.error IS NULL THEN i.views END");
  });

  it("rollback volta ao corpo da F1 byte a byte", () => {
    expect(corpo(rb)).not.toBe("");
    expect(corpo(rb)).toBe(corpo(f1));
  });
});
