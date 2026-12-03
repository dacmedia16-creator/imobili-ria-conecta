// @vitest-environment jsdom
/**
 * Multiunidade Fase 3 (t_bd292506): seletor de unidade. Dados fictícios.
 * - quem tem 1 unidade não vê nada (nem no contexto da plataforma, nem com erro do banco);
 * - quem tem 2+ vê a unidade atual e troca pela RPC trocar_unidade (registrada no banco);
 * - depois da troca o estado da unidade anterior é limpo e a página recarrega na unidade nova;
 * - resposta diferente da unidade pedida = erro, sem recarregar.
 */
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));
const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));

import {
  AVISO_TROCA_KEY,
  ouvirTrocaEmOutraAba,
  carregarMinhasUnidades,
  mostrarSeletor,
  parseMinhasUnidades,
  pendenciaAntesDeTrocar,
  trocarUnidade,
  type Unidade,
} from "./unidade-ativa";
import { SeletorUnidade } from "@/components/SeletorUnidade";

afterEach(() => {
  cleanup();
  toastError.mockReset();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const uma: Unidade[] = [{ id: A, nome: "Unidade A", atual: true, origem: true }];
const duas: Unidade[] = [
  { id: A, nome: "Unidade A", atual: true, origem: true },
  { id: B, nome: "Unidade B", atual: false, origem: false },
];

/** Banco falso: guarda a unidade da sessão; minhas_unidades reflete a troca. */
function bancoFalso(inicial = A, confirma: (org: string) => string = (o) => o) {
  let atual = inicial;
  const chamadas: Array<[string, unknown]> = [];
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    chamadas.push([fn, args]);
    if (fn === "minhas_unidades")
      return {
        data: [
          { organization_id: A, nome: "Unidade A", atual: atual === A, origem: true },
          { organization_id: B, nome: "Unidade B", atual: atual === B, origem: false },
        ],
        error: null,
      };
    if (fn === "trocar_unidade") {
      atual = args?._org as string;
      return { data: { organization_id: confirma(atual), nome: "x", varias: true }, error: null };
    }
    return { data: null, error: { message: "inesperado" } };
  });
  return { rpc, chamadas, atual: () => atual };
}

describe("regras", () => {
  it("1 unidade: sem seletor; 2+: com seletor; contexto da plataforma: nunca", () => {
    expect(mostrarSeletor(uma, { emContextoPlataforma: false })).toBe(false);
    expect(mostrarSeletor([], { emContextoPlataforma: false })).toBe(false);
    expect(mostrarSeletor(duas, { emContextoPlataforma: false })).toBe(true);
    expect(mostrarSeletor(duas, { emContextoPlataforma: true })).toBe(false);
  });
  it("resposta fora do formato é descartada (falha fechada)", () => {
    expect(parseMinhasUnidades(null)).toEqual([]);
    expect(parseMinhasUnidades([{ nome: "sem id" }, 3])).toEqual([]);
    expect(parseMinhasUnidades([{ organization_id: A, nome: "", atual: true }])[0]).toMatchObject({
      id: A,
      nome: "Unidade",
      atual: true,
      origem: false,
    });
  });
  it("banco sem a função ou com erro: ninguém vê seletor", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "x" } }));
    expect(await carregarMinhasUnidades(rpc)).toEqual([]);
  });
});

describe("tela: seletor", () => {
  it("quem tem 1 unidade não vê nenhuma mudança", async () => {
    const carregar = vi.fn(async () => uma);
    const { container } = render(
      createElement(SeletorUnidade, { userId: "u1", emContextoPlataforma: false, carregar }),
    );
    await waitFor(() => expect(carregar).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
    expect(screen.queryByTestId("seletor-unidade")).toBeNull();
  });

  it("no contexto da plataforma nem consulta as unidades", async () => {
    const carregar = vi.fn(async () => duas);
    const { container } = render(
      createElement(SeletorUnidade, { userId: "u1", emContextoPlataforma: true, carregar }),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(carregar).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe("");
  });

  it("2 unidades: mostra a atual e troca pela RPC, limpa o estado da anterior e recarrega", async () => {
    const banco = bancoFalso(A);
    window.sessionStorage.setItem("adm-max:vendas-list-state", '{"busca":"da unidade A"}');
    window.sessionStorage.setItem("adm-max:vendas-list-restore", "1");
    window.localStorage.setItem("adm-max:menu-recolhido", "1"); // preferência da pessoa: fica
    const recarregar = vi.fn();
    render(
      createElement(SeletorUnidade, {
        userId: "u1",
        emContextoPlataforma: false,
        carregar: () => carregarMinhasUnidades(banco.rpc),
        deps: { rpc: banco.rpc, recarregar },
      }),
    );
    const sel = (await screen.findByLabelText("Trocar de unidade")) as HTMLSelectElement;
    expect(screen.getByText("Unidade atual")).toBeTruthy();
    expect(screen.getByTestId("unidade-atual-nome").textContent).toBe("Unidade A");
    expect(sel.value).toBe(A);
    expect(sel.selectedOptions[0].textContent).toBe("Unidade A (origem)");

    fireEvent.change(sel, { target: { value: B } });
    await waitFor(() => expect(recarregar).toHaveBeenCalledWith("/dashboard"));
    expect(banco.chamadas).toContainEqual(["trocar_unidade", { _org: B }]);
    expect(window.sessionStorage.getItem("adm-max:vendas-list-state")).toBeNull();
    expect(window.sessionStorage.getItem("adm-max:vendas-list-restore")).toBeNull();
    expect(window.localStorage.getItem("adm-max:menu-recolhido")).toBe("1");

    // Depois de recarregar, a tela nasce já na unidade nova (dados vêm do banco, não do navegador).
    cleanup();
    render(
      createElement(SeletorUnidade, {
        userId: "u1",
        emContextoPlataforma: false,
        carregar: () => carregarMinhasUnidades(banco.rpc),
      }),
    );
    const sel2 = (await screen.findByLabelText("Trocar de unidade")) as HTMLSelectElement;
    expect(sel2.value).toBe(B);
    expect(screen.getByTestId("unidade-atual-nome").textContent).toBe("Unidade B");
  });

  it("escolher a mesma unidade não chama o banco", async () => {
    const banco = bancoFalso(A);
    render(
      createElement(SeletorUnidade, {
        userId: "u1",
        emContextoPlataforma: false,
        carregar: () => carregarMinhasUnidades(banco.rpc),
        deps: { rpc: banco.rpc, recarregar: vi.fn() },
      }),
    );
    const sel = await screen.findByLabelText("Trocar de unidade");
    fireEvent.change(sel, { target: { value: A } });
    expect(banco.chamadas.filter(([f]) => f === "trocar_unidade")).toHaveLength(0);
  });
});

describe("outras abas (a unidade é da sessão de login)", () => {
  it("a troca avisa as outras abas, que recarregam; outras chaves não disparam", async () => {
    const banco = bancoFalso(A);
    await trocarUnidade("u1", B, { rpc: banco.rpc, recarregar: vi.fn() });
    expect(window.localStorage.getItem(AVISO_TROCA_KEY)).toMatch(new RegExp(`^${B}:`));
    const recarregar = vi.fn();
    const desligar = ouvirTrocaEmOutraAba(recarregar);
    window.dispatchEvent(new StorageEvent("storage", { key: "outra", newValue: "1" }));
    expect(recarregar).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: AVISO_TROCA_KEY, newValue: `${B}:1` }));
    expect(recarregar).toHaveBeenCalledTimes(1);
    desligar();
    window.dispatchEvent(new StorageEvent("storage", { key: AVISO_TROCA_KEY, newValue: `${A}:2` }));
    expect(recarregar).toHaveBeenCalledTimes(1);
  });
});

describe("troca: falha fechada", () => {
  it("banco confirma outra unidade: erro e NÃO recarrega nem limpa", async () => {
    const banco = bancoFalso(A, () => A);
    const sessao = window.sessionStorage;
    sessao.setItem("adm-max:vendas-list-state", "x");
    const recarregar = vi.fn();
    await expect(trocarUnidade("u1", B, { rpc: banco.rpc, recarregar, sessao })).rejects.toThrow(
      /Não foi possível trocar/,
    );
    expect(recarregar).not.toHaveBeenCalled();
    expect(sessao.getItem("adm-max:vendas-list-state")).toBe("x");
  });

  it("banco recusa (unidade sem vínculo): mensagem na tela, sem recarregar", async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { code: "42501", message: "Unidade indisponivel para voce" },
    }));
    const recarregar = vi.fn();
    await expect(trocarUnidade("u1", B, { rpc, recarregar })).rejects.toThrow(/indisponivel/);
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("Meu Plano com alteração não salva: não troca (senão gravaria na unidade nova)", async () => {
    expect(pendenciaAntesDeTrocar(window.localStorage)).toBeNull();
    // Fila de quem edita o plano de OUTRA pessoa (chave com o id da pessoa editada) também conta.
    window.localStorage.setItem("meu-plano-2027:fila-admin:outra-pessoa", '{"x":1}');
    expect(pendenciaAntesDeTrocar(window.localStorage)).toMatch(/Meu Plano/);
    window.localStorage.clear();
    window.localStorage.setItem("meu-plano-2027:fila:u1", '{"x":1}');
    expect(pendenciaAntesDeTrocar(window.localStorage)).toMatch(/Meu Plano/);
    const banco = bancoFalso(A);
    await expect(trocarUnidade("u1", B, { rpc: banco.rpc, recarregar: vi.fn() })).rejects.toThrow(
      /Meu Plano/,
    );
    expect(banco.chamadas).toHaveLength(0);
  });

  it("só abrir o Meu Plano (marcador ui.* na fila, sem edição) NÃO trava a troca — t_ec131334", async () => {
    window.localStorage.clear();
    // Abrir o plano grava sozinho onde a pessoa parou (ui.ult/ui.pag). Se esse envio falhou, ficava preso na
    // fila do aparelho e travava a troca de unidade para sempre, sem a pessoa ter editado nada.
    window.localStorage.setItem("meu-plano-2027:fila:u1", '{"ui.ult":"p11","ui.pag":"3"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toBeNull();
    const banco = bancoFalso(A);
    const recarregar = vi.fn();
    await trocarUnidade("u1", B, { rpc: banco.rpc, recarregar });
    expect(recarregar).toHaveBeenCalledWith("/dashboard");
    // O marcador era da unidade anterior: some, para não ser gravado no plano da unidade nova.
    expect(window.localStorage.getItem("meu-plano-2027:fila:u1")).toBeNull();
  });

  it("cópia automática das metas (ms.*) + marcador ui.* na fila NÃO trava; ms.* + campo real trava — t_ec131334", async () => {
    window.localStorage.clear();
    // Abrir o próprio plano não assinado regrava sozinho a cópia das metas (ms.*) para o team leader.
    window.localStorage.setItem("meu-plano-2027:fila:u1", '{"ms.lig":40,"ms.v1":3,"ui.ult":"p11"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toBeNull();
    const banco = bancoFalso(A);
    const recarregar = vi.fn();
    await trocarUnidade("u1", B, { rpc: banco.rpc, recarregar });
    expect(recarregar).toHaveBeenCalledWith("/dashboard");
    expect(window.localStorage.getItem("meu-plano-2027:fila:u1")).toBeNull();

    window.localStorage.setItem(
      "meu-plano-2027:fila:u1",
      '{"ms.lig":40,"ui.ult":"p11","p11.meta":"10"}',
    );
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toMatch(/Meu Plano/);
    const banco2 = bancoFalso(A);
    await expect(trocarUnidade("u1", B, { rpc: banco2.rpc, recarregar: vi.fn() })).rejects.toThrow(
      /Meu Plano/,
    );
    expect(banco2.chamadas).toHaveLength(0);
    // Edição real nunca é apagada.
    expect(window.localStorage.getItem("meu-plano-2027:fila:u1")).toContain("p11.meta");
    window.localStorage.clear();
  });

  it("fila do próprio plano de OUTRO login neste navegador não trava a troca; edição real continua travando", () => {
    window.localStorage.clear();
    window.localStorage.setItem("meu-plano-2027:fila:outro-login", '{"p11.meta":"10"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toBeNull();
    window.localStorage.setItem("meu-plano-2027:fila:u1", '{"ui.ult":"p11","p11.meta":"10"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toMatch(/Meu Plano/);
    window.localStorage.clear();
    window.localStorage.setItem("meu-plano-2027:fila-admin:outra-pessoa", '{"ui.ult":"p11"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toBeNull();
    window.localStorage.setItem("meu-plano-2027:fila-admin:outra-pessoa", '{"p11.meta":"10"}');
    expect(pendenciaAntesDeTrocar(window.localStorage, "u1")).toMatch(/Meu Plano/);
    window.localStorage.clear();
  });
});
