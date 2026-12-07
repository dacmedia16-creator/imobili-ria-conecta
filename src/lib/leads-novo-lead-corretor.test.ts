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

// t_bfdac791: respostas de Denis 1 (sem IA), 3 ("Você já tem esse lead") e 4 (sem prazo).
const GUC =
  "    IF coalesce(current_setting('app.lead_sem_ia', true), '') = 'on' THEN RETURN NULL; END IF;\n";
const corpoIa = (s: string) => {
  const i = s.indexOf("CREATE OR REPLACE FUNCTION public.lead_ia_iniciar()");
  return s.slice(i, s.indexOf("END $function$;", i) + 15);
};

describe("migration: respostas 1, 3 e 4 (conferência estática)", () => {
  const m = corpo(mig);
  const ramo = m.slice(
    m.indexOf("IF NOT public.leads_gestor() THEN"),
    m.indexOf("RETURN _id;  -- sem lead_distribuir"),
  );

  it("resposta 1: marca a transação só em volta do lead_inserir (liga antes, desliga logo depois)", () => {
    const liga = ramo.indexOf("PERFORM set_config('app.lead_sem_ia', 'on', true);");
    const ins = ramo.indexOf("_id := public.lead_inserir(");
    const desliga = ramo.indexOf("PERFORM set_config('app.lead_sem_ia', '', true);");
    expect(liga).toBeGreaterThan(0);
    expect(ins).toBeGreaterThan(liga);
    expect(desliga).toBeGreaterThan(ins);
    expect(ramo.slice(liga, desliga).split("\n").length).toBe(3);
    // o caminho do gestor não toca na marca
    expect(m.slice(m.indexOf("RETURN _id;  -- sem lead_distribuir"))).not.toContain("lead_sem_ia");
  });

  it("resposta 4: o ramo novo grava sem_prazo = true", () => {
    expect(ramo).toMatch(/UPDATE public\.leads SET responsavel_id = _me,[^;]*sem_prazo = true/);
  });

  it("resposta 3: 'Voce ja tem esse lead' (só leads do autor, hint = id) vem ANTES da frase genérica", () => {
    const seu = ramo.indexOf(
      "RAISE EXCEPTION 'Voce ja tem esse lead' USING ERRCODE = 'PT409', HINT = _id::text;",
    );
    const gen = ramo.indexOf(
      "'Já existe um lead com esse contato. Fale com o gestor.' USING ERRCODE = 'PT409';",
    );
    expect(seu).toBeGreaterThan(0);
    expect(gen).toBeGreaterThan(seu);
    expect(ramo.slice(0, seu)).toContain("AND l.responsavel_id = _me");
    // a genérica continua sem HINT
    expect(ramo.slice(gen, ramo.indexOf("\n", gen))).not.toContain("HINT");
  });

  it("lead_ia_iniciar da migration = produção (rollback) + só a 1ª linha do bloco (GUC)", () => {
    const novo = corpoIa(mig);
    const prod = corpoIa(rb);
    expect(prod.length).toBeGreaterThan(100);
    expect(novo.indexOf(GUC)).toBe(novo.indexOf("BEGIN\n  BEGIN\n") + "BEGIN\n  BEGIN\n".length);
    expect(novo.replace(GUC, "")).toBe(prod);
    expect(novo).toMatch(/\n SECURITY DEFINER\n SET search_path TO ''\n/);
  });

  it("rollback de lead_ia_iniciar = corpo de produção de 07/12 (md5 bada19ee...)", () => {
    const def = corpoIa(rb).replace(/;$/, "").replace("END $function$", "END $function$\n");
    expect(createHash("md5").update(def).digest("hex")).toBe("bada19eed4282c10c419d751374f1b1e");
  });
});
