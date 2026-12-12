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

  // Devolução 1 (revisor): incluir a migration literal (com COMMIT) dentro do ensaio encerrava a transação externa e o
  // ROLLBACK final não desfazia nada. O ensaio só pode incluir os corpos sem BEGIN;/COMMIT; e numa única transação.
  it("o ensaio com dado real roda migration e rollback sem COMMIT interno, numa única transação desfeita", () => {
    const base = "../../supabase/tests/lead_mensagens_rls_";
    const dado = semComentario(ler(new URL(`${base}dado_real.sql`, import.meta.url)));
    const ensaio = ler(new URL(`${base}copia_ensaio.sh`, import.meta.url));
    expect(dado).not.toMatch(/\\i :mig\b/);
    expect(dado).toMatch(/\\i :mig_corpo/);
    expect(dado).toMatch(/\\i :rb_corpo/);
    expect(dado.match(/^BEGIN;$/gm)?.length).toBe(1);
    expect(dado.match(/^ROLLBACK;$/gm)?.length).toBe(1);
    expect(dado).not.toMatch(/^COMMIT;$/m);
    expect(ensaio).toContain("grep -vxE '(BEGIN|COMMIT);'");
    expect(ensaio).toContain("falha fingerprint_apos_ensaio");
    for (const arq of [urlMig, urlRb]) {
      const linhas = ler(arq).split("\n");
      expect(linhas.filter((l) => l === "BEGIN;").length).toBe(1);
      expect(linhas.filter((l) => l === "COMMIT;").length).toBe(1);
      const corpo = linhas.filter((l) => l !== "BEGIN;" && l !== "COMMIT;").join("\n");
      expect(corpo).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)\s*;/im);
    }
  });

  // Devolução 2 (revisor): (1) count(*) por fora deixava o planejador eliminar id/autor/texto/status, então a medição
  // não era a consulta do app; (2) com `docker rm` falhando o runner imprimia "ENSAIO: OK" e saía com rc=0.
  it("mede a consulta do app projetada (5 campos, conferidos no plano) e só dá OK após remover a cópia", () => {
    const base = "../../supabase/tests/lead_mensagens_rls_";
    const medir = semComentario(ler(new URL(`${base}copia_medir.sql`, import.meta.url)));
    const ensaio = ler(new URL(`${base}copia_ensaio.sh`, import.meta.url));
    expect(medir).not.toMatch(/count\(\*\) FROM \(SELECT id, autor, texto, status, created_at/);
    expect(medir).toContain(
      "SELECT id, autor, texto, status, created_at FROM public.lead_mensagens",
    );
    expect(medir).toMatch(/FOR rec IN EXECUTE pg_temp\.consulta_app\(\)/);
    expect(medir).toContain("EXPLAIN (VERBOSE, FORMAT JSON)");
    expect(ensaio).toContain("projecao_campos=5 mediana_ms=");
    const linhas = ensaio.trimEnd().split("\n");
    expect(linhas.at(-1)).toBe('echo "ENSAIO: OK"');
    expect(linhas.slice(-4).join("\n")).toContain(
      "if ! remover; then LIMPEZA_REPORTADA=1; falha limpeza; fi",
    );
    expect(ensaio).not.toContain('|| echo "limpeza=FALHOU"');
    expect(ensaio).toMatch(/docker ps -aq --filter "label=max\.token=\$TOKEN"/);
  });
});
