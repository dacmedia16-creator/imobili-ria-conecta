// Testemunhas extras (F3) e testemunhas digitadas sem CPF (F4) — lógica da tela (t_e0053841).
// Só mock do cliente supabase: sem rede, dados fictícios. Confere o PAYLOAD do rpc (chaves presentes/ausentes).
import { describe, expect, it, vi } from "vitest";
import {
  adicionarTestemunhaExtra,
  candidatosExtra,
  extrasProblemas,
  parseTestemunhas,
  removerTestemunhaExtra,
  resumoExtras,
  testemunhaExtraErros,
  testemunhaManualErros,
  testemunhasDigitadasOk,
  testemunhasParaPdf,
  usarTestemunhasAuto,
  bloqueioContratoSemCreci,
} from "./exclusive-clicksign";

const CAP = "11111111-1111-4111-8111-111111111111";
const base = (over: Record<string, unknown> = {}) => ({
  modo: "captador_corretor",
  aplica: true,
  ok: true,
  pode_gerir: true,
  pdf_gerado: true,
  pdf_ok: true,
  problemas: [],
  contrato: {
    id: "cap",
    nome: "Caio Comcreci",
    cpf: "98765432100",
    creci: "5-F",
    ok: true,
    falta: [],
  },
  corretor: {
    id: "g",
    nome: "Gina Gestora",
    cpf: "52998224725",
    ok: true,
    falta: [],
    origem: "equipe",
  },
  gestor: {
    id: "tl",
    nome: "Tiago Lider",
    cpf: "39053344705",
    ok: true,
    falta: [],
    origem: "escolhido",
  },
  ...over,
});
const extraBanco = [
  { id: "x1", nome: "Otavio Outro", origem: "usuario", ok: true, falta: [] },
  { id: "x2", nome: "Paula Avulsa Exemplo", origem: "manual", ok: true, falta: [] },
];

function dbMock(data: unknown = base({ extras: extraBanco })) {
  const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data, error: null }));
  return { db: { rpc } as unknown as Parameters<typeof adicionarTestemunhaExtra>[0], rpc };
}

describe("F3: testemunhas extras na tela (t_e0053841)", () => {
  it("parseTestemunhas lê as extras (só nome/origem) e o teto; resposta antiga = sem extras", () => {
    const t = parseTestemunhas(base({ extras: extraBanco, extras_max: 10 }))!;
    expect(t.extras).toEqual([
      { id: "x1", nome: "Otavio Outro", origem: "usuario", ok: true, falta: [] },
      { id: "x2", nome: "Paula Avulsa Exemplo", origem: "manual", ok: true, falta: [] },
    ]);
    expect(t.extrasMax).toBe(10);
    const antigo = parseTestemunhas(base())!;
    expect(antigo.extras).toEqual([]);
    expect(antigo.extrasMax).toBe(10);
  });

  it("adicionar pessoa do sistema: payload só com _id e _user (sem _nome/_email)", async () => {
    const { db, rpc } = dbMock();
    const t = await adicionarTestemunhaExtra(db, CAP, { userId: "u1" });
    expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_extra_adicionar", {
      _id: CAP,
      _user: "u1",
    });
    expect(Object.keys(rpc.mock.calls[0][1]).sort()).toEqual(["_id", "_user"]);
    expect(t?.extras).toHaveLength(2);
  });

  it("adicionar digitada: payload só com _id, _nome e _email (sem _user e sem CPF)", async () => {
    const { db, rpc } = dbMock();
    await adicionarTestemunhaExtra(db, CAP, { nome: "Paula Avulsa", email: "p@example.com" });
    const args = rpc.mock.calls[0][1];
    expect(Object.keys(args).sort()).toEqual(["_email", "_id", "_nome"]);
    expect(JSON.stringify(args)).not.toMatch(/cpf/i);
  });

  it("P20: remover chama a RPC com o id da extra e devolve a lista nova", async () => {
    const { db, rpc } = dbMock(base({ extras: [extraBanco[0]] }));
    const t = await removerTestemunhaExtra(db, CAP, "x2");
    expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_extra_remover", {
      _id: CAP,
      _extra: "x2",
    });
    expect(t?.extras?.map((x) => x.id)).toEqual(["x1"]);
  });

  it("P19: erro do banco vira Error com a mensagem (a tela mostra)", async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: {
        message:
          "Esta pessoa já assina este contrato (é proprietário do imóvel): escolha outra pessoa",
      },
    }));
    const db = { rpc } as unknown as Parameters<typeof adicionarTestemunhaExtra>[0];
    await expect(
      adicionarTestemunhaExtra(db, CAP, { nome: "Ana Dona", email: "ana@example.com" }),
    ).rejects.toThrow(/já assina este contrato/);
  });

  it("candidatos: lista sem e-mail nem CPF", async () => {
    const { db } = dbMock([
      { id: "u1", nome: "Otavio Outro", ok: true, falta: null },
      { id: "u2", nome: "Sem Email", ok: false, falta: "e-mail no cadastro" },
    ]);
    expect(await candidatosExtra(db, CAP)).toEqual([
      { id: "u1", nome: "Otavio Outro", ok: true, falta: null },
      { id: "u2", nome: "Sem Email", ok: false, falta: "e-mail no cadastro" },
    ]);
  });

  it("digitada: valida nome completo e e-mail (sem CPF)", () => {
    expect(testemunhaExtraErros({ nome: "Paula", email: "p@x" })).toEqual([
      "nome completo (nome e sobrenome)",
      "e-mail válido",
    ]);
    expect(testemunhaExtraErros({ nome: " Paula  Avulsa ", email: " P@Example.com " })).toEqual([]);
  });

  it("P21: resumo do envio cita as extras", () => {
    expect(resumoExtras(parseTestemunhas(base())!)).toBe("");
    expect(resumoExtras(parseTestemunhas(base({ extras: [extraBanco[0]] }))!)).toBe(
      " + 1 testemunha extra",
    );
    expect(resumoExtras(parseTestemunhas(base({ extras: extraBanco }))!)).toBe(
      " + 2 testemunhas extras",
    );
  });

  it("extra com conflito novo (marcada pelo banco): mensagem com o nome e o que fazer", () => {
    const t = parseTestemunhas(
      base({
        extras: [
          { ...extraBanco[0], ok: false, falta: ["ser outra pessoa (já é a testemunha 1)"] },
        ],
      }),
    )!;
    expect(extrasProblemas(t)).toEqual([
      "Testemunha extra Otavio Outro: falta ser outra pessoa (já é a testemunha 1). Remova e adicione outra pessoa.",
    ]);
    expect(extrasProblemas(parseTestemunhas(base({ extras: extraBanco }))!)).toEqual([]);
  });

  it("P11: extras não mudam o que vai impresso no PDF (só as testemunhas 1 e 2)", () => {
    const f = {
      testemunha_1: { nome: "", rg: "", cpf: "" },
      testemunha_2: { nome: "", rg: "", cpf: "" },
    };
    const sem = testemunhasParaPdf(f, parseTestemunhas(base())!);
    const com = testemunhasParaPdf(f, parseTestemunhas(base({ extras: extraBanco }))!);
    expect(com).toEqual(sem);
    expect(JSON.stringify(com)).not.toContain("Paula");
  });
});

describe("F4: testemunhas digitadas sem CPF (t_e0053841)", () => {
  it("P23: digitada só com nome + e-mail não pede CPF", () => {
    const t = parseTestemunhas(base({ modo: "sem_creci" }))!;
    expect(
      testemunhaManualErros({ nome: "Rita Digitada", cpf: "", email: "r@example.com" }, t),
    ).toEqual([]);
    expect(testemunhaManualErros({ nome: "Rita", cpf: "", email: "r@x" }, t)).toEqual([
      "nome com sobrenome",
      "e-mail válido",
    ]);
  });

  it("N21: ainda barra CPF (legado) igual ao do proprietário", () => {
    const t = parseTestemunhas(base({ modo: "sem_creci" }))!;
    expect(
      testemunhaManualErros(
        { nome: "Ana Dona", cpf: "111.444.777-35", email: "a@example.com" },
        t,
        {
          donos: ["11144477735"],
        },
      ),
    ).toContain("ser outra pessoa (não pode ser proprietário do imóvel)");
  });

  it("captador proprietário: as duas digitadas sem CPF valem e o PDF sai com CPF em branco", () => {
    const t = parseTestemunhas(
      base({
        modo: "padrao",
        captador_proprietario: true,
        contrato: null,
        corretor: { id: "", nome: "Bruna Uma", cpf: "", ok: true, falta: [], origem: "manual" },
        gestor: { id: "", nome: "Davi Dois", cpf: "", ok: true, falta: [], origem: "manual" },
      }),
    )!;
    expect(testemunhasDigitadasOk(t)).toBe(true);
    const pdf = testemunhasParaPdf(
      {
        testemunha_1: { nome: "x", rg: "1", cpf: "1" },
        testemunha_2: { nome: "y", rg: "", cpf: "" },
      },
      t,
    );
    expect(pdf.testemunha_1).toEqual({ nome: "Bruna Uma", rg: "", cpf: "" });
    expect(pdf.testemunha_2).toEqual({ nome: "Davi Dois", rg: "", cpf: "" });
  });

  it("captador com CRECI: testemunha 2 avulsa sem CPF vale (PDF com CPF em branco)", () => {
    const t = parseTestemunhas(
      base({
        gestor: { id: "", nome: "Paula Avulsa", cpf: "", ok: true, falta: [], origem: "manual" },
      }),
    )!;
    expect(usarTestemunhasAuto(t)).toBe(true);
    const pdf = testemunhasParaPdf(
      { testemunha_1: { nome: "", rg: "", cpf: "" }, testemunha_2: { nome: "", rg: "", cpf: "" } },
      t,
    );
    expect(pdf.testemunha_2).toEqual({ nome: "Paula Avulsa", rg: "", cpf: "" });
  });

  it("captador sem CRECI: testemunha 2 digitada sem CPF libera o PDF", () => {
    const t = parseTestemunhas(
      base({
        modo: "sem_creci",
        contrato: {
          id: "g",
          nome: "Gina Gestora",
          cpf: "52998224725",
          creci: "1-F",
          ok: true,
          falta: [],
        },
        corretor: { id: "cz", nome: "Silvia Semcreci", cpf: "11144477735", ok: true, falta: [] },
        gestor: { id: "", nome: "Rita Digitada", cpf: "", ok: true, falta: [], origem: "manual" },
      }),
    )!;
    expect(bloqueioContratoSemCreci(t, "")).toBeNull();
  });

  it("testemunha do CADASTRO sem CPF continua bloqueando (F4 vale só para as digitadas)", () => {
    const t = parseTestemunhas(
      base({
        gestor: {
          id: "tl",
          nome: "Tiago Lider",
          cpf: "",
          ok: true,
          falta: [],
          origem: "escolhido",
        },
      }),
    )!;
    expect(usarTestemunhasAuto(t)).toBe(false);
  });
});
