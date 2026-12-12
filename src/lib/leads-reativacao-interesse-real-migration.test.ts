import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_ca0a10a7 (G1; diagnóstico t_645aa651, Denis 11/12/2026): na Reativação, "não estou interessada", "ano que vem",
// "Mais" e "Oi bom dia td bm" iam parar em "Responderam com interesse". O comportamento no banco (45 sequências reais
// anonimizadas, extras, controle que falha sem a migration e rollback) é provado pelo runner do kit:
// supabase/tests/run-leads-reativacao-interesse-real.sh. Aqui: o formato da migration (assinaturas preservadas, sem
// UPDATE/DELETE em tabela de dado, diff mínimo sobre o corpo de produção) e a fixture usada pela suíte SQL.
const V = "20270419120000_leads_reativacao_interesse_real";
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(`supabase/migrations/${V}.sql`);
const RB = ler(`docs/sql/rollback/${V}.rollback.sql`);
const SUITE = ler("supabase/tests/leads_reativacao_interesse_real.sql");
const FIX = ler("supabase/tests/fixtures/leads_reativacao_interesse_real.json");

// Corpos $function$…$function$ trocados por um marcador: sobra só o "topo" da migration (DDL, GRANT, trava).
const semCorpos = (sql: string) =>
  sql.replace(/\$function\$[\s\S]*?\$function\$/g, "$function$<corpo>$function$");
const semComentarios = (sql: string) =>
  sql
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
// "CREATE OR REPLACE FUNCTION public.x(args)" -> { "x(args)": cabeçalho até AS $function$ }
const funcoes = (sql: string) => {
  const m = new Map<string, string>();
  const re = /CREATE OR REPLACE FUNCTION public\.(\w+)\(([^)]*)\)([\s\S]*?)AS \$function\$/g;
  for (const x of sql.matchAll(re)) m.set(`${x[1]}(${x[2].replace(/\s+/g, " ").trim()})`, x[3]);
  return m;
};
const corpo = (sql: string, nome: string) => {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  if (i < 0) return "";
  const a = sql.indexOf("$function$", i);
  const b = sql.indexOf("$function$", a + 10);
  return sql.slice(a, b + 10);
};

describe("Reativação — interesse só com sinal claro (G1, migration 20270419120000)", () => {
  it("migration, rollback, suíte e fixture existem; uma transação só", () => {
    expect(MIG).not.toBe("");
    expect(RB).not.toBe("");
    expect(SUITE).not.toBe("");
    expect(FIX).not.toBe("");
    expect(MIG.match(/^BEGIN;$/gm)).toHaveLength(1);
    expect(MIG.match(/^COMMIT;$/gm)).toHaveLength(1);
  });

  it("assinaturas preservadas: só retorno_receber é recriada, com os mesmos atributos do rollback (produção)", () => {
    const mig = funcoes(MIG);
    const rb = funcoes(RB);
    const novas = [
      "lead_aquecer_adiamento(_n text)",
      "lead_aquecer_recusa_clara(_t text)",
      "lead_aquecer_nao_claro(_t text)",
      "lead_aquecer_motivo_reativacao(_t text)",
      "lead_aquecer_sinal_claro(_t text)",
      "lead_aquecer_duvida(_t text)",
    ];
    const recriadas = ["lead_aquecer_retorno_receber(_token text, _msg jsonb)"];
    expect([...mig.keys()].sort()).toEqual([...novas, ...recriadas].sort());
    expect([...rb.keys()].sort()).toEqual([...recriadas].sort());
    for (const f of recriadas) expect(mig.get(f)).toBe(rb.get(f)); // RETURNS, LANGUAGE, volatilidade, SECURITY, search_path
    expect(mig.get(recriadas[0])).toMatch(/SECURITY DEFINER\n SET search_path TO ''/);
    for (const f of novas) {
      expect(mig.get(f)).toMatch(/LANGUAGE sql\n IMMUTABLE\n SET search_path TO ''/);
      expect(mig.get(f)).not.toMatch(/SECURITY DEFINER/);
    }
    // Permissões das novas iguais às auxiliares vigentes; as recriadas mantêm o ACL (CREATE OR REPLACE não mexe).
    const topo = semComentarios(semCorpos(MIG));
    expect(topo).toMatch(/REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated;/);
    expect(topo).toMatch(/GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role;/);
    expect(topo).not.toMatch(/\bTO (anon|authenticated|PUBLIC)\b/);
  });

  it("não reescreve lead_aquecer_resposta_tipo, lead_aquecer_motivo_nao nem as auxiliares que lead_aquecer_indicacao usa", () => {
    for (const f of [
      "lead_aquecer_motivo_nao",
      "lead_aquecer_resposta_tipo",
      "lead_aquecer_indicacao",
      "lead_aquecer_recusa",
      "lead_aquecer_busca_ativa",
      "lead_aquecer_desistencia",
      "lead_aquecer_neutra",
      "lead_aquecer_corretor",
      "lead_ia_e_optout",
      "lead_ia_norm",
    ])
      expect(MIG).not.toMatch(new RegExp(`FUNCTION public\\.${f}\\(`));
  });

  it("sem UPDATE/DELETE/INSERT/TRUNCATE em tabela de dado e sem DDL de tabela, CHECK ou RLS (sem backfill)", () => {
    const topo = semComentarios(semCorpos(MIG));
    expect(topo).not.toMatch(/\b(UPDATE|DELETE|INSERT|TRUNCATE|MERGE|COPY)\b/i);
    expect(topo).not.toMatch(/\b(ALTER|CREATE|DROP)\s+(TABLE|POLICY|INDEX|TRIGGER|VIEW)\b/i);
    expect(topo).not.toMatch(/\bCHECK\b/);
    expect(topo).not.toMatch(/ROW LEVEL SECURITY/i);
    // As 4 funções novas são puras (SQL IMMUTABLE só com SELECT).
    for (const f of [
      "lead_aquecer_adiamento",
      "lead_aquecer_recusa_clara",
      "lead_aquecer_nao_claro",
      "lead_aquecer_motivo_reativacao",
      "lead_aquecer_sinal_claro",
      "lead_aquecer_duvida",
    ]) {
      expect(corpo(MIG, f)).not.toBe("");
      expect(corpo(MIG, f)).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/);
    }
  });

  it("diff mínimo: retorno_receber = corpo de produção + só as linhas da regra nova", () => {
    const novo = corpo(MIG, "lead_aquecer_retorno_receber").split("\n");
    const prod = corpo(RB, "lead_aquecer_retorno_receber").split("\n");
    expect(prod.length).toBeGreaterThan(250);
    const somem = prod.filter((l) => !novo.includes(l));
    // Trocadas: guarda pós-retomada (2), repergunta (1) e as 6 leituras do motivo do "não" (passam a usar _mot).
    expect(somem).toHaveLength(9);
    expect(somem).toContain(
      "  ELSIF _c.aquecer_reativacao AND _tipo = 'texto' AND public.lead_aquecer_desistencia(_texto) THEN",
    );
    expect(somem).toContain(
      "                        AND public.lead_aquecer_resposta_tipo(m.texto) = 'sim') THEN",
    );
    expect(somem).toContain("     AND public.lead_aquecer_neutra(_texto) THEN");
    expect(somem.filter((l) => l.includes("public.lead_aquecer_motivo_nao(_texto)"))).toHaveLength(
      6,
    );
    const extras = novo.filter((l) => !prod.includes(l));
    expect(extras.length).toBeLessThanOrEqual(30);
    const ex = extras.join("\n");
    expect(ex).toContain("public.lead_aquecer_nao_claro(_texto)");
    expect(ex).toContain("(public.lead_aquecer_neutra(_texto) OR _duvida)");
    // Devolução 1: a dúvida conta só DEPOIS do envio desta tentativa; dúvida não vale como "sim" claro; o motivo novo só
    // vale na Reativação (fora dela, lead_aquecer_motivo_nao como hoje).
    expect(ex).toContain("AND m.created_at >= _a.enviado_em\n");
    expect(ex).not.toMatch(/_a\.enviado_em - interval/);
    expect(ex).toContain("AND NOT public.lead_aquecer_duvida(m.texto)) THEN");
    expect(ex).toContain(
      "_mot := CASE WHEN _c.aquecer_reativacao AND _tipo = 'texto' THEN public.lead_aquecer_motivo_reativacao(_texto)",
    );
    expect(ex).toContain("ELSE public.lead_aquecer_motivo_nao(_texto) END;");
    // A repergunta continua a mesma (mesmo texto, evento e limite de 1 por lead).
    expect(novo.join("\n")).toContain("Só para eu entender: você ainda está procurando imóvel?");
    expect(novo.join("\n")).toContain(
      "e.para = 'aquecer_repergunta' AND e.created_at >= _a.created_at",
    );
  });

  it("migration e rollback têm a trava de md5 do corpo vigente; rollback remove as 6 novas", () => {
    for (const s of [MIG, RB]) {
      expect(s).toContain("'5003f63df1d6988fa61215fc0d55a6d5'");
      expect(s).toContain("'499e27217f8b177d171f9e63edc25b28'");
    }
    for (const f of [
      "adiamento",
      "recusa_clara",
      "nao_claro",
      "motivo_reativacao",
      "sinal_claro",
      "duvida",
    ])
      expect(RB).toMatch(new RegExp(`DROP FUNCTION public\\.lead_aquecer_${f}\\(text\\);`));
  });

  it("fixture: 45 casos anonimizados (só falas do cliente) e a suíte SQL usa exatamente essa fixture", () => {
    const casos = JSON.parse(FIX) as { id: string; esperado: string; cliente: string[] }[];
    expect(casos).toHaveLength(45);
    // Devolução 1, item 4: chaves sintéticas na ordem (caso-01..caso-45), nenhum id da origem.
    expect(casos.map((c) => c.id)).toEqual(
      Array.from({ length: 45 }, (_, i) => `caso-${String(i + 1).padStart(2, "0")}`),
    );
    for (const c of casos) {
      expect(Object.keys(c).sort()).toEqual(["cliente", "esperado", "id"]);
      expect(["interesse", "sem_interesse", "nao_lead", "sem_sinal", "duvida"]).toContain(
        c.esperado,
      );
      for (const t of c.cliente) expect(t).not.toMatch(/\d{8,}/); // sem telefone
    }
    const m = SUITE.match(/jsonb_array_elements\('([\s\S]*?)'::jsonb\)/);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1].replace(/''/g, "'"))).toEqual(casos);
  });
});
