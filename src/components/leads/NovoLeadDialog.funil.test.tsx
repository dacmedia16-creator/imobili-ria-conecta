// @vitest-environment jsdom
// t_d0b4389b (SPEC t_6845499e §9.2 + adendo de Denis 12/12): "+ Novo lead" escolhe Venda / Captação / Locação.
// Componente REAL; só criarLead (rede) é simulado — o payload do rpc é provado em leads-criar-funil-payload.test.ts.
// 11 testes = 10 da SPEC + 1 do adendo (texto "Fica comigo" no seletor Responsável e erro sem dono na tela).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const criarLead = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => "lead-novo"));
vi.mock("@/lib/leads-db", () => ({ criarLead }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { NovoLeadDialog } from "@/components/leads/NovoLeadDialog";
import type { CapturaOpcao, Pessoa } from "@/lib/leads";
import type { Funil } from "@/lib/crm";

const pessoas = [{ id: "p-outro", nome: "Pessoa Ficticia" }] as unknown as Pessoa[];
const capturas = [] as unknown as CapturaOpcao[];

afterEach(() => {
  cleanup();
  criarLead.mockReset();
  criarLead.mockImplementation(async () => "lead-novo");
  toast.error.mockClear();
});

type Props = {
  open?: boolean;
  funilInicial?: Funil;
  gestor?: boolean;
  onCreated?: (f: Funil) => void;
};
function el(p: Props) {
  const base = {
    open: p.open ?? true,
    onOpenChange: () => {},
    pessoas,
    capturas,
    onCreated: p.onCreated ?? (() => {}),
    ...(p.gestor === undefined ? {} : { gestor: p.gestor }),
  };
  return p.funilInicial === undefined ? (
    <NovoLeadDialog {...base} />
  ) : (
    <NovoLeadDialog {...base} funilInicial={p.funilInicial} />
  );
}

const marcado = () =>
  screen
    .getAllByRole("radio")
    .filter((b) => b.getAttribute("aria-checked") === "true")
    .map((b) => b.dataset.funil);

async function preencherESalvar() {
  fireEvent.change(document.getElementById("lead-nome")!, {
    target: { value: "Cliente Ficticio" },
  });
  fireEvent.change(document.getElementById("lead-tel")!, { target: { value: "15900000001" } });
  fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
  await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
  return criarLead.mock.calls[0] as unknown as [{ funil?: Funil; responsavelId: string }, unknown?];
}

describe("NovoLeadDialog — escolha do funil (t_d0b4389b)", () => {
  it("1. bloco 'Tipo de lead' no topo: radiogroup com 3 radios Venda/Captação/Locação, antes de Nome", () => {
    render(el({}));
    const grupo = screen.getByRole("radiogroup", { name: "Tipo de lead" });
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(radios.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Venda"),
      expect.stringContaining("Captação"),
      expect.stringContaining("Locação"),
    ]);
    expect(radios.map((r) => r.textContent)).toEqual([
      expect.stringContaining("comprador"),
      expect.stringContaining("proprietário"),
      expect.stringContaining("aluguel"),
    ]);
    const nome = document.getElementById("lead-nome")!;
    // O grupo vem ANTES do campo Nome no documento.
    expect(grupo.compareDocumentPosition(nome) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("2. sem funilInicial -> Venda marcada (com ✓ visível só nela)", () => {
    render(el({}));
    expect(marcado()).toEqual(["venda"]);
    const [venda, cap] = screen.getAllByRole("radio");
    expect(venda.textContent).toContain("✓");
    expect(cap.textContent).not.toContain("✓");
  });

  it("3. funilInicial='captacao' pré-marca Captação", () => {
    render(el({ funilInicial: "captacao" }));
    expect(marcado()).toEqual(["captacao"]);
  });

  it("4. funilInicial='locacao' pré-marca Locação", () => {
    render(el({ funilInicial: "locacao" }));
    expect(marcado()).toEqual(["locacao"]);
  });

  for (const [i, f, rotulo] of [
    [5, "venda", "Venda"],
    [6, "captacao", "Captação"],
    [7, "locacao", "Locação"],
  ] as const) {
    it(`${i}. tocar ${rotulo} e salvar -> criarLead recebe funil '${f}'`, async () => {
      // Começa num funil diferente do escolhido, para provar que o toque muda o valor enviado.
      render(el({ funilInicial: f === "venda" ? "locacao" : "venda" }));
      fireEvent.click(screen.getByRole("radio", { name: new RegExp(rotulo) }));
      expect(marcado()).toEqual([f]);
      const [form] = await preencherESalvar();
      expect(form.funil).toBe(f);
    });
  }

  it("8. corretor (gestor=false) vê os 3 e envia o funil sem responsável", async () => {
    render(el({ gestor: false, funilInicial: "venda" }));
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    fireEvent.click(screen.getByRole("radio", { name: /Captação/ }));
    const [form, opts] = await preencherESalvar();
    expect(form.funil).toBe("captacao");
    expect(form.responsavelId).toBe("");
    expect(opts).toEqual({ comResponsavel: false });
  });

  it("9. reabrir o diálogo volta ao funilInicial (escolha anterior descartada)", () => {
    const r = render(el({ funilInicial: "locacao" }));
    fireEvent.click(screen.getByRole("radio", { name: /Venda/ }));
    expect(marcado()).toEqual(["venda"]);
    r.rerender(el({ open: false, funilInicial: "locacao" }));
    r.rerender(el({ open: true, funilInicial: "locacao" }));
    expect(marcado()).toEqual(["locacao"]);
  });

  it("10. onCreated recebe o funil escolhido (não o inicial)", async () => {
    const onCreated = vi.fn();
    render(el({ funilInicial: "venda", onCreated }));
    fireEvent.click(screen.getByRole("radio", { name: /Locação/ }));
    await preencherESalvar();
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("locacao"));
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("11. adendo: seletor Responsável oferece 'Fica comigo' (sem 'Distribuição automática'); erro sem dono aparece e mantém o funil", async () => {
    criarLead.mockImplementation(async () => {
      throw new Error("Escolha o corretor responsável.");
    });
    render(el({ funilInicial: "captacao" }));
    const sel = document.getElementById("lead-resp") as HTMLSelectElement;
    expect(sel.options[0].textContent).toBe("Fica comigo");
    expect(sel.options[0].value).toBe("");
    expect(screen.queryByText(/Distribuição automática/)).toBeNull();
    await preencherESalvar();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Escolha o corretor responsável."),
    );
    // Erro de salvar: diálogo continua aberto com o funil escolhido.
    expect(screen.getByRole("radiogroup", { name: "Tipo de lead" })).toBeTruthy();
    expect(marcado()).toEqual(["captacao"]);
  });
});
