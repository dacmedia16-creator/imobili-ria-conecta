// @vitest-environment jsdom
// t_c88381bb — página REAL do link do proprietário: a vaga usa botões e envia valores fechados ao servidor.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fn = vi.hoisted(() => ({
  ler: vi.fn(),
  preparar: vi.fn(),
  registrar: vi.fn(),
  descartar: vi.fn(),
  salvar: vi.fn(),
  enviar: vi.fn(),
  token: "a".repeat(64),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (o: { component: unknown }) => ({
    ...o,
    useParams: () => ({ token: fn.token }),
  }),
}));
vi.mock("@/lib/locacao-links.functions", () => ({
  lerLinkLocacao: fn.ler,
  prepararArquivoLinkLocacao: fn.preparar,
  registrarArquivoLinkLocacao: fn.registrar,
  descartarArquivoLinkLocacao: fn.descartar,
  salvarLinkLocacao: fn.salvar,
  enviarLinkLocacao: fn.enviar,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { storage: { from: () => ({}) } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { Route } from "./locacao-link.$token";
const Pagina = (Route as unknown as { component: () => JSX.Element }).component;

beforeEach(() => {
  vi.clearAllMocks();
  fn.salvar.mockResolvedValue({ ok: true });
  fn.ler.mockResolvedValue({
    ok: true,
    parte: "proprietario",
    pessoa: "Locadora Teste",
    status: "em_preenchimento",
    expira_em: "2027-01-10T12:00:00Z",
    dados: { imv_vagas: "uma" },
    itens: [],
  });
});
afterEach(cleanup);

describe("link do proprietário — vaga", () => {
  it("botões Coberta/Fixa + número chegam ao servidor como valores fechados; sem input livre de cobertura/uso", async () => {
    render(<Pagina />);
    await waitFor(() => expect(screen.queryByText("Carregando…")).toBeNull());
    expect(document.getElementById("imv_vaga_cobertura")).toBeNull();
    expect(document.getElementById("imv_vaga_uso")).toBeNull();
    fireEvent.click(screen.getByTestId("vaga-cobertura-coberta"));
    fireEvent.click(screen.getByTestId("vaga-uso-fixa"));
    fireEvent.change(document.getElementById("ct-imv_vaga_numero") as HTMLInputElement, {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: /salvar/i }));
    await waitFor(() => expect(fn.salvar).toHaveBeenCalled());
    const dados = fn.salvar.mock.calls[0][0].data.dados;
    expect(dados).toMatchObject({
      imv_vaga_cobertura: "coberta",
      imv_vaga_uso: "fixa",
      imv_vaga_numero: "12",
    });
  });
});
