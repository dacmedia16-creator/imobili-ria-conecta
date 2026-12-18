// Locação — "Prazo e vencimento" (t_0ee44044): isenção Sim/Não, vencimento em botões, início fora da Documentação.
import { describe, expect, it } from "vitest";
import { botaoVencimento, diaOutroOk, isencaoSalva, valorAoEscolherIsencao } from "./locacao-prazo";
import { CAMPOS_CONTRATO, CHAVES_CONTRATO, faltasContrato, valorOk } from "./locacao-contrato";
import { camposIniciais, faltasMontagem, textoContrato } from "./locacao-montagem";
import { casoContrato, DADOS_FICTICIOS } from "./__fixtures__/locacao-contrato-casos";

const TEM_ISENCAO = (p: string[]) => p.some((t) => /isen/i.test(t));

describe("vencimento em botões", () => {
  it("botão marca 5/10/15/20/25; valor antigo fora dos botões abre em Outro", () => {
    for (const d of ["5", "10", "15", "20", "25"]) expect(botaoVencimento(d)).toBe(d);
    expect(botaoVencimento("8")).toBe("outro");
    expect(botaoVencimento("28")).toBe("outro");
    expect(botaoVencimento("")).toBe("");
  });
  it("Outro: 1 a 28 vale; 0, 29, texto e vazio são barrados (tela e salvamento)", () => {
    expect(diaOutroOk("")).toBe(false); // vazio: a Documentação cobra como falta (valorOk deixa limpar o campo)
    for (const ok of ["1", "8", "28"]) {
      expect(diaOutroOk(ok)).toBe(true);
      expect(valorOk("dia_vencimento", ok)).toBe(true);
    }
    for (const ruim of ["0", "29", "abc", "1.5"]) {
      expect(diaOutroOk(ruim)).toBe(false);
      expect(valorOk("dia_vencimento", ruim)).toBe(false);
    }
  });
});

describe("isenção da multa", () => {
  it("Sim preenche 12 (ou mantém o salvo, ex. 6); Não grava vazio", () => {
    expect(valorAoEscolherIsencao(true, "")).toBe("12");
    expect(valorAoEscolherIsencao(true, "6")).toBe("6");
    expect(valorAoEscolherIsencao(false, "12")).toBe("");
  });
  it("valor salvo ≠ 12 abre em Sim; vazio não", () => {
    expect(isencaoSalva("6")).toBe("sim");
    expect(isencaoSalva("")).toBe("");
  });
  it("é o mesmo dado da montagem: chave aceita e valor validado", () => {
    expect(CHAVES_CONTRATO).toContain("isencao_multa_meses");
    expect(valorOk("isencao_multa_meses", "12")).toBe(true);
    expect(valorOk("isencao_multa_meses", "abc")).toBe(false);
    expect(valorOk("isencao_multa_meses", "1234")).toBe(false);
  });
  it("Sim/12 vindo da Documentação gera a cláusula; Não/vazio não gera", () => {
    const sim = casoContrato("fiador");
    const comSim = {
      ...sim.m,
      campos: { ...sim.m.campos },
      contrato: { ...sim.m.contrato, isencao_multa_meses: "12" },
    };
    const c1: Record<string, string> = { ...camposIniciais(sim.base, comSim), data: "2027-01-01" };
    expect(c1.isencao_multa_meses).toBe("12");
    expect(faltasMontagem(sim.base, comSim, c1)).toEqual([]); // com modelos: sem falta indevida (trava só sem modelos)
    const comNao = { ...comSim, contrato: { ...comSim.contrato, isencao_multa_meses: "" } };
    const c0: Record<string, string> = { ...camposIniciais(sim.base, comNao), data: "2027-01-01" };
    expect(c0.isencao_multa_meses ?? "").toBe("");
    const t1 = textoContrato(sim.base, comSim, c1).join("\n");
    const t0 = textoContrato(sim.base, comNao, c0).join("\n");
    expect(t1.length).toBeGreaterThan(t0.length); // a cláusula só entra com 12
  });
  it("o que já foi preenchido na montagem tem prioridade sobre a ficha", () => {
    const { base, m } = casoContrato("fiador");
    const mm = {
      ...m,
      campos: { ...m.campos, isencao_multa_meses: "6" },
      contrato: { ...m.contrato, isencao_multa_meses: "12" },
    };
    expect(camposIniciais(base, mm).isencao_multa_meses).toBe("6");
  });
  it('"" salvo na montagem = sem isenção: não volta o 12 da ficha, e o texto sai sem a cláusula', () => {
    const { base, m } = casoContrato("fiador");
    const mm = {
      ...m,
      campos: { ...m.campos, isencao_multa_meses: "" },
      contrato: { ...m.contrato, isencao_multa_meses: "12" },
    };
    const c: Record<string, string> = { ...camposIniciais(base, mm), data: "2027-01-01" };
    expect(c.isencao_multa_meses).toBe("");
    const ausente = {
      ...mm,
      campos: Object.fromEntries(
        Object.entries(m.campos).filter(([k]) => k !== "isencao_multa_meses"),
      ),
    };
    const c12: Record<string, string> = { ...camposIniciais(base, ausente), data: "2027-01-01" };
    expect(c12.isencao_multa_meses).toBe("12"); // chave ausente: pega a ficha
    const sem = textoContrato(base, mm, c).join("\n");
    const com = textoContrato(base, ausente, c12).join("\n");
    expect(com.length).toBeGreaterThan(sem.length);
  });
  it("trava sem modelos continua igual (isenção preenchida = revisão jurídica)", () => {
    const { base, m, c } = casoContrato("fiador");
    const semModelos = { ...m, modelos: undefined };
    const f = faltasMontagem(base, semModelos, { ...c, isencao_multa_meses: "12" });
    expect(f.some((t) => /condições diferentes/.test(t))).toBe(true);
  });
});

describe("início do contrato", () => {
  it("não é cobrado nem listado na Documentação, mas a chave segue válida (dado salvo preservado)", () => {
    expect(CAMPOS_CONTRATO.filter((c) => c.secao === "prazo").map((c) => c.k)).toEqual([
      "prazo_meses",
      "isencao_multa_meses",
      "dia_vencimento",
    ]);
    expect(CHAVES_CONTRATO).toContain("inicio");
    expect(valorOk("inicio", "2027-01-01")).toBe(true);
    const f = faltasContrato("residencial", "fiador", {});
    expect(f).not.toContain("início do contrato");
    expect(f).toContain("prazo (meses)");
  });
  it("a montagem segue exigindo o início (início inválido)", () => {
    const { base, m, c } = casoContrato("fiador");
    const f = faltasMontagem(
      base,
      { ...m, contrato: { ...m.contrato, inicio: "" } },
      { ...c, d_inicio: "" },
    );
    expect(f).toContain("início inválido");
    expect(DADOS_FICTICIOS.inicio).toBe("2027-01-01");
  });
  it("isenção não vira falta da Documentação (é opcional)", () => {
    expect(TEM_ISENCAO(faltasContrato("residencial", "fiador", {}))).toBe(false);
  });
});
