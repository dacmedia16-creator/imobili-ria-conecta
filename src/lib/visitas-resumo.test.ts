// @vitest-environment jsdom
/**
 * PR4b da SPEC t_9394be96 (item 6 / seção 6, ADR 5), cartão t_0d0024f6. Dados fictícios.
 * Visitas comprovadas (Visita Prova) × declaradas (diário): dois cartões separados, sem total, sem soma, sem gráfico
 * combinado; o corretor não vê o bloco; falha da RPC (inclusive após o rollback) = aviso de erro, nunca zero.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));

import { BlocoVisitas } from "@/components/desempenho/BlocoVisitas";
import {
  AVISO_FONTES,
  TITULO_COMPROVADAS,
  TITULO_DECLARADAS,
  lerVisitasResumo,
  podeVerBlocoVisitas,
} from "./visitas-resumo";
import type { AppRole } from "./auth";

afterEach(cleanup);

const raiz = process.cwd();
const ler = (p: string) => readFileSync(path.resolve(raiz, p), "utf8");
const MIGRATION = ler("supabase/migrations/20270227120000_visitas_resumo_periodo.sql");
const COMPONENTE = ler("src/components/desempenho/BlocoVisitas.tsx");
const MODULO = ler("src/lib/visitas-resumo.ts");
const TELA = ler("src/routes/_authenticated/visao-executiva.tsx");

// Resposta no formato do contrato (ADR 5); números fictícios escolhidos para que qualquer soma apareça na tela.
const RESPOSTA = {
  comprovadas: { total_fichas: 13, completas: 5, parciais: 8 },
  declaradas: { v1: 17, v2: 19, visita_comprador: 23 },
};
type RpcTeste = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;
const rpcOk = () => vi.fn<RpcTeste>(async () => ({ data: RESPOSTA, error: null }));
const montar = (roles: AppRole[], rpc: RpcTeste = rpcOk()) =>
  render(
    createElement(BlocoVisitas, {
      roles,
      de: "2026-11-01",
      ate: "2026-11-30",
      periodoLabel: "novembro de 2026",
      rpc,
    }),
  );

describe("visitas-resumo.test.ts", () => {
  it("não existe total geral", async () => {
    // contrato da RPC (migration) e do front: nenhuma chave de total geral
    expect(MIGRATION).not.toMatch(/'total_geral'/);
    expect(MIGRATION).not.toMatch(/'total'\s*,/);
    expect(MODULO + COMPONENTE).not.toMatch(/total_geral|totalGeral/);
    // a leitura descarta qualquer total que o banco mande
    const lido = lerVisitasResumo({ ...RESPOSTA, total_geral: 999 });
    expect(lido).toEqual(RESPOSTA);
    expect(Object.keys(lido!)).toEqual(["comprovadas", "declaradas"]);
    // na tela: os números mostrados são EXATAMENTE os 6 do contrato (nenhuma soma entre as fontes) e não há
    // texto "total"
    montar(["admin"]);
    const bloco = await screen.findByTestId("bloco-visitas");
    await within(bloco).findByText(TITULO_COMPROVADAS);
    expect(bloco.textContent ?? "").not.toMatch(/total/i);
    const numeros = Array.from(bloco.querySelectorAll("dd")).map((dd) => dd.textContent);
    expect(numeros).toEqual(["13", "5", "8", "17", "19", "23"]);
    // sem gráfico combinado
    expect(bloco.querySelector("svg.recharts-surface, .recharts-wrapper")).toBeNull();
    expect(COMPONENTE).not.toMatch(/recharts/);
  });

  it("cartões têm os nomes exatos", async () => {
    montar(["financeiro"]);
    const cartoes = await screen.findAllByTestId("cartao-visitas");
    expect(cartoes).toHaveLength(2);
    expect(TITULO_COMPROVADAS).toBe("Visitas comprovadas (Visita Prova)");
    expect(TITULO_DECLARADAS).toBe("Visitas declaradas (diário)");
    expect(within(cartoes[0]).getByText("Visitas comprovadas (Visita Prova)")).toBeTruthy();
    expect(within(cartoes[1]).getByText("Visitas declaradas (diário)")).toBeTruthy();
    // cada cartão mostra só a própria fonte
    expect(within(cartoes[0]).getByText("13")).toBeTruthy();
    expect(within(cartoes[0]).getByText("5")).toBeTruthy();
    expect(within(cartoes[0]).getByText("8")).toBeTruthy();
    expect(within(cartoes[0]).queryByText("17")).toBeNull();
    expect(within(cartoes[1]).getByText("17")).toBeTruthy();
    expect(within(cartoes[1]).getByText("19")).toBeTruthy();
    expect(within(cartoes[1]).getByText("23")).toBeTruthy();
    expect(within(cartoes[1]).queryByText("13")).toBeNull();
  });

  it("rótulo explica que as fontes não se somam", async () => {
    expect(AVISO_FONTES).toBe("Fontes diferentes. Não se somam.");
    montar(["gestor"]);
    const bloco = await screen.findByTestId("bloco-visitas");
    expect(within(bloco).getByText("Fontes diferentes. Não se somam.")).toBeTruthy();
  });

  it("corretor não vê o bloco da imobiliária", async () => {
    for (const roles of [["corretor"], ["locacao"], ["fotografo"], []] as AppRole[][]) {
      const rpc = rpcOk();
      const { container, unmount } = montar(roles, rpc);
      expect(container.querySelector("[data-testid='bloco-visitas']")).toBeNull();
      expect(screen.queryByText(TITULO_COMPROVADAS)).toBeNull();
      expect(rpc).not.toHaveBeenCalled(); // nem chama a RPC
      expect(podeVerBlocoVisitas(roles)).toBe(false);
      unmount();
    }
    for (const papel of [
      "admin",
      "super_admin",
      "financeiro",
      "gestor",
      "team_leader",
    ] as AppRole[]) {
      expect(podeVerBlocoVisitas([papel])).toBe(true);
    }
    // o bloco está na tela Desempenho e recebe os papéis de quem está logado
    expect(TELA).toMatch(/<BlocoVisitas\s+roles=\{roles\}/);
  });

  it("falha da RPC (ex.: função removida no rollback) mostra erro amigável, nunca zero", async () => {
    const rpc = vi.fn<RpcTeste>(async () => ({
      data: null,
      error: { code: "PGRST202", message: "not found" },
    }));
    montar(["admin"], rpc);
    const erro = await screen.findByTestId("error-state");
    expect(erro.textContent).toMatch(/Não foi possível carregar o resumo de visitas/);
    expect(screen.queryAllByTestId("cartao-visitas")).toHaveLength(0);
    expect(rpc).toHaveBeenCalledWith("visitas_resumo_periodo", {
      _de: "2026-11-01",
      _ate: "2026-11-30",
    });
    // formato inesperado também vira erro
    expect(lerVisitasResumo({ comprovadas: { total_fichas: 1 } })).toBeNull();
    expect(lerVisitasResumo(null)).toBeNull();
  });

  it("migration só cria a função de leitura (não toca vendas_comerciais_*, tabela nem dado)", () => {
    const semComentario = MIGRATION.replace(/--.*$/gm, "");
    expect(semComentario).not.toMatch(/vendas_comerciais_/);
    expect(semComentario).not.toMatch(
      /ALTER\s+TYPE|ALTER\s+TABLE|UPDATE\s|INSERT\s|DELETE\s|CREATE\s+OR\s+REPLACE/i,
    );
    expect(semComentario).toMatch(
      /CREATE FUNCTION public\.visitas_resumo_periodo\(_de date, _ate date\)/,
    );
    expect(semComentario).toMatch(/STABLE SECURITY DEFINER\s+SET search_path TO 'public'/);
    expect(semComentario).toMatch(/v\.organization_id = _org/);
    expect(semComentario).toMatch(/d\.organization_id = _org/);
    expect(semComentario).toMatch(
      /REVOKE ALL ON FUNCTION public\.visitas_resumo_periodo\(date, date\) FROM PUBLIC, anon;/,
    );
    expect(semComentario).not.toMatch(/GRANT[^;]*\banon\b/);
    const rb = ler("docs/sql/rollback/20270227120000_visitas_resumo_periodo.rollback.sql");
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.visitas_resumo_periodo\(date, date\);/);
  });

  it("período inválido não chama a RPC", async () => {
    const rpc = rpcOk();
    render(
      createElement(BlocoVisitas, {
        roles: ["admin"],
        de: "2026-11-30",
        ate: "2026-11-01",
        periodoLabel: "x",
        rpc,
      }),
    );
    await waitFor(() => expect(screen.getByTestId("bloco-visitas")).toBeTruthy());
    expect(rpc).not.toHaveBeenCalled();
  });
});
