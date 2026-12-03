// @vitest-environment jsdom
/**
 * Painel da Plataforma: imobiliárias de TESTE fora dos 4 cards (t_222ac343, pedido de Denis 03/12/2026).
 * Dados fictícios.
 *
 * Caminho real: a tela chama as funções do servidor de verdade (platform-organizations.server), com clientes
 * supabase-js REAIS (createClient); só a rede (fetch) é falsa. Controle negativo: na main a tela usa
 * listPlatformOrganizations e soma tudo (3 ativas / 6 usuários / 2 sem administrador) → este arquivo falha.
 *
 * Cenário: A (real, ativa, 2 pessoas, com admin), B (real, suspensa, 1 pessoa, sem admin),
 * T1 (teste, ativa, 2 pessoas — uma delas também está em A —, sem admin), T2 (teste, ativa, 1 pessoa, com admin).
 * Esperado: ativas 1, suspensas 1, usuários 3 (u1 conta uma vez; u4 e u5 só estão em teste), sem admin 1.
 */
import { readFileSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const URL_SB = "https://exemplo-teste.supabase.co";
const DONO = "d0000000-0000-4000-8000-0000000000d0";
const ADMIN_IMOB = "a0000000-0000-4000-8000-0000000000a0";
const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const T1 = "71000000-0000-4000-8000-000000000071";
const T2 = "72000000-0000-4000-8000-000000000072";

const org = (id: string, nome: string, status: string, eh_teste: boolean) => ({
  id,
  slug: nome.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  nome,
  status,
  legacy_default: false,
  cnpj: null,
  cor_primaria: null,
  cor_secundaria: null,
  logo_path: null,
  created_at: "2026-12-01T00:00:00Z",
  eh_teste,
});
const ORGS = [
  org(A, "Imobiliária A", "ativa", false),
  org(B, "Imobiliária B", "suspensa", false),
  org(T1, "Imobiliária Teste Um", "ativa", true),
  org(T2, "Imobiliária Teste Dois", "ativa", true),
];
const VINCULOS = [
  { organization_id: A, user_id: "u1" },
  { organization_id: A, user_id: "u2" },
  { organization_id: B, user_id: "u3" },
  { organization_id: T1, user_id: "u1" },
  { organization_id: T1, user_id: "u4" },
  { organization_id: T2, user_id: "u5" },
];
const PAPEIS = [
  { organization_id: A, role: "admin" },
  { organization_id: T2, role: "super_admin" },
];

type Chamada = { path: string; body: unknown; auth: string | null };
let chamadas: Chamada[] = [];
let erroRpc: { message: string; code: string } | null = null;

function resposta(path: string, search: string): { status: number; body: unknown } {
  if (path === "/rest/v1/platform_admins")
    return { status: 200, body: search.includes(DONO) ? { user_id: DONO } : null };
  if (path === "/rest/v1/organizations") return { status: 200, body: ORGS };
  if (path === "/rest/v1/organization_members") return { status: 200, body: VINCULOS };
  if (path === "/rest/v1/user_roles") return { status: 200, body: PAPEIS };
  if (path === "/rest/v1/organization_modules") return { status: 200, body: [] };
  if (path.startsWith("/rest/v1/rpc/")) {
    if (erroRpc) return { status: 400, body: erroRpc };
    if (path === "/rest/v1/rpc/is_platform_super_admin") return { status: 200, body: true };
    return { status: 200, body: true };
  }
  return { status: 404, body: {} };
}

const admin = createClient(URL_SB, "chave-servico-ficticia", {
  auth: { persistSession: false, autoRefreshToken: false },
});
const userClient = createClient(URL_SB, "sb_publishable_teste_ficticio", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: "Bearer jwt-de-quem-age" } },
});

vi.mock("@tanstack/react-start", () => {
  const b = (): unknown => {
    const x = {
      middleware: () => x,
      validator: () => x,
      inputValidator: () => x,
      server: () => x,
      handler: (h: unknown) => h,
    };
    return x;
  };
  return { useServerFn: (fn: unknown) => fn, createServerFn: b, createMiddleware: b };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
  redirect: (x: unknown) => x,
}));
vi.mock("@/lib/auth", () => {
  const valor = { platformContext: null, user: { id: "dono" } };
  return { useAuth: () => valor };
});
vi.mock("@/components/platform/OrgInvitesPanel", () => ({ OrgInvitesPanel: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// As server functions da tela ligadas DIRETO ao servidor real com os clientes reais acima (o que o
// middleware requireSupabaseAuth faria). Na main só existe listOrganizations: o painel novo fica ausente.
vi.mock("@/lib/platform-organizations.functions", async () => {
  const s = (await import("./platform-organizations.server")) as Record<string, unknown> & {
    listOrganizations: (a: never, c: string) => Promise<unknown>;
  };
  const a = () => admin as never;
  const u = () => userClient as never;
  const painel = s.painelOrganizacoes as ((a: never, c: string) => Promise<unknown>) | undefined;
  const marcar = s.setOrganizationTest as
    ((u: never, a: never, c: string, o: string, t: boolean) => Promise<void>) | undefined;
  const nada = async () => ({ ok: true });
  return {
    listPlatformOrganizations: () => s.listOrganizations(a(), DONO),
    getPlatformOrganizationsPanel: painel ? () => painel(a(), DONO) : undefined,
    setPlatformOrganizationTest: marcar
      ? ({ data }: { data: { organizationId: string; teste: boolean } }) =>
          marcar(u(), a(), DONO, data.organizationId, data.teste)
      : undefined,
    createPlatformOrganization: nada,
    updatePlatformOrganization: nada,
    setPlatformOrganizationStatus: nada,
    setPlatformOrganizationModule: nada,
    invitePlatformOrganizationAdmin: nada,
    getOrganizationXmlFeed: nada,
    saveOrganizationXmlFeed: nada,
    testOrganizationXmlFeed: nada,
  };
});

beforeEach(() => {
  chamadas = [];
  erroRpc = null;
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
      const r = resposta(u.pathname, decodeURIComponent(u.search));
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

async function abrirTela() {
  const { Route } = await import("@/routes/_authenticated/plataforma.imobiliarias");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  const totais = await screen.findByLabelText("Totais da plataforma");
  const valor = (rotulo: string) => {
    const dt = within(totais).getByText(rotulo, { selector: "dt" });
    return dt.parentElement!.querySelector("dd")!.textContent;
  };
  return { totais, valor };
}

describe("Painel da Plataforma — imobiliárias de teste fora dos números (tela real)", () => {
  it("os 4 cards excluem as imobiliárias de teste e contam cada pessoa real uma vez", async () => {
    const { valor } = await abrirTela();
    expect(valor("Imobiliárias ativas")).toBe("1");
    expect(valor("Suspensas")).toBe("1");
    expect(valor("Usuários ativos")).toBe("3");
    expect(valor("Sem administrador")).toBe("1");
  });

  it("as imobiliárias de teste continuam na lista, com a etiqueta Teste (nada escondido)", async () => {
    const { totais } = await abrirTela();
    expect(
      within(totais).getByText(/2 imobiliárias de teste ficam fora destes números/),
    ).toBeTruthy();
    for (const nome of [
      "Imobiliária A",
      "Imobiliária B",
      "Imobiliária Teste Um",
      "Imobiliária Teste Dois",
    ])
      expect(screen.getByRole("heading", { name: nome })).toBeTruthy();
    const card = (nome: string) =>
      screen.getByRole("heading", { name: nome }).closest("div.group") as HTMLElement;
    expect(within(card("Imobiliária Teste Um")).getByText("Teste")).toBeTruthy();
    expect(within(card("Imobiliária Teste Dois")).getByText("Teste")).toBeTruthy();
    expect(within(card("Imobiliária A")).queryByText("Teste")).toBeNull();
    // Contagem por imobiliária não muda: o card de T1 continua mostrando as 2 pessoas dela.
    expect(within(card("Imobiliária Teste Um")).getByText("2")).toBeTruthy();
  });
});

describe("marcar/desmarcar como teste (servidor real, clientes supabase-js reais)", () => {
  it("dono: chama a RPC certa com o JWT de quem age", async () => {
    const s = await import("./platform-organizations.server");
    await s.setOrganizationTest(userClient as never, admin as never, DONO, T1, false);
    const rpcs = chamadas.filter((c) => c.path.startsWith("/rest/v1/rpc/"));
    expect(rpcs.map((c) => [c.path, c.body])).toEqual([
      ["/rest/v1/rpc/platform_set_organization_test", { _org: T1, _teste: false }],
    ]);
    expect(rpcs[0].auth).toBe("Bearer jwt-de-quem-age");
  });

  it("não-dono é barrado antes de qualquer RPC", async () => {
    const s = await import("./platform-organizations.server");
    await expect(
      s.setOrganizationTest(userClient as never, admin as never, ADMIN_IMOB, T1, true),
    ).rejects.toThrow(/super-admin da plataforma/);
    await expect(s.painelOrganizacoes(admin as never, ADMIN_IMOB)).rejects.toThrow();
    expect(chamadas.filter((c) => c.path.startsWith("/rest/v1/rpc/"))).toHaveLength(0);
  });

  it("recusa do banco vira texto simples", async () => {
    const s = await import("./platform-organizations.server");
    erroRpc = {
      message: "Apenas o super-admin da plataforma marca imobiliaria de teste.",
      code: "42501",
    };
    await expect(
      s.setOrganizationTest(userClient as never, admin as never, DONO, T1, true),
    ).rejects.toThrow("Somente o super-admin da plataforma pode fazer isso.");
  });
});

describe("migration 20270204120000 (só contagem/etiqueta)", () => {
  const ler = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const MIG = ler("../../supabase/migrations/20270204120000_plataforma_org_teste.sql");
  const RB = ler("../../supabase/rollback/20270204120000_plataforma_org_teste.rollback.sql");

  it("marca exatamente as 3 imobiliárias pelo id e confere o nome exato", () => {
    expect(MIG).toContain(
      "'c2c2c2c2-0000-4000-8000-000000000001', 'RE/MAX Única Escolha – Piloto C2S'",
    );
    expect(MIG).toContain("'5314d395-4c38-4c56-b08f-31264cdd97b3', 'REMAX - Conferência MAX'");
    expect(MIG).toContain("'eb0a260a-db2f-4cbf-b031-f0c2aebb407c', 'ZZ Teste Provisionamento'");
    expect(MIG).toMatch(/nome diferente do esperado; nada foi marcado/);
  });

  it("não mexe em acesso: sem política, status, módulos ou gatilho; RPC só para o super-admin", () => {
    expect(MIG).not.toMatch(
      /CREATE POLICY|ALTER POLICY|CREATE TRIGGER|organization_modules|SET status/i,
    );
    expect(MIG).toMatch(/is_platform_super_admin\(_ator\)/);
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.platform_set_organization_test\(uuid, boolean\) FROM PUBLIC, anon/,
    );
    expect(RB).toMatch(/DROP COLUMN IF EXISTS eh_teste/);
    expect(RB).toMatch(/DROP FUNCTION IF EXISTS public\.platform_set_organization_test/);
  });
});
