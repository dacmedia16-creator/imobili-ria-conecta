// @vitest-environment jsdom
// t_4110c949 — tela da troca de garantia e do pedido do corretor (spec §8.1 itens 10–13 e 40). O banco é simulado
// (api injetada): aqui só se confere o que aparece, o que fica habilitado e o que é chamado.
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  LocacaoTrocarGarantia,
  type ApiTroca,
  type DetalheTroca,
} from "@/components/locacao/LocacaoTrocarGarantia";

type ApiMock = { [K in keyof ApiTroca]: Mock<ApiTroca[K]> };

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

const CORRETOR = "u-corretor";
const LARISSA = "u-contratos";

type Etapa = "documentacao" | "conferencia" | "minuta" | "assinatura" | "pos_assinatura";
const detalhe = (etapa: Etapa, o: { enviado?: boolean; garantia?: string } = {}) =>
  ({
    id: "loc-1",
    etapa,
    situacao: "ativa",
    corretorId: CORRETOR,
    garantia: o.garantia ?? "seguro_fianca",
    assinatura: {
      enviadoEm: o.enviado ? "2026-12-02" : null,
      adm: "nao",
      loc: "nao",
      vist: "nao",
      vistJunto: false,
    },
  }) as unknown as DetalheTroca;
const contratos = { usuarioId: LARISSA, papeis: ["contratos"], admin: false };
const corretor = { usuarioId: CORRETOR, papeis: [], admin: false };
const gestora = { usuarioId: "u-ges", papeis: ["gestora"], admin: false };
const vistoria = { usuarioId: "u-vis", papeis: ["vistoria"], admin: false };

const PREVIA_FIADOR = {
  de: {
    garantia: "seguro_fianca",
    seguradora: "porto",
    tipo: "residencial",
    sem_administracao: false,
    rotulo: "Seguro-fiança (Porto)",
  },
  para: {
    garantia: "fiador",
    tipo: "residencial",
    sem_administracao: false,
    taxa_adm: 10,
    rotulo: "Fiador",
  },
  etapa: "minuta",
  etapa_depois: "documentacao",
  devolvida: true,
  checklist_atual: ["RG/CNH do locatário"],
  checklist_novo: ["RG/CNH do locatário", "RG/CNH do fiador"],
  faltam: ["RG/CNH do fiador"],
  entregues: [{ item: "RG/CNH do locatário", arquivado: false }],
  anexos: [{ tipo: "apolice", arquivado: false }],
  links_ativos: [],
  minutas: [1],
  campos_arquivar: ["d_seg_seguradora"],
};
const PREVIA_SEGURO = {
  ...PREVIA_FIADOR,
  de: { garantia: "fiador", tipo: "residencial", sem_administracao: false, rotulo: "Fiador" },
  para: {
    garantia: "seguro_fianca",
    seguradora: "porto",
    tipo: "residencial",
    sem_administracao: false,
    taxa_adm: 10,
    rotulo: "Seguro-fiança (Porto)",
  },
  etapa_depois: "minuta",
  devolvida: false,
  faltam: [],
  anexos: [],
};

function api(estado: Record<string, unknown> = {}): ApiMock {
  return {
    ler: vi.fn(async (_id: string): Promise<unknown> => ({
      atual: {
        garantia: "seguro_fianca",
        seguradora: "porto",
        tipo: "residencial",
        sem_administracao: false,
        taxa_adm: 10,
      },
      trocas: [],
      pedido_aberto: null,
      docs_arquivados: [],
      anexos_arquivados: [],
      minutas: [],
      ...estado,
    })),
    previa: vi.fn(async (_id: string, dados: Record<string, unknown>): Promise<unknown> =>
      dados.garantia === "seguro_fianca" ? PREVIA_SEGURO : PREVIA_FIADOR,
    ),
    trocar: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    pedir: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    cancelar: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    recusar: vi.fn(async (): Promise<unknown> => ({ ok: true })),
  };
}
const montar = (d: DetalheTroca, ctx: typeof contratos, a: ApiMock, onTrocada = vi.fn()) =>
  render(createElement(LocacaoTrocarGarantia, { d, ctx, onTrocada, api: a }));

describe("10) botão Trocar garantia / modelo", () => {
  it("aparece para contratos em conferência, minuta e assinatura sem envio", async () => {
    for (const e of ["conferencia", "minuta", "assinatura"] as const) {
      montar(detalhe(e), contratos, api());
      expect(await screen.findByText("Trocar garantia / modelo")).toBeTruthy();
      cleanup();
    }
  });
  it("não aparece para corretor, gestora, vistoria, nem em pós-assinatura/documentação", async () => {
    for (const [d, ctx] of [
      [detalhe("minuta"), corretor],
      [detalhe("minuta"), gestora],
      [detalhe("minuta"), vistoria],
      [detalhe("pos_assinatura"), contratos],
      [detalhe("documentacao"), contratos],
    ] as const) {
      const a = api();
      montar(d, ctx, a);
      await waitFor(() => expect(a.ler).toHaveBeenCalled());
      expect(screen.queryByText("Trocar garantia / modelo")).toBeNull();
      cleanup();
    }
  });
  it("assinatura com envio registrado: sem botão e com a mensagem de bloqueio", async () => {
    montar(detalhe("assinatura", { enviado: true }), contratos, api());
    expect((await screen.findByTestId("troca-bloqueada")).textContent).toMatch(
      /Envio para assinatura já registrado/,
    );
    expect(screen.queryByText("Trocar garantia / modelo")).toBeNull();
  });
});

describe("11) diálogo: impacto + motivo + Entendi", () => {
  it("mostra o resumo e só habilita Confirmar com motivo e caixa marcados", async () => {
    const a = api();
    montar(detalhe("minuta"), contratos, a);
    fireEvent.click(await screen.findByText("Trocar garantia / modelo"));
    fireEvent.change(screen.getByLabelText("Garantia"), { target: { value: "fiador" } });
    const impacto = await screen.findByTestId("impacto");
    expect(impacto.textContent).toMatch(/Passam a faltar: RG\/CNH do fiador/);
    expect(impacto.textContent).toMatch(/volta para Documentação/);
    expect(impacto.textContent).toMatch(/v1 ficam no histórico/);
    expect(a.previa).toHaveBeenCalledWith("loc-1", expect.objectContaining({ garantia: "fiador" }));
    expect(a.previa.mock.calls.at(-1)?.[1]).not.toHaveProperty("motivo");
    const confirmar = screen.getByText("Confirmar troca").closest("button") as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo (obrigatório)"), { target: { value: "abc" } });
    fireEvent.click(screen.getByLabelText("Entendi: a minuta atual deixa de valer."));
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo (obrigatório)"), {
      target: { value: "inquilino mudou de ideia" },
    });
    expect(confirmar.disabled).toBe(false);
  });
  it("mesma combinação: 'Nada mudou' e sem prévia", async () => {
    const a = api();
    montar(detalhe("minuta"), contratos, a);
    fireEvent.click(await screen.findByText("Trocar garantia / modelo"));
    expect(screen.getByText(/Nada mudou/)).toBeTruthy();
    expect(a.previa).not.toHaveBeenCalled();
  });
});

describe("12) depois da troca", () => {
  it("chama a troca, depois onTrocada; grupo arquivado sem opção de excluir", async () => {
    const onTrocada = vi.fn();
    const a = api();
    montar(detalhe("minuta"), contratos, a, onTrocada);
    fireEvent.click(await screen.findByText("Trocar garantia / modelo"));
    fireEvent.change(screen.getByLabelText("Garantia"), { target: { value: "fiador" } });
    await screen.findByTestId("impacto");
    fireEvent.change(screen.getByLabelText("Motivo (obrigatório)"), {
      target: { value: "inquilino mudou de ideia" },
    });
    fireEvent.click(screen.getByLabelText("Entendi: a minuta atual deixa de valer."));
    a.ler.mockResolvedValue({
      atual: { garantia: "fiador", tipo: "residencial" },
      trocas: [
        {
          id: "t1",
          de_rotulo: "Seguro-fiança (Porto)",
          para_rotulo: "Fiador",
          de_tipo: "residencial",
          para_tipo: "residencial",
          motivo: "inquilino mudou de ideia",
          feito_em: "2026-12-04T12:00:00Z",
        },
      ],
      anexos_arquivados: [
        {
          id: "a1",
          tipo: "apolice",
          numero: "AP-1",
          nome_arquivo: "apolice.pdf",
          enviado_em: "2026-12-03T12:00:00Z",
        },
      ],
      docs_arquivados: [],
    });
    fireEvent.click(screen.getByText("Confirmar troca"));
    await waitFor(() => expect(onTrocada).toHaveBeenCalled());
    expect(a.trocar).toHaveBeenCalledWith(
      "loc-1",
      expect.objectContaining({
        garantia: "fiador",
        motivo: "inquilino mudou de ideia",
        entendi: true,
      }),
      null,
    );
    const grupo = await screen.findByTestId("garantia-arquivada");
    expect(grupo.textContent).toMatch(/Garantia anterior \(arquivado\)/);
    expect(grupo.textContent).toMatch(/Apólice nº AP-1/);
    expect(grupo.textContent).not.toMatch(/Excluir|Remover|Apagar/i);
    expect(grupo.querySelector("button")).toBeNull();
    expect((await screen.findByTestId("faixa-troca")).textContent).toMatch(
      /Seguro-fiança \(Porto\).*Fiador/,
    );
  });
});

describe("13) seguro-fiança novo sem apólice", () => {
  it("o resumo mostra Apólice pendente", async () => {
    const a = api({ atual: { garantia: "fiador", tipo: "residencial", sem_administracao: false } });
    montar(detalhe("conferencia", { garantia: "fiador" }), contratos, a);
    fireEvent.click(await screen.findByText("Trocar garantia / modelo"));
    fireEvent.change(screen.getByLabelText("Garantia"), { target: { value: "seguro_fianca" } });
    expect((await screen.findByTestId("impacto")).textContent).toMatch(/Apólice pendente/);
  });
});

describe("40) pedido do corretor, faixa para contratos e recusa", () => {
  it("botão Pedir troca só para o corretor da locação (inclusive na Documentação)", async () => {
    montar(detalhe("documentacao"), corretor, api());
    expect(await screen.findByText("Pedir troca de garantia/modelo")).toBeTruthy();
    cleanup();
    for (const ctx of [contratos, gestora, vistoria]) {
      const a = api();
      montar(detalhe("minuta"), ctx, a);
      await waitFor(() => expect(a.ler).toHaveBeenCalled());
      expect(screen.queryByText("Pedir troca de garantia/modelo")).toBeNull();
      cleanup();
    }
  });
  it("corretor envia o pedido com garantia desejada + motivo", async () => {
    const a = api();
    montar(detalhe("minuta"), corretor, a);
    fireEvent.click(await screen.findByText("Pedir troca de garantia/modelo"));
    const enviar = screen.getByText("Enviar pedido").closest("button") as HTMLButtonElement;
    expect(enviar.disabled).toBe(true); // garantia igual à atual
    fireEvent.change(screen.getByLabelText("Garantia"), { target: { value: "fiador" } });
    fireEvent.change(screen.getByLabelText("Motivo (obrigatório)"), {
      target: { value: "inquilino mudou de ideia" },
    });
    expect(enviar.disabled).toBe(false);
    fireEvent.click(enviar);
    await waitFor(() =>
      expect(a.pedir).toHaveBeenCalledWith("loc-1", {
        garantia: "fiador",
        motivo: "inquilino mudou de ideia",
      }),
    );
  });
  const comPedido = {
    pedido_aberto: {
      id: "p1",
      para_garantia: "fiador",
      para_modelo: {},
      motivo: "inquilino mudou de ideia",
      rotulo: "Seguro-fiança → Fiador",
      pedido_em: "2026-12-04T12:00:00Z",
      meu: false,
    },
  };
  it("contratos vê a faixa e o diálogo de troca vem pré-preenchido", async () => {
    const a = api(comPedido);
    montar(detalhe("minuta"), contratos, a);
    const faixa = await screen.findByTestId("faixa-pedido");
    expect(faixa.textContent).toMatch(/Pedido de troca do corretor: Seguro-fiança → Fiador/);
    fireEvent.click(screen.getByText("Trocar garantia / modelo"));
    expect((screen.getByLabelText("Garantia") as HTMLSelectElement).value).toBe("fiador");
    expect((screen.getByLabelText("Motivo (obrigatório)") as HTMLTextAreaElement).value).toBe(
      "inquilino mudou de ideia",
    );
    await screen.findByTestId("impacto");
    fireEvent.click(screen.getByLabelText("Entendi: a minuta atual deixa de valer."));
    fireEvent.click(screen.getByText("Confirmar troca"));
    await waitFor(() =>
      expect(a.trocar).toHaveBeenCalledWith(
        "loc-1",
        expect.objectContaining({ garantia: "fiador" }),
        "p1",
      ),
    );
  });
  it("Recusar pedido exige motivo", async () => {
    const a = api(comPedido);
    montar(detalhe("minuta"), contratos, a);
    fireEvent.click(await screen.findByText("Recusar pedido"));
    const botoes = screen
      .getAllByText("Recusar pedido")
      .map((b) => b.closest("button") as HTMLButtonElement);
    const confirmar = botoes[botoes.length - 1];
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo da recusa (obrigatório)"), {
      target: { value: "não" },
    });
    expect(confirmar.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo da recusa (obrigatório)"), {
      target: { value: "proprietário não aceita fiador" },
    });
    fireEvent.click(confirmar);
    await waitFor(() =>
      // F2: a ficha vai junto para o cabeçalho de revisão da aba.
      expect(a.recusar).toHaveBeenCalledWith("p1", "proprietário não aceita fiador", "loc-1"),
    );
  });
  it("corretor com pedido aberto vê o aviso e pode cancelar (sem novo botão de pedido)", async () => {
    const a = api({ pedido_aberto: { ...comPedido.pedido_aberto, meu: true } });
    montar(detalhe("minuta"), corretor, a);
    expect((await screen.findByTestId("meu-pedido")).textContent).toMatch(
      /Seu pedido de troca está aberto/,
    );
    expect(screen.queryByText("Pedir troca de garantia/modelo")).toBeNull();
    expect(screen.queryByTestId("faixa-pedido")).toBeNull();
    fireEvent.click(screen.getByText("Cancelar pedido"));
    await waitFor(() => expect(a.cancelar).toHaveBeenCalledWith("p1", "loc-1"));
  });
});
