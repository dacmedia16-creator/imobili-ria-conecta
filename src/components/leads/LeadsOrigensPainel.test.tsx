// @vitest-environment jsdom
// t_badc5082: painel "Origens dos leads" na tela. Banco simulado (as RPCs reais têm a suíte SQL própria).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  painel: null as unknown,
  prontidao: { aptos: 13, sem_celular: 0 } as unknown,
  falhar: false,
  chamadas: [] as string[],
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/leads-origens-db", async () => {
  const { normalizarPainel } = await import("@/lib/leads-origens");
  return {
    lerPainelOrigens: vi.fn(async () => {
      st.chamadas.push("painel");
      if (st.falhar) throw new Error("Só o administrador pode fazer isso.");
      return normalizarPainel(st.painel);
    }),
    lerProntidao: vi.fn(async () => {
      if (st.falhar) throw new Error("x");
      return st.prontidao;
    }),
    tokenOrigem: vi.fn(async (o: string, a: string) => {
      st.chamadas.push(`token:${o}:${a}`);
      if (a === "gerar") {
        const p = st.painel as { origens: { origem: string; ligado: boolean }[] };
        p.origens = p.origens.map((x) => (x.origem === o ? { ...x, ligado: true } : x));
        return "T".repeat(43);
      }
      return null;
    }),
    configurarAvisoPortal: vi.fn(async (v: boolean) => {
      st.chamadas.push(`aviso:${v}`);
      return v;
    }),
  };
});

const { LeadsOrigensPainel } = await import("@/components/leads/LeadsOrigensPainel");

const desligado = () => ({
  aviso_whats: false,
  juntar_horas: 24,
  origens: ["grupo_olx", "chavesnamao", "imovelweb", "cliqueimudei", "c2s"].map((origem) => ({
    origem,
    ligado: false,
    total: 0,
  })),
});

beforeEach(() => {
  st.painel = desligado();
  st.falhar = false;
  st.chamadas = [];
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
});
afterEach(() => cleanup());

describe("LeadsOrigensPainel", () => {
  it("estado inicial: tudo desligado, prontidão só com números, 3 portais aguardando sem botão", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    await screen.findByTestId("origens-painel");
    expect(screen.getByTestId("origens-prontidao").textContent).toMatch(
      /corretores aptos 13 · sem celular cadastrado 0/,
    );
    expect(screen.getByTestId("origens-prontidao").textContent).toMatch(/Nenhum aviso sai/);
    for (const o of ["chavesnamao", "imovelweb", "cliqueimudei"]) {
      const c = screen.getByTestId(`origem-${o}`);
      expect(within(c).getByText("Aguardando o portal")).toBeTruthy();
      expect(within(c).queryByRole("button")).toBeNull();
    }
    for (const o of ["grupo_olx", "c2s"]) {
      const c = screen.getByTestId(`origem-${o}`);
      expect(within(c).getByText("Desligado")).toBeTruthy();
      expect(within(c).getByRole("button", { name: "Gerar link" })).toBeTruthy();
    }
    expect(screen.queryByTestId("origens-alerta-duplicado")).toBeNull();
  });

  it("gerar mostra a URL completa uma vez; ao reabrir, a URL some (a leitura não traz token)", async () => {
    const { rerender } = render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    fireEvent.click(within(zap).getByRole("button", { name: "Gerar link" }));
    const campo = (await within(zap).findByLabelText(
      "Link para colar no portal",
    )) as HTMLInputElement;
    expect(campo.value).toMatch(new RegExp(`/api/leads/grupo-olx/${"T".repeat(43)}$`));
    fireEvent.click(within(zap).getByRole("button", { name: "Copiar" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(campo.value));
    expect(st.chamadas).toContain("token:grupo_olx:gerar");
    rerender(React.createElement(LeadsOrigensPainel, { open: false }));
    rerender(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() =>
      expect(within(screen.getByTestId("origem-grupo_olx")).getByText("Ligado")).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId("origem-grupo_olx")).queryByLabelText("Link para colar no portal"),
    ).toBeNull();
    expect(document.body.innerHTML).not.toContain("T".repeat(43));
  });

  it("gerar link novo e desligar pedem confirmação", async () => {
    (st.painel as ReturnType<typeof desligado>).origens[0].ligado = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    fireEvent.click(within(zap).getByRole("button", { name: "Desligar" }));
    expect(await screen.findByText("Desligar o recebimento?")).toBeTruthy();
    expect(st.chamadas.some((c) => c.startsWith("token:"))).toBe(false);
    // O botão de confirmar do diálogo também se chama "Desligar": é o último da tela.
    fireEvent.click(screen.getAllByRole("button", { name: "Desligar" }).at(-1)!);
    await waitFor(() => expect(st.chamadas).toContain("token:grupo_olx:desligar"));
    fireEvent.click(within(zap).getByRole("button", { name: "Gerar link novo" }));
    expect(await screen.findByText("Gerar um link novo?")).toBeTruthy();
  });

  it("alerta de lead duplicado quando C2S e portal estão ligados", async () => {
    const p = st.painel as ReturnType<typeof desligado>;
    p.origens[0].ligado = true;
    p.origens[4].ligado = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    expect((await screen.findByTestId("origens-alerta-duplicado")).textContent).toMatch(
      /pode chegar lead duplicado/,
    );
  });

  it("contadores sem dado pessoal: total, último lead e último erro (código traduzido)", async () => {
    const p = st.painel as { origens: Record<string, unknown>[] };
    p.origens[0] = {
      origem: "grupo_olx",
      ligado: true,
      total: 7,
      ultimo_em: "2026-12-06T12:00:00Z",
      ultimo_erro: "sem_contato",
      ultimo_erro_em: "2026-12-06T11:00:00Z",
    };
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    const zap = await screen.findByTestId("origem-grupo_olx");
    expect(zap.textContent).toMatch(/7leads recebidos/);
    expect(zap.textContent).toMatch(/lead sem telefone nem e-mail/);
  });

  it("ligar o aviso no WhatsApp pede confirmação e chama o banco", async () => {
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    fireEvent.click(await screen.findByRole("switch", { name: "Avisar o corretor no WhatsApp" }));
    expect(await screen.findByText("Ligar o aviso no WhatsApp?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ligar" }));
    await waitFor(() => expect(st.chamadas).toContain("aviso:true"));
  });

  it("sem permissão (banco recusa): a seção não aparece", async () => {
    st.falhar = true;
    render(React.createElement(LeadsOrigensPainel, { open: true }));
    await waitFor(() => expect(st.chamadas).toContain("painel"));
    expect(screen.queryByTestId("origens-painel")).toBeNull();
  });
});
