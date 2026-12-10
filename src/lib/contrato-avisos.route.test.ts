/**
 * F3 v2 (t_64a1823a) — rota REAL listContractDeadlineAlerts × matriz vê/não vê (kit modelo-rota-real).
 * A guarda de login NÃO é simulada: createServerFn roda os middlewares que a rota registrou (o
 * requireSupabaseAuth de verdade, que lê o cabeçalho e confere o JWT em /auth/v1/user na rede falsa).
 * supabase-js real (usuário e service_role); só o fetch é falso. Dados 100% sintéticos.
 * O "banco" devolve aviso_prazo já calculado à mão (oráculo independente da regra da tela).
 * Total = 10 (matriz) + 6 (resposta/erro) = 16, conferido no fim.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://exemplo-teste.supabase.co";
const CHAVE_SERVICO = "sb_secret_teste_ficticio";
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
  plataforma: id(10),
  // alvos (corretores com contrato)
  a70_20d: id(20),
  a60_45d: id(21),
  a70_venc: id(22),
  a40: id(23),
  a60_sem: id(24),
  b70_10d: id(30),
} as const;
type Papel = keyof typeof U;
const PAPEIS: Record<string, [string, string][]> = {
  [A]: [
    [U.super_admin, "super_admin"],
    [U.admin, "admin"],
    [U.gestor, "gestor"],
    [U.team_leader, "team_leader"],
    [U.staff, "staff"],
    [U.corretor, "corretor"],
    [U.coordenador, "coordenador"],
  ],
  [B]: [[U.admin_b, "admin"]],
};
const orgDe = (uid: string) =>
  Object.keys(PAPEIS).find((o) => PAPEIS[o].some(([u]) => u === uid)) ?? null;
let plataformaCtx = true;
let respostaListar: (org: string) => { status: number; body: unknown };

// "Banco": hoje fixo 09/12/2026 (SP); aviso calculado à mão.
const HOJE = "2026-12-09";
const corretores = (org: string) =>
  org === A
    ? [
        linha(U.a70_20d, 70, "2026-12-29", "aviso_30"),
        linha(U.a60_45d, 60, "2027-01-23", "aviso_60"),
        linha(U.a70_venc, 70, "2026-12-08", "vencido"),
        linha(U.a40, 40, null, null),
        linha(U.a60_sem, 60, null, null),
        linha(U.corretor, null, null, null),
      ]
    : [linha(U.b70_10d, 70, "2026-12-19", "aviso_30")];
function linha(u: string, pct: number | null, prazo: string | null, aviso: string | null) {
  return {
    user_id: u,
    nome: "Pessoa Ficticia",
    equipes: [],
    data_contrato: null,
    prazo_meses: null,
    pendente: true,
    percentual: pct,
    prazo_final: prazo,
    aviso_prazo: aviso,
    sem_percentual: pct === null,
    sem_prazo_final: (pct === 60 || pct === 70) && prazo === null,
    sem_data_inicio: true,
  };
}
const respostaPadrao = (org: string) => ({
  status: 200,
  body: { hoje: HOJE, imobiliaria: "Imobiliaria Ficticia", corretores: corretores(org) },
});

// ------------------------------------------------------------------ rede falsa
type Chamada = { caminho: string; sub: string | null; servico: boolean };
let chamadas: Chamada[] = [];
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const subDoJwt = (auth: string | null) => {
  const p = auth?.replace(/^Bearer\s+/i, "").split(".")[1];
  if (!p) return null;
  try {
    return (JSON.parse(Buffer.from(p, "base64url").toString()) as { sub?: string }).sub ?? null;
  } catch {
    return null;
  }
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.origin !== URL_SB) throw new Error("Rede real proibida");
  const h = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  const servico = h.get("apikey") === CHAVE_SERVICO;
  const sub = servico ? null : subDoJwt(h.get("authorization"));
  chamadas.push({ caminho: url.pathname, sub, servico });
  if (url.pathname === "/auth/v1/user")
    return (sub && orgDe(sub) !== null) || sub === U.plataforma
      ? json({ id: sub, aud: "authenticated", role: "authenticated" })
      : json({ code: 401, msg: "invalid JWT" }, 401);
  if (url.pathname === "/rest/v1/rpc/platform_current_org")
    return json(sub === U.plataforma && plataformaCtx ? { organization_id: A } : null);
  if (url.pathname === "/rest/v1/rpc/current_org_id")
    return json(sub === U.plataforma ? (plataformaCtx ? A : null) : sub ? orgDe(sub) : null);
  if (url.pathname === "/rest/v1/rpc/contratos_corretores_listar") {
    // Guarda do banco (staff/admin/super_admin; plataforma no contexto) — a rota deve barrar antes.
    const org = sub === U.plataforma ? (plataformaCtx ? A : null) : sub ? orgDe(sub) : null;
    const papel = PAPEIS[org ?? ""]?.find(([u]) => u === sub)?.[1];
    const ok =
      sub === U.plataforma ? !!org : ["staff", "admin", "super_admin"].includes(papel ?? "");
    if (!org || !ok) return json({ code: "42501", message: "42501" }, 403);
    const r = respostaListar(org);
    return json(r.body, r.status);
  }
  if (url.pathname.startsWith("/rest/v1/")) {
    if (!servico) return json({ code: "42501" }, 401);
    const tabela = url.pathname.slice("/rest/v1/".length);
    const q = url.searchParams;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "") ?? null;
    if (tabela === "organization_members") {
      const u = eq("user_id");
      const org = u ? orgDe(u) : null;
      return json(org ? [{ organization_id: org }] : []);
    }
    if (tabela === "organizations")
      return json([A, B].filter((o) => (q.get("id") ?? "").includes(o)).map((o) => ({ id: o })));
    if (tabela === "user_roles") {
      const org = eq("organization_id");
      const u = eq("user_id");
      return json((PAPEIS[org ?? ""] ?? []).filter(([x]) => x === u).map(([, role]) => ({ role })));
    }
  }
  return json({ code: "PGRST202" }, 404);
});
vi.stubGlobal("fetch", fetchFalso);

// ------------------------------------------------------------------ createServerFn: guarda + handler reais
type Mw = {
  __server: (a: { next: (x?: { context?: unknown }) => unknown; context: unknown }) => unknown;
};
const registrados: unknown[] = [];
let pedidoAtual: Request | null = null;
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => pedidoAtual }));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: Mw["__server"]) => ({ __server: f }) }),
  createServerFn: () => {
    let mws: Mw[] = [];
    const b = {
      middleware: (lista: Mw[]) => ((mws = lista), registrados.push(...lista), b),
      inputValidator: () => b,
      validator: () => b,
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const rodar = async (i: number, context: unknown): Promise<unknown> =>
            i === mws.length
              ? h({ data, context })
              : mws[i].__server({
                  context,
                  next: (x) => rodar(i + 1, { ...(context as object), ...(x?.context as object) }),
                });
          return rodar(0, undefined);
        },
    };
    return b;
  },
}));
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_teste_ficticio");
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: createClient(URL_SB, CHAVE_SERVICO, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

function loginComo(p: Papel | null) {
  const headers = new Headers();
  if (p) {
    const payload = { sub: U[p], role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 };
    headers.set(
      "authorization",
      `Bearer ${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.assinatura`,
    );
  }
  pedidoAtual = new Request(`${URL_SB}/_serverFn/listContractDeadlineAlerts`, {
    method: "GET",
    headers,
  });
}

const { listContractDeadlineAlerts } = await import("@/lib/contrato-avisos.functions");
type Resp = {
  hoje: string;
  linhas: { user_id: string; percentual: number; prazo_final: string }[];
};
const chamar = listContractDeadlineAlerts as unknown as () => Promise<Resp>;
const RPC = "/rest/v1/rpc/contratos_corretores_listar";
const chamouLeitura = () => chamadas.some((c) => c.caminho === RPC);

let executados = 0;
const TOTAL = 16;
const cell = (nome: string, f: () => Promise<void>) =>
  it(nome, async () => {
    executados++;
    await f();
  });
beforeEach(() => {
  chamadas = [];
  plataformaCtx = true;
  respostaListar = respostaPadrao;
  fetchFalso.mockClear();
});
afterAll(() => {
  expect(executados).toBe(TOTAL);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ESPERADO_A = [
  { user_id: U.a70_20d, percentual: 70, prazo_final: "2026-12-29" },
  { user_id: U.a60_45d, percentual: 60, prazo_final: "2027-01-23" },
  { user_id: U.a70_venc, percentual: 70, prazo_final: "2026-12-08" },
];

describe("listContractDeadlineAlerts — matriz vê/não vê (quem cria usuário)", () => {
  for (const p of ["super_admin", "admin", "plataforma"] as const)
    cell(
      `VÊ: ${p} da imobiliária A — só 60/70 com prazo, só de A, leitura com o JWT dele`,
      async () => {
        loginComo(p);
        const r = await chamar();
        expect(r.hoje).toBe(HOJE);
        expect(r.linhas).toEqual(ESPERADO_A);
        expect(chamadas.find((c) => c.caminho === RPC)?.sub).toBe(U[p]);
        expect(JSON.stringify(r)).not.toMatch(/nome|email|telefone|Ficticia/);
      },
    );
  cell("VÊ: admin da outra imobiliária — só a dela, nada de A", async () => {
    loginComo("admin_b");
    const r = await chamar();
    expect(r.linhas).toEqual([{ user_id: U.b70_10d, percentual: 70, prazo_final: "2026-12-19" }]);
    expect(JSON.stringify(r)).not.toContain(U.a70_20d);
  });
  for (const p of ["gestor", "team_leader", "staff", "corretor", "coordenador"] as const)
    cell(`NÃO VÊ: ${p} — recusado e a leitura nem é chamada`, async () => {
      loginComo(p);
      await expect(chamar()).rejects.toThrow(/Sem permissão para ver os avisos de contrato/);
      expect(chamouLeitura()).toBe(false);
    });
  cell("NÃO VÊ: sem login — guarda real barra antes de qualquer rede", async () => {
    loginComo(null);
    const { requireSupabaseAuth } = await import("@/integrations/supabase/auth-middleware");
    expect(registrados).toContain(requireSupabaseAuth);
    await expect(chamar()).rejects.toThrow(/Unauthorized: No authorization header/);
    expect(fetchFalso).not.toHaveBeenCalled();
  });
});

describe("listContractDeadlineAlerts — resposta incompleta ou com erro nunca vira 'sem aviso'", () => {
  const ERRO = /Não foi possível conferir os prazos dos contratos/;
  cell("erro do banco = erro", async () => {
    loginComo("admin");
    respostaListar = () => ({ status: 500, body: { code: "XX000", message: "XX000" } });
    await expect(chamar()).rejects.toThrow(ERRO);
  });
  cell("sem 'hoje' = erro", async () => {
    loginComo("admin");
    respostaListar = (o) => ({ status: 200, body: { corretores: corretores(o) } });
    await expect(chamar()).rejects.toThrow(ERRO);
  });
  cell("sem lista de corretores = erro", async () => {
    loginComo("admin");
    respostaListar = () => ({ status: 200, body: { hoje: HOJE } });
    await expect(chamar()).rejects.toThrow(ERRO);
  });
  cell("percentual fora da lista = erro", async () => {
    loginComo("admin");
    respostaListar = (o) => {
      const c = corretores(o);
      c[0] = { ...c[0], percentual: 50 };
      return { status: 200, body: { hoje: HOJE, corretores: c } };
    };
    await expect(chamar()).rejects.toThrow(ERRO);
  });
  cell("prazo final inválido = erro", async () => {
    loginComo("admin");
    respostaListar = (o) => {
      const c = corretores(o);
      c[1] = { ...c[1], prazo_final: "2027-02-30" };
      return { status: 200, body: { hoje: HOJE, corretores: c } };
    };
    await expect(chamar()).rejects.toThrow(ERRO);
  });
  cell("aviso do banco diferente da regra da tela = erro", async () => {
    loginComo("admin");
    respostaListar = (o) => {
      const c = corretores(o);
      c[2] = { ...c[2], aviso_prazo: "aviso_30" }; // vencido no dia 09/12, banco diz 30 dias
      return { status: 200, body: { hoje: HOJE, corretores: c } };
    };
    await expect(chamar()).rejects.toThrow(ERRO);
  });
});
