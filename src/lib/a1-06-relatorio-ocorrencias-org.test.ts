import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A1-06 (blindagem): o relatório de ocorrências concluídas não pode depender só da RLS herdada
// (mt_1b_definer -> authenticated + org_isolation). Cada tabela lida pela função precisa de filtro
// explícito pela imobiliária atual. A prova de comportamento está em
// supabase/tests/run-a1-06-relatorio-ocorrencias-org.sh (org A × org B, com e sem org_isolation).
const migrationUrl = new URL(
  "../../supabase/migrations/20261205200000_a1_06_relatorio_ocorrencias_org_scope.sql",
  import.meta.url,
);
const rollbackUrl = new URL(
  "../../docs/sql/rollback/20261205200000_a1_06_relatorio_ocorrencias_org_scope.rollback.sql",
  import.meta.url,
);
const ler = (url: URL) => (existsSync(url) ? readFileSync(url, "utf8") : "");
const migration = ler(migrationUrl);
const semComentarios = migration.replace(/--.*$/gm, "");

describe("A1-06 relatorio_ocorrencias_concluidas restrito à imobiliária atual", () => {
  it("existe a migration e só ela recria o relatório (a impressão fica como está)", () => {
    expect(migration, "migration 20261205200000 ausente").not.toBe("");
    expect(semComentarios).toContain(
      "CREATE OR REPLACE FUNCTION public.relatorio_ocorrencias_concluidas()",
    );
    expect(semComentarios).not.toContain("imprimir_ocorrencias_concluidas");
    expect(semComentarios).not.toMatch(/DROP\s+FUNCTION/i);
    expect(semComentarios).not.toMatch(/mt_1b_definer_access/);
  });

  it("lê a org atual uma vez e falha fechada quando ela é NULL, com o mesmo erro", () => {
    expect(semComentarios).toContain("caller_org uuid := public.current_org_id();");
    expect(semComentarios).toMatch(/IF caller_id IS NULL OR caller_org IS NULL/);
    expect(semComentarios).toContain(
      "Acesso não autorizado ao relatório de ocorrências concluídas",
    );
    expect(semComentarios).toContain("ERRCODE = '42501'");
  });

  it("mantém a mesma lista de papéis (super_admin incluso, sem exceção global)", () => {
    expect(semComentarios).toContain(
      "ARRAY['corretor','gestor','team_leader','financeiro','admin','super_admin','juridico','lancamento']::public.app_role[]",
    );
    expect(semComentarios).not.toMatch(/is_platform_super_admin|platform_admins/);
  });

  it.each([
    ["occurrences o", "o.organization_id = caller_org"],
    ["sales s (join e vendas)", "s.organization_id = caller_org"],
    ["sale_status_history h", "h.organization_id = caller_org"],
    ["occurrence_partners op", "op.organization_id = caller_org"],
    ["occurrence_commissions oc", "oc.organization_id = caller_org"],
    ["profiles p", "p.organization_id = caller_org"],
    ["user_roles ur", "ur.organization_id = caller_org"],
    ["team_members tm", "tm.organization_id = caller_org"],
    ["teams t", "t.organization_id = caller_org"],
    ["team_co_leaders cl", "cl.organization_id = caller_org"],
  ])("filtra %s pela org atual", (_tabela, filtro) => {
    expect(semComentarios).toContain(filtro);
  });

  it("toda leitura de tabela do public dentro da função tem filtro de organização", () => {
    const leituras = [...semComentarios.matchAll(/(?:FROM|JOIN)\s+public\.(\w+)\s+(\w+)/g)];
    expect(leituras.length).toBeGreaterThanOrEqual(15);
    for (const [, tabela, alias] of leituras) {
      expect(
        semComentarios.includes(`${alias}.organization_id = caller_org`),
        `${tabela} ${alias} sem filtro de organização`,
      ).toBe(true);
    }
  });

  it("preserva formato, segurança e permissões", () => {
    for (const chave of [
      "occs",
      "sales",
      "participants",
      "profiles",
      "teams",
      "members",
      "coLeaders",
    ]) {
      expect(semComentarios).toContain(`'${chave}'`);
    }
    expect(semComentarios).toContain("STABLE SECURITY DEFINER");
    expect(semComentarios).toContain("SET search_path TO ''");
    expect(semComentarios).toMatch(
      /REVOKE ALL ON FUNCTION public\.relatorio_ocorrencias_concluidas\(\) FROM PUBLIC, anon;/,
    );
    expect(semComentarios).not.toMatch(/GRANT[^;]*TO[^;]*anon/);
  });

  it("tem rollback com o DDL de produção das duas funções", () => {
    const rollback = ler(rollbackUrl);
    expect(rollback).toContain(
      "CREATE OR REPLACE FUNCTION public.relatorio_ocorrencias_concluidas()",
    );
    expect(rollback).toContain(
      "CREATE OR REPLACE FUNCTION public.imprimir_ocorrencias_concluidas(p_sale_ids uuid[])",
    );
  });
});
