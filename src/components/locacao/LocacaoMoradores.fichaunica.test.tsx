// @vitest-environment jsdom
// Ficha única de moradores (t_b6bfb842): componente real, só o acesso ao banco é falso.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const h = vi.hoisted(() => ({
  lerMoradores: vi.fn(),
  anexarDocumento: vi.fn(),
  removerDocumento: vi.fn(),
  definirLocatarioMora: vi.fn(),
  salvarMoradores: vi.fn(),
  baixarPacote: vi.fn(),
}));
vi.mock("@/lib/locacao-db", () => h);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { LocacaoMoradores } from "./LocacaoMoradores";
import { itemRgMorador } from "@/lib/locacao-moradores";

const ana = {
  id: "6f1b7c1e-0000-4000-8000-000000000001",
  nome: "Ana Ficticia",
  cpf: "529.982.247-25",
  nascimento: "",
  email: "ana@exemplo.com",
  telefone: "(15) 99999-0000",
};
const bia = {
  ...ana,
  id: "6f1b7c1e-0000-4000-8000-000000000002",
  nome: "Bia Ficticia",
  cpf: "111.444.777-35",
};
const lido = (pessoas: unknown[], ficha = true) => ({
  ficha,
  obrigatoria: false,
  pessoas,
  referencia: "",
  congelada: false,
  downloads: [],
});

function montar(over: Record<string, unknown> = {}) {
  const recarregar = vi.fn(async () => {});
  render(
    <LocacaoMoradores
      id="loc-1"
      editavel
      condominio={false}
      documentos={[{ id: "d1", item: itemRgMorador(ana.nome), nomeArquivo: "rg.jpg" }]}
      textoAntigo=""
      naoMora={false}
      recarregar={recarregar}
      {...over}
    />,
  );
  return { recarregar };
}

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  h.lerMoradores.mockResolvedValue(lido([ana, bia]));
  h.anexarDocumento.mockResolvedValue("novo");
  h.removerDocumento.mockResolvedValue(undefined);
  h.definirLocatarioMora.mockResolvedValue({ ok: true, mora: false });
});
afterEach(cleanup);

describe("LocacaoMoradores — ficha única", () => {
  it("pergunta 'O locatário vai morar no imóvel?' com Sim marcado por padrão", async () => {
    montar();
    await screen.findByTestId("moradores-pergunta");
    expect(screen.getByRole("button", { name: "Sim" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Não" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("clicar Não grava pelo banco (RPC) e recarrega", async () => {
    const { recarregar } = montar();
    await screen.findByTestId("moradores-pergunta");
    fireEvent.click(screen.getByRole("button", { name: "Não" }));
    await waitFor(() => expect(h.definirLocatarioMora).toHaveBeenCalledWith("loc-1", false));
    await waitFor(() => expect(recarregar).toHaveBeenCalled());
  });

  it("morador com documento mostra 'anexado'; sem documento mostra o botão e a falta nomeia a pessoa", async () => {
    montar();
    await screen.findAllByTestId("morador-rg");
    expect(screen.getAllByText(/Documento com foto anexado/)).toHaveLength(1);
    expect(screen.getAllByText(/Anexar documento com foto \(RG, CNH ou certidão\)/)).toHaveLength(
      1,
    );
    expect(screen.getByTestId("moradores-falta").textContent).toContain(
      "falta documento de Bia Ficticia",
    );
  });

  it("anexar grava no MESMO item que o checklist lê (Cópia do RG — nome)", async () => {
    montar();
    const campo = (await screen.findAllByTestId("morador-anexar"))[0] as HTMLInputElement;
    const arq = new File(["x"], "cnh.jpg", { type: "image/jpeg" });
    fireEvent.change(campo, { target: { files: [arq] } });
    await waitFor(() =>
      expect(h.anexarDocumento).toHaveBeenCalledWith("loc-1", itemRgMorador(bia.nome), arq),
    );
  });

  it("remover o anexo chama o banco e a falta volta pela releitura", async () => {
    const { recarregar } = montar();
    fireEvent.click(
      await screen.findByRole("button", { name: /Remover documento de Ana Ficticia/ }),
    );
    await waitFor(() => expect(h.removerDocumento).toHaveBeenCalledWith("d1", "loc-1"));
    await waitFor(() => expect(recarregar).toHaveBeenCalled());
  });

  it("Não e sem morador: 'informe quem vai morar no imóvel'; Sim sem morador: sem falta", async () => {
    h.lerMoradores.mockResolvedValue(lido([]));
    montar({ naoMora: true, documentos: [] });
    await screen.findByTestId("moradores-pergunta");
    expect(screen.getByTestId("moradores-falta").textContent).toContain(
      "informe quem vai morar no imóvel",
    );
    cleanup();
    montar({ naoMora: false, documentos: [] });
    await screen.findByTestId("moradores-pergunta");
    expect(screen.queryByTestId("moradores-falta")).toBeNull();
  });

  it("Sim/Não ficam desabilitados para quem o banco recusa (gestora/contratos)", async () => {
    h.lerMoradores.mockResolvedValue(lido([]));
    montar({ podeResponder: false });
    await screen.findByTestId("moradores-pergunta");
    expect((screen.getByRole("button", { name: "Sim" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Não" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    montar({ podeResponder: true });
    await screen.findByTestId("moradores-pergunta");
    expect((screen.getByRole("button", { name: "Não" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("locação antiga com texto livre: o texto continua visível como referência", async () => {
    h.lerMoradores.mockResolvedValue(lido([], false));
    montar({ textoAntigo: "Fulano — CPF 123", documentos: [] });
    expect((await screen.findByTestId("moradores-texto-antigo")).textContent).toContain(
      "texto já digitado",
    );
    expect(h.salvarMoradores).not.toHaveBeenCalled();
  });

  it("sem permissão de editar: não mostra anexar nem remover", async () => {
    montar({ editavel: false });
    await screen.findAllByTestId("morador-rg");
    expect(screen.queryByTestId("morador-anexar")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remover documento/ })).toBeNull();
  });
});
