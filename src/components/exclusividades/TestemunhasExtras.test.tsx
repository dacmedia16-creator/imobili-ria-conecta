// @vitest-environment jsdom
// Tela "Mais testemunhas" (t_e0053841, F3) e testemunha digitada sem CPF (F4). Monta os blocos REAIS
// usados pela captação (TestemunhasAutomaticas / ContratoSemCreci) nos 4 modos, com o cliente
// supabase mockado (sem rede; dados fictícios), e confere o que aparece por papel e o payload do rpc.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { TestemunhasAutomaticas } from "./TestemunhasAutomaticas";
import { ContratoSemCreci } from "./ContratoSemCreci";
import { TestemunhaDigitadaForm } from "./TestemunhaDigitadaForm";
import { TestemunhasDaCaptacao } from "./TestemunhasDaCaptacao";
import {
  parseTestemunhas,
  testemunhasParaPdf,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";

afterEach(cleanup);
const CAP = "11111111-1111-4111-8111-111111111111";
const pessoa = (id: string, nome: string, over: Record<string, unknown> = {}) => ({
  id,
  nome,
  cpf: "52998224725",
  ok: true,
  falta: [],
  ...over,
});
const EXTRAS = [
  { id: "x1", nome: "Carla Teste", origem: "usuario", ok: true, falta: [] },
  { id: "x2", nome: "Davi Ficticio", origem: "manual", ok: true, falta: [] },
];
const MODOS: Record<string, Record<string, unknown>> = {
  padrao: {
    modo: "padrao",
    corretor: pessoa("c", "Ana Exemplo"),
    gestor: pessoa("g", "Bruno Modelo"),
  },
  sem_creci: {
    modo: "sem_creci",
    contrato: { ...pessoa("g", "Bruno Modelo"), creci: "1-F" },
    corretor: pessoa("c", "Ana Exemplo"),
    gestor: pessoa("", "Rita Digitada", { cpf: "", origem: "manual" }),
  },
  captador_corretor: {
    modo: "captador_corretor",
    contrato: { ...pessoa("c", "Ana Exemplo"), creci: "1-F" },
    corretor: pessoa("g", "Bruno Modelo", { origem: "equipe" }),
    gestor: pessoa("tl", "Tiago Lider", { origem: "escolhido" }),
  },
  proprietario: {
    modo: "padrao",
    captador_proprietario: true,
    corretor: pessoa("", "Bruna Uma", { cpf: "", origem: "manual" }),
    gestor: pessoa("", "Davi Dois", { cpf: "", origem: "manual" }),
  },
};
const tela = (modo: string, over: Record<string, unknown> = {}) =>
  parseTestemunhas({
    aplica: true,
    ok: true,
    problemas: [],
    pdf_gerado: true,
    pdf_ok: true,
    pode_gerir: true,
    extras: EXTRAS,
    extras_max: 10,
    ...MODOS[modo],
    ...over,
  })!;

function mockDb(resp: Record<string, unknown> = {}) {
  const rpc = vi.fn(async (fn: string, _args: Record<string, unknown>) => {
    if (fn in resp) {
      const r = resp[fn];
      return r instanceof Error
        ? { data: null, error: { message: r.message } }
        : { data: r, error: null };
    }
    return { data: [], error: null };
  });
  return { db: { rpc } as unknown as SupabaseClient, rpc };
}

function montar(
  modo: string,
  t: TestemunhasCaptacao,
  podeTrocar: boolean,
  db: SupabaseClient,
  onChange = vi.fn(),
) {
  const props = { db, captureId: CAP, testemunhas: t, podeTrocar, donos: [], onChange };
  // Mesmo roteamento da tela da captação (exclusividades.$id.tsx / ClicksignEnvio.tsx).
  return render(
    modo === "sem_creci" || modo === "proprietario" ? (
      <ContratoSemCreci {...props} />
    ) : (
      <TestemunhasAutomaticas {...props} />
    ),
  );
}

describe("Mais testemunhas: aparece nos 4 modos (t_e0053841)", () => {
  for (const modo of Object.keys(MODOS)) {
    it(`P17 [${modo}]: quem gere vê a lista (Testemunha 3, 4), etiquetas e o botão "Adicionar testemunha"`, () => {
      montar(modo, tela(modo), true, mockDb().db);
      const bloco = screen.getByTestId("testemunhas-extras");
      expect(bloco.textContent).toContain("Testemunha 3: Carla Teste");
      expect(bloco.textContent).toContain("Testemunha 4: Davi Ficticio");
      expect(bloco.textContent).toContain("Cadastrada");
      expect(bloco.textContent).toContain("Digitada");
      expect(screen.getByRole("button", { name: "+ Adicionar testemunha" })).toBeTruthy();
      expect(screen.getAllByRole("button", { name: /^Remover / })).toHaveLength(2);
      expect(bloco.textContent).not.toMatch(/@/);
    });

    it(`N19 [${modo}]: quem só vê enxerga só os nomes, sem botões`, () => {
      montar(modo, tela(modo, { pode_gerir: false }), true, mockDb().db);
      const bloco = screen.getByTestId("testemunhas-extras");
      expect(bloco.textContent).toContain("Carla Teste");
      expect(screen.queryByRole("button", { name: "+ Adicionar testemunha" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Remover / })).toBeNull();
      expect(screen.queryByTestId("extras-travado")).toBeNull();
    });

    it(`N20 [${modo}]: envelope ativo (não pode trocar): botões somem e o texto explica`, () => {
      montar(modo, tela(modo), false, mockDb().db);
      expect(screen.queryByRole("button", { name: "+ Adicionar testemunha" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Remover / })).toBeNull();
      expect(screen.getByTestId("extras-travado").textContent).toMatch(
        /Contrato já enviado: não dá mais para mudar as testemunhas/,
      );
    });
  }

  it("vazio: mostra 'Sem testemunhas extras'", () => {
    montar("padrao", tela("padrao", { extras: [] }), true, mockDb().db);
    expect(screen.getByTestId("extras-vazio").textContent).toBe("Sem testemunhas extras.");
  });

  it("imobiliária sem Clicksign na captação: o bloco não aparece", () => {
    montar("sem_creci", tela("sem_creci", { aplica: false }), true, mockDb().db);
    expect(screen.queryByTestId("testemunhas-extras")).toBeNull();
  });

  it("teto: com 10 extras o botão fica desligado e explica", () => {
    const dez = Array.from({ length: 10 }, (_, i) => ({
      id: `x${i}`,
      nome: `Extra ${i} Teste`,
      origem: "manual",
      ok: true,
      falta: [],
    }));
    montar("padrao", tela("padrao", { extras: dez }), true, mockDb().db);
    const b = screen.getByRole("button", { name: "+ Adicionar testemunha" }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(screen.getByTestId("testemunhas-extras").textContent).toMatch(
      /Já são 10 testemunhas extras/,
    );
  });
});

describe("Adicionar e remover (fluxo real com rpc mockado)", () => {
  it("pessoa do sistema em 3 toques: Adicionar → Pessoa do sistema → nome; payload só _id/_user", async () => {
    const novo = {
      ...MODOS.padrao,
      aplica: true,
      ok: true,
      problemas: [],
      pode_gerir: true,
      extras: [
        ...EXTRAS,
        { id: "x3", nome: "Elisa Exemplo", origem: "usuario", ok: true, falta: [] },
      ],
    };
    const { db, rpc } = mockDb({
      exclusive_testemunha_candidatos_extra: [
        { id: "u1", nome: "Elisa Exemplo", ok: true, falta: null },
        { id: "u2", nome: "Gil Teste", ok: false, falta: "e-mail no cadastro" },
      ],
      exclusive_testemunha_extra_adicionar: novo,
    });
    const onChange = vi.fn();
    montar("padrao", tela("padrao"), true, db, onChange);
    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar testemunha" }));
    fireEvent.click(screen.getByRole("button", { name: "Pessoa do sistema" }));
    const gil = (await screen.findByRole("button", {
      name: /Gil Teste — falta e-mail no cadastro/,
    })) as HTMLButtonElement;
    expect(gil.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Elisa Exemplo" }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const call = rpc.mock.calls.find((c) => c[0] === "exclusive_testemunha_extra_adicionar")!;
    expect(call[1]).toEqual({ _id: CAP, _user: "u1" });
    expect(onChange.mock.calls[0][0].extras.map((x: { nome: string }) => x.nome)).toContain(
      "Elisa Exemplo",
    );
  });

  it("P18: digitar na hora: sem campo CPF; e-mail type=email e inputMode=email; payload só _id/_nome/_email", async () => {
    const { db, rpc } = mockDb({
      exclusive_testemunha_extra_adicionar: { ...MODOS.padrao, extras: EXTRAS },
    });
    montar("padrao", tela("padrao"), true, db);
    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar testemunha" }));
    fireEvent.click(screen.getByRole("button", { name: "Digitar na hora" }));
    const form = screen.getByTestId("extras-digitar");
    expect(form.textContent).not.toMatch(/CPF/);
    const email = screen.getByLabelText("E-mail (recebe o link da assinatura)") as HTMLInputElement;
    expect(email.type).toBe("email");
    expect(email.inputMode).toBe("email");
    // Erro local antes do banco: sem sobrenome e e-mail inválido.
    fireEvent.change(screen.getByLabelText("Nome completo"), { target: { value: "Paula" } });
    fireEvent.change(email, { target: { value: "p@x" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar testemunha" }));
    expect(screen.getByRole("alert").textContent).toMatch(/nome completo.*e-mail válido/);
    expect(rpc).not.toHaveBeenCalledWith("exclusive_testemunha_extra_adicionar", expect.anything());
    fireEvent.change(screen.getByLabelText("Nome completo"), { target: { value: "Paula Avulsa" } });
    fireEvent.change(email, { target: { value: "paula@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar testemunha" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_extra_adicionar", {
        _id: CAP,
        _nome: "Paula Avulsa",
        _email: "paula@example.com",
      }),
    );
  });

  it("P19: erro do banco aparece como texto na tela, com saída (corrigir ou cancelar)", async () => {
    const { db } = mockDb({
      exclusive_testemunha_extra_adicionar: new Error(
        "Esta pessoa já assina este contrato (é proprietário do imóvel): escolha outra pessoa",
      ),
    });
    montar("padrao", tela("padrao"), true, db);
    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar testemunha" }));
    fireEvent.click(screen.getByRole("button", { name: "Digitar na hora" }));
    fireEvent.change(screen.getByLabelText("Nome completo"), { target: { value: "Ana Dona" } });
    fireEvent.change(screen.getByLabelText("E-mail (recebe o link da assinatura)"), {
      target: { value: "ana@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar testemunha" }));
    const alerta = await screen.findByText(/já assina este contrato/);
    expect(alerta.getAttribute("role")).toBe("alert");
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salvar testemunha" })).toBeTruthy();
  });

  it("lista do sistema falhou: mostra o erro e 'Tentar de novo' carrega de novo", async () => {
    let n = 0;
    const rpc = vi.fn(async (fn: string) => {
      if (fn === "exclusive_testemunha_candidatos_extra") {
        n += 1;
        return n === 1
          ? { data: null, error: { message: "Falha de rede" } }
          : { data: [{ id: "u1", nome: "Elisa Exemplo", ok: true, falta: null }], error: null };
      }
      return { data: null, error: null };
    });
    montar("padrao", tela("padrao"), true, { rpc } as unknown as SupabaseClient);
    fireEvent.click(screen.getByRole("button", { name: "+ Adicionar testemunha" }));
    fireEvent.click(screen.getByRole("button", { name: "Pessoa do sistema" }));
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Elisa Exemplo" })).toBeTruthy();
  });

  it("P20: Remover chama a RPC e atualiza a lista sem recarregar a página", async () => {
    const depois = {
      ...MODOS.padrao,
      aplica: true,
      ok: true,
      problemas: [],
      pode_gerir: true,
      extras: [EXTRAS[0]],
    };
    const { db, rpc } = mockDb({ exclusive_testemunha_extra_remover: depois });
    const Wrapper = () => {
      const [t, setT] = React.useState<TestemunhasCaptacao | null>(tela("padrao"));
      return (
        <TestemunhasAutomaticas
          db={db}
          captureId={CAP}
          testemunhas={t!}
          podeTrocar
          donos={[]}
          onChange={setT}
        />
      );
    };
    render(<Wrapper />);
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    await waitFor(() => expect(screen.queryByText(/Davi Ficticio/)).toBeNull());
    expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_extra_remover", {
      _id: CAP,
      _extra: "x2",
    });
    expect(screen.getByText(/Testemunha 3: Carla Teste/)).toBeTruthy();
  });
});

describe("Cartão real da captação: envio em curso e cancelamento", () => {
  for (const modo of ["padrao", "sem_creci"] as const) {
    it(`${modo}: trava os botões no sending mesmo com status enviada; cancelamento libera`, () => {
      const { db } = mockDb();
      const t = tela(modo, { envelope_ativo: true });
      const props = {
        db,
        captureId: CAP,
        testemunhas: t,
        donos: [],
        onChange: vi.fn(),
        status: "enviada",
        archived: false,
        envelopeAtivo: false,
        semCreci: modo === "sem_creci",
      };
      const { rerender } = render(<TestemunhasDaCaptacao {...props} />);
      expect(screen.getByTestId("extras-travado")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "+ Adicionar testemunha" })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Remover / })).toBeNull();
      rerender(<TestemunhasDaCaptacao {...props} testemunhas={tela(modo)} />);
      expect(screen.getByRole("button", { name: "+ Adicionar testemunha" })).toBeTruthy();
      expect(screen.getAllByRole("button", { name: /^Remover / })).toHaveLength(2);
      rerender(<TestemunhasDaCaptacao {...props} testemunhas={tela(modo)} envelopeAtivo />);
      expect(screen.queryByRole("button", { name: "+ Adicionar testemunha" })).toBeNull();
    });
  }
});

describe("F4: testemunha digitada 1/2 sem CPF (t_e0053841)", () => {
  for (const qual of [1, 2] as const) {
    it(`CPF legado da testemunha ${qual}: sem edição preserva; ao substituir envia CPF vazio`, async () => {
      const legado = { nome: "Pessoa Anterior", cpf: "52998224725", email: "antiga@example.com" };
      const outra = {
        nome: "Pessoa Complementar",
        cpf: "39053344705",
        email: "complementar@example.com",
      };
      const inicial = tela("proprietario", {
        manual_1: qual === 1 ? legado : outra,
        manual: qual === 2 ? legado : outra,
        corretor: pessoa("", qual === 1 ? legado.nome : outra.nome, {
          origem: "manual",
          cpf: qual === 1 ? legado.cpf : outra.cpf,
        }),
        gestor: pessoa("", qual === 2 ? legado.nome : outra.nome, {
          origem: "manual",
          cpf: qual === 2 ? legado.cpf : outra.cpf,
        }),
      });
      const atualizada = {
        ...MODOS.proprietario,
        aplica: true,
        ok: true,
        problemas: [],
        pdf_gerado: true,
        pdf_ok: true,
        manual_1: qual === 1 ? { nome: "Pessoa Nova", cpf: "", email: "nova@example.com" } : outra,
        manual: qual === 2 ? { nome: "Pessoa Nova", cpf: "", email: "nova@example.com" } : outra,
        corretor: pessoa("", qual === 1 ? "Pessoa Nova" : outra.nome, {
          origem: "manual",
          cpf: qual === 1 ? "" : outra.cpf,
        }),
        gestor: pessoa("", qual === 2 ? "Pessoa Nova" : outra.nome, {
          origem: "manual",
          cpf: qual === 2 ? "" : outra.cpf,
        }),
      };
      const { db, rpc } = mockDb({ exclusive_testemunha_manual_salvar: atualizada });
      const onChange = vi.fn();
      render(
        <TestemunhaDigitadaForm
          db={db}
          captureId={CAP}
          qual={qual}
          testemunhas={inicial}
          donos={[]}
          dica=""
          onChange={onChange}
        />,
      );
      const form = screen.getByTestId(`testemunha-${qual}-manual`);
      expect(form.textContent).not.toMatch(/CPF/);
      expect(
        screen.getByRole("button", { name: `Salvar testemunha ${qual}` }).hasAttribute("disabled"),
      ).toBe(true);
      expect(rpc).not.toHaveBeenCalled();
      expect((qual === 1 ? inicial.manual1 : inicial.manual)?.cpf).toBe(legado.cpf);
      const campos = {
        testemunha_1: { nome: "", rg: "", cpf: "" },
        testemunha_2: { nome: "", rg: "", cpf: "" },
      };
      // Sem salvar, o PDF legado continua com o CPF que já pertencia à pessoa anterior.
      expect(testemunhasParaPdf(campos, inicial)[`testemunha_${qual}`].cpf).toBe(legado.cpf);
      fireEvent.change(screen.getByLabelText("Nome completo"), {
        target: { value: "Pessoa Nova" },
      });
      fireEvent.change(screen.getByLabelText("E-mail (recebe o link da assinatura)"), {
        target: { value: "nova@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: `Salvar testemunha ${qual}` }));
      await waitFor(() =>
        expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_manual_salvar", {
          _id: CAP,
          _qual: qual,
          _nome: "Pessoa Nova",
          _cpf: "",
          _email: "nova@example.com",
        }),
      );
      expect(onChange).toHaveBeenCalled();
      const pdf = testemunhasParaPdf(campos, onChange.mock.calls[0][0]);
      expect(pdf[`testemunha_${qual}`]).toEqual({ nome: "Pessoa Nova", rg: "", cpf: "" });
      expect(pdf[`testemunha_${qual}`].cpf).not.toBe(legado.cpf);
    });
  }

  it("formulário só com nome + e-mail; salva sem CPF", async () => {
    const { db, rpc } = mockDb({
      exclusive_testemunha_manual_salvar: { ...MODOS.sem_creci, extras: [] },
    });
    render(
      <TestemunhaDigitadaForm
        db={db}
        captureId={CAP}
        qual={2}
        testemunhas={tela("sem_creci", { manual: null })}
        donos={[]}
        dica=""
        onChange={vi.fn()}
      />,
    );
    const form = screen.getByTestId("testemunha-2-manual");
    expect(form.querySelector("#t2-cpf")).toBeNull();
    expect(form.textContent).not.toMatch(/CPF/);
    fireEvent.change(screen.getByLabelText("Nome completo"), {
      target: { value: "Rita Digitada" },
    });
    fireEvent.change(screen.getByLabelText("E-mail (recebe o link da assinatura)"), {
      target: { value: "rita@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salvar testemunha 2" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("exclusive_testemunha_manual_salvar", {
        _id: CAP,
        _qual: 2,
        _nome: "Rita Digitada",
        _cpf: "",
        _email: "rita@example.com",
      }),
    );
  });
});
