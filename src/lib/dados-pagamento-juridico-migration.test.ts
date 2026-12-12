import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_419563a9 (spec t_e86e5e32 F1) — o jurídico passa a ver COMPLETO, só leitura, os dados bancários da equipe.
// Falha antes (a migration não existe) e passa depois. A prova de permissão (matriz vê/não vê, 47 testes) está na
// suíte SQL supabase/tests/dados-pagamento-juridico.sql (runner do kit).
const nome = "20270417120000_juridico_dados_pagamento_completo";
const urlMig = new URL(`../../supabase/migrations/${nome}.sql`, import.meta.url);
const urlRb = new URL(`../../supabase/rollback/${nome}.sql`, import.meta.url);
const urlVigente = new URL(
  "../../supabase/migrations/20261016230000_pagamento_equipe_qualquer_preenche.sql",
  import.meta.url,
);
const urlBase = new URL(
  "../../supabase/migrations/20261016220000_dados_pagamento_equipe.sql",
  import.meta.url,
);
const ler = (u: URL) => (existsSync(u) ? readFileSync(u, "utf8") : "");
const semComentario = (s: string) => s.replace(/--.*$/gm, "");
const COM = "ARRAY['admin', 'super_admin', 'financeiro', 'juridico']";
const SEM = "ARRAY['admin', 'super_admin', 'financeiro']";

// Corpo da RPC (do CREATE até o fim do $function$), normalizando só "CREATE" x "CREATE OR REPLACE".
function rpc(sql: string): string {
  const i = sql.search(
    /CREATE (OR REPLACE )?FUNCTION public\.venda_dados_pagamento\(_sale_id uuid\)/,
  );
  if (i < 0) return "";
  const f = sql.indexOf("END $function$;", i);
  return sql
    .slice(i, f + "END $function$;".length)
    .replace(/^CREATE (OR REPLACE )?FUNCTION/, "CREATE FUNCTION");
}
function policy(sql: string, nomePol: string): string {
  const m = sql.match(
    new RegExp(`(?:CREATE|ALTER) POLICY ${nomePol} ON [^\\n]+\\n([\\s\\S]*?\\);)\\n`),
  );
  return m ? m[1].replace(/^\s*FOR SELECT TO authenticated\n/, "").trim() : "";
}

describe("jurídico vê dados bancários completos (t_419563a9)", () => {
  it("a migration põe 'juridico' em cdp_ler, sdp_ler e no _priv da RPC (3 vezes, nada mais)", () => {
    const sql = semComentario(ler(urlMig));
    expect(sql).not.toBe("");
    expect(sql.split(COM).length - 1).toBe(3);
    expect(sql).not.toContain(SEM + "::");
    expect(policy(sql, "cdp_ler")).toContain(COM);
    expect(policy(sql, "sdp_ler")).toContain(COM);
    expect(rpc(sql)).toContain(
      `_priv := coalesce(public.has_any_role(_me, ${COM}::public.app_role[]), false);`,
    );
  });

  it("RPC: CREATE OR REPLACE sem DROP, corpo idêntico ao de 20261016230000 exceto o array de _priv", () => {
    const sql = semComentario(ler(urlMig));
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.venda_dados_pagamento(_sale_id uuid)");
    expect(sql).not.toMatch(/DROP /i);
    const vigente = rpc(ler(urlVigente));
    expect(vigente).not.toBe("");
    expect(rpc(sql)).toBe(vigente.replace(SEM, COM));
  });

  it("assinatura preservada: mesmo RETURNS TABLE de 18 colunas, STABLE SECURITY DEFINER, search_path ''", () => {
    const corpo = rpc(ler(urlMig));
    const ret = corpo.match(/RETURNS TABLE\(([\s\S]*?)\)\nLANGUAGE/);
    expect(ret?.[1].split(",").length).toBe(18);
    expect(ret?.[1].trim().endsWith("preenchido_em timestamptz")).toBe(true);
    expect(corpo).toContain(
      "LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$",
    );
    expect(corpo).toContain("#variable_conflict use_column");
    const sql = semComentario(ler(urlMig));
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.venda_dados_pagamento(uuid) FROM PUBLIC, anon;",
    );
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.venda_dados_pagamento(uuid) TO authenticated, service_role;",
    );
  });

  it("não mexe em escrita, org_isolation, usuario_ativo, sale_bank_accounts nem can_view_sale", () => {
    const sql = semComentario(ler(urlMig));
    expect((sql.match(/ALTER POLICY/g) ?? []).length).toBe(2);
    expect(sql).not.toMatch(
      /CREATE POLICY|DROP POLICY|cdp_inserir_proprio|cdp_alterar_proprio|cdp_apagar_proprio|org_isolation|usuario_ativo/,
    );
    expect(sql).not.toMatch(
      /sale_bank_accounts|salvar_dados_pagamento_venda|FUNCTION public\.can_view_sale/,
    );
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    expect((sql.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length).toBe(1);
  });

  it("policies: expressão vigente + 'juridico' (cdp_ler e sdp_ler)", () => {
    const sql = semComentario(ler(urlMig));
    const base = ler(urlBase);
    expect(policy(sql, "cdp_ler")).toBe(policy(base, "cdp_ler").replace(SEM, COM));
    expect(policy(sql, "sdp_ler")).toBe(policy(base, "sdp_ler").replace(SEM, COM));
    expect(policy(sql, "sdp_ler")).toContain(
      "AND public.can_view_sale((SELECT auth.uid()), sale_id)",
    );
  });

  it("o rollback volta exatamente às três definições anteriores, sem 'juridico'", () => {
    const rb = semComentario(ler(urlRb));
    expect(rb).not.toBe("");
    expect(rb).not.toContain("'juridico'");
    expect(rb).not.toMatch(/DROP /i);
    expect(rpc(rb)).toBe(rpc(ler(urlVigente)));
    expect(policy(rb, "cdp_ler")).toBe(policy(ler(urlBase), "cdp_ler"));
    expect(policy(rb, "sdp_ler")).toBe(policy(ler(urlBase), "sdp_ler"));
  });
});
