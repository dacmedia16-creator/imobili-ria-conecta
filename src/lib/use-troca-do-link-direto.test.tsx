// @vitest-environment jsdom
/**
 * E3 (6238), casos f/b/d/g/h: link direto /vendas/$id de venda de OUTRA imobiliária.
 * O hook roda com o supabase-js REAL (carregarEstadoUnificada, carregarMinhasUnidades e trocarUnidade reais);
 * só a rede (`fetch`) é falsa e imita o banco: mu_lista_unificada_estado, minhas_unidades e trocar_unidade
 * (42501 sem vínculo ativo, como na migration m6). useAuth só entrega o uid; a recarga passa por irParaUrl (espiada).
 * Dados fictícios.
 * TOTAL = 9 (f1-f3, b, d1-d2, g, h, total conferido).
 */
import { renderHook, waitFor, cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SUPABASE_URL = "https://exemplo-teste.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_teste_ficticio";
});

const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const UID = "a0000000-0000-4000-8000-000000000001";
const VENDA = "5e000000-0000-4000-8000-000000000001";
const NOME_B = "Imobiliária Exemplo Norte";

const banco = {
  ligada: true,
  /** imobiliárias onde a pessoa tem vínculo ativo */
  vinculos: [A, B],
  atual: A,
  /** vínculos que o SERVIDOR aceita em trocar_unidade (null = os mesmos de `vinculos`) */
  aceitos: null as string[] | null,
  /** trocar_unidade responde 500 (falha) em vez de confirmar */
  trocaErro500: false,
  chamadas: [] as Array<{ rpc: string; corpo: Record<string, unknown> | null }>,
};
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const assign = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: UID } }) }));
vi.mock("@/lib/ir-para-url", () => ({ irParaUrl: assign }));

const nomeDe = (id: string) => (id === B ? NOME_B : "Imobiliária Exemplo Centro");
function responder(rpc: string, corpo: Record<string, unknown> | null) {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  if (rpc === "mu_lista_unificada_estado")
    return json(200, {
      ligada: banco.ligada,
      imobiliarias: banco.vinculos.map((id) => ({
        organization_id: id,
        sigla: id === B ? "UE2" : "UE1",
        nome: nomeDe(id),
      })),
    });
  if (rpc === "minhas_unidades")
    return json(
      200,
      banco.vinculos.map((id) => ({
        organization_id: id,
        nome: nomeDe(id),
        atual: id === banco.atual,
        origem: id === A,
      })),
    );
  if (rpc === "trocar_unidade") {
    if (banco.trocaErro500)
      return json(500, { code: "XX000", message: "falha simulada", details: null, hint: null });
    const pedida = String(corpo?._org ?? "");
    if (!(banco.aceitos ?? banco.vinculos).includes(pedida))
      return json(403, { code: "42501", message: "sem vinculo", details: null, hint: null });
    return json(200, { organization_id: pedida });
  }
  return json(200, null);
}

const { useTrocaDoLinkDireto } = await import("./use-troca-do-link-direto");
const { limparCacheUnidades } = await import("./unidade-ativa");
const { AVISO_APOS_TROCA_KEY, TENTATIVA_TROCA_KEY } =
  await import("./abrir-venda-outra-imobiliaria");

const trocas = () => banco.chamadas.filter((c) => c.rpc === "trocar_unidade");
const consultasDeUnidades = () => banco.chamadas.filter((c) => c.rpc === "minhas_unidades");

let executados = 0;
const TOTAL_ESPERADO = 9;
afterAll(() => expect(executados).toBe(TOTAL_ESPERADO));
beforeEach(() => {
  Object.assign(banco, {
    ligada: true,
    vinculos: [A, B],
    atual: A,
    aceitos: null,
    trocaErro500: false,
    chamadas: [],
  });
  limparCacheUnidades();
  window.sessionStorage.clear();
  window.localStorage.clear();
  assign.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const rpc = new URL(url).pathname.replace("/rest/v1/rpc/", "");
      const corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      banco.chamadas.push({ rpc, corpo });
      return responder(rpc, corpo);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const esperarUm = () => new Promise((r) => setTimeout(r, 150));

describe("link direto /vendas/$id (supabase-js real, só o fetch é falso)", () => {
  it("f1) venda de B com a sessão em A e vínculo em B: 1 POST trocar_unidade {_org: B} e 1 recarga, mesmo com novo render", async () => {
    executados++;
    const { result, rerender } = renderHook(() =>
      useTrocaDoLinkDireto({ id: VENDA, organization_id: B }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/vendas/${VENDA}`));
    rerender();
    rerender();
    await esperarUm();
    expect(trocas()).toHaveLength(1);
    expect(trocas()[0].corpo).toEqual({ _org: B });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(true);
    expect(window.sessionStorage.getItem(AVISO_APOS_TROCA_KEY)).toBe(`Você está na ${NOME_B}`);
  });

  it("f2) depois da troca (sessão já em B) o aviso aparece uma vez e nada mais troca", async () => {
    executados++;
    window.sessionStorage.setItem(AVISO_APOS_TROCA_KEY, `Você está na ${NOME_B}`);
    window.sessionStorage.setItem(TENTATIVA_TROCA_KEY, `${VENDA}:${B}`);
    banco.atual = B;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(`Você está na ${NOME_B}`));
    await esperarUm();
    expect(trocas()).toHaveLength(0);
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
      `Não foi possível abrir a venda da ${NOME_B}. Tente de novo.`,
    );
    expect(trocas()).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it("b) sem vínculo em B (minhas_unidades só com A): não chama trocar_unidade, tela de hoje", async () => {
    executados++;
    banco.vinculos = [A];
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await esperarUm();
    expect(trocas()).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("d1) servidor recusa com 42501 (vínculo some entre a consulta e a troca): toast de falha e sem recarregar", async () => {
    executados++;
    // minhas_unidades ainda mostra B (cache da tela), mas o banco recusa: trocar_unidade é a autoridade.
    const { carregarMinhasUnidades } = await import("./unidade-ativa");
    await carregarMinhasUnidades(); // enche o cache com A e B
    banco.aceitos = [A];
    banco.chamadas = [];
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        `Não foi possível abrir a venda da ${NOME_B}. Tente de novo.`,
      ),
    );
    expect(trocas()).toHaveLength(1);
    expect(assign).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(TENTATIVA_TROCA_KEY)).toBeNull();
  });

  it("d2) trocar_unidade com erro 500: toast de falha e sem recarregar", async () => {
    executados++;
    banco.trocaErro500 = true;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        `Não foi possível abrir a venda da ${NOME_B}. Tente de novo.`,
      ),
    );
    expect(trocas()).toHaveLength(1);
    expect(assign).not.toHaveBeenCalled();
  });

  it("g) chave desligada: nenhuma chamada a minhas_unidades nem a trocar_unidade, nenhum texto", async () => {
    executados++;
    banco.ligada = false;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: B }));
    await esperarUm();
    expect(banco.chamadas.map((c) => c.rpc)).toEqual(["mu_lista_unificada_estado"]);
    expect(consultasDeUnidades()).toHaveLength(0);
    expect(trocas()).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("h) venda da imobiliária atual (A): abre sem trocar", async () => {
    executados++;
    renderHook(() => useTrocaDoLinkDireto({ id: VENDA, organization_id: A }));
    await esperarUm();
    expect(trocas()).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
  });

  it("total de casos conferido", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
