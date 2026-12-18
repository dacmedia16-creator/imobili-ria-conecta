// @vitest-environment jsdom
/**
 * E3 (6238), caso f/g: link direto /vendas/$id de venda de OUTRA imobiliária.
 * O hook roda com o AuthProvider simulado só no uid; a troca real (abrirVendaDeOutraImobiliaria → trocarUnidade)
 * usa um `rpc` falso que imita o servidor. Dados fictícios.
 * TOTAL = 8 (f1-f3, b, d, g, h, total conferido).
 */
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const UID = "a0000000-0000-4000-8000-000000000001";
const VENDA = "5e000000-0000-4000-8000-000000000001";

const estado = {
  ligada: true,
  minhas: [] as Array<{ organization_id: string; nome: string; atual: boolean; origem: boolean }>,
  trocas: [] as string[],
  recusa: false,
};
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: UID } }) }));
vi.mock("@/lib/vendas-unificada", () => ({
  carregarEstadoUnificada: async () => ({
    ativa: estado.ligada,
    imobiliarias: [
      { id: A, sigla: "UE1", nome: "Imobiliária Exemplo Centro" },
      { id: B, sigla: "UE2", nome: "Imobiliária Exemplo Norte" },
    ],
  }),
}));
const assign = vi.fn();
vi.mock("@/lib/unidade-ativa", async (orig) => {
  const real = await orig<typeof import("@/lib/unidade-ativa")>();
  return {
    ...real,
    carregarMinhasUnidades: async () => real.parseMinhasUnidades(estado.minhas),
    trocarUnidade: async (uid: string, org: string, deps: { recarregar?: (u: string) => void }) => {
      estado.trocas.push(org);
      if (estado.recusa) throw new Error("Unidade indisponivel para voce");
      deps.recarregar?.("/dashboard");
    },
  };
});
vi.mock("@/lib/abrir-venda-outra-imobiliaria", async (orig) => {
  const real = await orig<typeof import("@/lib/abrir-venda-outra-imobiliaria")>();
  return {
    ...real,
    abrirVendaDeOutraImobiliaria: (a: Parameters<typeof real.abrirVendaDeOutraImobiliaria>[0]) =>
      real.abrirVendaDeOutraImobiliaria({ ...a, deps: { ...a.deps, recarregar: assign } }),
  };
});

const { useTrocaDoLinkDireto } = await import("./use-troca-do-link-direto");
const { AVISO_APOS_TROCA_KEY, TENTATIVA_TROCA_KEY } =
  await import("./abrir-venda-outra-imobiliaria");

const minhas = (atual: string, ...ids: string[]) =>
  ids.map((id) => ({
    organization_id: id,
    nome: id === B ? "Imobiliária Exemplo Norte" : "Outra",
    atual: id === atual,
    origem: id === atual,
  }));

let executados = 0;
const TOTAL_ESPERADO = 8;
afterAll(() => expect(executados).toBe(TOTAL_ESPERADO));
beforeEach(() => {
  Object.assign(estado, { ligada: true, minhas: minhas(A, A, B), trocas: [], recusa: false });
  window.sessionStorage.clear();
  window.localStorage.clear();
  assign.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(cleanup);
const esperarUm = () => new Promise((r) => setTimeout(r, 60));

describe("link direto /vendas/$id", () => {
  it("f1) venda de B com a sessão em A e vínculo em B: troca UMA vez e recarrega na venda", async () => {
    executados++;
    const { result, rerender } = renderHook(() =>
      useTrocaDoLinkDireto({ id: VENDA, organization_id: B }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/vendas/${VENDA}`));
    rerender();
    await esperarUm();
    expect(estado.trocas).toEqual([B]);
    expect(result.current).toBe(true);
    expect(window.sessionStorage.getItem(AVISO_APOS_TROCA_KEY)).toBe(
      "Você está na Imobiliária Exemplo Norte",
    );
  });

  it("f2) depois da troca (sessão já em B) o aviso aparece uma vez e nada mais troca", async () => {
    executados++;
    window.sessionStorage.setItem(AVISO_APOS_TROCA_KEY, "Você está na Imobiliária Exemplo Norte");
    window.sessionStorage.setItem(TENTATIVA_TROCA_KEY, `${VENDA}:${B}`);
    estado.minhas = minhas(B, A, B);
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Você está na Imobiliária Exemplo Norte"),
    );
    await esperarUm();
    expect(estado.trocas).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(TENTATIVA_TROCA_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(AVISO_APOS_TROCA_KEY)).toBeNull();
  });

  it("f3) sem loop: se a sessão segue em A depois de uma troca já tentada, avisa e não troca de novo", async () => {
    executados++;
    window.sessionStorage.setItem(TENTATIVA_TROCA_KEY, `${VENDA}:${B}`);
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][0]).toBe(
      "Não foi possível abrir a venda da Imobiliária Exemplo Norte. Tente de novo.",
    );
    expect(estado.trocas).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("b) sem vínculo em B (só A em minhas_unidades): não troca, tela de hoje", async () => {
    executados++;
    estado.minhas = minhas(A, A);
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await esperarUm();
    expect(estado.trocas).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("d) servidor recusa a troca: mensagem de falha e sem recarregar", async () => {
    executados++;
    estado.recusa = true;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Não foi possível abrir a venda da Imobiliária Exemplo Norte. Tente de novo.",
      ),
    );
    expect(assign).not.toHaveBeenCalled();
  });

  it("g) chave desligada: nada muda (nem consulta de imobiliárias, nem troca, nem texto)", async () => {
    executados++;
    estado.ligada = false;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await esperarUm();
    expect(estado.trocas).toEqual([]);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("h) venda da imobiliária atual (A): abre sem trocar", async () => {
    executados++;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: A }));
    await esperarUm();
    expect(estado.trocas).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  it("total de casos conferido", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
