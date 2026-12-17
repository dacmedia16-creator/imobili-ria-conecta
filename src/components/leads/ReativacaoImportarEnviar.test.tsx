// @vitest-environment jsdom
// t_ce96f5bf (Fatia 2): jornada dos botões "Importar lote" e "Enviar" com server functions e RPCs simuladas.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  passo: vi.fn(),
  gravar: vi.fn(),
  desfazer: vi.fn(),
  enviar: vi.fn(),
  estado: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (f: unknown) => f }));
vi.mock("@/lib/reativo-importar.functions", () => ({
  importarPassoFn: st.passo,
  importarGravarFn: st.gravar,
  importarDesfazerFn: st.desfazer,
}));
vi.mock("@/lib/leads-reativo-db", () => ({
  enviarReativo: st.enviar,
  estadoImportar: st.estado,
}));

const { ReativacaoImportarEnviar } = await import("@/components/leads/ReativacaoImportarEnviar");

const ID = "30000000-0000-4000-8000-000000000001";
const est = (o: Record<string, unknown> = {}) => ({
  pendentes: 0,
  elegiveis: 0,
  saldo: 50,
  ativo: false,
  importacao: null,
  ultima: null,
  ...o,
});

beforeEach(() => {
  Object.values(st).forEach((f) => f.mockReset());
  st.estado.mockResolvedValue(est());
});
afterEach(cleanup);

describe("botões Importar lote e Enviar", () => {
  it("mostra os dois botões; Enviar fica desligado sem fila", async () => {
    render(<ReativacaoImportarEnviar />);
    expect(screen.getByTestId("reativo-importar")).toBeTruthy();
    expect((screen.getByTestId("reativo-enviar") as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() =>
      expect(screen.getByTestId("reativo-pendentes").textContent).toContain("0 clientes"),
    );
  });

  it("Importar lote: repete o passo até concluir, grava e mostra o resumo por motivo", async () => {
    st.passo
      .mockResolvedValueOnce({
        ok: { concluido: false, completo: false, importacao: ID, baixados: 100, pagina: 2 },
      })
      .mockResolvedValueOnce({
        ok: { concluido: true, completo: false, importacao: ID, baixados: 180, pagina: 4 },
      });
    st.gravar.mockResolvedValue({
      ok: {
        baixou: 180,
        gravou: 12,
        pendentes: 12,
        elegiveis_agora: 12,
        descartes: { nao_venda: 100, optout: 3 },
      },
    });
    st.estado
      .mockResolvedValueOnce(est())
      .mockResolvedValue(est({ pendentes: 12, ultima: { id: ID, estado: "gravada" } }));
    render(<ReativacaoImportarEnviar />);
    fireEvent.click(screen.getByTestId("reativo-importar"));
    await waitFor(() => expect(screen.getByTestId("reativo-resumo")).toBeTruthy());
    expect(st.passo).toHaveBeenCalledTimes(2);
    expect(st.gravar).toHaveBeenCalledWith({ data: { importacao: ID } });
    const r = screen.getByTestId("reativo-resumo").textContent ?? "";
    expect(r).toContain("Baixados da C2S: 180");
    expect(r).toContain("Gravados: 12");
    expect(r).toContain("100 não são de compra");
    expect(r).toContain("3 pediram para não receber");
  });

  it("Importar lote: erro do servidor aparece em português e não grava", async () => {
    st.passo.mockResolvedValue({ erro: "A C2S não respondeu agora.", codigo: "c2s_falhou" });
    render(<ReativacaoImportarEnviar />);
    fireEvent.click(screen.getByTestId("reativo-importar"));
    await waitFor(() =>
      expect(screen.getByTestId("reativo-erro").textContent).toContain("A C2S não respondeu"),
    );
    expect(st.gravar).not.toHaveBeenCalled();
  });

  it("Importar lote com 300 já na fila não grava nada", async () => {
    st.passo.mockResolvedValue({
      ok: { concluido: false, completo: true, importacao: null, baixados: 0, pagina: 0 },
    });
    render(<ReativacaoImportarEnviar />);
    fireEvent.click(screen.getByTestId("reativo-importar"));
    await waitFor(() => expect(screen.getByTestId("reativo-erro").textContent).toContain("300"));
    expect(st.gravar).not.toHaveBeenCalled();
  });

  it("Enviar pede confirmação 'Enviar N mensagens agora?' e só então chama a RPC", async () => {
    st.estado.mockResolvedValue(est({ pendentes: 120 }));
    st.enviar.mockResolvedValue({ enviando: 50 });
    render(<ReativacaoImportarEnviar />);
    await waitFor(() =>
      expect((screen.getByTestId("reativo-enviar") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByTestId("reativo-enviar"));
    expect(await screen.findByText("Enviar 50 mensagens agora?")).toBeTruthy();
    expect(st.enviar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("reativo-confirmar"));
    await waitFor(() => expect(st.enviar).toHaveBeenCalledWith(50));
  });

  it("Enviar: chip desconectado mostra o motivo do banco em português", async () => {
    st.estado.mockResolvedValue(est({ pendentes: 10 }));
    st.enviar.mockResolvedValue({
      impedimento: "saude",
      detalhe: { chips: 1, pausados: ["4321"] },
    });
    render(<ReativacaoImportarEnviar />);
    await waitFor(() =>
      expect((screen.getByTestId("reativo-enviar") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByTestId("reativo-enviar"));
    fireEvent.click(await screen.findByTestId("reativo-confirmar"));
    await waitFor(() =>
      expect(screen.getByTestId("reativo-erro").textContent).toContain("chip 4321 desconectado"),
    );
  });

  it("Enviar: falha de rede não diz que enviou", async () => {
    st.estado.mockResolvedValue(est({ pendentes: 10 }));
    st.enviar.mockRejectedValue(new Error("x"));
    render(<ReativacaoImportarEnviar />);
    await waitFor(() =>
      expect((screen.getByTestId("reativo-enviar") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByTestId("reativo-enviar"));
    fireEvent.click(await screen.findByTestId("reativo-confirmar"));
    await waitFor(() =>
      expect(screen.getByTestId("reativo-erro").textContent).toContain("Nada foi enviado"),
    );
  });

  it("Desfazer: confirma e chama a server function com a última importação", async () => {
    st.estado.mockResolvedValue(est({ pendentes: 5, ultima: { id: ID, estado: "gravada" } }));
    st.desfazer.mockResolvedValue({ ok: { removidos: 5, mantidos_ja_usados: 0 } });
    render(<ReativacaoImportarEnviar />);
    fireEvent.click(await screen.findByTestId("reativo-desfazer"));
    fireEvent.click(await screen.findByTestId("reativo-confirmar"));
    await waitFor(() => expect(st.desfazer).toHaveBeenCalledWith({ data: { importacao: ID } }));
  });
});
