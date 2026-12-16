// t_fee4419c (F3b): lógica pura da tela do lote. Dados fictícios.
import { describe, expect, it } from "vitest";
import {
  criarSequencia,
  descreverImpedimento,
  ehEstado,
  ehPrevia,
  ErroLote,
  mesmoConjunto,
  motivoParaIniciar,
  normalizarEstado,
  normalizarPrevia,
  proximaOportunidade,
  situacaoLote,
  type EstadoLote,
  type PreviaLote,
} from "@/lib/leads-reativo-lote";

const previaOk = (n = 2): PreviaLote => ({
  opcoes: [],
  exclusoes: {},
  selecionados: Array.from({ length: n }, (_, i) => ({
    id: `id${i}`,
    nome: `Cliente ${i}`,
    primeira: "Olá!",
    lembrete: "Ainda posso ajudar?",
  })),
  saldo: 50 - n,
  impedimento: null,
  revisao: "rev-1",
});
const estadoBase = (o: Partial<EstadoLote> = {}): EstadoLote => ({
  lote: "l1",
  total: 2,
  restantes: 2,
  bloqueados: 0,
  aceitos: 0,
  falhas: 0,
  inconclusivos: 0,
  comprometidos: 0,
  chips: [],
  estado: "horario",
  proxima: null,
  motivos: {},
  ...o,
});
const base = (o: object = {}) => ({
  marcados: ["id0", "id1"],
  previa: previaOk(),
  idsDaPrevia: ["id1", "id0"],
  consultando: false,
  iniciando: false,
  desligado: false,
  loteIniciado: false,
  ...o,
});

describe("normalizarPrevia", () => {
  it("aceita prévia completa", () => {
    const p = normalizarPrevia({
      ...previaOk(),
      opcoes: [{ id: "a", nome: "A", data_arquivo: null }],
    });
    expect(ehPrevia(p)).toBe(true);
  });
  it("só impedimento vira recusa", () => {
    const p = normalizarPrevia({ impedimento: "desligado" });
    expect(ehPrevia(p)).toBe(false);
  });
  it("formato inesperado é erro, nunca lista vazia", () => {
    expect(() => normalizarPrevia(null)).toThrow(ErroLote);
    expect(() => normalizarPrevia({})).toThrow(ErroLote);
    expect(() => normalizarPrevia({ opcoes: "x", selecionados: [] })).toThrow(ErroLote);
    expect(() => normalizarPrevia({ opcoes: [], selecionados: [], saldo: "7" })).toThrow(ErroLote);
  });
});

describe("normalizarEstado", () => {
  it("aceita estado e recusa", () => {
    expect(ehEstado(normalizarEstado(estadoBase()))).toBe(true);
    expect(ehEstado(normalizarEstado({ impedimento: "revisao" }))).toBe(false);
  });
  it("campo numérico ausente é erro (não vira zero)", () => {
    const { total: _t, ...semTotal } = estadoBase();
    expect(() => normalizarEstado(semTotal)).toThrow(ErroLote);
    expect(() => normalizarEstado("x")).toThrow(ErroLote);
  });
  it("42501 marca semAcesso", () => {
    expect(new ErroLote("x", "42501").semAcesso).toBe(true);
    expect(new ErroLote("x", "XX000").semAcesso).toBe(false);
  });
});

describe("impedimentos", () => {
  it.each([
    "titular",
    "preparo",
    "fonte",
    "conciliacao",
    "limite",
    "lote_fechado",
    "revisao",
    "desligado",
  ])("%s tem motivo e saída", (c) => {
    const d = descreverImpedimento(c);
    expect(d.motivo.length).toBeGreaterThan(10);
    expect(d.saida.length).toBeGreaterThan(3);
  });
  it("código desconhecido não some", () => {
    expect(descreverImpedimento("zzz").motivo).toMatch(/Nada foi enviado/);
  });
});

describe("motivoParaIniciar", () => {
  it("habilita só com prévia válida, não vazia e atual", () => {
    expect(motivoParaIniciar(base())).toBeNull();
  });
  it("sem marcados", () => {
    expect(motivoParaIniciar(base({ marcados: [], previa: null }))).toMatch(/Marque/);
  });
  it("consultando ou conjunto diferente = não atual", () => {
    expect(motivoParaIniciar(base({ consultando: true }))).toMatch(/Conferindo/);
    expect(motivoParaIniciar(base({ idsDaPrevia: ["id0"] }))).toMatch(/Conferindo/);
  });
  it("impedimento da prévia, sem revisão, vazia", () => {
    expect(motivoParaIniciar(base({ previa: { ...previaOk(), impedimento: "limite" } }))).toMatch(
      /50/,
    );
    expect(motivoParaIniciar(base({ previa: { ...previaOk(), revisao: null } }))).toMatch(
      /não está pronta/,
    );
    expect(
      motivoParaIniciar(base({ previa: previaOk(0), marcados: ["id0"], idsDaPrevia: ["id0"] })),
    ).toMatch(/não está pronta/);
  });
  it("desligado, lote iniciado e início em curso", () => {
    expect(motivoParaIniciar(base({ desligado: true }))).toMatch(/desligados/);
    expect(motivoParaIniciar(base({ loteIniciado: true }))).toMatch(/já foi iniciado/);
    expect(motivoParaIniciar(base({ iniciando: true }))).toMatch(/aguarde/);
  });
});

describe("sequência (prévia antiga não sobrepõe a atual)", () => {
  it("só o último número vale", () => {
    const s = criarSequencia();
    const a = s.proximo();
    const b = s.proximo();
    expect(s.vale(a)).toBe(false);
    expect(s.vale(b)).toBe(true);
    s.invalidar();
    expect(s.vale(b)).toBe(false);
  });
  it("mesmoConjunto ignora ordem", () => {
    expect(mesmoConjunto(["a", "b"], ["b", "a"])).toBe(true);
    expect(mesmoConjunto(["a"], ["a", "b"])).toBe(false);
  });
});

describe("situacaoLote", () => {
  // sexta 2027-05-07 12:00 SP; segunda 2027-05-10 09:00 SP
  const agora = new Date("2027-05-07T15:00:00Z");
  it("espera não é falha", () => {
    const s = situacaoLote(
      estadoBase({ estado: "horario", proxima: "2027-05-10T12:00:00Z" }),
      agora,
    );
    expect(s.texto).toBe("Aguardando horário · segunda às 9h");
    expect(s.tom).toBe("amber");
  });
  it.each([
    ["intervalo", "Aguardando intervalo"],
    ["cota", "Cota de hoje atingida"],
    ["pausa", "Chip pausado"],
    ["andamento", "Em andamento"],
    ["encerrado", "Encerrado"],
  ])("%s", (e, t) => {
    expect(situacaoLote(estadoBase({ estado: e }), agora).texto).toBe(t);
  });
  it("estado desconhecido = parado, em vermelho", () => {
    expect(situacaoLote(estadoBase({ estado: "titular" }), agora).tom).toBe("red");
  });
  it("hoje/amanhã em São Paulo na virada do dia UTC", () => {
    // 23h SP de sexta = sábado 02:00Z; 9h de sábado SP = 12:00Z
    const noite = new Date("2027-05-08T02:00:00Z");
    expect(proximaOportunidade("2027-05-08T12:00:00Z", noite)).toBe("amanhã às 9h");
    expect(proximaOportunidade("2027-05-07T22:00:00Z", noite)).toBe("hoje às 19h");
    expect(proximaOportunidade(null, noite)).toBe("");
  });
});
