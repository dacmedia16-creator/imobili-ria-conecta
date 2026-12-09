// @vitest-environment jsdom
/** Cópia adaptada do modelo-rota-real do kit: server fn, validador e supabase-js reais;
 * só fetch é falso. Matriz F2: 20 criação + 8 edição + 4 diálogo = 32. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
const URL_SB = "https://exemplo-teste.supabase.co";
const A = "a0000000-0000-4000-8000-00000000000a",
  B = "b0000000-0000-4000-8000-00000000000b";
const ALVO = "a0000000-0000-4000-8000-000000000009",
  NOVO = "a0000000-0000-4000-8000-000000000010";
const IDS: Record<string, string> = {
  super_admin: "a0000000-0000-4000-8000-000000000001",
  admin: "a0000000-0000-4000-8000-000000000002",
  gestor: "a0000000-0000-4000-8000-000000000003",
  team_leader: "a0000000-0000-4000-8000-000000000004",
  staff: "a0000000-0000-4000-8000-000000000005",
  corretor: "a0000000-0000-4000-8000-000000000006",
  outra_org: "b0000000-0000-4000-8000-000000000001",
};
type Call = {
  path: string;
  method: string;
  body: Record<string, unknown> | null;
  auth: string | null;
};
let calls: Call[] = [],
  insertError = false,
  saved: { org: string; data: string; prazo: number } | null = null;
let ctx: { userId: string; supabase: unknown; claims: object } | null = null;
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new globalThis.URL(String(input instanceof Request ? input.url : input));
  if (url.origin !== URL_SB) throw new Error("Rede real proibida");
  const path = url.pathname,
    method = init?.method ?? "GET",
    auth = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get(
      "authorization",
    );
  // Chamadas service_role não carregam JWT do ator: a consulta traz user_id filtrado.
  const selecionado = url.searchParams.get("user_id")?.replace(/^eq\./, "");
  const papelJwt = Object.keys(IDS).find((x) => IDS[x] === auth?.split(".")[1]);
  const papel = papelJwt ?? Object.keys(IDS).find((x) => IDS[x] === selecionado);
  const org = papel === "outra_org" ? B : A;
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  calls.push({ path, method, body, auth });
  if (path === "/rest/v1/rpc/platform_current_org") return response(null);
  if (path === "/rest/v1/rpc/cadastro_equipe_destino")
    return response(
      body?._actor === IDS.team_leader || body?._actor === IDS.gestor
        ? "e0000000-0000-4000-8000-000000000001"
        : null,
    );
  if (path === "/rest/v1/rpc/is_lead_of") return response(true);
  if (path === "/rest/v1/rpc/contrato_corretor_salvar") {
    if (
      !["admin", "super_admin"].includes(papel ?? "") ||
      org !== A ||
      (body?._data === null && papel !== "super_admin")
    )
      return response({ code: "42501", message: "Sem permissao" }, 403);
    saved =
      body?._data === null ? null : { org, data: String(body?._data), prazo: Number(body?._prazo) };
    return response(null);
  }
  if (path.startsWith("/rest/v1/organization_members")) return response([{ organization_id: org }]);
  if (path.startsWith("/rest/v1/organizations"))
    return response([{ id: url.searchParams.get("id")?.includes(B) ? B : A }]);
  if (path.startsWith("/rest/v1/user_roles"))
    return method === "GET"
      ? response([
          {
            role: url.searchParams.has("role")
              ? "corretor"
              : papel === "outra_org"
                ? "admin"
                : papel,
          },
        ])
      : response(null, 201);
  if (path.startsWith("/rest/v1/platform_admins")) return response(null);
  if (path.startsWith("/rest/v1/profiles"))
    return method === "GET"
      ? response(
          url.searchParams.has("id")
            ? { id: ALVO, organization_id: org }
            : [{ id: ALVO, organization_id: org }],
        )
      : response(null);
  if (path.startsWith("/rest/v1/teams"))
    return response({ id: "e0000000-0000-4000-8000-000000000001" }, 201);
  if (path.startsWith("/rest/v1/team_members")) return response(null, 201);
  if (path.startsWith("/rest/v1/corretor_contratos")) {
    if (insertError) return response({ code: "XX000", message: "erro ficticio" }, 500);
    saved = {
      org: String(body?.organization_id),
      data: String(body?.data_contrato),
      prazo: Number(body?.prazo_meses),
    };
    return response(null, 201);
  }
  if (path === "/auth/v1/admin/users" && method === "POST")
    return response({ user: { id: NOVO, email: body?.email } }, 201);
  if (path === `/auth/v1/admin/users/${ALVO}` && method === "GET")
    return response({ user: { id: ALVO, email: "pessoa@exemplo.invalid", user_metadata: {} } });
  if (path.startsWith("/rest/v1/activity_logs")) return response(null, 201);
  return response({ code: "PGRST116", message: "endpoint desconhecido" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => {
  expect(executed).toBe(32);
  vi.unstubAllGlobals();
  cleanup();
});
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (f: unknown) => f,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    const b = {
      middleware: () => b,
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) => {
          if (!ctx) throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: ctx });
        },
    };
    return b;
  },
}));
let loginSeq = 0;
function login(papel: string | null) {
  if (!papel) {
    ctx = null;
    return;
  }
  const uid = IDS[papel],
    jwt = `cabecalho.${uid}.assinatura`;
  ctx = {
    userId: uid,
    claims: { sub: uid, role: "authenticated" },
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        storageKey: `f2-${papel}-${++loginSeq}`,
      },
      global: { headers: { Authorization: `Bearer ${jwt}` }, fetch: fetchFalso as typeof fetch },
    }),
  };
}
process.env.SUPABASE_URL = URL_SB;
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_teste_ficticio";
const fn = await import("./admin-users.functions");
const create = fn.createUser as unknown as (a: {
  data: unknown;
}) => Promise<{ contratoNaoSalvo: boolean }>;
const update = fn.updateUser as unknown as (a: { data: unknown }) => Promise<{ ok: boolean }>;
const base = {
  nome: "Pessoa Fictícia",
  email: "pessoa@exemplo.invalid",
  telefone: "11999990000",
  role: "corretor",
  dataContrato: "2026-03-15",
  prazoMeses: 12,
};
const edit = {
  userId: ALVO,
  nome: "Pessoa Fictícia",
  email: "pessoa@exemplo.invalid",
  telefone: "11999990000",
  cpf: null,
  creci: null,
  remax_id: null,
};
const matching = (path: string, method?: string) =>
  calls.filter((c) => c.path === path && (!method || c.method === method));
const auth = () => matching("/auth/v1/admin/users", "POST"),
  insert = () => matching("/rest/v1/corretor_contratos", "POST"),
  rpc = () => matching("/rest/v1/rpc/contrato_corretor_salvar");
let executed = 0;
beforeEach(() => {
  calls = [];
  insertError = false;
  saved = null;
  cleanup();
});
describe("F2 contrato criar/editar — 32 células", () => {
  for (const p of ["super_admin", "admin", "gestor", "team_leader"])
    it(`C com contrato ${p}`, async () => {
      executed++;
      login(p);
      expect((await create({ data: base })).contratoNaoSalvo).toBe(false);
      expect(auth()).toHaveLength(1);
      expect(insert()[0].body).toMatchObject({
        organization_id: A,
        data_contrato: base.dataContrato,
        prazo_meses: 12,
      });
    });
  it("C super_admin pode pular", async () => {
    executed++;
    login("super_admin");
    await create({ data: { ...base, dataContrato: null, prazoMeses: null } });
    expect(auth()).toHaveLength(1);
    expect(insert()).toHaveLength(0);
  });
  for (const p of ["admin", "gestor", "team_leader"])
    it(`C ${p} sem dados recusado antes de auth`, async () => {
      executed++;
      login(p);
      await expect(
        create({ data: { ...base, dataContrato: null, prazoMeses: null } }),
      ).rejects.toThrow(/Falta a data/);
      expect(auth()).toHaveLength(0);
      expect(insert()).toHaveLength(0);
    });
  for (const partial of [
    { dataContrato: base.dataContrato, prazoMeses: null },
    { dataContrato: null, prazoMeses: 12 },
  ])
    it(`C parcial ${JSON.stringify(partial)}`, async () => {
      executed++;
      login("super_admin");
      await expect(create({ data: { ...base, ...partial } })).rejects.toThrow(/juntos/);
      expect(auth()).toHaveLength(0);
    });
  for (const n of [0, 121])
    it(`C prazo inválido ${n}`, async () => {
      executed++;
      login("admin");
      await expect(create({ data: { ...base, prazoMeses: n } })).rejects.toThrow(/prazo/);
      expect(auth()).toHaveLength(0);
    });
  it("C jurídico sem contrato", async () => {
    executed++;
    login("admin");
    await create({ data: { ...base, role: "juridico", dataContrato: null, prazoMeses: null } });
    expect(auth()).toHaveLength(1);
    expect(insert()).toHaveLength(0);
  });
  it("C email do dono sem super_admin não libera", async () => {
    executed++;
    login("admin");
    await expect(
      create({
        data: { ...base, email: "dono@exemplo.invalid", dataContrato: null, prazoMeses: null },
      }),
    ).rejects.toThrow(/Falta a data/);
    expect(auth()).toHaveLength(0);
  });
  it("C outro email com super_admin pode pular", async () => {
    executed++;
    login("super_admin");
    await create({
      data: { ...base, email: "outro@exemplo.invalid", dataContrato: null, prazoMeses: null },
    });
    expect(auth()).toHaveLength(1);
    expect(insert()).toHaveLength(0);
  });
  it("C outra org corpo ignorado; org do ator", async () => {
    executed++;
    login("outra_org");
    await create({ data: { ...base, organization_id: A } });
    expect(insert()[0].body?.organization_id).toBe(B);
    expect((auth()[0].body?.app_metadata as { organization_id: string }).organization_id).toBe(B);
  });
  it("C falha contrato após login, mensagem pendência", async () => {
    executed++;
    login("admin");
    insertError = true;
    expect((await create({ data: base })).contratoNaoSalvo).toBe(true);
    expect(auth()).toHaveLength(1);
    expect(saved).toBeNull();
  });
  for (const p of [null, "corretor", "staff"])
    it(`C sem autorização ${p ?? "anon"}`, async () => {
      executed++;
      login(p);
      await expect(create({ data: base })).rejects.toThrow();
      expect(auth()).toHaveLength(0);
      expect(insert()).toHaveLength(0);
    });
  it("E admin salva por JWT", async () => {
    executed++;
    login("admin");
    await update({ data: { ...edit, dataContrato: "2026-03-15", prazoMeses: 12 } });
    expect(rpc()).toHaveLength(1);
    expect(rpc()[0].auth).toContain(IDS.admin);
    expect(saved).toEqual({ org: A, data: "2026-03-15", prazo: 12 });
  });
  it("E super_admin apaga", async () => {
    executed++;
    login("super_admin");
    await update({ data: { ...edit, dataContrato: null, prazoMeses: null } });
    expect(rpc()[0].body).toMatchObject({ _data: null, _prazo: null });
  });
  it("E admin não apaga", async () => {
    executed++;
    login("admin");
    await expect(
      update({ data: { ...edit, dataContrato: null, prazoMeses: null } }),
    ).rejects.toThrow(/Falta a data/);
    expect(rpc()).toHaveLength(0);
  });
  for (const p of ["gestor", "team_leader", "staff", "corretor", null])
    it(`E não altera ${p ?? "anon"}`, async () => {
      executed++;
      login(p);
      await expect(
        update({ data: { ...edit, dataContrato: "2026-03-15", prazoMeses: 12 } }),
      ).rejects.toThrow();
      expect(rpc()).toHaveLength(0);
    });
  it("D admin mensagem de campo ausente", async () => {
    executed++;
    const { ContratoUsuarioCampos } = await import("@/components/ContratoUsuarioCampos");
    render(
      createElement(ContratoUsuarioCampos, {
        id: "t",
        data: "",
        onData: vi.fn(),
        prazo: null,
        onPrazo: vi.fn(),
        obrigatorio: true,
      }),
    );
    expect(screen.getByRole("alert").textContent).toContain("Falta a data do contrato");
  });
  it("D super_admin vazio sim, parcial não", async () => {
    executed++;
    const { erroContrato } = await import("@/components/ContratoUsuarioCampos");
    expect(erroContrato("", null, false)).toBeNull();
    expect(erroContrato("15/03/2026", null, false)).toMatch(/prazo/);
  });
  it("D renovação em série, fim do mês", async () => {
    executed++;
    const { resumoContrato, dataContratoIso } = await import("@/components/ContratoUsuarioCampos");
    expect(dataContratoIso("31/02/2026")).toBeNull();
    expect(resumoContrato("2025-01-31", 1, "2026-02-28")?.renovacao).toBe("28/02/2026");
    expect(resumoContrato("2025-09-01", 12, "2026-12-09")?.casa).toContain("1 ano e 3 meses");
  });
  it("D calendário pt-BR e alvo CSS 44px", async () => {
    executed++;
    const { ContratoUsuarioCampos } = await import("@/components/ContratoUsuarioCampos");
    render(
      createElement(ContratoUsuarioCampos, {
        id: "t",
        data: "",
        onData: vi.fn(),
        prazo: null,
        onPrazo: vi.fn(),
        obrigatorio: false,
      }),
    );
    const b = screen.getByRole("button", { name: "Abrir calendário do contrato" });
    expect(b.className).toContain("h-11");
    fireEvent.click(b);
    expect(screen.getByRole("group", { name: "Calendário do contrato" })).toBeTruthy();
    expect(screen.getByPlaceholderText("dd/mm/aaaa").getAttribute("type")).not.toBe("date");
  });
});
