// t_b9bc4578 (SPEC t_92b7bda0): quem pode cadastrar lead no CRM, mensagens novas do banco e conferência estática da migration.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mensagemErroLead, podeCadastrarLead } from "@/lib/leads";

const papeis = (rs: string[]) => (q: string[]) => q.some((r) => rs.includes(r));

describe("podeCadastrarLead", () => {
  for (const p of ["corretor", "team_leader", "gestor", "admin", "super_admin"])
    it(`${p} pode`, () => expect(podeCadastrarLead(papeis([p]))).toBe(true));
  for (const p of [
    "financeiro",
    "staff",
    "juridico",
    "locacao",
    "fotografo",
    "lancamento",
    "coordenador",
  ])
    it(`${p} não pode`, () => expect(podeCadastrarLead(papeis([p]))).toBe(false));
  it("sem papel não pode", () => expect(podeCadastrarLead(papeis([]))).toBe(false));
});

describe("mensagemErroLead (frases do ramo novo de lead_criar)", () => {
  it("contato repetido mostra a frase da D-c", () =>
    expect(mensagemErroLead("Já existe um lead com esse contato. Fale com o gestor.")).toBe(
      "Já existe um lead com esse contato. Fale com o gestor.",
    ));
  it("responsável alheio mostra frase clara", () =>
    expect(mensagemErroLead("Corretor so cadastra lead para si")).toBe(
      "Você só pode cadastrar lead para você.",
    ));
});

const V = "20270302120000_crm_novo_lead_corretor";
const mig = readFileSync(`supabase/migrations/${V}.sql`, "utf8");
const rb = readFileSync(`docs/sql/rollback/${V}.rollback.sql`, "utf8");
const corpo = (s: string) =>
  s.slice(
    s.indexOf("CREATE OR REPLACE FUNCTION public.lead_criar"),
    s.indexOf("END $function$;") + 15,
  );

describe("migration lead_criar (conferência estática)", () => {
  const m = corpo(mig);
  const portao = m.indexOf("IF NOT public.leads_gestor() THEN");
  const fimRamo = m.indexOf("RETURN _id;  -- sem lead_distribuir");
  const ramo = m.slice(portao, fimRamo);

  it("mantém SECURITY DEFINER e search_path vazio, sem GRANT", () => {
    expect(m).toMatch(/\n SECURITY DEFINER\n SET search_path TO ''\n/);
    expect(mig).not.toMatch(/GRANT|REVOKE/i);
  });
  it("ramo novo força o responsável, recusa responsável alheio e não chama distribuição nem aviso", () => {
    expect(portao).toBeGreaterThan(0);
    expect(fimRamo).toBeGreaterThan(portao);
    expect(ramo).toContain("_responsavel_id IS DISTINCT FROM _me");
    expect(ramo).toContain("SET responsavel_id = _me,");
    expect(ramo).toContain("'cadastrado pelo próprio corretor'");
    expect(ramo).not.toMatch(/lead_distribuir|lead_notificar/);
  });
  it("depois do ramo novo, o corpo do gestor é o de produção literal (rollback)", () => {
    const r = corpo(rb);
    const gestorProd = r.slice(
      r.indexOf("  IF _responsavel_id IS NOT NULL AND NOT public.lead_pode_ser_responsavel"),
    );
    const gestorNovo = m.slice(
      m.indexOf("  IF _responsavel_id IS NOT NULL AND NOT public.lead_pode_ser_responsavel"),
    );
    expect(gestorNovo).toBe(gestorProd);
    // Cabeçalho (assinatura + atributos + DECLARE) idêntico ao de produção.
    const cab = (s: string) => s.slice(0, s.indexOf("BEGIN\n  IF NOT public.leads_gestor()"));
    expect(cab(m)).toBe(cab(r));
  });
  it("rollback = corpo de produção de 07/12 (md5 do pg_get_functiondef 3a5eb5ec...)", () => {
    const def = corpo(rb).replace(/;$/, "").replace("END $function$", "END $function$\n");
    expect(createHash("md5").update(def).digest("hex")).toBe("3a5eb5eccd84e80ddc2fda359714e45b");
  });
});
