// @vitest-environment jsdom
/**
 * Pontos de entrada do painel por corretor (t_15372fcf; devolução 1 da revisão do PR #538, Denis 08/12).
 * Executa a GUARDA REAL de cada rota (beforeLoad -> requireRoles) e RENDERIZA a página por papel:
 * - /painel-equipe: o bloco novo aparece para gestor, TL e co-líder (papel gestor/TL; o vínculo em team_co_leaders é
 *   conferido no banco). Admin/super_admin continuam entrando na tela antiga, mas SEM o bloco novo.
 *   Corretor e financeiro não passam da guarda.
 * - /minha-imobiliaria: o bloco novo (modo imobiliária, com "Empresa toda") aparece para admin/super_admin; gestor,
 *   TL, corretor e financeiro não passam da guarda.
 * - Menu: os itens /painel-equipe e /minha-imobiliaria continuam com os mesmos papéis de antes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const rpcs = vi.hoisted(() => [] as string[]);

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({ options: opts }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (o: unknown) => ({ redirecionou: o }),
}));
vi.mock("sonner", () => ({ toast: { error: () => undefined, success: () => undefined } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (n: string) => {
      rpcs.push(n);
      if (n === "painel_equipe_equipes")
        return Promise.resolve({
          data: [{ id: "t1", nome: "Equipe Azul", lider_id: null, lider_nome: null, minha: true }],
          error: null,
        });
      // painel_equipe_dados etc.: erro controlado (a tela antiga fica no esqueleto; não é o que se testa aqui).
      return Promise.resolve({ data: null, error: { message: "x", code: "XX000" } });
    },
    from: () => ({}),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));
// O painel novo vira um marcador com o modo/ehAdm recebidos (o próprio painel é testado em PainelGestaoDiaria.test).
vi.mock("@/components/gestao-diaria/PainelGestaoDiaria", async () => {
  const { createElement: h } = await vi.importActual<typeof import("react")>("react");
  return {
    PainelGestaoDiaria: (p: { modo: string; ehAdm?: boolean }) =>
      h("div", {
        "data-testid": "painel-novo",
        "data-modo": p.modo,
        "data-adm": String(!!p.ehAdm),
      }),
  };
});
vi.mock("@/components/gestao/FarolEquipe", () => ({
  FarolEquipe: () => null,
  PrevisaoTrimestre: () => null,
  useGestaoPainel: () => null,
}));
vi.mock("@/components/minha-imobiliaria/MinhaImobiliaria", async () => {
  const { createElement: h } = await vi.importActual<typeof import("react")>("react");
  return {
    useMinhaImobiliaria: () => ({ dados: null, erro: null, hoje: "2026-12-08" }),
    MinhaImobiliaria: () => h("div", { "data-testid": "mi-resumo" }),
  };
});

import { AuthContextParaTeste } from "@/lib/auth";
import { Route as RotaPainelEquipe } from "./painel-equipe";
import { Route as RotaMinhaImobiliaria } from "./minha-imobiliaria";
import { itensVisiveis, montarMenuLateral } from "@/lib/menu-lateral";

type Rota = {
  options: {
    component: () => ReactNode;
    beforeLoad: (a: {
      context: { auth: { getAccess: () => Promise<unknown> } };
    }) => Promise<unknown>;
  };
};
const rotaPE = RotaPainelEquipe as unknown as Rota;
const rotaMI = RotaMinhaImobiliaria as unknown as Rota;

/** Executa a guarda real da rota. true = entra; false = redirecionada. */
async function guardaDeixa(rota: Rota, roles: string[]): Promise<boolean> {
  const auth = {
    getAccess: () => Promise.resolve({ userId: "u-eu", roles, error: null, platformAdmin: false }),
  };
  try {
    await rota.options.beforeLoad({ context: { auth } });
    return true;
  } catch (e) {
    if (e && typeof e === "object" && "redirecionou" in e) return false;
    throw e;
  }
}

function renderizar(rota: Rota, roles: string[]) {
  const login = {
    session: null,
    user: { id: "u-eu" },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
  const Pagina = rota.options.component;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: login }, createElement(Pagina)),
  );
}

beforeEach(() => {
  rpcs.length = 0;
});
afterEach(cleanup);

describe("/painel-equipe: guarda executada + página renderizada", () => {
  it.each([
    ["gestor", ["gestor"]],
    ["team leader", ["team_leader"]],
    ["co-líder (papel TL + corretor; vínculo conferido no banco)", ["team_leader", "corretor"]],
    ["co-líder com papel gestor + corretor", ["gestor", "corretor"]],
  ])("%s: entra e vê o painel novo em modo equipe, sem ADM", async (_n, roles) => {
    expect(await guardaDeixa(rotaPE, roles)).toBe(true);
    renderizar(rotaPE, roles);
    const p = await screen.findByTestId("painel-novo");
    expect(p.getAttribute("data-modo")).toBe("equipe");
    expect(p.getAttribute("data-adm")).toBe("false");
  });

  it.each([
    ["admin", ["admin"]],
    ["super_admin", ["super_admin"]],
    ["admin + gestor", ["admin", "gestor"]],
    ["super_admin + team_leader", ["super_admin", "team_leader"]],
  ])(
    "%s: continua entrando na tela antiga, mas SEM o painel novo (o dele é em Minha imobiliária)",
    async (_n, roles) => {
      expect(await guardaDeixa(rotaPE, roles)).toBe(true);
      renderizar(rotaPE, roles);
      // A tela antiga carregou (pediu as equipes e mostrou o título) e o bloco novo não existe.
      await waitFor(() => expect(rpcs).toContain("painel_equipe_equipes"));
      expect(await screen.findByText("Painel da Equipe")).toBeTruthy();
      expect(screen.queryByTestId("painel-novo")).toBeNull();
      expect(screen.queryByTestId("painel-equipe-gestao-diaria")).toBeNull();
    },
  );

  it.each([[["corretor"]], [["financeiro"]], [["juridico"]], [[]]])(
    "%j: a guarda redireciona; se abrir por fora, nenhum painel novo",
    async (roles) => {
      expect(await guardaDeixa(rotaPE, roles)).toBe(false);
      renderizar(rotaPE, roles);
      expect(screen.queryByTestId("painel-novo")).toBeNull();
      expect(rpcs).not.toContain("gestao_diaria_painel");
    },
  );
});

describe("/minha-imobiliaria: guarda executada + página renderizada", () => {
  it.each([
    ["admin", ["admin"]],
    ["super_admin", ["super_admin"]],
    ["admin + corretor", ["admin", "corretor"]],
    ["super_admin + gestor", ["super_admin", "gestor"]],
  ])("%s: entra e vê o painel novo em modo imobiliária, com ADM", async (_n, roles) => {
    expect(await guardaDeixa(rotaMI, roles)).toBe(true);
    renderizar(rotaMI, roles);
    const p = await screen.findByTestId("painel-novo");
    expect(p.getAttribute("data-modo")).toBe("imobiliaria");
    expect(p.getAttribute("data-adm")).toBe("true");
    expect(screen.getByTestId("mi-resumo")).toBeTruthy();
  });

  it.each([
    [["gestor"]],
    [["team_leader"]],
    [["team_leader", "corretor"]],
    [["corretor"]],
    [["financeiro"]],
    [[]],
  ])("%j: a guarda redireciona; se abrir por fora, nenhum painel novo", async (roles) => {
    expect(await guardaDeixa(rotaMI, roles)).toBe(false);
    renderizar(rotaMI, roles);
    expect(screen.queryByTestId("painel-novo")).toBeNull();
  });
});

describe("menu sem regressão", () => {
  const base = {
    platformAdmin: false,
    exclusiveVisible: true,
    roomVisible: true,
    feedbackVisible: true,
  };
  it.each([
    [["corretor"], false, false],
    [["financeiro"], false, false],
    [["gestor"], true, false],
    [["team_leader"], true, false],
    [["team_leader", "corretor"], true, false],
    [["admin"], true, true],
    [["super_admin"], true, true],
    [["admin", "corretor"], true, true],
  ])("%j: Painel da Equipe = %s, Minha imobiliária = %s", (roles, pe, mi) => {
    const itens = itensVisiveis(montarMenuLateral({ ...base, roles }));
    expect(itens.includes("/painel-equipe")).toBe(pe);
    expect(itens.includes("/minha-imobiliaria")).toBe(mi);
  });
});
