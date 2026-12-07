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

const V = "20270304120000_crm_novo_lead_corretor";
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

// t_bfdac791 rodada 3 (Denis 07/12, opção A): WhatsApp da transferência de lead manual do corretor/TL sem "C2S".
const corpoAviso = (s: string) => {
  const i = s.indexOf("CREATE OR REPLACE FUNCTION public.lead_c2s_aviso_texto(");
  return i < 0 ? "" : s.slice(i, s.indexOf("END $function$;", i) + 15);
};
const ROTULO_INI =
  "  -- t_bfdac791 (Denis 07/12, opção A): lead cadastrado à mão por corretor/TL (o evento abaixo só é gravado pelo ramo\n";
const ROTULO_FIM =
  "                 WHEN 'site' THEN ' · Site' WHEN 'outro' THEN ' · Outro' ELSE '' END;\n  END IF;\n";

describe("migration: aviso de transferência do lead manual (conferência estática)", () => {
  const novo = corpoAviso(mig);
  const prod = corpoAviso(rb);

  it("lead_c2s_aviso_texto da migration = produção (rollback) + só o bloco do rótulo manual, antes do rodapé", () => {
    expect(prod.length).toBeGreaterThan(100);
    const ini = novo.indexOf(ROTULO_INI);
    const fim = novo.indexOf(ROTULO_FIM) + ROTULO_FIM.length;
    expect(ini).toBeGreaterThan(0);
    expect(fim).toBeGreaterThan(ini);
    expect(novo.slice(0, ini) + novo.slice(fim)).toBe(prod);
    expect(fim).toBeLessThan(novo.indexOf("_rod := '📍 ' || coalesce(_origem, 'C2S')"));
    expect(novo).toMatch(/\n STABLE SECURITY DEFINER\n SET search_path TO ''\n/);
  });

  it("o bloco só reconhece o evento que apenas o ramo novo de lead_criar grava, e nunca escreve 'C2S'", () => {
    const bloco = novo.slice(
      novo.indexOf(ROTULO_INI),
      novo.indexOf(ROTULO_FIM) + ROTULO_FIM.length,
    );
    expect(bloco).toContain("e.nota = 'cadastrado pelo próprio corretor'");
    expect(bloco).toContain("_origem := 'Cadastro manual'");
    // só o código (o comentário cita "C2S" para explicar a regra)
    const codigo = bloco
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(codigo).toContain("_origem := 'Cadastro manual'");
    expect(codigo).not.toMatch(/C2S/);
    expect(corpo(mig)).toContain("'cadastrado pelo próprio corretor', _me);");
  });

  it("rollback de lead_c2s_aviso_texto = corpo de produção de 07/12 (md5 1aa57016...)", () => {
    const def = prod.replace(/;$/, "").replace("END $function$", "END $function$\n");
    expect(createHash("md5").update(def).digest("hex")).toBe("1aa570166d57185ef64719dbc5990817");
  });
});
