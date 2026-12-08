// @vitest-environment jsdom
// B1 (t_2f8dfddf): cartão "Anexar contrato assinado" — data obrigatória, PDF, botão grande, erro com saída.
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CartaoAnexarPapel } from "./CartaoAnexarPapel";

afterEach(cleanup);
const HOJE = "2026-12-08";
const pdf = () => new File(["%PDF-1.4"], "contrato-assinado.pdf", { type: "application/pdf" });
const monta = (onEnviar = vi.fn().mockResolvedValue(undefined)) => {
  render(createElement(CartaoAnexarPapel, { hoje: HOJE, onEnviar }));
  return onEnviar;
};
const data = () => screen.getByLabelText(/Data em que o contrato foi assinado/) as HTMLInputElement;
const arquivo = () =>
  screen.getByLabelText("Escolher o PDF do contrato assinado") as HTMLInputElement;
const botao = () => screen.getByTestId("enviar-assinado-papel") as HTMLButtonElement;

describe("CartaoAnexarPapel", () => {
  it("título simples, data obrigatória com limite de hoje e botão desabilitado até ter PDF e data", () => {
    monta();
    expect(screen.getByText("Anexar contrato assinado")).toBeTruthy();
    expect(data().required).toBe(true);
    expect(data().max).toBe(HOJE);
    expect(data().min).toBe("2000-01-01");
    expect(botao().disabled).toBe(true);
    fireEvent.change(arquivo(), { target: { files: [pdf()] } });
    expect(botao().disabled).toBe(true);
    fireEvent.change(data(), { target: { value: "2026-12-05" } });
    expect(botao().disabled).toBe(false);
    expect(botao().className).toContain("h-12");
  });
  it("data futura bloqueia o envio com explicação", () => {
    monta();
    fireEvent.change(arquivo(), { target: { files: [pdf()] } });
    fireEvent.change(data(), { target: { value: "2026-12-09" } });
    expect(botao().disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toMatch(/futura/);
  });
  it("envia o PDF e a data escolhidos", async () => {
    const onEnviar = monta();
    const f = pdf();
    fireEvent.change(arquivo(), { target: { files: [f] } });
    fireEvent.change(data(), { target: { value: "2026-12-05" } });
    fireEvent.click(botao());
    await waitFor(() => expect(onEnviar).toHaveBeenCalledWith(f, "2026-12-05"));
  });
  it("erro do banco para captador oferece pedir ao gestor, sem botão Clicksign indisponível", async () => {
    monta(
      vi
        .fn()
        .mockRejectedValue(
          new Error("Contrato assinado não pode ser anexado agora: sem Clicksign em andamento"),
        ),
    );
    fireEvent.change(arquivo(), { target: { files: [pdf()] } });
    fireEvent.change(data(), { target: { value: "2026-12-05" } });
    fireEvent.click(botao());
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(/gestor/);
    expect(alerta.textContent).not.toMatch(/Trocar para Clicksign/);
  });
});
