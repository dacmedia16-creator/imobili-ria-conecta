// @vitest-environment jsdom
/**
 * Item "Formulário do proprietário (dados bancários p/ repasse)": tela de digitar (t_d4dc2208).
 * Componente real; só a camada de banco (locacao-db) é simulada. A autorização é provada no SQL (suíte do cartão).
 * Dados 100% fictícios. TOTAL = 7 (conferido no afterAll).
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  ler: vi.fn(),
  salvar: vi.fn(),
}));
vi.mock("@/lib/locacao-db", () => ({
  lerDadosBancarios: db.ler,
  salvarDadosBancarios: db.salvar,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { LocacaoDadosBancarios } from "@/components/locacao/LocacaoDadosBancarios";

const ID = "11111111-1111-4111-8111-111111111111";
let feitos = 0;
const props = (o: Partial<Parameters<typeof LocacaoDadosBancarios>[0]> = {}) => ({
  locacaoId: ID,
  editavel: true,
  temArquivo: false,
  ocupado: false,
  recarregar: vi.fn(async () => {}),
  ...o,
});
const digitar = (rotulo: string, valor: string) =>
  fireEvent.change(screen.getByLabelText(rotulo), { target: { value: valor } });

beforeEach(() => {
  db.ler.mockReset();
  db.salvar.mockReset();
  feitos += 1;
});
afterEach(cleanup);
afterAll(() => expect(feitos).toBe(7));

describe("LocacaoDadosBancarios (tela)", () => {
  it("sem dados: abre os campos (sem botão de anexar) e salva titular + CPF + PIX", async () => {
    db.ler.mockResolvedValue(null);
    db.salvar.mockResolvedValue({ ok: true });
    const p = props();
    render(<LocacaoDadosBancarios {...p} />);
    await screen.findByTestId("locacao-dados-bancarios-form");
    expect(screen.queryByText(/anexar/i)).toBeNull();
    digitar("Titular da conta", "Titular Fictício");
    digitar("CPF/CNPJ do titular", "123.456.789-09");
    digitar("Chave PIX", "12345678909");
    // tipo da chave: o Select é do Radix; preenchemos via banco+agência+conta para o teste de gravação
    digitar("Banco", "341 - Itaú");
    digitar("Agência", "1234");
    digitar("Conta com dígito", "56789-0");
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados bancários" }));
    // PIX preenchido sem tipo => erro em português, nada gravado
    expect((await screen.findByTestId("locacao-dados-bancarios-erro")).textContent).toBe(
      "Escolha o tipo da chave PIX.",
    );
    expect(db.salvar).not.toHaveBeenCalled();
    digitar("Chave PIX", "");
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados bancários" }));
    await waitFor(() => expect(db.salvar).toHaveBeenCalledTimes(1));
    expect(db.salvar).toHaveBeenCalledWith(ID, {
      titular: "Titular Fictício",
      documento: "123.456.789-09",
      banco: "341 - Itaú",
      agencia: "1234",
      conta: "56789-0",
    });
    expect(p.recarregar).toHaveBeenCalledTimes(1);
    const resumo = await screen.findByTestId("locacao-dados-bancarios-resumo");
    expect(resumo.textContent).toContain("Titular Fictício");
    expect(resumo.textContent).toContain("ag 1234");
  });

  it("CPF/CNPJ vazio é recusado na tela, em português, sem chamar o banco", async () => {
    db.ler.mockResolvedValue(null);
    render(<LocacaoDadosBancarios {...props()} />);
    await screen.findByTestId("locacao-dados-bancarios-form");
    digitar("Titular da conta", "Titular Fictício");
    digitar("Banco", "341");
    digitar("Agência", "1");
    digitar("Conta com dígito", "2");
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados bancários" }));
    expect((await screen.findByTestId("locacao-dados-bancarios-erro")).textContent).toBe(
      "Informe o CPF ou CNPJ do titular.",
    );
    expect(db.salvar).not.toHaveBeenCalled();
  });

  it("erro do banco aparece na tela e os dados digitados continuam", async () => {
    db.ler.mockResolvedValue(null);
    db.salvar.mockRejectedValue(new Error("Sem acesso a esta locação."));
    render(<LocacaoDadosBancarios {...props()} />);
    await screen.findByTestId("locacao-dados-bancarios-form");
    digitar("Titular da conta", "Titular Fictício");
    digitar("CPF/CNPJ do titular", "12345678909");
    digitar("Banco", "341");
    digitar("Agência", "1");
    digitar("Conta com dígito", "2");
    fireEvent.click(screen.getByRole("button", { name: "Salvar dados bancários" }));
    expect((await screen.findByTestId("locacao-dados-bancarios-erro")).textContent).toBe(
      "Sem acesso a esta locação.",
    );
    expect((screen.getByLabelText("Titular da conta") as HTMLInputElement).value).toBe(
      "Titular Fictício",
    );
  });

  it("já salvo: mostra resumo + Editar; Editar reabre com os valores", async () => {
    db.ler.mockResolvedValue({
      titular: "Titular Fictício",
      documento: "12345678909",
      pix_tipo: "cpf",
      pix_chave: "12345678909",
    });
    render(<LocacaoDadosBancarios {...props()} />);
    const resumo = await screen.findByTestId("locacao-dados-bancarios-resumo");
    expect(resumo.textContent).toContain("Titular Fictício");
    expect(resumo.textContent).toContain("PIX CPF 12345678909");
    expect(screen.queryByTestId("locacao-dados-bancarios-form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Editar" }));
    await screen.findByTestId("locacao-dados-bancarios-form");
    expect((screen.getByLabelText("Titular da conta") as HTMLInputElement).value).toBe(
      "Titular Fictício",
    );
    expect((screen.getByLabelText("CPF/CNPJ do titular") as HTMLInputElement).value).toBe(
      "12345678909",
    );
  });

  it("locação antiga com arquivo: não abre o formulário sozinho; oferece 'Preencher os dados'", async () => {
    db.ler.mockResolvedValue(null);
    render(<LocacaoDadosBancarios {...props({ temArquivo: true })} />);
    const botao = await screen.findByRole("button", { name: "Preencher os dados" });
    expect(screen.queryByTestId("locacao-dados-bancarios-form")).toBeNull();
    fireEvent.click(botao);
    await screen.findByTestId("locacao-dados-bancarios-form");
  });

  it("somente leitura: com dados mostra o resumo sem Editar; sem dados não abre campos", async () => {
    db.ler.mockResolvedValue({
      titular: "Titular Fictício",
      documento: "12345678909",
      banco: "341",
      agencia: "1",
      conta: "2",
    });
    render(<LocacaoDadosBancarios {...props({ editavel: false })} />);
    await screen.findByTestId("locacao-dados-bancarios-resumo");
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    cleanup();
    db.ler.mockResolvedValue(null);
    render(<LocacaoDadosBancarios {...props({ editavel: false })} />);
    await waitFor(() => expect(db.ler).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("locacao-dados-bancarios-form")).toBeNull();
  });

  it("sem acesso (erro na leitura): não mostra dado algum", async () => {
    db.ler.mockRejectedValue(new Error("Sem acesso a esta locação."));
    render(<LocacaoDadosBancarios {...props({ temArquivo: true, editavel: false })} />);
    await waitFor(() => expect(db.ler).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("locacao-dados-bancarios-resumo")).toBeNull();
    expect(screen.queryByTestId("locacao-dados-bancarios-form")).toBeNull();
  });
});
