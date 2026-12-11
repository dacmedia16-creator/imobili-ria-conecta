import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_508dca89 (spec t_8ba2517e F1) — mensagens do lead lentas para TL/gestor (57014).
// Falha antes (a migration não existe e a política original usa IN com subconsulta solta) e passa depois.
// A prova de permissão (matriz vê/não vê, 73 testes) está na suíte SQL supabase/tests/lead_mensagens_rls.sql.
const nome = "20270416120000_lead_mensagens_rls_so_a_conversa";
const urlMig = new URL(`../../supabase/migrations/${nome}.sql`, import.meta.url);
const urlRb = new URL(`../../docs/sql/rollback/${nome}.rollback.sql`, import.meta.url);
const ler = (u: URL) => (existsSync(u) ? readFileSync(u, "utf8") : "");
const semComentario = (s: string) => s.replace(/--.*$/gm, "");

describe("lead_mensagens_read com EXISTS correlacionado (t_508dca89)", () => {
  it("a migration troca o IN solto por EXISTS correlacionado com a conversa da linha", () => {
    const sql = semComentario(ler(urlMig));
    expect(sql).toContain(
      "CREATE POLICY lead_mensagens_read ON public.lead_mensagens FOR SELECT TO authenticated\n" +
        "  USING (EXISTS (SELECT 1 FROM public.lead_conversas c WHERE c.id = lead_mensagens.conversa_id));",
    );
    expect(sql).not.toMatch(/USING \(conversa_id IN/);
  });

  it("não mexe em outra política, função, GRANT nem na RLS de lead_conversas", () => {
    const sql = semComentario(ler(urlMig));
    expect(sql).not.toBe("");
    expect((sql.match(/CREATE POLICY/g) ?? []).length).toBe(1);
    expect((sql.match(/DROP POLICY/g) ?? []).length).toBe(1);
    expect(sql).not.toMatch(
      /CREATE (OR REPLACE )?FUNCTION|GRANT |REVOKE |ALTER POLICY|ON public\.lead_conversas/i,
    );
  });

  it("tem portão que aborta se a política atual ou as de lead_conversas não forem as conhecidas", () => {
    const sql = ler(urlMig);
    expect(sql).toContain("E'(conversa_id IN ( SELECT c.id\\n   FROM lead_conversas c))'");
    expect(sql).toContain("'org_isolation', 'zz_mt_modulo_leads', 'lead_conversas_read'");
    expect(sql).toContain("migration abortada");
  });

  it("o rollback recria exatamente a política original e não apaga dado", () => {
    const rb = semComentario(ler(urlRb));
    expect(rb).toContain(
      "CREATE POLICY lead_mensagens_read ON public.lead_mensagens FOR SELECT TO authenticated\n" +
        "  USING (conversa_id IN (SELECT c.id FROM public.lead_conversas c));",
    );
    expect(rb).not.toMatch(/\b(DELETE FROM|TRUNCATE|UPDATE public\.|DROP TABLE)\b/i);
  });
});
