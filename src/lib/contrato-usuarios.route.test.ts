// @vitest-environment jsdom
/** Cópia adaptada do modelo-rota-real do kit: server fn, validador e supabase-js reais; só fetch é
 * falso. O "banco" falso guarda estado por organização (perfis, papéis, logins, contratos), então
 * cada célula confere o ESTADO FINAL e a ausência de efeito, não só a chamada.
 * SPEC §10 F2 = 32 células (C 20 + E 8 + D 4) + 30 células extras da devolução 1 (X) = 62. */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const URL_SB = "https://exemplo-teste.supabase.co";
const A = "a0000000-0000-4000-8000-00000000000a";
const B = "b0000000-0000-4000-8000-00000000000b";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = {
  super_admin: id(1),
  admin: id(2),
  gestor: id(3),
  team_leader: id(4),
  staff: id(5),
  corretor: id(6),
  coordenador: id(7),
  admin_b: id(8),
  multi: id(9),
  plataforma: id(10),
  // alvos sintéticos
  t_cor: id(20),
  t_ges: id(21),
  t_tl: id(22),
  t_b: id(23),
} as const;
type Papel = keyof typeof U;
const TEAM_A = "e0000000-0000-4000-8000-000000000001";
const NOVO_ID = "d0000000-0000-4000-8000-000000000001";

type Row = Record<string, unknown>;
type Db = {
  organizations: Row[];
  organization_members: Row[];
  user_roles: Row[];
  platform_admins: Row[];
  profiles: Row[];
  team_members: Row[];
  teams: Row[];
  activity_logs: Row[];
  corretor_contratos: Row[];
  auth: { id: string; email: string; user_metadata: Row }[];
};
let db: Db;
let sessaoMulti: string | null = A;
let plataformaCtx = true;
let falhaInsertContrato = false;
let falhaRpcSalvar = false;
let falhaRpcListar = false;
let calls: { path: string; method: string; body: unknown; uid: string | null }[] = [];

function seed(): Db {
  const membro = (u: string, org: string) => ({
    user_id: u,
    organization_id: org,
    ativo: true,
    participa_sessenta: false,
  });
  const papel = (u: string, org: string, role: string) => ({
    user_id: u,
    organization_id: org,
    role,
  });
  const perfil = (u: string, org: string) => ({
    id: u,
    organization_id: org,
    nome: "Pessoa Ficticia",
    email: `${u.slice(-4)}@exemplo.invalid`,
    telefone: "11999990000",
  });
  const emA: [string, string][] = [
    [U.super_admin, "super_admin"],
    [U.admin, "admin"],
    [U.gestor, "gestor"],
    [U.team_leader, "team_leader"],
    [U.staff, "staff"],
    [U.corretor, "corretor"],
    [U.coordenador, "coordenador"],
    [U.multi, "admin"],
    [U.t_cor, "corretor"],
    [U.t_ges, "gestor"],
    [U.t_tl, "team_leader"],
  ];
  const emB: [string, string][] = [
    [U.admin_b, "admin"],
    [U.multi, "admin"],
    [U.t_b, "corretor"],
  ];
  const todos = [...emA.map(([u]) => u), ...emB.map(([u]) => u)];
  return {
    organizations: [
      { id: A, status: "ativa" },
      { id: B, status: "ativa" },
    ],
    organization_members: [...emA.map(([u]) => membro(u, A)), ...emB.map(([u]) => membro(u, B))],
    user_roles: [...emA.map(([u, r]) => papel(u, A, r)), ...emB.map(([u, r]) => papel(u, B, r))],
    platform_admins: [{ user_id: U.plataforma }],
    profiles: [...emA.map(([u]) => perfil(u, A)), ...emB.map(([u]) => perfil(u, B))],
    team_members: [{ team_id: TEAM_A, membro_id: U.t_cor, organization_id: A }],
    teams: [{ id: TEAM_A, organization_id: A, lider_id: U.team_leader }],
    activity_logs: [],
    // contratos preexistentes: alvo corretor de A e alvo da outra imobiliária
    corretor_contratos: [
      { organization_id: A, user_id: U.t_cor, data_contrato: "2025-09-01", prazo_meses: 12 },
      { organization_id: B, user_id: U.t_b, data_contrato: "2024-02-10", prazo_meses: 24 },
    ],
    auth: [...new Set(todos)].map((u) => ({
      id: u,
      email: `${u.slice(-4)}@exemplo.invalid`,
      user_metadata: {},
    })),
  };
}

// ------------------------------------------------------------------ PostgREST/GoTrue falsos
const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const erroPg = (code: string, status = 400) => json({ code, message: code, details: null }, status);

function filtros(url: URL) {
  const f: ((r: Row) => boolean)[] = [];
  url.searchParams.forEach((v, k) => {
    if (["select", "order", "limit", "columns", "on_conflict", "offset"].includes(k)) return;
    const [op, ...rest] = v.split(".");
    const val = rest.join(".");
    if (op === "eq") f.push((r) => String(r[k]) === val);
    else if (op === "neq") f.push((r) => String(r[k]) !== val);
    else if (op === "in") {
      const lista = val
        .replace(/^\(|\)$/g, "")
        .split(",")
        .map((x) => x.replace(/^"|"$/g, ""));
      f.push((r) => lista.includes(String(r[k])));
    } else throw new Error(`filtro não suportado: ${k}=${v}`);
  });
  return (r: Row) => f.every((g) => g(r));
}

const papeisEm = (uid: string, org: string) =>
  db.user_roles.filter((r) => r.user_id === uid && r.organization_id === org).map((r) => r.role);
const orgsAtivas = (uid: string) =>
  db.organization_members
    .filter((m) => m.user_id === uid && m.ativo)
    .map((m) => String(m.organization_id));
/** current_org_id() do banco: contexto da plataforma, senão a unidade da sessão. */
function orgDaSessao(uid: string): string | null {
  if (uid === U.plataforma) return plataformaCtx ? A : null;
  const orgs = orgsAtivas(uid);
  if (orgs.length === 1) return orgs[0];
  return uid === U.multi ? sessaoMulti : null;
}
const CONTRATO = ["corretor", "gestor", "team_leader"];

function rpc(nome: string, body: Row, uid: string | null) {
  if (nome === "platform_current_org")
    return json(uid === U.plataforma && plataformaCtx ? { organization_id: A } : null);
  if (nome === "current_org_id") return json(uid ? orgDaSessao(uid) : null);
  if (nome === "is_lead_of") {
    const lider = String(body._lider);
    const membro = String(body._membro);
    const times = db.teams.filter((t) => t.lider_id === lider).map((t) => t.id);
    return json(db.team_members.some((m) => m.membro_id === membro && times.includes(m.team_id)));
  }
  if (nome === "cadastro_equipe_destino") {
    const r = papeisEm(String(body._actor), String(body._org));
    if (r.includes("admin") || r.includes("super_admin")) return json(null);
    if (r.includes("gestor") || r.includes("team_leader")) {
      if (body._role !== "corretor") return erroPg("cadastro_lider_so_corretor");
      const t = db.teams.find((x) => x.lider_id === body._actor);
      return json(t ? t.id : null);
    }
    return json({ message: "cadastro_sem_permissao" }, 400);
  }
  if (nome === "contratos_corretores_listar") {
    if (!uid) return erroPg("42501", 401);
    if (falhaRpcListar) return erroPg("XX000", 500);
    const org = orgDaSessao(uid);
    const r = org ? papeisEm(uid, org) : [];
    const ok =
      (uid === U.plataforma && org) || ["staff", "admin", "super_admin"].some((p) => r.includes(p));
    if (!ok || !org) return erroPg("42501", 403);
    const alvos = db.user_roles.filter(
      (x) => x.organization_id === org && CONTRATO.includes(String(x.role)),
    );
    const linhas = [...new Set(alvos.map((x) => String(x.user_id)))].map((u) => {
      const c = db.corretor_contratos.find((k) => k.user_id === u && k.organization_id === org);
      return {
        user_id: u,
        nome: "Pessoa Ficticia",
        equipes: [],
        data_contrato: c?.data_contrato ?? null,
        prazo_meses: c?.prazo_meses ?? null,
        pendente: !c,
      };
    });
    return json({ corretores: linhas, total_pendentes: linhas.filter((l) => l.pendente).length });
  }
  if (nome === "contrato_corretor_salvar") {
    if (!uid) return erroPg("42501", 401);
    if (falhaRpcSalvar) return erroPg("XX000", 500);
    const org = orgDaSessao(uid);
    const r = org ? papeisEm(uid, org) : [];
    const plataforma = uid === U.plataforma && Boolean(org);
    const sup = plataforma || r.includes("super_admin");
    if (!org || !(sup || r.includes("admin"))) return erroPg("42501", 403);
    const alvo = String(body._user);
    if (!papeisEm(alvo, org).some((p) => CONTRATO.includes(String(p)))) return erroPg("42501", 403);
    const i = db.corretor_contratos.findIndex(
      (k) => k.user_id === alvo && k.organization_id === org,
    );
    if (body._data === null && body._prazo === null) {
      if (!sup) return erroPg("42501", 403);
      if (i >= 0) db.corretor_contratos.splice(i, 1);
      return json(null);
    }
    const linha = {
      organization_id: org,
      user_id: alvo,
      data_contrato: body._data,
      prazo_meses: body._prazo,
    };
    if (i >= 0) db.corretor_contratos[i] = linha;
    else db.corretor_contratos.push(linha);
    return json(null);
  }
  return json({ code: "PGRST202", message: "rpc desconhecida" }, 404);
}

function rest(tabela: keyof Db, url: URL, init: RequestInit, headers: Headers) {
  if (tabela === "auth") throw new Error("tabela inválida");
  const linhas = db[tabela] as Row[];
  const m = init.method ?? "GET";
  const casa = filtros(url);
  const objeto = (headers.get("accept") ?? "").includes("vnd.pgrst.object");
  const devolve = (rows: Row[], status = 200) =>
    objeto ? (rows[0] ? json(rows[0], status) : erroPg("PGRST116", 406)) : json(rows, status);
  const representar = (headers.get("prefer") ?? "").includes("return=representation");
  if (m === "GET") return devolve(linhas.filter(casa));
  if (m === "POST") {
    if (tabela === "corretor_contratos" && falhaInsertContrato) return erroPg("XX000", 500);
    const corpo = JSON.parse(String(init.body));
    const novos = (Array.isArray(corpo) ? corpo : [corpo]).map((r: Row) =>
      tabela === "teams" ? { id: TEAM_A.replace(/1$/, "2"), ...r } : r,
    );
    if (tabela === "corretor_contratos")
      for (const n of novos)
        if (linhas.some((x) => x.user_id === n.user_id && x.organization_id === n.organization_id))
          return erroPg("23505", 409);
    linhas.push(...novos);
    return representar ? devolve(novos, 201) : json(undefined, 201);
  }
  if (m === "PATCH") {
    const patch = JSON.parse(String(init.body)) as Row;
    const alvo = linhas.filter(casa);
    alvo.forEach((r) => Object.assign(r, patch));
    return representar ? devolve(alvo) : json(undefined, 204);
  }
  if (m === "DELETE") {
    const fora = linhas.filter(casa);
    db[tabela] = linhas.filter((r) => !fora.includes(r)) as never;
    return json(undefined, 204);
  }
  return erroPg("PGRST000", 405);
}

function gotrue(path: string, m: string, body: Row | null) {
  if (path === "/auth/v1/admin/users" && m === "POST") {
    const email = String(body?.email);
    if (db.auth.some((u) => u.email === email))
      return json({ code: 422, error_code: "email_exists", msg: "already registered" }, 422);
    const org = String((body?.app_metadata as Row).organization_id);
    db.auth.push({ id: NOVO_ID, email, user_metadata: (body?.user_metadata as Row) ?? {} });
    // handle_new_user: perfil + papel corretor + vínculo na org do app_metadata
    db.profiles.push({ id: NOVO_ID, organization_id: org, nome: "", email, telefone: null });
    db.user_roles.push({ user_id: NOVO_ID, organization_id: org, role: "corretor" });
    db.organization_members.push({ user_id: NOVO_ID, organization_id: org, ativo: true });
    return json({ id: NOVO_ID, email, user_metadata: body?.user_metadata ?? {} });
  }
  const m2 = path.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/);
  if (m2) {
    const u = db.auth.find((x) => x.id === m2[1]);
    if (!u) return json({ code: 404, msg: "User not found" }, 404);
    if (m === "GET") return json(u);
    if (m === "PUT") {
      const email = body?.email as string | undefined;
      if (email && db.auth.some((x) => x.email === email && x.id !== u.id))
        return json({ code: 422, error_code: "email_exists", msg: "already registered" }, 422);
      if (email) u.email = email;
      return json(u);
    }
  }
  return json({ code: 404, msg: "rota auth desconhecida" }, 404);
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new globalThis.URL(String(input instanceof Request ? input.url : input));
  if (url.origin !== URL_SB) throw new Error("Rede real proibida");
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : {}));
  const jwt = headers.get("authorization");
  const uid = jwt?.startsWith("Bearer cabecalho.") ? jwt.split(".")[1] : null;
  const method = init.method ?? "GET";
  const body = init.body ? (JSON.parse(String(init.body)) as Row) : null;
  calls.push({ path: url.pathname, method, body, uid });
  if (url.pathname.startsWith("/auth/v1/")) return gotrue(url.pathname, method, body);
  const r = url.pathname.match(/^\/rest\/v1\/rpc\/(.+)$/);
  if (r) return rpc(r[1], body ?? {}, uid);
  const t = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
  if (t && t[1] in db) return rest(t[1] as keyof Db, url, init, headers);
  return erroPg("PGRST205", 404);
});
vi.stubGlobal("fetch", fetchFalso);

let ctx: { userId: string; supabase: unknown; claims: object } | null = null;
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
        async ({ data }: { data?: unknown } = {}) => {
          // requireSupabaseAuth: sem login não chega ao handler.
          if (!ctx) throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: ctx });
        },
    };
    return b;
  },
}));
let seq = 0;
function login(p: Papel | null) {
  if (!p) return void (ctx = null);
  const uid = U[p];
  ctx = {
    userId: uid,
    claims: { sub: uid, role: "authenticated" },
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: `f2-${++seq}` },
      global: {
        headers: { Authorization: `Bearer cabecalho.${uid}.assinatura` },
        fetch: fetchFalso as typeof fetch,
      },
    }),
  };
}
process.env.SUPABASE_URL = URL_SB;
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_teste_ficticio";
const fn = await import("./admin-users.functions");
type Res = { id?: string; contratoNaoSalvo: boolean; ok?: boolean };
const create = fn.createUser as unknown as (a: { data: unknown }) => Promise<Res>;
const update = fn.updateUser as unknown as (a: { data: unknown }) => Promise<Res>;
const listar = fn.listUserContracts as unknown as () => Promise<Row[]>;

const base = {
  nome: "Pessoa Ficticia",
  email: "nova@exemplo.invalid",
  telefone: "11999990000",
  role: "corretor",
  dataContrato: "2026-03-15",
  prazoMeses: 12,
};
const edit = (alvo: string = U.t_cor) => ({
  userId: alvo,
  nome: "Pessoa Ficticia",
  email: `${alvo.slice(-4)}@exemplo.invalid`,
  telefone: "11988887777",
  cpf: null,
  creci: null,
  remax_id: null,
});
const contrato = (u: string, org = A) =>
  db.corretor_contratos.find((k) => k.user_id === u && k.organization_id === org) ?? null;
const perfil = (u: string) => db.profiles.find((p) => p.id === u);
const loginCriado = () => db.auth.some((u) => u.id === NOVO_ID);
const chamou = (path: string) => calls.some((c) => c.path === path);
const RPC_SALVAR = "/rest/v1/rpc/contrato_corretor_salvar";
const RPC_LISTAR = "/rest/v1/rpc/contratos_corretores_listar";
const AUTH_CRIAR = "/auth/v1/admin/users";
const foto = () => JSON.stringify(db);

let executed = 0;
const TOTAL = 62;
function cell(nome: string, f: () => Promise<void> | void) {
  it(nome, async () => {
    executed++;
    await f();
  });
}
beforeEach(() => {
  db = seed();
  calls = [];
  sessaoMulti = A;
  plataformaCtx = true;
  falhaInsertContrato = falhaRpcSalvar = falhaRpcListar = false;
  cleanup();
});
afterAll(() => {
  expect(executed).toBe(TOTAL);
  vi.unstubAllGlobals();
  cleanup();
});

/** Negativo: erro com o motivo esperado E nenhum efeito no banco falso. */
async function negado(p: Promise<unknown>, motivo: RegExp) {
  const antes = foto();
  await expect(p).rejects.toThrow(motivo);
  expect(foto()).toBe(antes);
}

describe("F2 contrato criar/editar — 32 células da SPEC §10", () => {
  for (const p of ["super_admin", "admin", "gestor", "team_leader"] as const)
    cell(`C com contrato ${p}`, async () => {
      login(p);
      expect((await create({ data: base })).contratoNaoSalvo).toBe(false);
      expect(loginCriado()).toBe(true);
      expect(contrato(NOVO_ID)).toMatchObject({ data_contrato: "2026-03-15", prazo_meses: 12 });
    });
  cell("C super_admin pode pular", async () => {
    login("super_admin");
    await create({ data: { ...base, dataContrato: null, prazoMeses: null } });
    expect(loginCriado()).toBe(true);
    expect(contrato(NOVO_ID)).toBeNull();
  });
  for (const p of ["admin", "gestor", "team_leader"] as const)
    cell(`C ${p} sem dados recusado antes de auth`, async () => {
      login(p);
      await negado(
        create({ data: { ...base, dataContrato: null, prazoMeses: null } }),
        /Falta a data do contrato e o prazo/,
      );
      expect(chamou(AUTH_CRIAR)).toBe(false);
    });
  for (const partial of [
    { dataContrato: base.dataContrato, prazoMeses: null },
    { dataContrato: null, prazoMeses: 12 },
  ])
    cell(`C parcial ${JSON.stringify(partial)}`, async () => {
      login("super_admin");
      await negado(create({ data: { ...base, ...partial } }), /juntos/);
      expect(chamou(AUTH_CRIAR)).toBe(false);
    });
  for (const n of [0, 121])
    cell(`C prazo inválido ${n}`, async () => {
      login("admin");
      await negado(create({ data: { ...base, prazoMeses: n } }), /prazo do contrato \(de 1 a 120/);
      expect(chamou(AUTH_CRIAR)).toBe(false);
    });
  cell("C jurídico sem contrato", async () => {
    login("admin");
    await create({ data: { ...base, role: "juridico", dataContrato: null, prazoMeses: null } });
    expect(loginCriado()).toBe(true);
    expect(contrato(NOVO_ID)).toBeNull();
  });
  cell("C email do dono sem super_admin não libera", async () => {
    login("admin");
    await negado(
      create({
        data: { ...base, email: "dono@exemplo.invalid", dataContrato: null, prazoMeses: null },
      }),
      /Falta a data/,
    );
  });
  cell("C outro email com super_admin pode pular", async () => {
    login("super_admin");
    await create({
      data: { ...base, email: "outro@exemplo.invalid", dataContrato: null, prazoMeses: null },
    });
    expect(loginCriado()).toBe(true);
    expect(contrato(NOVO_ID)).toBeNull();
  });
  cell("C outra org corpo ignorado; org do ator", async () => {
    login("admin_b");
    await create({ data: { ...base, organization_id: A } });
    expect(contrato(NOVO_ID, B)).toMatchObject({ prazo_meses: 12 });
    expect(contrato(NOVO_ID, A)).toBeNull();
    expect(perfil(NOVO_ID)?.organization_id).toBe(B);
  });
  cell("C falha contrato após login: login fica, contrato pendente", async () => {
    login("admin");
    falhaInsertContrato = true;
    const r = await create({ data: base });
    expect(r).toMatchObject({ id: NOVO_ID, contratoNaoSalvo: true });
    expect(loginCriado()).toBe(true);
    expect(perfil(NOVO_ID)?.organization_id).toBe(A);
    expect(contrato(NOVO_ID)).toBeNull();
  });
  for (const [p, motivo] of [
    [null, /Unauthorized/],
    ["corretor", /não gerencia usuários/],
    ["staff", /não gerencia usuários/],
  ] as const)
    cell(`C sem autorização ${p ?? "anon"}`, async () => {
      login(p);
      await negado(create({ data: base }), motivo);
      expect(chamou(AUTH_CRIAR)).toBe(false);
    });
  cell("E admin salva por JWT", async () => {
    login("admin");
    await update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 24 } });
    expect(calls.find((c) => c.path === RPC_SALVAR)?.uid).toBe(U.admin);
    expect(contrato(U.t_cor)).toMatchObject({ data_contrato: "2026-03-15", prazo_meses: 24 });
  });
  cell("E super_admin apaga linha preexistente", async () => {
    login("super_admin");
    expect(contrato(U.t_cor)).not.toBeNull();
    await update({ data: { ...edit(), dataContrato: null, prazoMeses: null } });
    expect(contrato(U.t_cor)).toBeNull();
    expect(contrato(U.t_b, B)).not.toBeNull();
  });
  cell("E admin não apaga (nada gravado, nem perfil)", async () => {
    login("admin");
    await negado(
      update({ data: { ...edit(), dataContrato: null, prazoMeses: null } }),
      /Falta a data/,
    );
    expect(chamou(RPC_SALVAR)).toBe(false);
  });
  for (const [p, motivo] of [
    ["gestor", /Só administradores editam o contrato/],
    ["team_leader", /Só administradores editam o contrato/],
    ["staff", /não gerencia usuários/],
    ["corretor", /não gerencia usuários/],
    [null, /Unauthorized/],
  ] as const)
    cell(`E não altera ${p ?? "anon"}`, async () => {
      login(p);
      await negado(
        update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 12 } }),
        motivo,
      );
      expect(chamou(RPC_SALVAR)).toBe(false);
    });
  cell("D admin mensagem de campo ausente", async () => {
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
  cell("D super_admin vazio sem erro; parcial mostra o que falta", async () => {
    const { ContratoUsuarioCampos } = await import("@/components/ContratoUsuarioCampos");
    const props = { id: "t", onData: vi.fn(), onPrazo: vi.fn(), obrigatorio: false };
    const { rerender } = render(
      createElement(ContratoUsuarioCampos, { ...props, data: "", prazo: null }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/Pode deixar para depois/)).toBeTruthy();
    rerender(createElement(ContratoUsuarioCampos, { ...props, data: "15/03/2026", prazo: null }));
    expect(screen.getByRole("alert").textContent).toContain("Falta o prazo do contrato");
    rerender(createElement(ContratoUsuarioCampos, { ...props, data: "", prazo: 12 }));
    expect(screen.getByRole("alert").textContent).toContain("Falta a data do contrato");
  });
  cell("D pré-visualização da renovação renderizada", async () => {
    const { ContratoUsuarioCampos, resumoContrato, dataContratoIso } =
      await import("@/components/ContratoUsuarioCampos");
    expect(dataContratoIso("31/02/2026")).toBeNull();
    expect(resumoContrato("2025-01-31", 1, "2026-02-28")?.renovacao).toBe("28/02/2026");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
    try {
      render(
        createElement(ContratoUsuarioCampos, {
          id: "t",
          data: "01/09/2025",
          onData: vi.fn(),
          prazo: 12,
          onPrazo: vi.fn(),
          obrigatorio: true,
        }),
      );
      const caixa = screen.getByText(/Próxima renovação/).closest("div");
      expect(caixa?.textContent).toContain("01/09/2027");
      expect(caixa?.textContent).toContain("Tempo de casa: 1 ano e 3 meses");
    } finally {
      vi.useRealTimers();
    }
  });
  cell("D calendário pt-BR seleciona dd/mm/aaaa (sem input date)", async () => {
    const { ContratoUsuarioCampos } = await import("@/components/ContratoUsuarioCampos");
    const onData = vi.fn();
    render(
      createElement(ContratoUsuarioCampos, {
        id: "t",
        data: "",
        onData,
        prazo: null,
        onPrazo: vi.fn(),
        obrigatorio: false,
      }),
    );
    expect(screen.getByPlaceholderText("dd/mm/aaaa").getAttribute("type")).not.toBe("date");
    fireEvent.click(screen.getByRole("button", { name: "Abrir calendário do contrato" }));
    const grupo = screen.getByRole("group", { name: "Calendário do contrato" });
    const dia = [...grupo.querySelectorAll("button[aria-label]")].find((b) =>
      /^05\/\d{2}\/\d{4}$/.test(b.getAttribute("aria-label") ?? ""),
    ) as HTMLButtonElement;
    fireEvent.click(dia);
    expect(onData).toHaveBeenCalledWith(dia.getAttribute("aria-label"));
  });
});

describe("F2 devolução 1 — células extras (X)", () => {
  for (const [p, alvo] of [
    ["super_admin", "gestor"],
    ["admin", "team_leader"],
  ] as const)
    cell(`X criar ${alvo} com contrato por ${p}`, async () => {
      login(p);
      await create({ data: { ...base, role: alvo } });
      expect(db.user_roles.filter((r) => r.user_id === NOVO_ID).map((r) => r.role)).toEqual([alvo]);
      expect(contrato(NOVO_ID)).toMatchObject({ prazo_meses: 12 });
    });
  cell("X admin cria gestor sem contrato: recusado antes do login", async () => {
    login("admin");
    await negado(
      create({ data: { ...base, role: "gestor", dataContrato: null, prazoMeses: null } }),
      /Falta a data/,
    );
  });
  cell("X coordenador não cria", async () => {
    login("coordenador");
    await negado(create({ data: base }), /não gerencia usuários/);
  });
  cell("X plataforma no contexto da imobiliária pode pular e fica auditado", async () => {
    login("plataforma");
    await create({ data: { ...base, dataContrato: null, prazoMeses: null } });
    expect(perfil(NOVO_ID)?.organization_id).toBe(A);
    expect(contrato(NOVO_ID)).toBeNull();
    expect(db.activity_logs).toHaveLength(1);
  });
  cell("X multiunidade sem unidade ativa na sessão: não cria", async () => {
    login("multi");
    sessaoMulti = null;
    await negado(create({ data: base }), /unidade|imobiliária/i);
  });
  cell("X editar só o perfil não envia nem altera contrato", async () => {
    login("admin");
    // outra pessoa atualizou o contrato depois que o formulário abriu
    db.corretor_contratos[0].prazo_meses = 36;
    await update({ data: edit() });
    expect(chamou(RPC_SALVAR)).toBe(false);
    expect(perfil(U.t_cor)?.telefone).toBe("11988887777");
    expect(contrato(U.t_cor)).toMatchObject({ data_contrato: "2025-09-01", prazo_meses: 36 });
  });
  cell("X editar só o perfil de pendente mantém pendente", async () => {
    login("admin");
    await update({ data: edit(U.t_ges) });
    expect(chamou(RPC_SALVAR)).toBe(false);
    expect(contrato(U.t_ges)).toBeNull();
    expect(perfil(U.t_ges)?.telefone).toBe("11988887777");
  });
  cell("X e-mail duplicado: erro e contrato intacto", async () => {
    login("admin");
    await negado(
      update({
        data: {
          ...edit(),
          email: db.auth.find((u) => u.id === U.corretor)?.email,
          dataContrato: "2026-03-15",
          prazoMeses: 6,
        },
      }),
      /Já existe um usuário com esse e-mail/,
    );
    expect(chamou(RPC_SALVAR)).toBe(false);
    expect(contrato(U.t_cor)).toMatchObject({ prazo_meses: 12 });
  });
  cell("X edição parcial (só data) recusada antes de qualquer escrita", async () => {
    login("super_admin");
    await negado(
      update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: null } }),
      /juntos/,
    );
  });
  cell("X falha do contrato após salvar perfil = sucesso parcial explícito", async () => {
    login("admin");
    falhaRpcSalvar = true;
    const r = await update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 6 } });
    expect(r).toEqual({ ok: true, contratoNaoSalvo: true });
    expect(perfil(U.t_cor)?.telefone).toBe("11988887777");
    expect(contrato(U.t_cor)).toMatchObject({ data_contrato: "2025-09-01", prazo_meses: 12 });
  });
  for (const [p, alvo] of [
    ["admin", "t_ges"],
    ["super_admin", "t_tl"],
  ] as const)
    cell(`X ${p} grava contrato de ${alvo.slice(2)}`, async () => {
      login(p);
      await update({ data: { ...edit(U[alvo]), dataContrato: "2026-01-31", prazoMeses: 1 } });
      expect(contrato(U[alvo])).toMatchObject({ data_contrato: "2026-01-31", prazo_meses: 1 });
    });
  cell("X gestor edita só dados do corretor (controle positivo, sem contrato)", async () => {
    login("gestor");
    await update({ data: edit() });
    expect(perfil(U.t_cor)?.telefone).toBe("11988887777");
    expect(chamou(RPC_SALVAR)).toBe(false);
    expect(contrato(U.t_cor)).toMatchObject({ prazo_meses: 12 });
  });
  cell("X coordenador não edita contrato", async () => {
    login("coordenador");
    await negado(
      update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 12 } }),
      /não gerencia usuários/,
    );
  });
  cell("X admin de outra imobiliária não edita alvo de A", async () => {
    login("admin_b");
    await negado(
      update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 6 } }),
      /Usuário não encontrado/,
    );
    expect(chamou(RPC_SALVAR)).toBe(false);
  });
  cell("X multiunidade com sessão em B não edita alvo de A", async () => {
    login("multi");
    sessaoMulti = B;
    await negado(
      update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 6 } }),
      /Usuário não encontrado/,
    );
  });
  cell("X multiunidade com sessão em A grava em A, não em B", async () => {
    login("multi");
    sessaoMulti = A;
    await update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 6 } });
    expect(contrato(U.t_cor, A)).toMatchObject({ prazo_meses: 6 });
    expect(contrato(U.t_b, B)).toMatchObject({ prazo_meses: 24 });
  });
  cell("X plataforma no contexto: com motivo grava e limpa", async () => {
    login("plataforma");
    await update({
      data: { ...edit(), dataContrato: null, prazoMeses: null, motivo: "pedido da diretoria" },
    });
    expect(contrato(U.t_cor)).toBeNull();
  });
  cell("X plataforma no contexto: sem motivo nada muda", async () => {
    login("plataforma");
    await negado(
      update({ data: { ...edit(), dataContrato: "2026-03-15", prazoMeses: 6 } }),
      /informe o motivo/,
    );
  });
  for (const p of ["admin", "super_admin"] as const)
    cell(`X listar ${p}: só A, sem dado pessoal`, async () => {
      login(p);
      const linhas = await listar();
      expect(calls.find((c) => c.path === RPC_LISTAR)?.uid).toBe(U[p]);
      expect(linhas.map((l) => l.user_id).sort()).toEqual(
        [U.t_cor, U.t_ges, U.t_tl, U.gestor, U.team_leader, U.corretor].sort(),
      );
      expect(linhas.find((l) => l.user_id === U.t_cor)).toEqual({
        user_id: U.t_cor,
        data_contrato: "2025-09-01",
        prazo_meses: 12,
        pendente: false,
      });
      expect(JSON.stringify(linhas)).not.toMatch(/nome|email|telefone|cpf/);
    });
  for (const [p, motivo] of [
    ["gestor", /Sem permissão para ler contratos/],
    ["team_leader", /Sem permissão para ler contratos/],
    ["staff", /Sem permissão para ler contratos/],
    ["corretor", /Sem permissão para ler contratos/],
    ["coordenador", /Sem permissão para ler contratos/],
    [null, /Unauthorized/],
  ] as const)
    cell(`X listar negado ${p ?? "anon"} sem chamar a leitura`, async () => {
      login(p);
      await negado(listar(), motivo);
      expect(chamou(RPC_LISTAR)).toBe(false);
    });
  cell("X listar outra imobiliária: só B, nada de A", async () => {
    login("admin_b");
    const linhas = await listar();
    expect(linhas.map((l) => l.user_id)).toEqual([U.t_b]);
  });
  cell("X listar plataforma no contexto: A", async () => {
    login("plataforma");
    const linhas = await listar();
    expect(linhas.map((l) => l.user_id)).toContain(U.t_cor);
    expect(linhas.map((l) => l.user_id)).not.toContain(U.t_b);
  });
});
