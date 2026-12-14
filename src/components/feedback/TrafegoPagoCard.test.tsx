// @vitest-environment jsdom
/**
 * F2 "Ações de divulgação" (SPEC t_68259b16 §8, cartão t_a080a254) — o quadro real (TrafegoPagoCard) com o
 * supabase-js real e só o transporte (fetch) simulado, que registra o corpo enviado ao banco.
 * Casos da spec cobertos aqui: 1, 2, 3, 4, 6, 7 e 14 (7 its, nomes "§8.N"). Dados sintéticos.
 */
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaidTrafficEntry } from "@/lib/paid-traffic";

type Envio = { metodo: string; corpo: Record<string, unknown> | null };
let envios: Envio[] = [];
const banco = createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (_input, init) => {
      const corpo = init?.body ? JSON.parse(String(init.body)) : null;
      envios.push({
        metodo: init?.method ?? "GET",
        corpo: Array.isArray(corpo) ? corpo[0] : corpo,
      });
      return Response.json([{ id: "novo-id" }], { status: 201 });
    },
  },
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: banco }));
const toastErro = vi.fn();
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (m: string) => toastErro(m) } }));
const { TrafegoPagoCard } = await import("./TrafegoPagoCard");

const PERIODO = { de: "2026-12-01", ate: "2026-12-31" };
const e = (p: Partial<PaidTrafficEntry>): PaidTrafficEntry => ({
  id: Math.random().toString(36).slice(2),
  listing_code: "630601001-12",
  code_key: "630601001-12",
  canal: "meta",
  canal_descricao: null,
  inicio: "2026-12-01",
  fim: "2026-12-07",
  visualizacoes: 0,
  contatos: 0,
  investimento: null,
  observacao: null,
  created_by: "u1",
  updated_by: "u1",
  created_at: "2026-12-08T12:00:00Z",
  updated_at: "2026-12-08T12:00:00Z",
  ...p,
});
const TIPOS = [
  "Meta Ads",
  "Google Ads",
  "Panfletagem",
  "Placa no imóvel",
  "Plantão / open house",
  "Rede RE/MAX / entre corretores",
  "Outro",
];

function montar(entries: PaidTrafficEntry[] = [], onChanged = vi.fn()) {
  render(
    <TrafegoPagoCard
      listingCode="630601001-12"
      entries={entries}
      period={PERIODO}
      onPeriodChange={() => {}}
      onChanged={onChanged}
    />,
  );
  return onChanged;
}
const abrirForm = () => fireEvent.click(screen.getByRole("button", { name: /Lançar ação/ }));
const dialogo = () => within(screen.getByRole("dialog"));
const tipo = (nome: string) => dialogo().getByRole("button", { name: nome });
const digitar = (rotulo: string, valor: string) =>
  fireEvent.change(dialogo().getByLabelText(rotulo), { target: { value: valor } });
const salvar = () => fireEvent.click(dialogo().getByRole("button", { name: "Salvar ação" }));

let executados = 0;
afterAll(() => expect(executados).toBe(7));
beforeEach(() => {
  envios = [];
  toastErro.mockClear();
});
afterEach(cleanup);

describe("Ações de divulgação — quadro interno (SPEC §8)", () => {
  it('§8.1 formulário mostra os 7 tipos em botões (grade 2 col., alvo ≥44 px), título e "+ Lançar ação"', () => {
    executados++;
    montar();
    expect(screen.getByText("Ações de divulgação")).toBeTruthy();
    expect(screen.queryByText(/Tráfego pago/)).toBeNull();
    abrirForm();
    const grupo = dialogo().getByRole("group", { name: "Tipo da ação" });
    expect(grupo.className).toContain("grid-cols-2");
    const botoes = within(grupo).getAllByRole("button");
    expect(botoes.map((b) => b.textContent)).toEqual(TIPOS);
    for (const b of botoes) expect(b.className).toContain("min-h-11"); // 44 px
    expect(dialogo().queryByRole("combobox")).toBeNull(); // nada de select
    expect(tipo("Meta Ads").getAttribute("aria-pressed")).toBe("true");
  });

  it("§8.2 rótulo da quantidade muda com o tipo (7 casos da tabela §4)", () => {
    executados++;
    montar();
    abrirForm();
    const esperado: Array<[string, string | null]> = [
      ["Meta Ads", "Visualizações"],
      ["Google Ads", "Visualizações"],
      ["Panfletagem", "Panfletos entregues"],
      ["Placa no imóvel", null],
      ["Plantão / open house", "Visitantes no plantão"],
      ["Rede RE/MAX / entre corretores", "Corretores alcançados"],
      ["Outro", "Pessoas alcançadas"],
    ];
    for (const [t, rotulo] of esperado) {
      fireEvent.click(tipo(t));
      const campo = dialogo().queryByTestId("campo-quantidade");
      if (rotulo) expect(campo?.getAttribute("aria-label"), t).toBe(rotulo);
      else expect(campo, t).toBeNull();
    }
  });

  it("§8.3 Placa oculta a quantidade e grava 0 (troca confirmada apaga o número)", async () => {
    executados++;
    montar();
    abrirForm();
    fireEvent.click(tipo("Panfletagem"));
    digitar("Panfletos entregues", "500");
    fireEvent.click(tipo("Placa no imóvel"));
    // Havia número: pede confirmação antes de apagar.
    const conf = await screen.findByTestId("confirmar-troca-tipo");
    fireEvent.click(within(conf).getByRole("button", { name: "Trocar" }));
    await waitFor(() => expect(tipo("Placa no imóvel").getAttribute("aria-pressed")).toBe("true"));
    expect(dialogo().queryByTestId("campo-quantidade")).toBeNull();
    digitar("Contatos", "4");
    salvar();
    await waitFor(() => expect(envios.some((x) => x.metodo === "POST")).toBe(true));
    const post = envios.find((x) => x.metodo === "POST")!.corpo!;
    expect(post).toMatchObject({ canal: "placa", visualizacoes: 0, contatos: 4 });
  });

  it('§8.4 Outro exige "qual" (e os outros tipos ignoram o campo)', async () => {
    executados++;
    montar();
    abrirForm();
    expect(dialogo().queryByLabelText("Qual ação?")).toBeNull();
    fireEvent.click(tipo("Outro"));
    salvar();
    await waitFor(() => expect(toastErro).toHaveBeenCalled());
    expect(toastErro.mock.calls[0][0]).toMatch(/diga qual foi a ação/);
    expect(envios.filter((x) => x.metodo === "POST")).toHaveLength(0);
    digitar("Qual ação?", "Anúncio no jornal do bairro");
    fireEvent.click(tipo("Rede RE/MAX / entre corretores")); // troca: "qual" é limpo e o campo some
    expect(dialogo().queryByLabelText("Qual ação?")).toBeNull();
    salvar();
    await waitFor(() => expect(envios.some((x) => x.metodo === "POST")).toBe(true));
    expect(envios.find((x) => x.metodo === "POST")!.corpo).toMatchObject({
      canal: "rede",
      canal_descricao: null,
    });
    // Outro ANTIGO (sem qual) ao editar também exige "qual" (P4).
    cleanup();
    envios = [];
    toastErro.mockClear();
    montar([e({ canal: "outro", canal_descricao: null, visualizacoes: 300 })]);
    fireEvent.click(screen.getByRole("button", { name: "Editar Outro" }));
    salvar();
    await waitFor(() => expect(toastErro).toHaveBeenCalled());
    expect(envios.filter((x) => x.metodo === "PATCH")).toHaveLength(0);
    digitar("Qual ação?", "Carro de som");
    salvar();
    await waitFor(() => expect(envios.some((x) => x.metodo === "PATCH")).toBe(true));
    expect(envios.find((x) => x.metodo === "PATCH")!.corpo).toMatchObject({
      canal: "outro",
      canal_descricao: "Carro de som",
    });
  });

  it("§8.6 lança 2+ ações no mesmo imóvel e a lista mostra todas", async () => {
    executados++;
    const onChanged = montar();
    abrirForm();
    fireEvent.click(tipo("Panfletagem"));
    digitar("Panfletos entregues", "500");
    digitar("Contatos", "3");
    digitar("Observação", "Condomínio da praça");
    salvar();
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    abrirForm();
    digitar("Visualizações", "1.200");
    salvar();
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    const posts = envios.filter((x) => x.metodo === "POST").map((x) => x.corpo);
    expect(posts).toEqual([
      expect.objectContaining({
        canal: "panfletagem",
        visualizacoes: 500,
        observacao: "Condomínio da praça",
        listing_code: "630601001-12",
      }),
      expect.objectContaining({ canal: "meta", visualizacoes: 1200, listing_code: "630601001-12" }),
    ]);
    // Lista com as ações recarregadas (sem limite de quantidade).
    cleanup();
    const lista = Array.from({ length: 12 }, (_, i) =>
      e({ canal: i % 2 ? "panfletagem" : "meta", visualizacoes: 100 + i }),
    );
    montar(lista);
    expect(screen.getByText("Ações lançadas (12)")).toBeTruthy();
    expect(within(screen.getByTestId("trafego-pago-lista")).getAllByRole("listitem")).toHaveLength(
      12,
    );
  });

  it('§8.7 ação fora do período aparece na tela interna marcada "fora do período"', () => {
    executados++;
    montar([
      e({ canal: "meta", visualizacoes: 1200, contatos: 3 }),
      e({ canal: "placa", inicio: "2026-12-01", fim: "2027-01-10", contatos: 4 }),
    ]);
    const itens = within(screen.getByTestId("trafego-pago-lista")).getAllByRole("listitem");
    expect(itens).toHaveLength(2);
    const placa = itens.find((li) => li.textContent?.includes("Placa no imóvel"))!;
    expect(placa.textContent).toContain("fora do período");
    expect(placa.textContent).toContain("não vai ao proprietário");
    expect(placa.textContent).toContain("4 contatos");
    expect(placa.textContent).not.toMatch(/visualiza/);
    const meta = itens.find((li) => li.textContent?.includes("Meta Ads"))!;
    expect(meta.textContent).not.toContain("fora do período");
    expect(meta.textContent).toContain("1.200 visualizações · 3 contatos");
  });

  it('§8.14 valor nulo mostra "—" na tela interna, nunca 0 / R$ 0,00', () => {
    executados++;
    montar([
      e({ canal: "meta", investimento: null }),
      e({ canal: "panfletagem", investimento: 120, observacao: "Condomínio da praça" }),
    ]);
    const valores = screen.getAllByTestId("trafego-pago-investido").map((x) => x.textContent);
    expect(valores[0]).toBe("Valor (interno): —");
    expect(valores[1]?.replace(/\s/g, " ")).toBe("Valor (interno): R$ 120,00");
    expect(valores[0]).not.toMatch(/R\$|\b0\b/);
    expect(screen.getByTestId("trafego-pago-observacao").textContent).toContain(
      "Condomínio da praça",
    );
  });
});
