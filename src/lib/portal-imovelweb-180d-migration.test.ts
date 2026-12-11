import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_dc641893 (spec t_0bc8ce51 §6 e §12 F1) — Imovelweb: 180 dias + total guardado pelo portal.
// Falha antes (a migration não existe) e passa depois. A prova no banco (matriz vê/não vê, regras, rollback, N=31)
// está na suíte SQL supabase/tests/portal_imovelweb_180d.sql (runner do kit, run-portal-imovelweb-180d.sh).
const nome = "20270418120000_portal_imovelweb_180d_total";
const urlMig = new URL(`../../supabase/migrations/${nome}.sql`, import.meta.url);
const urlRb = new URL(`../../supabase/rollback/${nome}.sql`, import.meta.url);
// Corpo vigente em produção (md5 21e2d272… no baseline de 06/12) = o de 20261008230000.
const urlVigente = new URL(
  "../../supabase/migrations/20261008230000_portal_remax_id_sem_hifen.sql",
  import.meta.url,
);
const ler = (u: URL) => (existsSync(u) ? readFileSync(u, "utf8") : "");
const semComentario = (s: string) => s.replace(/--.*$/gm, "");

const COLUNAS: Array<[string, string]> = [
  ["views_180d", "integer"],
  ["impressions_180d", "integer"],
  ["contacts_180d", "integer"],
  ["window_180_from", "date"],
  ["window_180_to", "date"],
  ["error_180d", "text"],
  ["views_total", "integer"],
  ["impressions_total", "integer"],
  ["contacts_total", "integer"],
  ["error_total", "text"],
];
const CABECALHO =
  "CREATE OR REPLACE FUNCTION public.portal_ingest(_org uuid, _portal text, _on date, _window text,\n" +
  "  _items jsonb, _total integer, _started timestamptz)\n" +
  "RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$";
const REVOKE =
  "REVOKE ALL ON FUNCTION public.portal_ingest(uuid, text, date, text, jsonb, integer, timestamptz) FROM PUBLIC, anon, authenticated;";

// Do CREATE OR REPLACE FUNCTION public.portal_ingest até o REVOKE logo depois (inclusive).
function ingest(sql: string): string {
  const i = sql.indexOf("CREATE OR REPLACE FUNCTION public.portal_ingest(");
  if (i < 0) return "";
  const f = sql.indexOf(REVOKE, i);
  return f < 0 ? "" : sql.slice(i, f + REVOKE.length);
}

describe("Imovelweb 180 dias + total: migration (t_dc641893)", () => {
  it("acrescenta as 10 colunas, anuláveis e sem default, com CHECK ≥ 0 e CHECK de erro ⇒ números nulos", () => {
    const sql = semComentario(ler(urlMig));
    expect(sql).not.toBe("");
    for (const [col, tipo] of COLUNAS) {
      expect(sql).toMatch(new RegExp(`ADD COLUMN ${col} ${tipo},?\\n`));
    }
    expect(sql.match(/ADD COLUMN /g)?.length).toBe(10);
    // Bloco do ALTER TABLE (até o primeiro ";"): nenhuma coluna NOT NULL nem com DEFAULT.
    const alter = sql.slice(sql.indexOf("ALTER TABLE public.portal_listing_snapshots"));
    const bloco = alter.slice(0, alter.indexOf(";"));
    expect(bloco.match(/ADD COLUMN /g)?.length).toBe(10);
    expect(bloco).not.toMatch(/NOT NULL|DEFAULT/i);
    for (const col of COLUNAS.map(([c]) => c).filter((c) =>
      /^(views|impressions|contacts)_/.test(c),
    )) {
      expect(sql).toContain(`CHECK (${col} >= 0)`);
    }
    expect(sql).toContain(
      "CHECK (error_180d IS NULL OR (views_180d IS NULL AND impressions_180d IS NULL AND contacts_180d IS NULL))",
    );
    expect(sql).toContain(
      "CHECK (error_total IS NULL OR (views_total IS NULL AND impressions_total IS NULL AND contacts_total IS NULL))",
    );
  });

  it("portal_ingest: mesma assinatura, CREATE OR REPLACE sem DROP, SECURITY DEFINER, search_path '' e REVOKE iguais", () => {
    const sql = semComentario(ler(urlMig));
    const vigente = ingest(ler(urlVigente));
    expect(vigente).not.toBe("");
    expect(vigente.startsWith(CABECALHO)).toBe(true);
    const novo = ingest(sql);
    expect(novo.startsWith(CABECALHO)).toBe(true);
    expect(novo.endsWith(REVOKE)).toBe(true);
    expect(sql).not.toMatch(/DROP /i);
    expect(sql).not.toMatch(/GRANT /i);
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)?.length).toBe(1);
    // Não mexe em RLS, window_kind, portal_mark_failed nem em outras tabelas.
    const foraDaFuncao = sql.replace(novo, "");
    expect(foraDaFuncao).not.toMatch(
      /POLICY|ROW LEVEL SECURITY|window_kind|portal_mark_failed|portal_collection_runs/i,
    );
    expect(foraDaFuncao.match(/ALTER TABLE /g)?.length).toBe(1);
    expect(foraDaFuncao).toContain("ALTER TABLE public.portal_listing_snapshots\n");
  });

  it("portal_ingest: só acrescenta os campos novos (lidos do _items) ao corpo vigente", () => {
    const novo = ingest(semComentario(ler(urlMig)));
    const vigente = ingest(ler(urlVigente));
    // Removendo os acréscimos, o corpo volta a ser exatamente o vigente.
    const semAcrescimos = novo
      .replace(
        ", error,\n    views_180d, impressions_180d, contacts_180d, window_180_from, window_180_to, error_180d,\n" +
          "    views_total, impressions_total, contacts_total, error_total)",
        ", error)",
      )
      .replace(
        /i\.contacts_detail, i\.error,\n[\s\S]*?i\.error_total\n {2}FROM/,
        "i.contacts_detail, i.error\n  FROM",
      )
      .replace(
        ', "to" date,\n    views_180d int, impressions_180d int, contacts_180d int, window_180_from date, window_180_to date, error_180d text,\n' +
          "    views_total int, impressions_total int, contacts_total int, error_total text)",
        ', "to" date)',
      );
    expect(semAcrescimos).toBe(vigente);
    // Cada número novo só entra sem o erro da própria janela (nunca copia o 30d).
    for (const j of ["180d", "total"]) {
      for (const m of ["views", "impressions", "contacts"]) {
        expect(novo).toContain(`CASE WHEN i.error_${j} IS NULL THEN i.${m}_${j} END`);
      }
    }
    expect(novo).not.toMatch(/i\.views\b[^_]*views_180d|coalesce\(i\.views_180d/);
  });

  it("rollback: recria portal_ingest com o corpo vigente e apaga as 10 colunas", () => {
    const rb = semComentario(ler(urlRb));
    expect(rb).not.toBe("");
    expect(ingest(rb)).toBe(ingest(ler(urlVigente)));
    for (const [col] of COLUNAS) expect(rb).toContain(`DROP COLUMN ${col}`);
    expect(rb.match(/DROP COLUMN /g)?.length).toBe(10);
    expect(rb).not.toMatch(/DROP FUNCTION|POLICY/i);
  });
});
