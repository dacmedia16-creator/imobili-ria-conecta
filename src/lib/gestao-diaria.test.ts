// Gestão Diária (t_3fb22707, spec t_b020837b): abas, seletor de mês e intervalo do mês (funções puras).
import { describe, expect, it } from "vitest";
import {
  abaCarreira,
  intervaloMes,
  mesPadrao,
  mesValido,
  mesesDisponiveis,
  rotuloMes,
  somarPorTipo,
} from "@/lib/gestao-diaria";
import { periodoAtual } from "@/lib/minha-carreira";
import { inicioSemana } from "@/lib/minha-carreira-diario";

describe("subaba de Minha carreira (?aba=)", () => {
  it("sem aba ou com aba inválida abre a Gestão Diária; o link antigo 'mais' abre Minha semana", () => {
    expect(abaCarreira(undefined)).toBe("gestao");
    expect(abaCarreira("xyz")).toBe("gestao");
    expect(abaCarreira(1)).toBe("gestao");
    expect(abaCarreira("gestao")).toBe("gestao");
    expect(abaCarreira("mais")).toBe("semana");
  });
});

describe("seletor de mês", () => {
  it("13 itens: mês atual primeiro, depois os 12 anteriores, com rótulo pt-BR", () => {
    const m = mesesDisponiveis("2026-12-07");
    expect(m).toHaveLength(13);
    expect(m[0]).toEqual({ valor: "2026-12", rotulo: "dezembro de 2026" });
    expect(m[1]).toEqual({ valor: "2026-11", rotulo: "novembro de 2026" });
    expect(m[12].valor).toBe("2025-12");
    expect(m[12].rotulo).toBe("dezembro de 2025");
    expect(new Set(m.map((x) => x.valor)).size).toBe(13);
  });

  it("virada de ano: janeiro de 2027 -> dezembro de 2026", () => {
    const m = mesesDisponiveis("2027-01-15");
    expect(m[0].rotulo).toBe("janeiro de 2027");
    expect(m[1]).toEqual({ valor: "2026-12", rotulo: "dezembro de 2026" });
    expect(m[12].valor).toBe("2026-01");
  });

  it("padrão = mês atual de São Paulo (fuso: 01/12 02:30 UTC ainda é 30/11 em SP)", () => {
    expect(mesPadrao("2026-12-07")).toBe("2026-12");
    const hojeSP = periodoAtual(new Date("2026-12-01T02:30:00Z")).hoje;
    expect(hojeSP).toBe("2026-11-30");
    expect(mesPadrao(hojeSP)).toBe("2026-11");
    expect(mesesDisponiveis(hojeSP)[0].rotulo).toBe("novembro de 2026");
  });

  it("rejeita mês fora da lista (13 meses atrás, futuro, texto)", () => {
    expect(mesValido("2026-12", "2026-12-07")).toBe(true);
    expect(mesValido("2025-12", "2026-12-07")).toBe(true);
    expect(mesValido("2025-11", "2026-12-07")).toBe(false);
    expect(mesValido("2027-01", "2026-12-07")).toBe(false);
    expect(mesValido("dezembro", "2026-12-07")).toBe(false);
    expect(mesValido(null, "2026-12-07")).toBe(false);
    expect(rotuloMes("abc")).toBe("abc");
  });
});

describe("intervalo do mês", () => {
  it("30, 31 e fevereiro (bissexto ou não)", () => {
    expect(intervaloMes("2026-11")).toEqual({ inicio: "2026-11-01", fim: "2026-11-30" });
    expect(intervaloMes("2026-12")).toEqual({ inicio: "2026-12-01", fim: "2026-12-31" });
    expect(intervaloMes("2028-02")).toEqual({ inicio: "2028-02-01", fim: "2028-02-29" });
    expect(intervaloMes("2027-02")).toEqual({ inicio: "2027-02-01", fim: "2027-02-28" });
    expect(intervaloMes("2026-13")).toBeNull();
    expect(intervaloMes("x")).toBeNull();
  });

  it("a semana que cruza o mês começa na segunda do mês anterior (não é cortada pelo mês)", () => {
    expect(inicioSemana("2026-12-02")).toBe("2026-11-30");
  });

  it("soma por tipo", () => {
    expect(
      somarPorTipo([
        { tipo: "ligacao", quantidade: 1 },
        { tipo: "ligacao", quantidade: "3" },
        { tipo: "v1", quantidade: 2 },
      ]),
    ).toEqual({ ligacao: 4, v1: 2 });
    expect(somarPorTipo(null)).toEqual({});
  });
});
