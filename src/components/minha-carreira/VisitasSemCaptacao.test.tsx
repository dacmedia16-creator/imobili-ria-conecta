// @vitest-environment jsdom
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const chamadas = vi.hoisted(() => [] as { n: string; a: Record<string, unknown> | undefined }[]);
const ID = "11111111-1111-4111-8111-111111111111";
const CAP = "22222222-2222-4222-8222-222222222222";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (n: string, a?: Record<string, unknown>) => {
      chamadas.push({ n, a });
      if (n === "visita_captacoes_buscar")
        return Promise.resolve({
          data: [
            {
              captacao_id: CAP,
              endereco: "Rua A, 10",
              bairro: "Centro",
              codigo: "999",
              sugerida: true,
            },
          ],
          error: null,
        });
      return Promise.resolve({ data: { ok: true }, error: null });
    },
  },
}));

import { ItemVisitasSemCaptacao } from "./VisitasSemCaptacao";

afterEach(() => {
  cleanup();
  chamadas.length = 0;
});

const item = {
  fichaId: ID,
  data: "2026-12-16",
  endereco: "Rua A, 10",
  corretorId: "u1",
  corretorNome: "Ana",
  minha: true,
};

describe("alerta visita sem captação", () => {
  it("sem pendência não mostra nada", () => {
    render(createElement(ItemVisitasSemCaptacao, { itens: [], onMudou: () => {} }));
    expect(screen.queryByTestId("alerta-visita-sem-captacao")).toBeNull();
  });

  it("mostra o alerta e liga em 1 clique, sem pedir ID", async () => {
    const onMudou = vi.fn();
    render(
      createElement("ul", null, createElement(ItemVisitasSemCaptacao, { itens: [item], onMudou })),
    );
    expect(screen.getByTestId("alerta-visita-sem-captacao").textContent).toContain(
      "1 visita do Visita MAX sem captação ligada",
    );
    fireEvent.click(screen.getByText("Ligar"));
    await waitFor(() => expect(screen.getByText(/Rua A, 10 · Centro · 999/)).toBeTruthy());
    const botoes = screen.getAllByText("Ligar");
    fireEvent.click(botoes[botoes.length - 1]);
    await waitFor(() => expect(onMudou).toHaveBeenCalled());
    const ligar = chamadas.find((c) => c.n === "visita_sem_captacao_decidir");
    expect(ligar?.a).toEqual({ _ficha: ID, _acao: "ligar", _captacao: CAP });
  });

  it("“Não é captação nossa” marca como terceiro", async () => {
    const onMudou = vi.fn();
    render(
      createElement("ul", null, createElement(ItemVisitasSemCaptacao, { itens: [item], onMudou })),
    );
    fireEvent.click(screen.getByText("Ligar"));
    fireEvent.click(await screen.findByText("Não é captação nossa"));
    await waitFor(() => expect(onMudou).toHaveBeenCalled());
    expect(chamadas.find((c) => c.n === "visita_sem_captacao_decidir")?.a).toEqual({
      _ficha: ID,
      _acao: "terceiro",
    });
  });
});
