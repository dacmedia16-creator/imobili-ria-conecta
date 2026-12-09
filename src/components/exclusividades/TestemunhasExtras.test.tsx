// @vitest-environment jsdom
// Tela "Mais testemunhas" (t_e0053841, F3) e testemunha digitada sem CPF (F4). Monta os blocos REAIS
// usados pela captação (TestemunhasAutomaticas / ContratoSemCreci) nos 4 modos, com o cliente
// supabase mockado (sem rede; dados fictícios), e confere o que aparece por papel e o payload do rpc.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { TestemunhasAutomaticas } from "./TestemunhasAutomaticas";
import { ContratoSemCreci } from "./ContratoSemCreci";
import { TestemunhaDigitadaForm } from "./TestemunhaDigitadaForm";
import { TestemunhasDaCaptacao } from "./TestemunhasDaCaptacao";
import {
  TestemunhasExtras,
  TEXTO_REMOVER_TESTEMUNHA_CADASTRADA,
  TEXTO_REMOVER_TESTEMUNHA_DIGITADA,
} from "./TestemunhasExtras";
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
    // Fatia 3 (t_52f3e05b): Remover agora pergunta antes; aqui a pessoa responde "Sim".
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    await waitFor(() => expect(screen.queryByText(/Davi Ficticio/)).toBeNull());
    expect(confirmar).toHaveBeenCalledTimes(1);
    confirmar.mockRestore();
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

// =====================================================================================================
// Fatia 3 da SPEC t_1877a57d (cartão t_52f3e05b, item 4, decisão P4): "Remover" pede confirmação antes.
// Molde do kit (modelo-rota-real.test.ts): componente REAL (TestemunhasDaCaptacao → TestemunhasAutomaticas
// → TestemunhasExtras, como a rota exclusividades.$id.tsx monta), supabase-js REAL (createClient) e SÓ o
// `fetch` falso, que registra cada POST do PostgREST. Dados fictícios. TOTAL esperado = 8 (T1–T8 da §10),
// conferido no fim (afterAll). A matriz do T8 espelha, linha a linha, a suíte SQL
// supabase/tests/captacao_testemunha_remover_matriz.sql (16/16 contra a guarda real do banco).
// =====================================================================================================
const TEXTO_CADASTRADA_SPEC = "Remover Carla Teste da lista de quem vai assinar?";
const TEXTO_DIGITADA_SPEC =
  "Remover Davi Ficticio da lista de quem vai assinar? Para voltar, será preciso digitar o nome e o e-mail de novo.";
const TOTAL_FATIA3 = 8;
let executadosFatia3 = 0;

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
const RPC_REMOVER = "/rest/v1/rpc/exclusive_testemunha_extra_remover";
const RPC_LER = "/rest/v1/rpc/exclusive_testemunhas";
type ChamadaRede = { url: string; metodo: string; corpo: unknown; sub: string | null };
let rede: ChamadaRede[] = [];
let foraDoSupabase = 0;
// Resposta do "banco" por rota e por quem chama (sub do JWT). Status ≠ 2xx = erro do PostgREST.
let banco: (
  url: string,
  sub: string | null,
  corpo: unknown,
) => { status: number; body: unknown } = () => ({ status: 404, body: {} });
const subDoJwt = (auth: string | null) => {
  const tok = auth?.replace(/^Bearer\s+/i, "") ?? "";
  const meio = tok.split(".")[1] ?? "";
  return meio.startsWith("u-") ? meio.slice(2) : null; // chave pública (sem login) não tem sub
};
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    foraDoSupabase++;
    return new Response("{}", { status: 599 });
  }
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const caminho = url.slice(URL_SB.length).split("?")[0];
  const corpo = init?.body ? JSON.parse(String(init.body)) : null;
  const sub = subDoJwt(headers.get("authorization"));
  rede.push({ url: caminho, metodo: init?.method ?? "GET", corpo, sub });
  const r = banco(caminho, sub, corpo);
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
/** Cliente igual ao do app: supabase-js de verdade, chave pública fictícia, JWT de quem age (ou nenhum). */
function clienteComo(uid: string | null): SupabaseClient {
  return createClient(URL_SB, "sb_publishable_teste_ficticio", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: fetchFalso as unknown as typeof fetch,
      ...(uid ? { headers: { Authorization: `Bearer cabecalho.u-${uid}.assinatura` } } : {}),
    },
  }) as unknown as SupabaseClient;
}
const postsRemover = () => rede.filter((c) => c.url === RPC_REMOVER);
const erroPg = (status: number, code: string, message: string) => ({
  status,
  body: { code, message, details: null, hint: null },
});
const respostaTela = (over: Record<string, unknown> = {}) => ({
  ...MODOS.padrao,
  aplica: true,
  ok: true,
  problemas: [],
  pdf_gerado: true,
  pdf_ok: true,
  pode_gerir: true,
  extras: EXTRAS,
  extras_max: 10,
  ...over,
});

/** Monta o cartão REAL da captação com estado (onChange troca as testemunhas, como a rota). */
function montarCartao(db: SupabaseClient, inicial: TestemunhasCaptacao) {
  const onChange = vi.fn();
  const Wrapper = () => {
    const [t, setT] = React.useState<TestemunhasCaptacao>(inicial);
    return (
      <TestemunhasDaCaptacao
        db={db}
        captureId={CAP}
        testemunhas={t}
        donos={[]}
        status="enviada"
        archived={false}
        envelopeAtivo={false}
        semCreci={false}
        onChange={(n: TestemunhasCaptacao | null) => {
          onChange(n);
          if (n) setT(n);
        }}
      />
    );
  };
  render(<Wrapper />);
  return { onChange };
}

describe("Fatia 3 — Remover testemunha extra pede confirmação (t_52f3e05b)", () => {
  beforeEach(() => {
    rede = [];
    foraDoSupabase = 0;
    banco = () => ({ status: 404, body: {} });
    vi.stubGlobal("fetch", fetchFalso); // qualquer fetch fora do cliente também é contado
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(foraDoSupabase).toBe(0);
  });
  // Fail-closed: prova que os 8 rodaram (it.skip, filtro ou teste a menos derrubam a suíte).
  afterAll(() => {
    expect(executadosFatia3).toBe(TOTAL_FATIA3);
  });

  it("T1: Remover abre a confirmação e NÃO faz POST de remoção antes da resposta", async () => {
    executadosFatia3++;
    banco = (url) =>
      url === RPC_REMOVER ? erroPg(400, "P0001", "não devia") : { status: 404, body: {} };
    let postsNaHora = -1;
    const confirmar = vi.spyOn(window, "confirm").mockImplementation(() => {
      postsNaHora = postsRemover().length; // nada enviado enquanto a pergunta está aberta
      return false;
    });
    montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(postsNaHora).toBe(0);
    await new Promise((r) => setTimeout(r, 20));
    expect(rede).toHaveLength(0);
  });

  it("T2: Voltar (Cancelar) na confirmação: nada muda, nenhuma chamada de rede, nenhum aviso", async () => {
    executadosFatia3++;
    const { toast } = await import("sonner");
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { onChange } = montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Carla Teste" }));
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(rede).toHaveLength(0);
    expect(fetchFalso).not.toHaveBeenCalledWith(
      expect.stringContaining(RPC_REMOVER),
      expect.anything(),
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    const bloco = screen.getByTestId("testemunhas-extras");
    expect(bloco.textContent).toContain("Testemunha 3: Carla Teste");
    expect(bloco.textContent).toContain("Testemunha 4: Davi Ficticio");
    expect(screen.getAllByRole("button", { name: /^Remover / })).toHaveLength(2);
  });

  it('T3: Sim: exatamente 1 POST com _id/_extra e toast "Testemunha removida."', async () => {
    executadosFatia3++;
    const { toast } = await import("sonner");
    vi.mocked(toast.success).mockClear();
    banco = (url) =>
      url === RPC_REMOVER
        ? { status: 200, body: respostaTela({ extras: [EXTRAS[0]] }) }
        : { status: 404, body: {} };
    vi.spyOn(window, "confirm").mockReturnValue(true);
    montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    await waitFor(() => expect(screen.queryByText(/Davi Ficticio/)).toBeNull());
    expect(rede).toEqual([
      { url: RPC_REMOVER, metodo: "POST", corpo: { _id: CAP, _extra: "x2" }, sub: "gestor-a" },
    ]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Testemunha removida.");
    expect(screen.getByText(/Testemunha 3: Carla Teste/)).toBeTruthy();
  });

  it("T4: cadastrada — texto exato da §4", () => {
    executadosFatia3++;
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Carla Teste" }));
    expect(confirmar).toHaveBeenCalledWith(TEXTO_CADASTRADA_SPEC);
    // A tela usa a mesma constante exportada (mesmo texto na tela e no teste).
    expect(TEXTO_REMOVER_TESTEMUNHA_CADASTRADA("Carla Teste")).toBe(TEXTO_CADASTRADA_SPEC);
    expect(rede).toHaveLength(0);
  });

  it("T5: digitada — texto exato da §4, avisando que será preciso digitar de novo", () => {
    executadosFatia3++;
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    expect(confirmar).toHaveBeenCalledWith(TEXTO_DIGITADA_SPEC);
    expect(TEXTO_REMOVER_TESTEMUNHA_DIGITADA("Davi Ficticio")).toBe(TEXTO_DIGITADA_SPEC);
    expect(TEXTO_DIGITADA_SPEC).toContain("digitar o nome e o e-mail de novo");
    expect(rede).toHaveLength(0);
  });

  it("T6: remoção falha (erro do PostgREST) → a pessoa continua na lista, com a mensagem de hoje", async () => {
    executadosFatia3++;
    const { toast } = await import("sonner");
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    // Erro técnico em inglês: a tela não o mostra; usa a frase de hoje do componente.
    banco = (url) =>
      url === RPC_REMOVER
        ? erroPg(500, "XX000", "internal server error")
        : { status: 404, body: {} };
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { onChange } = montarCartao(clienteComo("gestor-a"), tela("padrao"));
    fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith("Não foi possível remover a testemunha");
    expect(postsRemover()).toHaveLength(1);
    expect(postsRemover()[0].corpo).toEqual({ _id: CAP, _extra: "x2" });
    expect(onChange).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    const bloco = screen.getByTestId("testemunhas-extras");
    expect(bloco.textContent).toContain("Testemunha 3: Carla Teste");
    expect(bloco.textContent).toContain("Testemunha 4: Davi Ficticio");
    // Botão volta a funcionar (não fica travado em "busy").
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Remover Davi Ficticio" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  });

  it("T7: alvo Remover ≥ 44 px medido no Chrome real a 390 px (CSS real do projeto, dados fictícios)", async () => {
    executadosFatia3++;
    const m = await medirRemoverNoChrome390();
    console.log("T7 medida Chrome 390px (dados fictícios):", JSON.stringify(m));
    expect(m.viewport).toBe(390);
    expect(m.botoes).toHaveLength(2);
    for (const b of m.botoes) {
      expect(b.altura).toBeGreaterThanOrEqual(44);
      expect(b.largura).toBeGreaterThanOrEqual(44);
      expect(b.direita).toBeLessThanOrEqual(390); // não sai da tela
    }
    expect(m.rolagemHorizontal).toBe(false);
  }, 60000);

  // T8: matriz §6 "Remover testemunha extra (item 4)", 8 papéis. Cada linha:
  //  1) a tela carrega as testemunhas pelo loader REAL (testemunhasCaptacao → POST exclusive_testemunhas
  //     com o JWT de quem abre); o "banco" responde o que a guarda real responde a esse papel — provado
  //     contra o PostgreSQL na suíte captacao_testemunha_remover_matriz.sql (mesmos rótulos);
  //  2) null (erro/sem acesso) = a rota não monta o cartão (`testemunhas && …` em exclusividades.$id.tsx);
  //  3) negativos: sem botão Remover, sem confirmação, zero POST de remoção;
  //     positivos (`gerir`): botão existe e "Sim" faz 1 POST com o JWT de quem age.
  //  Rota: o só-Locação é desviado de /exclusividades/$id antes da tela (destinoLocacao), e sem sessão a
  //  rota /_authenticated redireciona para /auth; mesmo que chegassem, o banco nega (linhas abaixo).
  const ORG_A = "org-a";
  const ORG_B = "org-b";
  type LinhaMatriz = {
    papel: string;
    uid: string | null;
    org: string | null;
    banco: "gerir" | "ver" | "nao_disponivel" | "sem_login";
    espera: "remove" | "nao_ve_botao";
  };
  const MATRIZ_REMOVER: LinhaMatriz[] = [
    {
      papel: "captador (corretor)",
      uid: "captador-a",
      org: ORG_A,
      banco: "ver",
      espera: "nao_ve_botao",
    },
    {
      papel: "outro corretor",
      uid: "corretor-a2",
      org: ORG_A,
      banco: "nao_disponivel",
      espera: "nao_ve_botao",
    },
    {
      papel: "locação",
      uid: "locacao-a",
      org: ORG_A,
      banco: "nao_disponivel",
      espera: "nao_ve_botao",
    },
    {
      papel: "outra imobiliária (corretor)",
      uid: "corretor-b",
      org: ORG_B,
      banco: "nao_disponivel",
      espera: "nao_ve_botao",
    },
    { papel: "sem login", uid: null, org: null, banco: "sem_login", espera: "nao_ve_botao" },
    { papel: "gestor", uid: "gestor-a", org: ORG_A, banco: "gerir", espera: "remove" },
    { papel: "admin", uid: "admin-a", org: ORG_A, banco: "gerir", espera: "remove" },
    { papel: "MAX (super_admin)", uid: "max-a", org: ORG_A, banco: "gerir", espera: "remove" },
  ];

  it("T8 (negativo): sem permissão de gerir o botão Remover não existe — matriz §6 por papel, org e sessão", async () => {
    executadosFatia3++;
    const { testemunhasCaptacao } = await import("@/lib/exclusive-clicksign");
    const { destinoLocacao } = await import("@/lib/papel-locacao");
    // Locação na rota real: desviada antes de abrir a captação.
    expect(destinoLocacao(["locacao"], `/exclusividades/${CAP}`)).not.toBeNull();
    expect(destinoLocacao(["gestor"], `/exclusividades/${CAP}`)).toBeNull();
    expect(MATRIZ_REMOVER.map((l) => l.papel)).toHaveLength(8);
    const resultado: string[] = [];
    for (const l of MATRIZ_REMOVER) {
      cleanup();
      rede = [];
      const porSub = new Map(MATRIZ_REMOVER.filter((x) => x.uid).map((x) => [x.uid, x]));
      banco = (url, sub) => {
        const quem = sub ? porSub.get(sub) : undefined;
        if (!quem) return erroPg(401, "42501", "permission denied for function"); // sem JWT de usuário
        if (url === RPC_LER) {
          if (quem.banco === "nao_disponivel")
            return erroPg(400, "P0001", "Captação não disponível");
          return { status: 200, body: respostaTela({ pode_gerir: quem.banco === "gerir" }) };
        }
        if (url === RPC_REMOVER) {
          if (quem.banco !== "gerir") return erroPg(400, "P0001", "Apenas quem gere");
          return { status: 200, body: respostaTela({ extras: [EXTRAS[0]] }) };
        }
        return { status: 404, body: {} };
      };
      const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
      const db = clienteComo(l.uid);
      const t = await testemunhasCaptacao(db, CAP);
      // A leitura saiu com o JWT de quem abriu (ou sem JWT de usuário).
      expect(
        rede.filter((c) => c.url === RPC_LER).map((c) => c.sub),
        l.papel,
      ).toEqual([l.uid]);
      if (t) montarCartao(db, t); // null = a rota não monta o cartão
      const botoes = screen.queryAllByRole("button", { name: /^Remover / });
      if (l.espera === "nao_ve_botao") {
        expect(botoes, l.papel).toHaveLength(0);
        if (l.banco === "ver") {
          // Só acompanha: vê os nomes, nenhum botão no bloco.
          const bloco = screen.getByTestId("testemunhas-extras");
          expect(bloco.textContent).toContain("Testemunha 4: Davi Ficticio");
          expect(bloco.querySelectorAll("button"), l.papel).toHaveLength(0);
        } else {
          expect(t, l.papel).toBeNull();
          expect(screen.queryByTestId("testemunhas-extras"), l.papel).toBeNull();
        }
        await new Promise((r) => setTimeout(r, 5));
        expect(confirmar, l.papel).not.toHaveBeenCalled();
        expect(postsRemover(), l.papel).toHaveLength(0);
      } else {
        expect(botoes, l.papel).toHaveLength(2);
        fireEvent.click(screen.getByRole("button", { name: "Remover Davi Ficticio" }));
        await waitFor(() => expect(screen.queryByText(/Davi Ficticio/)).toBeNull());
        expect(confirmar, l.papel).toHaveBeenCalledTimes(1);
        expect(postsRemover(), l.papel).toEqual([
          { url: RPC_REMOVER, metodo: "POST", corpo: { _id: CAP, _extra: "x2" }, sub: l.uid },
        ]);
      }
      confirmar.mockRestore();
      resultado.push(`${l.papel}:${l.espera}`);
    }
    // Todas as 8 células conferidas (nenhuma pulada).
    expect(resultado).toEqual(MATRIZ_REMOVER.map((l) => `${l.papel}:${l.espera}`));
  });
});

/**
 * T7: renderiza o componente REAL (renderToStaticMarkup) com o CSS REAL do projeto (src/styles.css
 * compilado pelo tailwindcss do repo, só com as classes usadas) e abre no Google Chrome headless com
 * janela de 390 px. Um script na página mede getBoundingClientRect de cada "Remover" e grava o JSON no
 * DOM, que volta pelo --dump-dom. Sem Chrome = o teste FALHA (não pula). CHROME=<caminho> troca o binário.
 */
async function medirRemoverNoChrome390(): Promise<{
  viewport: number;
  rolagemHorizontal: boolean;
  botoes: { altura: number; largura: number; direita: number }[];
}> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { compile } = await import("tailwindcss");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const raiz = process.cwd();
  const nm = (p: string) => path.join(raiz, "node_modules", p);
  // Nomes longos de propósito, para o pior caso de quebra de linha no celular.
  const t = tela("padrao", {
    extras: [
      { id: "x1", nome: "Carla Teste da Silva Exemplo", origem: "usuario", ok: true, falta: [] },
      { id: "x2", nome: "Davi Ficticio de Souza Modelo", origem: "manual", ok: true, falta: [] },
    ],
  });
  const html = renderToStaticMarkup(
    <TestemunhasExtras
      db={{} as SupabaseClient}
      captureId={CAP}
      testemunhas={t}
      podeTrocar
      onChange={() => {}}
    />,
  );
  const classes = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g))
    for (const c of m[1].split(/\s+/)) classes.add(c);
  const estilos = path.join(raiz, "src/styles.css");
  const compilado = await compile(fs.readFileSync(estilos, "utf8"), {
    base: path.dirname(estilos),
    from: estilos,
    loadStylesheet: async (id: string, base: string) => {
      const arq =
        id === "tailwindcss"
          ? nm("tailwindcss/index.css")
          : id === "tw-animate-css"
            ? nm("tw-animate-css/dist/tw-animate.css")
            : path.resolve(base, id);
      return { path: arq, base: path.dirname(arq), content: fs.readFileSync(arq, "utf8") };
    },
  });
  const css = compilado.build([...classes]);
  // O Chrome headless não abre janela com menos de 500 px; por isso a tela vai num iframe de 390 px,
  // que é um viewport próprio de 390 px (media queries como max-md: valem para ele).
  const tela390 = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head>
<body class="bg-background text-foreground"><main class="p-4">${html}</main></body></html>`;
  const pagina = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head>
<body><iframe id="cel" style="width:390px;height:844px;border:0"></iframe>
<script>
document.getElementById('cel').srcdoc=${JSON.stringify(tela390).replace(/</g, "\\u003c")};
document.getElementById('cel').addEventListener('load',()=>{
const w=document.getElementById('cel').contentWindow,d=w.document;
const b=[...d.querySelectorAll('button')].filter(e=>e.textContent.trim()==='Remover')
  .map(e=>{const r=e.getBoundingClientRect();return{altura:r.height,largura:r.width,direita:r.right};});
const p=document.createElement('pre');p.id='medida';
p.textContent=JSON.stringify({viewport:w.innerWidth,
  rolagemHorizontal:d.documentElement.scrollWidth>w.innerWidth,botoes:b});
document.body.appendChild(p);});
</script></body></html>`;
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "t7-remover-"));
  try {
    const arq = path.join(pasta, "t7.html");
    fs.writeFileSync(arq, pagina);
    const saida = execFileSync(
      process.env.CHROME || "google-chrome",
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--hide-scrollbars",
        "--no-first-run",
        `--user-data-dir=${path.join(pasta, "perfil")}`,
        "--window-size=390,844",
        "--force-device-scale-factor=1",
        "--dump-dom",
        `file://${arq}`,
      ],
      { encoding: "utf8", timeout: 45000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const m = saida.match(/<pre id="medida">([^<]*)<\/pre>/);
    if (!m) throw new Error("Chrome não devolveu a medição");
    return JSON.parse(m[1].replace(/&quot;/g, '"'));
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
}
