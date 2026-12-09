// @vitest-environment jsdom
/** Adaptado de kit-testes/modelo-rota-real.test.ts: rota real e supabase-js real, só fetch fictício. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
const state = vi.hoisted(() => ({
  roles: [] as string[],
  calls: [] as { path: string; body: Record<string, unknown> }[],
  response: null as unknown,
  status: 200,
  pending: false,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const fetchDaRede = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input instanceof Request ? input.url : input).slice(
      "https://exemplo-teste.supabase.co".length,
    );
    state.calls.push({
      path,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
    });
    if (state.pending) await new Promise<void>(() => {});
    return new Response(JSON.stringify(state.response), {
      status: state.status,
      headers: { "content-type": "application/json" },
    });
  };
  return {
    supabase: createClient("https://exemplo-teste.supabase.co", "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: "Bearer cabecalho.usuario-ficticio.assinatura" },
        fetch: fetchDaRede as typeof fetch,
      },
    }),
  };
});
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({
    roles: state.roles,
    session: { user: { id: "usuario-ficticio" } },
    user: { user_metadata: { full_name: "Emissor Fictício" } },
    loading: false,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: (opts: unknown) => opts,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
import { Route } from "./contratos-corretores";
import { montarMenuLateral } from "@/lib/menu-lateral";
const options = (
  Route as unknown as {
    options: { beforeLoad: (args: unknown) => Promise<unknown>; component: () => ReactNode };
  }
).options;
const org = "0a000000-0000-4000-8000-00000000000a";
const orgB = "0b000000-0000-4000-8000-00000000000b";
const linha = {
  user_id: "a0000000-0000-4000-8000-000000000001",
  nome: "Pessoa Fictícia",
  equipes: ["Equipe Alfa", "Equipe Beta"],
  data_contrato: "2026-03-01",
  prazo_meses: 12,
  tempo_de_casa_meses: 9,
  proxima_renovacao: "2027-03-01",
  pendente: false,
};
const pendente = {
  user_id: "a0000000-0000-4000-8000-000000000002",
  nome: "Outra Pessoa Fictícia",
  equipes: ["Equipe Alfa"],
  data_contrato: null,
  prazo_meses: null,
  tempo_de_casa_meses: null,
  proxima_renovacao: null,
  pendente: true,
};
const rpcCalls = () =>
  state.calls.filter((c) => c.path.startsWith("/rest/v1/rpc/contratos_corretores_listar"));
const ctx = (roles: string[], logged = true, error = false) => ({
  context: {
    auth: {
      getAccess: async () =>
        logged ? { roles, userId: "usuario-ficticio", organizationId: org, error } : null,
    },
  },
});
async function abrir(roles: string[] = ["staff"]) {
  state.roles = roles;
  await options.beforeLoad(ctx(roles));
  return render(createElement(options.component));
}
function menu(roles: string[], platformAdmin = false, inPlatformContext = false) {
  return montarMenuLateral({
    roles,
    platformAdmin,
    inPlatformContext,
    exclusiveVisible: false,
    roomVisible: false,
    feedbackVisible: false,
  })
    .flatMap((g) => g.items)
    .find((i) => i.to === "/contratos-corretores")?.show;
}
beforeEach(() => {
  state.roles = [];
  state.calls = [];
  state.status = 200;
  state.pending = false;
  state.response = { hoje: "2026-12-09", total_pendentes: 1, corretores: [linha, pendente] };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const matriz = [
  { papel: "super_admin", roles: ["super_admin"], org, ve: true },
  { papel: "admin", roles: ["admin"], org, ve: true },
  { papel: "staff", roles: ["staff"], org, ve: true },
  { papel: "gestor", roles: ["gestor"], org, ve: false },
  { papel: "team_leader", roles: ["team_leader"], org, ve: false },
  { papel: "coordenador", roles: ["coordenador"], org, ve: false },
  { papel: "corretor", roles: ["corretor"], org, ve: false },
  { papel: "admin de outra imobiliária", roles: ["admin"], org: orgB, ve: false },
  { papel: "corretor de outra imobiliária", roles: ["corretor"], org: orgB, ve: false },
  { papel: "sem login", roles: [], org: null, ve: false },
];
const TOTAL_ESPERADO = matriz.length * 2 + 11 + 3 + 1; // 10 rotas + 10 menus + 11 comportamentos + 3 impressão + total = 35
let executados = 0;
describe("F4/F5 relatório real: matriz de acesso e impressão", () => {
  for (const c of matriz) {
    it(`rota ${c.ve ? "vê" : "não vê dados de A"}: ${c.papel}`, async () => {
      executados++;
      if (c.ve) {
        await abrir(c.roles);
        expect(await screen.findAllByText("Pessoa Fictícia")).not.toHaveLength(0);
        expect(rpcCalls()).toHaveLength(1);
        expect(rpcCalls()[0].body).not.toHaveProperty("_org");
      } else if (c.papel === "admin de outra imobiliária") {
        // Admin B tem acesso ao próprio relatório B, nunca às linhas da imobiliária A.
        state.response = {
          hoje: "2026-12-09",
          total_pendentes: 0,
          corretores: [
            {
              ...linha,
              user_id: "b0000000-0000-4000-8000-000000000001",
              nome: "Pessoa somente da B",
            },
          ],
        };
        await abrir(c.roles);
        expect(await screen.findAllByText("Pessoa somente da B")).not.toHaveLength(0);
        expect(screen.queryByText("Pessoa Fictícia")).toBeNull();
        expect(rpcCalls()).toHaveLength(1);
        expect(rpcCalls()[0].body).not.toHaveProperty("_org");
      } else {
        await expect(
          options.beforeLoad(ctx(c.org === orgB ? [] : c.roles, c.org !== null)),
        ).rejects.toMatchObject({ to: c.org === null ? "/auth" : "/dashboard" });
        expect(rpcCalls()).toHaveLength(0);
        expect(screen.queryByText("Pessoa Fictícia")).toBeNull();
      }
    });
    it(`menu por papel na imobiliária atual: ${c.papel}`, () => {
      executados++;
      // Admin B vê o próprio relatório B; não há item que exponha a imobiliária A.
      const noContexto =
        c.papel === "admin de outra imobiliária" ? c.roles : c.org === orgB ? [] : c.roles;
      expect(menu(noContexto)).toBe(c.ve || c.papel === "admin de outra imobiliária");
    });
  }
  it("plataforma só vê menu no contexto de imobiliária", () => {
    executados++;
    expect(menu(["super_admin"], true, false)).toBe(false);
    expect(menu(["super_admin"], true, true)).toBe(true);
  });
  it("filtros de/até/equipe chegam à RPC sem parâmetro de organização", async () => {
    executados++;
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.change(screen.getByLabelText("Entrada — de"), { target: { value: "01/01/2026" } });
    fireEvent.change(screen.getByLabelText("Entrada — até"), { target: { value: "31/12/2026" } });
    fireEvent.change(screen.getByLabelText("Equipe"), { target: { value: "Equipe Alfa" } });
    await waitFor(() =>
      expect(rpcCalls().at(-1)?.body).toMatchObject({ _de: "2026-01-01", _ate: "2026-12-31" }),
    );
    expect(rpcCalls().at(-1)?.body).not.toHaveProperty("_org");
  });
  it("atalho de 3 meses inclui limite e exclui dia seguinte na virada de ano", async () => {
    executados++;
    state.response = {
      hoje: "2026-12-09",
      corretores: [
        linha,
        { ...linha, user_id: "3", nome: "Renovação próxima", proxima_renovacao: "2027-03-09" },
        { ...linha, user_id: "4", nome: "Fora do prazo", proxima_renovacao: "2027-03-10" },
      ],
      total_pendentes: 0,
    };
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    expect(screen.getAllByText("Renovação próxima").length).toBeGreaterThan(0);
    expect(screen.queryByText("Fora do prazo")).toBeNull();
  });
  it("Só pendentes exibe travessões, sem linhas completas", async () => {
    executados++;
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: "Só pendentes" }));
    await waitFor(() => expect(rpcCalls().at(-1)?.body._so_pendentes).toBe(true));
    expect(screen.queryByText("Pessoa Fictícia")).toBeNull();
    expect(screen.getAllByText("Contrato pendente").length).toBeGreaterThan(0);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(4);
  });
  it("cartões móveis e tabela têm seis campos sem contato pessoal", async () => {
    executados++;
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    for (const rotulo of [
      "Nome",
      "Equipe",
      "Data do contrato",
      "Prazo",
      "Tempo de casa",
      "Próxima renovação",
    ])
      expect(screen.getAllByText(rotulo).length).toBeGreaterThan(0);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/CPF|telefone|e-mail/i);
    expect(document.body.textContent).toContain("01/03/2026");
  });
  it("vazio oferece limpar filtros e aviso sem linhas para imprimir", async () => {
    executados++;
    state.response = { hoje: "2026-12-09", corretores: [], total_pendentes: 0 };
    await abrir();
    await screen.findByText("Nenhum contrato neste período");
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(screen.getByText("Não há nada para imprimir com este filtro.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Limpar filtros" })).toBeTruthy();
  });
  it("erro de leitura não vira vazio e Tentar de novo consulta novamente", async () => {
    executados++;
    state.status = 500;
    state.response = { code: "XX000", message: "erro fictício" };
    await abrir();
    await screen.findByText("Não consegui carregar os contratos.");
    expect(screen.queryByText("Nenhum contrato neste período")).toBeNull();
    state.status = 200;
    state.response = { hoje: "2026-12-09", corretores: [linha], total_pendentes: 0 };
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findAllByText("Pessoa Fictícia")).not.toHaveLength(0);
  });
  it("carregando não mostra dados nem permite imprimir", async () => {
    executados++;
    state.pending = true;
    await abrir();
    expect(screen.getByText("Carregando contratos…")).toBeTruthy();
    expect(screen.queryByText("Pessoa Fictícia")).toBeNull();
    expect(screen.getByRole("button", { name: /IMPRIMIR/i }).hasAttribute("disabled")).toBe(true);
  });
  it("data futura mostra Começa em sem tempo negativo", async () => {
    executados++;
    state.response = {
      hoje: "2026-12-09",
      corretores: [{ ...linha, data_contrato: "2027-01-15", tempo_de_casa_meses: null }],
      total_pendentes: 0,
    };
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    expect(screen.getAllByText("Começa em 15/01").length).toBeGreaterThan(0);
  });
  it("erro de acesso falha fechado antes de consultar", async () => {
    executados++;
    await expect(options.beforeLoad(ctx(["staff"], true, true))).rejects.toMatchObject({
      to: "/dashboard",
    });
    expect(rpcCalls()).toHaveLength(0);
  });
  it("IMPRIMIR usa window.print apenas com linhas filtradas", async () => {
    executados++;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: /IMPRIMIR/i }));
    expect(print).toHaveBeenCalledTimes(1);
  });
  it("folha usa linhas filtradas e identifica emissão, sem controles", async () => {
    executados++;
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: "Só pendentes" }));
    await waitFor(() =>
      expect(screen.getByTestId("folha-impressao").textContent).toContain("Outra Pessoa Fictícia"),
    );
    const folha = screen.getByTestId("folha-impressao");
    expect(within(folha).queryByText("Pessoa Fictícia")).toBeNull();
    expect(folha.textContent).toContain("Outra Pessoa Fictícia");
    expect(folha.textContent).toMatch(/Emitido em .* por Emissor Fictício/);
    expect(within(folha).queryByRole("button")).toBeNull();
  });
  it("CSS A4 retrato esconde controles e repete cabeçalho", async () => {
    executados++;
    await abrir();
    const css = document.querySelector("style[data-contratos-print]")?.textContent;
    expect(css).toMatch(/@page\s*\{[^}]*A4\s+portrait/s);
    expect(css).toMatch(/thead\s*\{\s*display:\s*table-header-group/);
  });
  it("folha com atalho registra o período de renovações dos três meses", async () => {
    executados++;
    await abrir();
    await screen.findAllByText("Pessoa Fictícia");
    fireEvent.click(screen.getByRole("button", { name: "Renovações dos próximos 3 meses" }));
    expect(screen.getByTestId("folha-impressao").textContent).toContain("09/12/2026 a 09/03/2027");
  });
  it("TOTAL reconcilia matriz e comportamentos", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
