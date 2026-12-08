// @vitest-environment jsdom
/**
 * Minha carreira renderizada por papel (devolução 2 da revisão, t_3fb22707).
 * - Gestão Diária só monta para quem tem corretor, gestor ou TL na org atual (financeiro por URL direta: não).
 * - Dentro da rota, admin/super_admin NÃO valem: o Diário/1:1/planos recebem só os papéis de carreira, então
 *   admin+corretor lança o próprio sem ação/consulta de equipe; gestor/TL mantêm a visão (com papel acumulado).
 * - O Diário REAL é renderizado dentro do mesmo filtro: o botão de equipe e a RPC de equipe seguem o papel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function q() {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "gte", "lte", "order", "limit", "range", "is", "in"])
    b[m] = () => b;
  b.maybeSingle = () => Promise.resolve({ data: null, error: null });
  b.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok);
  return b;
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => q(),
    rpc: (n: string) => {
      rpcs.push(n);
      return Promise.resolve({ data: [], error: null });
    },
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  },
}));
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

// Blocos da aba "Mais": stubs que mostram os papéis que ENXERGAM (o que decide equipe/1:1/planos neles).
const stub = vi.hoisted(() => (id: string) => async () => {
  const { useAuth } = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  const { createElement: h } = await vi.importActual<typeof import("react")>("react");
  return function Stub() {
    const { roles } = useAuth();
    return h("div", { "data-testid": id }, roles.join(","));
  };
});
vi.mock("@/components/minha-carreira/GestaoDiaria", async () => ({
  GestaoDiaria: await stub("stub-gd")(),
}));
vi.mock("@/components/minha-carreira/Diario", async () => ({
  Diario: await stub("stub-diario")(),
}));
vi.mock("@/components/minha-carreira/MeuPlanoCartao", async () => ({
  MeuPlanoCartao: await stub("stub-plano")(),
}));
vi.mock("@/components/minha-carreira/Conquistas", async () => ({
  Conquistas: await stub("stub-conq")(),
}));
vi.mock("@/components/minha-carreira/PainelMetasCorretor", () => ({
  PainelMetasCorretor: () => null,
}));
vi.mock("@/components/minha-carreira/MeuDinheiro", () => ({ MeuDinheiro: () => null }));
vi.mock("@/components/fotos/VouchersCarreira", () => ({ VouchersCarreira: () => null }));
const lider = vi.hoisted(() => ({ visto: [] as string[][] }));
vi.mock("@/components/gestao/MinhaGestao", async () => {
  const { useAuth } = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  return {
    useMinhaGestao: () => {
      lider.visto.push([...useAuth().roles]);
      return { on: false, linha: null, gargalo: null, ultima: null, extras: [] };
    },
    MeuTermometro: () => null,
    MinhaProxima1a1: () => null,
    OndePerdeMais: () => null,
  };
});

import { AuthContextParaTeste, PapeisRestritos } from "@/lib/auth";
import { Route } from "./minha-carreira";

type Papel = string;
function login(roles: Papel[], loading = false) {
  return {
    session: null,
    user: { id: "u-eu" },
    roles,
    loading,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
}
function montarRota(roles: Papel[], loading = false) {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  return render(
    createElement(
      AuthContextParaTeste.Provider,
      { value: login(roles, loading) },
      createElement(Pagina),
    ),
  );
}

beforeEach(() => {
  busca.atual = {};
  rpcs.length = 0;
  lider.visto = [];
});
afterEach(cleanup);

describe("rota renderizada: quem monta a Gestão Diária", () => {
  it.each([
    [["corretor"]],
    [["gestor"]],
    [["team_leader"]],
    [["admin", "corretor"]],
    [["super_admin", "corretor"]],
  ])("%j: Gestão Diária é a subaba padrão e monta", async (roles) => {
    montarRota(roles);
    expect(await screen.findByTestId("stub-gd")).toBeTruthy();
    expect(screen.getByTestId("aba-gestao").getAttribute("data-state")).toBe("active");
  });

  it.each([[["financeiro"]], [["juridico"]], [[]]])(
    "%j por URL direta (?aba=gestao): Gestão Diária NÃO monta; só o conteúdo de antes",
    async (roles) => {
      busca.atual = { aba: "gestao" };
      montarRota(roles);
      // Sem Gestão Diária, abre a 1ª subaba que existe para o papel (Minha semana, com o Diário).
      expect(await screen.findByTestId("stub-diario")).toBeTruthy();
      expect(screen.queryByTestId("stub-gd")).toBeNull();
      expect(screen.queryByTestId("aba-gestao")).toBeNull();
    },
  );

  it("papéis ainda carregando: nada monta (nem Gestão Diária nem Diário)", () => {
    montarRota([], true);
    expect(screen.queryByTestId("stub-gd")).toBeNull();
    expect(screen.queryByTestId("stub-diario")).toBeNull();
  });
});

describe("rota renderizada: admin/super_admin não herdam a visão de equipe dentro de Minha carreira", () => {
  it.each([
    [["admin", "corretor"], "corretor"],
    [["super_admin", "corretor"], "corretor"],
    [["admin", "gestor"], "gestor"],
    [["super_admin", "team_leader"], "team_leader"],
    [["gestor"], "gestor"],
    [["team_leader", "corretor"], "team_leader,corretor"],
  ])("%j: Diário, Meu Plano, Conquistas e 1:1 veem só %s", async (roles, vistos) => {
    // PR B (t_15372fcf): cada bloco está na sua subaba; o filtro de papéis vale em todas.
    for (const [aba, id] of [
      ["semana", "stub-diario"],
      ["plano", "stub-plano"],
      ["conquistas", "stub-conq"],
    ]) {
      busca.atual = { aba };
      montarRota(roles);
      expect((await screen.findByTestId(id)).textContent).toBe(vistos);
      cleanup();
    }
    expect(lider.visto.every((r) => !r.includes("admin") && !r.includes("super_admin"))).toBe(true);
  });
});

// Diário REAL (sem stub) dentro do mesmo filtro de papéis: botão e RPC de equipe.
describe("Diário real dentro de Minha carreira", () => {
  it.each([
    [["admin", "corretor"], false],
    [["super_admin", "corretor"], false],
    [["corretor"], false],
    [["gestor"], true],
    [["admin", "gestor"], true],
    [["team_leader"], true],
    [["super_admin", "team_leader"], true],
  ])(
    "%j: botão de equipe = %s; consulta de equipe só ao abrir e só com o papel",
    async (roles, ve) => {
      const { Diario } = await vi.importActual<typeof import("@/components/minha-carreira/Diario")>(
        "@/components/minha-carreira/Diario",
      );
      const { papeisNaCarreira } = await import("@/lib/minha-imobiliaria/acesso");
      render(
        createElement(
          AuthContextParaTeste.Provider,
          { value: login(roles) },
          createElement(
            PapeisRestritos,
            { roles: papeisNaCarreira(roles), children: null } as never,
            createElement(Diario, { userId: "u-eu" }),
          ),
        ),
      );
      // Sem o Meu Plano (rpc devolve []): o botão antigo "Diário da equipe" é o de gestor.
      await screen.findByText(/Registrar|Ligação|Diário/);
      await waitFor(() => expect(rpcs).toContain("meu_diario_contagens"));
      const botao = screen.queryByRole("button", { name: /equipe/i });
      if (!ve) {
        expect(botao).toBeNull();
        expect(rpcs.some((r) => r.startsWith("carreira_diario_equipe"))).toBe(false);
        return;
      }
      // TL sem o Meu Plano não tinha botão antes (regra antiga do Diário); com gestor, abre a consulta.
      if (roles.includes("gestor")) {
        expect(botao).not.toBeNull();
        fireEvent.click(botao!);
        await waitFor(() => expect(rpcs).toContain("carreira_diario_equipe"));
      }
    },
  );
});
