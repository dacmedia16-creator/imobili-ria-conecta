// @vitest-environment jsdom
// t_ffbfc13c (Denis 07/12): o botão "Novo lead" do cabeçalho do CRM mostra o texto também no celular.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";

import { BotaoNovoLead } from "@/components/crm/BotaoNovoLead";

afterEach(cleanup);

describe("BotaoNovoLead (cabeçalho do CRM)", () => {
  it("mostra o texto 'Novo lead' visível (sem sr-only e sem tamanho quadrado no celular)", () => {
    render(<BotaoNovoLead onClick={() => {}} />);
    const botao = screen.getByRole("button", { name: "Novo lead" });
    const texto = screen.getByText("Novo lead");
    expect(texto.className).not.toMatch(/sr-only/);
    expect(botao.className).not.toMatch(/max-sm:w-9/);
    expect(botao.className).not.toMatch(/max-sm:p-0/);
  });

  it("chama onClick ao tocar", () => {
    const onClick = vi.fn();
    render(<BotaoNovoLead onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Novo lead" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
