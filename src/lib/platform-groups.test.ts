// @vitest-environment jsdom
/**
 * Grupos de imobiliárias (t_f96ddf5a). Dados fictícios.
 *
 * Lição do bug "reading 'rest'" (t_6bde449f): aqui NÃO há rpc/from falsos. A tela chama as funções do
 * servidor de verdade (platform-groups.server), que usam clientes supabase-js REAIS (createClient);
 * só a rede (fetch) é falsa. Assim um método do supabase-js chamado sem `this` quebraria o teste.
 *
 * Cobre: não-dono barrado antes do banco; criar/renomear/incluir/retirar chamam as RPCs certas com o JWT
 * de quem age; retirada com pessoas dependentes mostra a contagem e não chama nada; erro do banco vira
 * texto simples; histórico com quem e quando; admins_liberam nunca é ligado; rota guardada.
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const URL_SB = "https://exemplo-teste.supabase.co";
const DONO = "d0000000-0000-4000-8000-0000000000d0";
const ADMIN_IMOB = "a0000000-0000-4000-8000-0000000000a0";
const G1 = "60000000-0000-4000-8000-000000000001";
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
const ORG_C = "0c000000-0000-4000-8000-00000000000c";

type Chamada = { path: string; body: unknown; auth: string | null };
let chamadas: Chamada[] = [];
let painel: unknown;
let erroRpc: { message: string; code: string } | null = null;

function resposta(path: string): { status: number; body: unknown } {
  if (path.startsWith("/rest/v1/platform_admins")) {
    // Só o DONO está em platform_admins (o filtro vem na query string).
    return { status: 200, body: chamadas.at(-1)!.path.includes(DONO) ? [{ user_id: DONO }] : [] };
  }
  if (path.startsWith("/rest/v1/rpc/")) {
    if (erroRpc) return { status: 400, body: erroRpc };
    if (path === "/rest/v1/rpc/platform_groups_painel") return { status: 200, body: painel };
    if (path === "/rest/v1/rpc/platform_group_create") return { status: 200, body: G1 };
    return { status: 200, body: null };
  }
  return { status: 404, body: {} };
}

// Clientes supabase-js de verdade: o "admin" (service_role) e o "user" (JWT de quem chama).
const admin = createClient(URL_SB, "chave-servico-ficticia", {
  auth: { persistSession: false, autoRefreshToken: false },
});
const userClient = createClient(URL_SB, "sb_publishable_teste_ficticio", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: "Bearer jwt-de-quem-age" } },
});
let callerId = DONO;

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => {
    const b = { middleware: () => b, validator: () => b, handler: (h: unknown) => h };
    return b;
  },
}));
// As server functions da tela ligadas DIRETO ao servidor real com os clientes reais acima
// (o que o middleware requireSupabaseAuth faria em produção).
vi.mock("@/lib/platform-groups.functions", async () => {
  const s = await import("./platform-groups.server");
  // Lidos na hora da chamada (o vi.mock sobe para o topo do arquivo, antes dos clientes existirem).
  const a = () => admin as never;
  const u = () => userClient as never;
  return {
    painelGruposFn: () => s.painelGrupos(a(), u(), callerId),
    criarGrupoFn: ({ data }: { data: { nome: string } }) => s.criarGrupo(a(), u(), callerId, data),
    renomearGrupoFn: ({ data }: { data: { groupId: string; nome: string } }) =>
      s.renomearGrupo(a(), u(), callerId, data),
    definirGrupoDaImobiliariaFn: ({ data }: { data: { orgId: string; groupId: string | null } }) =>
      s.definirGrupoDaImobiliaria(a(), u(), callerId, data),
  };
});

vi.mock("@/routes/_authenticated/plataforma.imobiliarias", () => ({ guardPlatformRoute: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import {
  criarGrupo,
  definirGrupoDaImobiliaria,
  erroGrupo,
  painelGrupos,
  renomearGrupo,
} from "./platform-groups.server";
import { GruposImobiliarias } from "@/components/platform/GruposImobiliarias";
import { textoEvento } from "./platform-groups-texto";

const PAINEL = {
  grupos: [
    {
      id: G1,
      nome: "Grupo Teste",
      criado_em: "2026-12-03T12:00:00Z",
      admins_liberam: false,
      imobiliarias: [
        { id: ORG_A, nome: "Imobiliária A", status: "ativa", dependentes: 2 },
        { id: ORG_B, nome: "Imobiliária B", status: "ativa", dependentes: 0 },
      ],
    },
  ],
  sem_grupo: [{ id: ORG_C, nome: "Imobiliária C", status: "ativa" }],
  auditoria: [
    {
      acao: "RENOMEAR",
      grupo: "Grupo Teste",
      imobiliaria: null,
      quem: "Dono Sintético",
      em: "2026-12-03T13:00:00Z",
      nome_anterior: "Grupo Velho",
      nome_novo: "Grupo Teste",
    },
    {
      acao: "ENTRAR",
      grupo: "Grupo Teste",
      imobiliaria: "Imobiliária A",
      quem: "Dono Sintético",
      em: "2026-12-03T12:30:00Z",
      nome_anterior: null,
      nome_novo: null,
    },
  ],
};

beforeEach(() => {
  chamadas = [];
  painel = PAINEL;
  erroRpc = null;
  callerId = DONO;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const u = new URL(url);
      const h = new Headers(init?.headers);
      chamadas.push({
        path: u.pathname + u.search,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
        auth: h.get("Authorization"),
      });
      const r = resposta(u.pathname);
      return new Response(JSON.stringify(r.body), {
        status: r.status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const rpcs = () => chamadas.filter((c) => c.path.startsWith("/rest/v1/rpc/"));

describe("servidor (clientes supabase-js reais)", () => {
  it("admin de imobiliária (não dono) é barrado antes de qualquer RPC — ler, criar, renomear, incluir, retirar", async () => {
    callerId = ADMIN_IMOB;
    const a = admin as never;
    const u = userClient as never;
    await expect(painelGrupos(a, u, ADMIN_IMOB)).rejects.toThrow(/super-admin da plataforma/);
    await expect(criarGrupo(a, u, ADMIN_IMOB, { nome: "Meu grupo" })).rejects.toThrow();
    await expect(renomearGrupo(a, u, ADMIN_IMOB, { groupId: G1, nome: "X Y" })).rejects.toThrow();
    await expect(
      definirGrupoDaImobiliaria(a, u, ADMIN_IMOB, { orgId: ORG_C, groupId: G1 }),
    ).rejects.toThrow();
    await expect(
      definirGrupoDaImobiliaria(a, u, ADMIN_IMOB, { orgId: ORG_A, groupId: null }),
    ).rejects.toThrow();
    expect(rpcs()).toHaveLength(0);
  });

  it("dono: cada ação chama a RPC certa, com o JWT de quem age", async () => {
    const a = admin as never;
    const u = userClient as never;
    await criarGrupo(a, u, DONO, { nome: "  Grupo Novo  " });
    await renomearGrupo(a, u, DONO, { groupId: G1, nome: "Grupo Renomeado" });
    await definirGrupoDaImobiliaria(a, u, DONO, { orgId: ORG_C, groupId: G1 });
    await definirGrupoDaImobiliaria(a, u, DONO, { orgId: ORG_B, groupId: null });
    expect(rpcs().map((c) => [c.path, c.body])).toEqual([
      ["/rest/v1/rpc/platform_group_create", { _nome: "Grupo Novo" }],
      ["/rest/v1/rpc/platform_group_rename", { _group: G1, _nome: "Grupo Renomeado" }],
      ["/rest/v1/rpc/platform_group_set_org", { _org: ORG_C, _group: G1 }],
      ["/rest/v1/rpc/platform_group_set_org", { _org: ORG_B, _group: null }],
    ]);
    expect(rpcs().every((c) => c.auth === "Bearer jwt-de-quem-age")).toBe(true);
  });

  it("nome inválido é recusado antes do banco", async () => {
    await expect(
      criarGrupo(admin as never, userClient as never, DONO, { nome: " a " }),
    ).rejects.toThrow(/Nome do grupo inválido/);
    expect(rpcs()).toHaveLength(0);
  });

  it("erros do banco viram texto simples (dependentes, outro grupo, permissão, inesperado)", () => {
    expect(
      erroGrupo({
        message:
          "Unidade tem pessoas ligadas a outras unidades do grupo: revogue as 2as unidades antes",
        code: "42501",
      }).message,
    ).toMatch(/Retire a 2ª unidade delas antes/);
    expect(
      erroGrupo({
        message: "Imobiliaria ja esta em outro grupo: retire-a de la antes",
        code: "23505",
      }).message,
    ).toMatch(/já está em outro grupo/);
    expect(
      erroGrupo({ message: "Apenas o dono da plataforma renomeia grupos", code: "42501" }).message,
    ).toBe("Só o dono da plataforma gerencia grupos.");
    expect(erroGrupo({ message: "relation x does not exist", code: "42P01" }).message).toBe(
      "Não foi possível concluir. Tente de novo.",
    );
  });
});

describe("tela (caminho real até o fetch)", () => {
  it("lista grupos, imobiliárias, dependentes, sem grupo e histórico com quem e quando", async () => {
    render(createElement(GruposImobiliarias));
    const card = await screen.findByTestId(`grupo-${G1}`);
    expect(within(card).getByText("Grupo Teste")).toBeTruthy();
    expect(within(card).getByText("Imobiliária A")).toBeTruthy();
    expect(within(card).getByText("2 pessoa(s) com 2ª unidade")).toBeTruthy();
    expect(within(screen.getByTestId("sem-grupo")).getByText("Imobiliária C")).toBeTruthy();
    const hist = screen.getByTestId("historico-grupos");
    expect(
      within(hist).getByText(
        /Grupo Grupo Velho renomeado para Grupo Teste — por Dono Sintético em 03\/12\/2026/,
      ),
    ).toBeTruthy();
    expect(within(hist).getByText(/Imobiliária A entrou no grupo Grupo Teste/)).toBeTruthy();
  });

  it("retirar com pessoas dependentes: mostra quantas, não deixa confirmar e não chama o banco", async () => {
    render(createElement(GruposImobiliarias));
    const card = await screen.findByTestId(`grupo-${G1}`);
    const linhaA = within(card).getByText("Imobiliária A").closest("li") as HTMLElement;
    fireEvent.click(within(linhaA).getByText("Retirar do grupo"));
    expect(screen.getByTestId("aviso-dependentes").textContent).toMatch(
      /2 pessoa\(s\) têm a 2ª unidade liberada.*Nada é retirado automaticamente/,
    );
    const confirmar = screen.getByText("Confirmar retirada").closest("button") as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    fireEvent.click(confirmar);
    expect(rpcs().filter((c) => c.path.endsWith("platform_group_set_org"))).toHaveLength(0);
  });

  it("retirar sem dependentes chama set_org com grupo nulo e recarrega", async () => {
    render(createElement(GruposImobiliarias));
    const card = await screen.findByTestId(`grupo-${G1}`);
    const linhaB = within(card).getByText("Imobiliária B").closest("li") as HTMLElement;
    fireEvent.click(within(linhaB).getByText("Retirar do grupo"));
    fireEvent.click(screen.getByText("Confirmar retirada"));
    await waitFor(() =>
      expect(rpcs().find((c) => c.path.endsWith("platform_group_set_org"))?.body).toEqual({
        _org: ORG_B,
        _group: null,
      }),
    );
    await waitFor(() =>
      expect(rpcs().filter((c) => c.path.endsWith("platform_groups_painel"))).toHaveLength(2),
    );
  });

  it("incluir oferece só imobiliárias sem grupo e grava a escolhida", async () => {
    render(createElement(GruposImobiliarias));
    await screen.findByTestId(`grupo-${G1}`);
    fireEvent.click(screen.getByText("Incluir imobiliária"));
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(1);
    fireEvent.click(screen.getByLabelText("Imobiliária C"));
    fireEvent.click(screen.getByText("Salvar"));
    await waitFor(() =>
      expect(rpcs().find((c) => c.path.endsWith("platform_group_set_org"))?.body).toEqual({
        _org: ORG_C,
        _group: G1,
      }),
    );
  });

  it("criar e renomear pelo diálogo", async () => {
    render(createElement(GruposImobiliarias));
    await screen.findByTestId(`grupo-${G1}`);
    fireEvent.click(screen.getByText("Criar grupo"));
    fireEvent.change(screen.getByLabelText("Nome do grupo"), { target: { value: "Grupo Novo" } });
    fireEvent.click(screen.getByText("Salvar"));
    await waitFor(() =>
      expect(rpcs().find((c) => c.path.endsWith("platform_group_create"))?.body).toEqual({
        _nome: "Grupo Novo",
      }),
    );
    await waitFor(() => expect(screen.queryByLabelText("Nome do grupo")).toBeNull());
    fireEvent.click(screen.getByLabelText("Renomear Grupo Teste"));
    const salvar = screen.getByText("Salvar").closest("button") as HTMLButtonElement;
    expect(salvar.disabled).toBe(true); // mesmo nome: nada a salvar
    fireEvent.change(screen.getByLabelText("Nome do grupo"), {
      target: { value: "Grupo Teste 2" },
    });
    fireEvent.click(salvar);
    await waitFor(() =>
      expect(rpcs().find((c) => c.path.endsWith("platform_group_rename"))?.body).toEqual({
        _group: G1,
        _nome: "Grupo Teste 2",
      }),
    );
  });

  it("erro de permissão aparece na tela e nada é listado (admin de imobiliária)", async () => {
    callerId = ADMIN_IMOB;
    render(createElement(GruposImobiliarias));
    expect(await screen.findByText(/super-admin da plataforma/)).toBeTruthy();
    expect(screen.queryByTestId("lista-grupos")).toBeNull();
    expect(rpcs()).toHaveLength(0);
  });

  it("textoEvento cobre as 4 ações", () => {
    const base = {
      grupo: "G",
      imobiliaria: "I",
      quem: "Q",
      em: "",
      nome_anterior: "A",
      nome_novo: "N",
    };
    expect(textoEvento({ ...base, acao: "CRIAR_GRUPO" })).toBe("Grupo N criado");
    expect(textoEvento({ ...base, acao: "ENTRAR" })).toBe("I entrou no grupo G");
    expect(textoEvento({ ...base, acao: "SAIR" })).toBe("I saiu do grupo G");
    expect(textoEvento({ ...base, acao: "RENOMEAR" })).toBe("Grupo A renomeado para N");
  });
});

describe("decisões de Denis", () => {
  it("nenhum código de grupos liga admins_liberam (sem atalho)", () => {
    for (const f of [
      "src/routes/_authenticated/plataforma.grupos.tsx",
      "src/components/platform/GruposImobiliarias.tsx",
      "src/lib/platform-groups.server.ts",
      "src/lib/platform-groups.functions.ts",
      "supabase/migrations/20270202120000_multiunidade_m11_grupos_renomear.sql",
    ]) {
      expect(readFileSync(f, "utf8")).not.toMatch(
        /admins_liberam\s*[:=]\s*true|SET\s+admins_liberam|update\([^)]*admins_liberam/i,
      );
    }
  });
  it("a tela só existe para o dono da plataforma (rota guardada)", () => {
    const rota = readFileSync("src/routes/_authenticated/plataforma.grupos.tsx", "utf8");
    expect(rota).toMatch(/beforeLoad: guardPlatformRoute/);
    expect(rota).toMatch(/component: GruposImobiliarias/);
  });
});
