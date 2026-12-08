// @vitest-environment jsdom
/**
 * Minha carreira em subabas (PR B, t_15372fcf; spec t_b020837b D6; Denis 08/12/2026).
 * - Ordem: Gestão Diária | Minha semana | Metas | Meu dinheiro | Conquistas | Meu Plano | Pendências e captações.
 * - Padrão = Gestão Diária; ?aba= abre a certa; nada sumiu (cada bloco existe na sua subaba).
 * - Nenhuma subaba "Equipe" e nenhum painel de equipe, para NENHUM papel (o painel fica em /painel-equipe e em
 *   Minha imobiliária).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const busca = vi.hoisted(() => ({ atual: {} as { aba?: string } }));
const rpcs = vi.hoisted(() => [] as string[]);

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useSearch: () => busca.atual,
  }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (o: unknown) => o,
}));
vi.mock("@/integrations/supabase/client", () => {
  const q = () => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "lte", "order", "limit", "range", "is", "in"])
      b[m] = () => b;
    b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
    return b;
  };
  return {
    supabase: {
      from: () => q(),
      rpc: (n: string) => {
        rpcs.push(n);
        return Promise.resolve({ data: [], error: null });
      },
      auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
    },
  };
});
vi.mock("@/lib/oportunidades-module", () => ({
  opportunitiesEnabled: () => Promise.resolve(false),
}));
vi.mock("@/lib/exclusive-captures-db", () => ({ exclusiveEnabled: () => Promise.resolve(true) }));
vi.mock("@/lib/minha-carreira-guarda", () => ({ guardaMinhaCarreira: () => undefined }));
vi.mock("@/components/proposta-compra/usePendenciasPropostas", () => ({
  usePendenciasPropostas: () => [],
}));
vi.mock("@/components/proposta-compra/PendenciasPropostas", () => ({
  ItemPendenciaProposta: () => null,
}));
const stub = vi.hoisted(
  () => (id: string) => () => createElement("div", { "data-testid": id }, id),
);
vi.mock("@/components/minha-carreira/GestaoDiaria", () => ({ GestaoDiaria: stub("bloco-gestao") }));
vi.mock("@/components/minha-carreira/Diario", () => ({ Diario: stub("bloco-diario") }));
vi.mock("@/components/minha-carreira/MeuPlanoCartao", () => ({
  MeuPlanoCartao: stub("bloco-plano"),
}));
vi.mock("@/components/minha-carreira/Conquistas", () => ({ Conquistas: stub("bloco-conquistas") }));
vi.mock("@/components/minha-carreira/PainelMetasCorretor", () => ({
  PainelMetasCorretor: stub("bloco-metas"),
}));
vi.mock("@/components/minha-carreira/MeuDinheiro", () => ({ MeuDinheiro: stub("bloco-dinheiro") }));
vi.mock("@/components/fotos/VouchersCarreira", () => ({
  VouchersCarreira: stub("bloco-vouchers"),
}));
vi.mock("@/components/gestao/MinhaGestao", () => ({
  useMinhaGestao: () => ({
    on: true,
    linha: { x: 1 },
    gargalo: null,
    ultima: null,
    extras: [],
  }),
  MeuTermometro: stub("bloco-termometro"),
  MinhaProxima1a1: stub("bloco-1a1"),
  OndePerdeMais: () => null,
}));

import { AuthContextParaTeste } from "@/lib/auth";
import { ABAS_CARREIRA, ROTULO_ABA, abaCarreira } from "@/lib/gestao-diaria";
import { Route } from "./minha-carreira";

function montar(roles: string[]) {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const auth = {
    session: null,
    user: { id: "u-eu" },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}

beforeEach(() => {
  busca.atual = {};
  rpcs.length = 0;
});
afterEach(cleanup);

const ORDEM = [
  "Gestão Diária",
  "Minha semana",
  "Metas",
  "Meu dinheiro",
  "Conquistas",
  "Meu Plano",
  "Pendências e captações",
];

describe("subabas de Minha carreira", () => {
  it("ordem D6 (sem Equipe) e rótulos", () => {
    expect(ABAS_CARREIRA.map((a) => ROTULO_ABA[a])).toStrictEqual(ORDEM);
  });

  it.each([
    [["corretor"]],
    [["team_leader"]],
    [["gestor"]],
    [["admin", "corretor"]],
    [["super_admin", "gestor"]],
  ])("%j: todas as subabas, padrão = Gestão Diária, nenhuma de equipe", async (roles) => {
    montar(roles);
    const abas = screen.getByTestId("abas-carreira");
    expect([...abas.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toStrictEqual(
      ORDEM,
    );
    expect(screen.getByTestId("aba-gestao").getAttribute("data-state")).toBe("active");
    expect(await screen.findByTestId("bloco-gestao")).toBeTruthy();
    expect(screen.queryByTestId("aba-equipe")).toBeNull();
    expect(screen.queryByText(/^Equipe$/)).toBeNull();
    expect(screen.queryByTestId("painel-gestao-diaria")).toBeNull();
    expect(rpcs).not.toContain("gestao_diaria_painel");
  });

  it.each([
    ["semana", ["bloco-diario", "bloco-termometro", "bloco-1a1"]],
    ["metas", ["bloco-metas"]],
    ["dinheiro", ["bloco-dinheiro"]],
    ["conquistas", ["bloco-conquistas"]],
    ["plano", ["bloco-plano"]],
    ["pendencias", ["bloco-vouchers"]],
  ])("?aba=%s abre a subaba certa com os blocos %j (nada sumiu)", async (aba, blocos) => {
    busca.atual = { aba };
    montar(["corretor"]);
    expect(screen.getByTestId(`aba-${aba}`).getAttribute("data-state")).toBe("active");
    for (const b of blocos) expect(await screen.findByTestId(b)).toBeTruthy();
    expect(screen.queryByTestId("bloco-gestao")).toBeNull();
  });

  it("Pendências e captações: O que fazer hoje, Minhas captações e Oportunidades", async () => {
    busca.atual = { aba: "pendencias" };
    montar(["corretor"]);
    expect(await screen.findByText("O que fazer hoje")).toBeTruthy();
    expect(screen.getByText("Minhas captações")).toBeTruthy();
    expect(screen.getByText("Oportunidades para mim")).toBeTruthy();
  });

  it("?aba= inválida ou 'equipe' abre a Gestão Diária; link antigo 'mais' abre Minha semana", () => {
    expect(abaCarreira("equipe")).toBe("gestao");
    expect(abaCarreira("xyz")).toBe("gestao");
    expect(abaCarreira(undefined)).toBe("gestao");
    expect(abaCarreira("mais")).toBe("semana");
    busca.atual = { aba: "equipe" };
    montar(["gestor"]);
    expect(screen.getByTestId("aba-gestao").getAttribute("data-state")).toBe("active");
  });
});
