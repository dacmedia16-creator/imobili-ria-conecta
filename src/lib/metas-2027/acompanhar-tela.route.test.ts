// @vitest-environment jsdom
/**
 * Metas 2027 · Acompanhar — fatia F3 (cartão t_df62e2b7; SPEC t_b487d1eb §5, §7, §8 e §10 F3).
 * Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts): a ROTA REAL /painel-metas?v=acompanhar (guarda do
 * layout `_authenticated` e da rota, componente real) dentro do AuthProvider REAL, com o supabase-js REAL; só o `fetch`
 * é falso e registra cada chamada com o token de quem age.
 *
 * O "banco" falso devolve o que as RPCs devolvem por papel (metas_equipe_planos, metas_quadro_ajustes_ler,
 * metas_equipe_realizado e metas_acompanhar_andamento: diretoria = imobiliária inteira; gestor/TL = só a equipe dele;
 * corretor, financeiro, só-Locação e sem login = 42501). A prova de que o banco REAL faz esse recorte está nas suítes
 * SQL (F1 t_adae31fd: metas_acompanhar.sql 26/26; t_5dadbee1: metas_quadro.sql). Aqui se prova a TELA e a ROTA.
 *
 * TOTAL = 28 = 9 matriz da rota + 18 tela (T10–T27) + 1 total conferido (último `it` e afterAll).
 *   Matriz (9): M1 Dir, M2 Ges, M3 TL (positivos); M4 Cor, M5 financeiro, M6 só-Locação, M7 sem login (negativos com
 *   ZERO chamada de RPC de metas); M8 admin da imobiliária B só recebe dados B; M9 corretor nunca recebe meta ajustada
 *   (ajustes_ler não é chamado pela entrada real; montado à força, o banco recusa e nada aparece).
 * "Hoje" é fixado só no Date (setTimeout real): 30/06/2027 (metade do ano; curva linear do plano → ritmo 50%) e
 * 10/12/2026 (antes de janeiro). Dados 100% fictícios. Nada é gravado (conferido).
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- pessoas fictícias (matriz §8)
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[] };
const P = {
  admin: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["admin"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["gestor"] }, // lidera T1
  tl: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["team_leader"] }, // lidera T2
  corretor: { id: "c0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["corretor"] }, // = Ana
  financeiro: { id: "a0000000-0000-4000-8000-000000000007", org: ORG_A, roles: ["financeiro"] },
  locacao: { id: "a0000000-0000-4000-8000-000000000006", org: ORG_A, roles: ["locacao"] },
  adminOutra: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));

// ---------------------------------------------------------------- dados do "banco" (fictícios)
const T1 = "11111111-0000-4000-8000-000000000001";
const T2 = "11111111-0000-4000-8000-000000000002";
const TB = "11111111-0000-4000-8000-0000000000b1";
const U = {
  ana: P.corretor.id,
  bruno: "c0000000-0000-4000-8000-000000000002",
  caio: "c0000000-0000-4000-8000-000000000003",
  dora: "c0000000-0000-4000-8000-000000000004",
  edu: "c0000000-0000-4000-8000-000000000005",
  sol: "c0000000-0000-4000-8000-000000000006",
  ex: "c0000000-0000-4000-8000-0000000000ee", // ex-colaborador: tem venda, não está no escopo
  xis: "c0000000-0000-4000-8000-0000000000b1",
};
/** Meta oficial gravada (sem curva nas respostas = distribuição linear por mês → ritmo 50% em 30/06). */
const gravada = (vgc: number, capt: number, vendas: number, vgv: number) => ({
  tem_plano: true,
  respostas: {},
  assinado_em: "2026-12-01T13:00:00Z",
  meta_oficial: { meta_captacoes: capt, meta_vendas: vendas, meta_vgv: vgv, meta_comissao: vgc },
  meta_oficial_em: "2026-12-01T13:00:00Z",
});
const PESSOAS_A = [
  {
    user_id: U.ana,
    nome: "Corretora Ana (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(100000, 20, 10, 2000000),
  },
  {
    user_id: U.bruno,
    nome: "Corretor Bruno (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(100000, 20, 10, 2000000),
  },
  {
    user_id: U.caio,
    nome: "Corretor Caio (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    tem_plano: false,
    respostas: null,
    assinado_em: null,
  },
  {
    user_id: U.dora,
    nome: "Corretora Dora (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    ...gravada(100000, 20, 10, 2000000),
  },
  {
    user_id: U.edu,
    nome: "Corretor Edu (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    ...gravada(100000, 20, 10, 2000000),
  },
  {
    user_id: U.sol,
    nome: "Corretora Sol (fict.)",
    team_id: null,
    papeis: ["corretor"],
    ...gravada(60000, 6, 4, 600000),
  },
];
const EQUIPES_A = [
  { id: T1, nome: "Equipe Alfa", lider_id: P.gestor.id, lider_nome: "Gestor Alfa (fict.)" },
  { id: T2, nome: "Equipe Beta", lider_id: P.tl.id, lider_nome: "TL Beta (fict.)" },
];
const ajuste = (user_id: string, vgc: number | null, papel: string) => ({
  user_id,
  captacoes: null,
  transacoes: null,
  ticket: null,
  vgv: null,
  vgc,
  updated_by: P.admin.id,
  updated_by_nome: "Diretora Fictícia",
  updated_por_papel: papel,
  updated_at: "2026-12-09T13:14:00Z",
});
// Ana: comissão ajustada 100 mil → 200 mil (Meta da imobiliária). Edu: 100 mil → 50 mil. Bruno/Dora/Sol: sem ajuste.
const AJUSTES_A = [ajuste(U.ana, 200000, "diretoria"), ajuste(U.edu, 50000, "tl")];
const venda = (
  sale_id: string,
  user_id: string,
  venda_em: string,
  comissao: number,
  vgv: number,
) => ({
  sale_id,
  user_id,
  venda_em,
  comissao,
  vgv,
  lados: 1,
  conta_equipe: true, // como a RPC canônica: bool_or(papel <> 'coordenador_lancamento'), nunca ausente
});
type CorpoRealizado = {
  captacoes_ligadas: boolean;
  vendas: Record<string, unknown>[];
  captacoes: Record<string, unknown>[];
};
// Concluído até 30/06: Ana 100 mil (100% do esperado de 100 mil → 🟢), Bruno 40 mil (80% de 50 mil → 🟡),
// Dora 20 mil (40% → 🔴). A venda de julho só volta se o período pedido passar de 30/06; a do ex-colaborador fica
// fora do realizado do grupo (só quem tem meta no escopo).
const VENDAS_A = [
  venda("s-ana", U.ana, "2027-03-10", 100000, 1000000),
  venda("s-bruno", U.bruno, "2027-04-01", 40000, 400000),
  venda("s-dora", U.dora, "2027-05-02", 20000, 200000),
  venda("s-ana-jul", U.ana, "2027-07-15", 70000, 700000),
  venda("s-ex", U.ex, "2027-02-01", 999000, 9990000),
];
const CAPS_A = [
  { capture_id: "k1", user_id: U.ana, aprovada_em: "2027-02-10" },
  { capture_id: "k2", user_id: U.ana, aprovada_em: "2027-03-10" },
];
const ANDAMENTO_A: Record<
  string,
  { comissao: number; vendas: number; vgv: number; captacoes: number }
> = {
  [U.ana]: { comissao: 30000, vendas: 1, vgv: 300000, captacoes: 1 },
  [U.bruno]: { comissao: 0, vendas: 0, vgv: 0, captacoes: 0 },
  [U.caio]: { comissao: 0, vendas: 0, vgv: 0, captacoes: 0 },
  [U.dora]: { comissao: 5000, vendas: 1, vgv: 50000, captacoes: 0 },
  [U.edu]: { comissao: 0, vendas: 0, vgv: 0, captacoes: 0 },
  [U.sol]: { comissao: 0, vendas: 0, vgv: 0, captacoes: 0 },
};
const PLANOS_B = {
  todas: true,
  modulo_plano: true,
  equipes: [{ id: TB, nome: "Equipe Outra Org", lider_id: null, lider_nome: null }],
  pessoas: [
    {
      user_id: U.xis,
      nome: "Corretor Xis (fict.)",
      team_id: TB,
      papeis: ["corretor"],
      ...gravada(90000, 9, 9, 900000),
    },
  ],
};

/** Escopo por papel (espelho de metas_equipe_escopo; provado nas suítes SQL). */
function escopo(
  uid: string | null,
): { todas: boolean; equipes: typeof EQUIPES_A; ids: Set<string> } | "42501" | "B" {
  const p = uid ? porId.get(uid) : undefined;
  if (!p) return "42501";
  if (p.org === ORG_B) return p.roles.includes("admin") ? "B" : "42501";
  const de = (f: (x: (typeof PESSOAS_A)[number]) => boolean) =>
    new Set(PESSOAS_A.filter(f).map((x) => x.user_id));
  if (p.roles.some((r) => r === "admin" || r === "super_admin"))
    return { todas: true, equipes: EQUIPES_A, ids: de(() => true) };
  if (p.roles.includes("gestor"))
    return { todas: false, equipes: [EQUIPES_A[0]], ids: de((x) => x.team_id === T1) };
  if (p.roles.includes("team_leader"))
    return { todas: false, equipes: [EQUIPES_A[1]], ids: de((x) => x.team_id === T2) };
  return "42501";
}

// ---------------------------------------------------------------- rede falsa (única parte simulada)
const URL_SB = "https://exemplo-teste.supabase.co";
type Chamada = {
  url: string;
  metodo: string;
  corpo: Record<string, unknown> | null;
  uid: string | null;
};
const estado = {
  chamadas: [] as Chamada[],
  externas: 0,
  falha: null as string | null, // nome da RPC que falha (500)
  andamentoCorpo: undefined as unknown,
  /** Mexe no corpo do realizado (contrato do Concluído, T22). null = corpo normal. */
  mexerRealizado: null as null | ((b: CorpoRealizado) => CorpoRealizado),
  segurar: null as Promise<void> | null, // segura a resposta do andamento (estado "carregando")
};
const RPCS_METAS = [
  "metas_equipe_planos",
  "metas_quadro_ajustes_ler",
  "metas_equipe_realizado",
  "metas_acompanhar_andamento",
];
const ESCRITA = /metas_quadro_ajustar|carreira_plano_|insert|upsert/i;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenDe = (uid: string, exp: number) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`;
function uidDoAuth(auth: string | null | undefined): string | null {
  const partes = (auth ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (partes.length !== 3) return null;
  try {
    const sub = JSON.parse(Buffer.from(partes[1], "base64url").toString()).sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/** O "banco": mesma resposta para o fetch falso (jsdom) e para o servidor local do Chrome (jornada 390 px). */
function banco(
  caminho: string,
  uid: string | null,
  objeto: boolean,
  corpo: Record<string, unknown> | null,
): { status: number; body: unknown } {
  const pessoa = uid ? porId.get(uid) : undefined;
  const erro = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, details: null, hint: null },
  });
  if (caminho.startsWith("/auth/v1/user")) {
    if (!pessoa) return { status: 401, body: { msg: "invalid jwt" } };
    return {
      status: 200,
      body: {
        id: pessoa.id,
        aud: "authenticated",
        role: "authenticated",
        email: "pessoa@example.test",
        app_metadata: {},
        user_metadata: {},
      },
    };
  }
  if (caminho.startsWith("/auth/v1/")) return { status: 200, body: {} };
  if (caminho.startsWith("/rest/v1/user_roles"))
    return { status: 200, body: (pessoa?.roles ?? []).map((role) => ({ role })) };
  if (caminho.startsWith("/rest/v1/profiles")) {
    const p = pessoa
      ? {
          id: pessoa.id,
          ativo: true,
          nome: "Pessoa Fictícia",
          telefone: "(15) 90000-0000",
          avatar_url: null,
          organization_id: pessoa.org,
        }
      : null;
    return objeto
      ? p
        ? { status: 200, body: p }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: p ? [p] : [] };
  }
  if (caminho.startsWith("/rest/v1/rpc/")) {
    const rpc = caminho.slice("/rest/v1/rpc/".length).split("?")[0];
    if (!pessoa) return erro(401, "42501", "permission denied");
    if (rpc === "is_platform_super_admin") return { status: 200, body: false };
    if (rpc === "current_org_id") return { status: 200, body: pessoa.org };
    if (rpc === "ficha_minha_situacao") return { status: 200, body: { aplica: false } };
    if (rpc === "meu_plano_2027_enabled") return { status: 200, body: true };
    if (RPCS_METAS.includes(rpc)) {
      if (estado.falha === rpc) return erro(500, "XX000", "falha simulada");
      const e = escopo(uid);
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      if (rpc === "metas_equipe_planos") {
        if (e === "B") return { status: 200, body: PLANOS_B };
        return {
          status: 200,
          body: {
            todas: e.todas,
            modulo_plano: true,
            equipes: e.equipes,
            pessoas: PESSOAS_A.filter((x) => e.ids.has(x.user_id)),
          },
        };
      }
      if (rpc === "metas_quadro_ajustes_ler") {
        if (e === "B") return { status: 200, body: { ano: 2027, ajustes: [] } };
        return {
          status: 200,
          body: { ano: 2027, ajustes: AJUSTES_A.filter((a) => e.ids.has(a.user_id)) },
        };
      }
      if (rpc === "metas_equipe_realizado") {
        const ini = String(corpo?._inicio ?? "");
        const fim = String(corpo?._fim ?? "");
        if (!ini || !fim || fim < ini) return erro(400, "22023", "Período inválido");
        if (e === "B")
          return {
            status: 200,
            body: {
              captacoes_ligadas: true,
              vendas: [venda("s-xis", U.xis, "2027-02-02", 45000, 450000)],
              captacoes: [],
            },
          };
        // A diretoria recebe também a venda do ex-colaborador (como o banco real); a tela tem de deixá-la de fora.
        const dentro = (d: string) => d >= ini && d <= fim;
        const corpoReal: CorpoRealizado = {
          captacoes_ligadas: true,
          vendas: VENDAS_A.filter(
            (v) => dentro(v.venda_em) && (e.todas || e.ids.has(v.user_id)),
          ).map((v) => ({ ...v })),
          captacoes: CAPS_A.filter((c) => dentro(c.aprovada_em) && e.ids.has(c.user_id)).map(
            (c) => ({ ...c }),
          ),
        };
        return {
          status: 200,
          body: estado.mexerRealizado ? estado.mexerRealizado(corpoReal) : corpoReal,
        };
      }
      // metas_acompanhar_andamento
      if (estado.andamentoCorpo !== undefined) return { status: 200, body: estado.andamentoCorpo };
      if (e === "B")
        return {
          status: 200,
          body: {
            captacoes_ligadas: true,
            pessoas: [{ user_id: U.xis, comissao: 0, vendas: 0, vgv: 0, captacoes: 0 }],
          },
        };
      return {
        status: 200,
        body: {
          captacoes_ligadas: true,
          pessoas: [...e.ids].map((id) => ({ user_id: id, ...ANDAMENTO_A[id] })),
        },
      };
    }
    return { status: 200, body: null };
  }
  if (caminho.startsWith("/rest/v1/carreira_plano?")) {
    // RLS: cada um lê só o próprio plano. Só a Ana (corretora) tem linha: a meta ORIGINAL dela.
    const dono = (PESSOAS_A as Array<Record<string, unknown>>).find(
      (x) => x.user_id === uid && !!x.meta_oficial,
    );
    const linhaPlano = dono
      ? {
          respostas: { "m.ticket": "200000" },
          ativacao_inicio: null,
          assinado_corretor_em: dono.assinado_em,
          assinado_broker_em: null,
          meta_oficial: dono.meta_oficial,
          meta_oficial_em: dono.meta_oficial_em,
        }
      : null;
    return objeto
      ? linhaPlano
        ? { status: 200, body: linhaPlano }
        : erro(406, "PGRST116", "sem linha")
      : { status: 200, body: linhaPlano ? [linhaPlano] : [] };
  }
  return objeto ? erro(406, "PGRST116", "sem linha") : { status: 200, body: [] };
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    estado.externas++;
    return new Response("{}", { status: 404 });
  }
  const caminho = url.slice(URL_SB.length);
  const headers = new Headers(init?.headers);
  const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
  const uid = uidDoAuth(headers.get("authorization"));
  estado.chamadas.push({ url: caminho, metodo: init?.method ?? "GET", corpo, uid });
  if (estado.segurar && caminho.startsWith("/rest/v1/rpc/metas_acompanhar_andamento"))
    await estado.segurar;
  const r = banco(caminho, uid, (headers.get("accept") ?? "").includes("vnd.pgrst.object"), corpo);
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
afterAll(() => vi.unstubAllGlobals());

// Sessão do supabase-js (o papel do localStorage do navegador).
const CHAVE_SESSAO = "sb-teste-auth-token";
const guardado = new Map<string, string>();
const armazenamentoSessao = {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => void guardado.set(k, v),
  removeItem: (k: string) => void guardado.delete(k),
};
function sessaoDe(pessoa: Pessoa) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: tokenDe(pessoa.id, exp),
    refresh_token: `refresh-ficticio-${pessoa.id.slice(-2)}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id: pessoa.id,
      aud: "authenticated",
      role: "authenticated",
      email: "pessoa@example.test",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-12-01T00:00:00Z",
    },
  };
}
async function entrarComo(pessoa: Pessoa | null) {
  guardado.clear();
  const { clearRouteAccessCache } = await import("@/lib/route-access");
  const { clearPlatformStateCache } = await import("@/lib/platform-context");
  clearPlatformStateCache();
  clearRouteAccessCache();
  if (pessoa) guardado.set(CHAVE_SESSAO, JSON.stringify(sessaoDe(pessoa)));
}

vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_teste_ficticio", {
      auth: {
        persistSession: true,
        storage: armazenamentoSessao,
        storageKey: CHAVE_SESSAO,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});

// Roteador: createFileRoute devolve as opções REAIS (beforeLoad, validateSearch, componente) e um useSearch que lê a
// busca atual passada pelo validateSearch REAL. redirect vira objeto lançado. Link vira <a>.
let buscaCrua: Record<string, unknown> = {};
vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () =>
        (options.validateSearch as ((r: Record<string, unknown>) => unknown) | undefined)?.(
          buscaCrua,
        ) ?? {},
    }),
    Link: ({
      children,
      to,
      search,
      ...resto
    }: {
      children?: ReactNode;
      to?: string;
      search?: Record<string, string>;
    }) =>
      React.createElement(
        "a",
        {
          href: `${to ?? ""}${search && Object.keys(search).length ? `?${new URLSearchParams(search)}` : ""}`,
          ...resto,
        },
        children,
      ),
    Outlet: () => null,
    useRouter: () => ({ invalidate: vi.fn(), navigate: vi.fn() }),
    useNavigate: () => vi.fn(),
    redirect: (destino: { to: string }) => ({ redirecionaPara: destino.to }),
  };
});
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/CompletarPerfil", () => ({
  CompletarPerfilGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ficha/FichaColaboradorGate", () => ({
  FichaColaboradorGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/ComemoraAniversarioPergunta", () => ({
  ComemoraAniversarioPergunta: () => null,
}));
vi.mock("@/lib/user-impersonation.functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-impersonation.functions")>()),
  restoreOperationalImpersonation: vi.fn(),
}));

// ---------------------------------------------------------------- ajudantes
const ABA = "acompanhar";
const JUN30 = new Date("2027-06-30T15:00:00Z"); // 30/06/2027 12:00 em SP
const DEZ10 = new Date("2026-12-10T15:00:00Z"); // antes de janeiro
function fixarHoje(d: Date) {
  vi.useRealTimers();
  vi.useFakeTimers({ now: d, toFake: ["Date"], shouldAdvanceTime: true });
}
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const rpcsMetas = () =>
  estado.chamadas.filter((c) => RPCS_METAS.some((n) => c.url.startsWith(`/rest/v1/rpc/${n}`)));
const nomeRpc = (c: Chamada) => c.url.slice("/rest/v1/rpc/".length).split("?")[0];
const escritas = () =>
  estado.chamadas.filter(
    (c) => c.metodo !== "GET" && ESCRITA.test(c.url) && !RPCS_METAS.some((n) => c.url.includes(n)),
  );
const so = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const txtTela = () => so(screen.getByTestId("acomp").textContent);

/** Guarda REAL do layout _authenticated e depois a da rota /painel-metas. null = entra; senão, para onde manda. */
async function guarda(): Promise<string | null> {
  const [{ Route: Layout }, { Route: Rota }, { routerAuth }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/route-access"),
  ]);
  const bl = (r: unknown) =>
    (r as { options: { beforeLoad: (a: unknown) => Promise<unknown> } }).options.beforeLoad;
  try {
    await bl(Layout)({ location: { pathname: "/painel-metas" } });
    await bl(Rota)({ context: { auth: routerAuth }, location: { pathname: "/painel-metas" } });
    return null;
  } catch (e) {
    const destino = (e as { redirecionaPara?: string }).redirecionaPara;
    if (!destino) throw e;
    return destino;
  }
}

/** Entra, passa pelas guardas reais e, se deixarem, monta /painel-metas?v=acompanhar no AuthProvider real. */
async function abrir(
  pessoa: Pessoa | null,
  opts: { pularGuarda?: boolean; esperarPronto?: boolean } = {},
) {
  await entrarComo(pessoa);
  buscaCrua = { v: ABA };
  if (!opts.pularGuarda) {
    const destino = await guarda();
    if (destino) return destino;
  }
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  if (opts.esperarPronto !== false) {
    for (let i = 0; i < 100; i++) {
      await esperar(50);
      if (!screen.queryByTestId("acomp-carregando")) break;
    }
    await esperar(50);
  }
  return null;
}
const nivel = () => screen.getByTestId("acomp-nivel");
const tocar = async (testid: string) => {
  fireEvent.click(screen.getByTestId(testid));
  await esperar(30);
};
const cartao = (k: string) => screen.getByTestId(`cartao-${k}`);
/** Texto como a pessoa lê: nós de texto separados por espaço (rótulo e valor ficam em elementos irmãos). */
function lido(el: Element): string {
  const partes: string[] = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) partes.push(n.textContent ?? "");
  return so(partes.join(" ")).replace(/\( /g, "(").replace(/ \)/g, ")");
}
const dentro = (k: string, id: string) => lido(within(cartao(k)).getByTestId(id));
/** Abre o corretor pelo caminho do gestor (equipe Alfa já aberta). */
async function abrirCorretorAlfa(uid: string) {
  await abrir(P.gestor);
  await tocar(`acomp-corretor-${uid}`);
}

const TOTAL_ESPERADO = 28;
let executados = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    falha: null,
    andamentoCorpo: undefined,
    mexerRealizado: null,
    segurar: null,
  });
  buscaCrua = { v: ABA };
  fixarHoje(JUN30);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
afterAll(() => {
  // it.skip, .only, filtro ou caso a menos: a suíte falha.
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe(
  "Metas 2027 · Acompanhar (F3): rota real /painel-metas?v=acompanhar, supabase-js real",
  { timeout: 240_000 },
  () => {
    // ================================================================ MATRIZ DA ROTA (9)
    it("M1 Dir: guarda deixa entrar; lê as 4 RPCs com o token de quem age; vê a imobiliária inteira (só quem tem meta)", async () => {
      executados++;
      expect(await abrir(P.admin)).toBeNull();
      const lidas = rpcsMetas();
      expect(lidas.map(nomeRpc).sort()).toEqual([...RPCS_METAS].sort());
      for (const c of lidas) expect(c.uid).toBe(P.admin.id); // nunca service_role
      // A tela não escolhe equipe nem organização: o banco recorta. Concluído = 01/01 até hoje (SP).
      expect(lidas.find((c) => nomeRpc(c) === "metas_equipe_realizado")?.corpo).toEqual({
        _inicio: "2027-01-01",
        _fim: "2027-06-30",
      });
      expect(lidas.find((c) => nomeRpc(c) === "metas_acompanhar_andamento")?.corpo ?? {}).toEqual(
        {},
      );
      expect(nivel().dataset.nivel).toBe("imobiliaria");
      expect(nivel().textContent).toBe("Imobiliária inteira");
      expect(screen.getByTestId("acomp-escopo").textContent).toContain("imobiliária inteira");
      for (const g of [T1, T2, "sem-equipe"])
        expect(screen.getByTestId(`acomp-equipe-${g}`)).toBeTruthy();
      // Concluído da imobiliária = Ana 100 mil + Bruno 40 mil + Dora 20 mil = R$ 160.000. Fica fora: a venda do
      // ex-colaborador (R$ 999.000, sem meta no escopo) e a de julho (depois de hoje).
      expect(dentro("comissao", "concluido")).toContain("R$ 160.000");
      expect(txtTela()).not.toMatch(/999\.000|1\.159\.000|230\.000/);
      expect(screen.getByTestId("acomp-legenda").textContent).toBe(
        "O concluído considera só as pessoas com meta aqui. 1 pessoa sem meta fica fora.",
      );
      expect(escritas()).toEqual([]);
      expect(estado.externas).toBe(0);
    });

    it("M2 Ges: guarda deixa entrar; 4 RPCs com o token dele; só a Equipe Alfa", async () => {
      executados++;
      expect(await abrir(P.gestor)).toBeNull();
      expect(rpcsMetas().map(nomeRpc).sort()).toEqual([...RPCS_METAS].sort());
      expect(rpcsMetas().every((c) => c.uid === P.gestor.id)).toBe(true);
      expect(nivel().textContent).toBe("Equipe Alfa");
      expect(
        screen
          .queryAllByTestId(/^acomp-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.ana, U.bruno, U.caio].map((u) => `acomp-corretor-${u}`).sort());
      expect(txtTela()).not.toMatch(/Equipe Beta|Dora|Edu|Sol|Imobiliária inteira/);
      expect(escritas()).toEqual([]);
    });

    it("M3 TL: guarda deixa entrar; 4 RPCs com o token dele; só a Equipe Beta", async () => {
      executados++;
      expect(await abrir(P.tl)).toBeNull();
      expect(rpcsMetas().map(nomeRpc).sort()).toEqual([...RPCS_METAS].sort());
      expect(rpcsMetas().every((c) => c.uid === P.tl.id)).toBe(true);
      expect(nivel().textContent).toBe("Equipe Beta");
      expect(
        screen
          .queryAllByTestId(/^acomp-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.dora, U.edu].map((u) => `acomp-corretor-${u}`).sort());
      expect(txtTela()).not.toMatch(/Equipe Alfa|Ana|Bruno|Caio|Sol|Imobiliária inteira/);
    });

    const NEGADOS: [string, Pessoa | null, string][] = [
      ["M4 Cor", P.corretor, "/dashboard"],
      ["M5 Out financeiro", P.financeiro, "/dashboard"],
      ["M6 Out só-Locação", P.locacao, "/dashboard"],
      ["M7 SL (sem login)", null, "/auth"],
    ];
    for (const [rotulo, pessoa, destino] of NEGADOS) {
      it(`${rotulo}: a guarda real redireciona para ${destino}; ZERO chamada de RPC de metas; nada renderizado`, async () => {
        executados++;
        expect(await abrir(pessoa)).toBe(destino);
        expect(screen.queryByTestId("acomp")).toBeNull();
        expect(rpcsMetas()).toEqual([]);
        expect(escritas()).toEqual([]);
      });
    }

    it("M8 OI: admin da imobiliária B só recebe e só mostra dados da B", async () => {
      executados++;
      expect(await abrir(P.adminOutra)).toBeNull();
      expect(rpcsMetas().length).toBe(4);
      expect(rpcsMetas().every((c) => c.uid === P.adminOutra.id)).toBe(true);
      expect(screen.getByTestId(`acomp-equipe-${TB}`)).toBeTruthy();
      expect(dentro("comissao", "concluido")).toContain("R$ 45.000");
      expect(txtTela()).not.toMatch(
        /Equipe Alfa|Equipe Beta|Ana|Bruno|Caio|Dora|Edu|Sol|160\.000|200\.000/,
      );
    });

    it("M9 Cor: nunca recebe meta ajustada — a entrada real não chama ajustes_ler; montada à força, o banco recusa e nada aparece", async () => {
      executados++;
      expect(await abrir(P.corretor)).toBe("/dashboard");
      expect(estado.chamadas.filter((c) => c.url.includes("metas_quadro_ajustes_ler"))).toEqual([]);
      // 2ª camada: mesmo sem a guarda, o banco responde 42501 e a tela não mostra nenhum número, nome ou meta.
      estado.chamadas = [];
      await abrir(P.corretor, { pularGuarda: true });
      expect(screen.getByTestId("acomp-erro").textContent).toContain(
        "Esta aba é para a diretoria, o gestor e o Team Leader.",
      );
      expect(txtTela()).not.toMatch(/R\$|\d+%|Ana|Bruno|200\.000/);
      expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
      const aj = estado.chamadas.filter((c) => c.url.includes("metas_quadro_ajustes_ler"));
      expect(aj.every((c) => banco(c.url, c.uid, false, null).status === 403)).toBe(true);
    });

    // ================================================================ TELA (18): T10–T27
    it("T10: 4 cartões na ordem Comissão, Captações (CRE), Transações, VGV", async () => {
      executados++;
      await abrir(P.admin);
      const cartoes = within(screen.getByTestId("cartoes")).getAllByRole("article");
      expect(cartoes.map((c) => c.dataset.testid)).toEqual([
        "cartao-comissao",
        "cartao-captacoes",
        "cartao-vendas",
        "cartao-vgv",
      ]);
      expect(cartoes.map((c) => so(c.querySelector("h3")?.textContent))).toEqual([
        "Comissão 2027",
        "Captações (CRE) 2027",
        "Transações 2027",
        "VGV 2027",
      ]);
    });

    it("T11: meta da imobiliária em destaque (grande) e a meta original menor ao lado", async () => {
      executados++;
      await abrirCorretorAlfa(U.ana);
      const meta = within(cartao("comissao")).getByTestId("meta");
      const orig = within(cartao("comissao")).getByTestId("original");
      expect(so(meta.textContent)).toBe("R$ 200.000");
      expect(so(orig.textContent)).toBe("Meta original: R$ 100.000");
      expect(meta.className).toMatch(/text-xl/);
      expect(orig.className).toMatch(/text-xs/);
      expect(screen.getByTestId("acomp-marca-ajuste").textContent).toBe(
        "Meta ajustada pela imobiliária.",
      );
    });

    it('T12: sem ajuste mostra "Igual à meta original" e "Sem ajuste: usa a meta que ele colocou"', async () => {
      executados++;
      await abrirCorretorAlfa(U.bruno);
      expect(dentro("comissao", "meta")).toBe("R$ 100.000");
      expect(dentro("comissao", "original")).toBe("Igual à meta original");
      expect(screen.getByTestId("acomp-marca-ajuste").textContent).toBe(
        "Sem ajuste: usa a meta que ele colocou.",
      );
    });

    it("T13: ✅ Concluído, ⏳ Em andamento e ❗ Falta com valor e %", async () => {
      executados++;
      await abrirCorretorAlfa(U.ana);
      expect(dentro("comissao", "concluido")).toBe("✅ Concluído R$ 100.000 (50%)");
      expect(dentro("comissao", "andamento")).toBe("⏳ Em andamento R$ 30.000");
      expect(dentro("comissao", "falta")).toBe("❗ Falta R$ 100.000");
      // Captações (CRE): 2 exclusivas aprovadas (assinadas fev/mar) de 20 = 10%; 1 em fluxo.
      expect(dentro("captacoes", "concluido")).toBe("✅ Concluído 2 (10%)");
      expect(dentro("captacoes", "andamento")).toBe("⏳ Em andamento 1");
    });

    it('T14: barra com a marca do ritmo e a legenda em texto "▮ era para estar em X%"', async () => {
      executados++;
      await abrirCorretorAlfa(U.ana);
      const c = cartao("comissao");
      expect((within(c).getByTestId("barra-feito") as HTMLElement).style.width).toBe("50%");
      expect((within(c).getByTestId("marca-ritmo") as HTMLElement).style.left).toBe(
        "calc(50% - 1px)",
      );
      expect(dentro("comissao", "legenda-ritmo")).toBe("▮ era para estar em 50%");
    });

    it("T15: farol 🟢 em exatamente 100% do esperado (Ana: 100 mil de 100 mil esperados)", async () => {
      executados++;
      await abrirCorretorAlfa(U.ana);
      const f = within(cartao("comissao")).getByTestId("farol");
      expect(f.dataset.farol).toBe("verde");
      expect(f.textContent).toBe("🟢 No ritmo");
    });

    it("T16: farol 🟡 em exatamente 80% do esperado (Bruno: 40 mil de 50 mil)", async () => {
      executados++;
      await abrirCorretorAlfa(U.bruno);
      const f = within(cartao("comissao")).getByTestId("farol");
      expect(f.dataset.farol).toBe("amarelo");
      expect(f.textContent).toBe("🟡 Atenção");
    });

    it("T17: farol 🔴 abaixo de 80% (Dora: 20 mil de 50 mil = 40%), visto pelo TL", async () => {
      executados++;
      await abrir(P.tl);
      expect(
        so(
          within(screen.getByTestId(`acomp-corretor-${U.dora}`)).getByTestId("item-farol")
            .textContent,
        ),
      ).toBe("🔴 Atrás");
      await tocar(`acomp-corretor-${U.dora}`);
      const f = within(cartao("comissao")).getByTestId("farol");
      expect(f.dataset.farol).toBe("vermelho");
      expect(f.textContent).toBe("🔴 Atrás");
    });

    it('T18: "Se fechar o que está em andamento: chega a X%" = (concluído + andamento) ÷ meta', async () => {
      executados++;
      await abrirCorretorAlfa(U.ana);
      expect(dentro("comissao", "se-fechar")).toBe(
        "Se fechar o que está em andamento: chega a 65%",
      );
    });

    it('T19: antes de jan/2027 — ⚪ "Começa em jan", só meta e original; sem %, sem barra, sem "se fechar"; não pede realizado nem andamento', async () => {
      executados++;
      fixarHoje(DEZ10);
      await abrir(P.admin);
      expect(screen.getByTestId("acomp-antes-jan")).toBeTruthy();
      expect(rpcsMetas().map(nomeRpc).sort()).toEqual([
        "metas_equipe_planos",
        "metas_quadro_ajustes_ler",
      ]);
      for (const k of ["comissao", "captacoes", "vendas", "vgv"]) {
        const c = cartao(k);
        expect(within(c).getByTestId("farol").textContent).toBe("⚪ Começa em jan");
        expect(within(c).queryByTestId("barra")).toBeNull();
        expect(within(c).queryByTestId("se-fechar")).toBeNull();
        expect(within(c).queryByTestId("concluido")).toBeNull();
        expect(within(c).getByTestId("antes-jan")).toBeTruthy();
      }
      // Nenhum % em cartão nem na lista de equipes (o "Como ler" explica os limites do farol em texto e fica de fora).
      expect(so(screen.getByTestId("cartoes").textContent)).not.toMatch(/\d+%/);
      for (const item of screen.getAllByTestId(/^acomp-equipe-/))
        expect(so(item.textContent)).not.toMatch(/\d+%/);
      // Meta da imobiliária = Ana 200 mil (ajuste) + Bruno 100 + Dora 100 + Edu 50 (ajuste) + Sol 60 = R$ 510.000.
      expect(dentro("comissao", "meta")).toBe("R$ 510.000");
      expect(dentro("comissao", "original")).toBe("Meta original: R$ 460.000");
    });

    it("T20: navegar imobiliária → equipe → corretor e voltar", async () => {
      executados++;
      await abrir(P.admin);
      expect(nivel().dataset.nivel).toBe("imobiliaria");
      await tocar(`acomp-equipe-${T1}`);
      expect(nivel().dataset.nivel).toBe("equipe");
      expect(nivel().textContent).toBe("Equipe Alfa");
      await tocar(`acomp-corretor-${U.ana}`);
      expect(nivel().dataset.nivel).toBe("corretor");
      expect(nivel().textContent).toBe("Corretora Ana (fict.)");
      expect(screen.getByTestId("acomp-voltar").textContent).toContain("Voltar para Equipe Alfa");
      await tocar("acomp-voltar");
      expect(nivel().textContent).toBe("Equipe Alfa");
      expect(screen.getByTestId("acomp-voltar").textContent).toContain("Voltar para a imobiliária");
      await tocar("acomp-voltar");
      expect(nivel().dataset.nivel).toBe("imobiliaria");
      // Pessoa sem meta: mensagem própria (Caio não preencheu o Meu Plano e não tem ajuste).
      await tocar(`acomp-equipe-${T1}`);
      await tocar(`acomp-corretor-${U.caio}`);
      expect(screen.getByTestId("acomp-pessoa-sem-meta").textContent).toBe(
        "Sem meta: este corretor ainda não preencheu o Meu Plano e não tem ajuste.",
      );
      // A navegação é local: nenhuma RPC nova foi pedida.
      expect(rpcsMetas()).toHaveLength(4);
    });

    it("T21: gestor e TL abrem direto na própria equipe, sem nível imobiliária nem botão de voltar para ela", async () => {
      executados++;
      for (const [pessoa, equipe] of [
        [P.gestor, "Equipe Alfa"],
        [P.tl, "Equipe Beta"],
      ] as const) {
        await abrir(pessoa);
        expect(nivel().dataset.nivel).toBe("equipe");
        expect(nivel().textContent).toBe(equipe);
        expect(screen.queryByTestId("acomp-voltar")).toBeNull();
        expect(screen.queryAllByTestId(/^acomp-equipe-/)).toHaveLength(0);
        expect(txtTela()).not.toMatch(/Imobiliária inteira|Voltar para a imobiliária/);
        expect(screen.getByTestId("acomp-escopo").textContent).toContain(
          "só a(s) equipe(s) que lidera",
        );
        cleanup();
      }
    });

    it('T22: erro de RPC mostra "Tentar de novo", nunca 0; resposta incompleta também é erro; tentar de novo carrega', async () => {
      executados++;
      for (const rpc of RPCS_METAS) {
        estado.falha = rpc;
        await abrir(P.admin);
        const erro = screen.getByTestId("acomp-erro");
        expect(erro.textContent).toContain("Não foi possível carregar o Acompanhar");
        expect(within(erro).getByRole("button", { name: /Tentar de novo/ })).toBeTruthy();
        expect(txtTela()).not.toMatch(/R\$|\b0%|Concluído/);
        expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
        cleanup();
      }
      // Andamento sem a linha de uma pessoa do escopo = incompleto → erro (nunca "andamento 0").
      estado.falha = null;
      estado.andamentoCorpo = {
        captacoes_ligadas: true,
        pessoas: [{ user_id: U.ana, ...ANDAMENTO_A[U.ana] }],
      };
      await abrir(P.admin);
      expect(screen.getByTestId("acomp-erro")).toBeTruthy();
      expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
      // Tentar de novo com o banco de volta: carrega os cartões.
      estado.andamentoCorpo = undefined;
      fireEvent.click(
        within(screen.getByTestId("acomp-erro")).getByRole("button", { name: /Tentar de novo/ }),
      );
      for (let i = 0; i < 60 && !screen.queryByTestId("cartoes"); i++) await esperar(50);
      expect(screen.queryByTestId("acomp-erro")).toBeNull();
      expect(dentro("comissao", "concluido")).toContain("R$ 160.000");
      cleanup();

      // ---- Contrato do Concluído (metas_equipe_realizado): um campo por vez, demais linhas válidas.
      const naVendaDoBruno =
        (f: (v: Record<string, unknown>) => void) =>
        (b: CorpoRealizado): CorpoRealizado => {
          const v = b.vendas.find((x) => x.user_id === U.bruno);
          if (!v) throw new Error("fixture sem a venda do Bruno");
          f(v);
          return b;
        };
      // (a) Nulo legítimo: comissão null (participação só com valores nulos) = comissão 0; a venda segue em
      // Transações/VGV e as demais linhas continuam. Bruno: sai R$ 40.000 da comissão; ficam 3 transações e R$ 1,6 mi.
      estado.mexerRealizado = naVendaDoBruno((v) => (v.comissao = null));
      await abrir(P.admin);
      expect(screen.queryByTestId("acomp-erro")).toBeNull();
      expect(dentro("comissao", "concluido")).toContain("R$ 120.000");
      expect(dentro("vgv", "concluido")).toContain("R$ 1.600.000");
      expect(dentro("vendas", "concluido")).toMatch(/^✅ Concluído 3\b/);
      cleanup();
      // (b) Controle: coordenador (conta_equipe:false, data válida) fica fora do total do grupo, sem erro.
      estado.mexerRealizado = naVendaDoBruno((v) => (v.conta_equipe = false));
      await abrir(P.admin);
      expect(screen.queryByTestId("acomp-erro")).toBeNull();
      expect(dentro("comissao", "concluido")).toContain("R$ 120.000");
      cleanup();
      // (c) Fora do contrato: "Tentar de novo" e nenhum cartão — nunca zero nem soma silenciosa.
      const invalidos: ((v: Record<string, unknown>) => void)[] = [
        (v) => delete v.comissao, // chave ausente ≠ nulo legítimo
        (v) => (v.comissao = "abc"),
        (v) => (v.venda_em = "2027-02-30"), // data que não existe
        (v) => (v.venda_em = "ontem"),
        (v) => delete v.conta_equipe, // virava true no normalizador
        (v) => (v.conta_equipe = "false"),
        (v) => (v.conta_equipe = null),
      ];
      for (const mexer of invalidos) {
        estado.mexerRealizado = naVendaDoBruno(mexer);
        await abrir(P.admin);
        const erro = screen.getByTestId("acomp-erro");
        expect(within(erro).getByRole("button", { name: /Tentar de novo/ })).toBeTruthy();
        expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
        expect(txtTela()).not.toMatch(/R\$|\b0%|Concluído/);
        cleanup();
      }
      // Captação com data de assinatura inválida também é erro.
      estado.mexerRealizado = (b) => {
        b.captacoes[0].aprovada_em = "2027-13-01";
        return b;
      };
      await abrir(P.admin);
      expect(screen.getByTestId("acomp-erro")).toBeTruthy();
      expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
    });

    it("T23: carregando — esqueleto com aria-busy e nenhum número até a resposta chegar", async () => {
      executados++;
      let soltar!: () => void;
      estado.segurar = new Promise<void>((r) => (soltar = r));
      await abrir(P.admin, { esperarPronto: false });
      for (
        let i = 0;
        i < 40 && !estado.chamadas.some((c) => c.url.includes("metas_acompanhar_andamento"));
        i++
      )
        await esperar(50);
      const carregando = screen.getByTestId("acomp-carregando");
      expect(carregando.querySelector('[aria-busy="true"]')).toBeTruthy();
      expect(txtTela()).not.toMatch(/R\$|%|Concluído/);
      expect(screen.queryAllByTestId(/^cartao-/)).toHaveLength(0);
      soltar();
      for (let i = 0; i < 60 && screen.queryByTestId("acomp-carregando"); i++) await esperar(50);
      expect(screen.queryByTestId("acomp-carregando")).toBeNull();
      expect(screen.getAllByTestId(/^cartao-/)).toHaveLength(4);
    });

    it("T24: 390 px no Chrome real (rota viva): sem rolagem lateral, alvos ≥ 44 px depois da animação", async () => {
      executados++;
      vi.useRealTimers();
      const r = await jornadaNoChrome390(P.gestor);
      console.log(
        "medida Chrome 390px (rota viva, dados fictícios):",
        JSON.stringify({
          niveis: r.medidas.map((m) => ({ ...m, toques: m.toques.length })),
        }),
      );
      expect(r.errosPagina).toEqual([]);
      expect(r.escritas).toEqual([]);
      expect(r.medidas.map((m) => m.nivel)).toEqual(["equipe", "corretor", "equipe", "corretor"]);
      for (const m of r.medidas) {
        expect(m.caminho).toBe(`/painel-metas?v=${ABA}`); // chegou tocando na aba (o roteador real trocou a busca)
        expect(m.dentroDoAppShell).toBe(true);
        expect(m.viewport).toBe(390);
        expect(m.rolagemHorizontal).toBe(false);
        expect(m.cartoes).toBe(4);
        expect(m.vazando).toBe(0);
        expect(m.colunas).toBe(1);
        expect(m.toques.length).toBeGreaterThanOrEqual(3);
        for (const t of m.toques) {
          expect(t.altura, t.texto).toBeGreaterThanOrEqual(44);
          expect(t.esquerda).toBeGreaterThanOrEqual(0);
          expect(t.direita).toBeLessThanOrEqual(m.larguraUtil);
          expect(t.livreParaToque, t.texto).toBe(true);
        }
      }
      expect(r.medidas[0].larguraUtil).toBe(390); // barra sobreposta
      expect(r.medidas[2].larguraUtil).toBeLessThan(390); // barra clássica
      expect(r.medidas[1].legenda).toBe("▮ era para estar em 50%");
    });

    it("T25: Meu Plano da corretora (ajustada pela diretoria) não chama RPC de ajuste nem mostra a meta ajustada", async () => {
      executados++;
      await entrarComo(P.corretor);
      buscaCrua = { v: "tela", id: "p32" }; // "Isso vira a sua meta 2027" (mostra a meta oficial gravada)
      const [{ Route: Layout }, { Route: Plano }, { AuthProvider }] = await Promise.all([
        import("@/routes/_authenticated/route"),
        import("@/routes/_authenticated/minha-carreira_.plano"),
        import("@/lib/auth"),
      ]);
      const opc = (r: unknown) =>
        (
          r as {
            options: { beforeLoad: (a: unknown) => Promise<unknown>; component: ComponentType };
          }
        ).options;
      await opc(Layout).beforeLoad({ location: { pathname: "/minha-carreira/plano" } });
      await opc(Plano).beforeLoad({});
      render(createElement(AuthProvider, null, createElement(opc(Plano).component)));
      let tela: HTMLElement | null = null;
      for (let i = 0; i < 100 && !(tela = screen.queryByTestId("tela-p32")); i++) await esperar(50);
      expect(tela, "o Meu Plano real da Ana não renderizou").not.toBeNull();
      await esperar(200);
      const txt = so(document.body.textContent);
      expect(txt).toMatch(/Meta oficial gravada em .*VGC R\$ 100\.000/); // o original dela
      expect(txt).not.toMatch(/200\.000|Meta da imobiliária|Acompanhar/); // nada do ajuste
      expect(
        estado.chamadas.some(
          (c) => c.url.startsWith("/rest/v1/carreira_plano?") && c.uid === P.corretor.id,
        ),
      ).toBe(true);
      expect(
        estado.chamadas.filter((c) => /metas_quadro|metas_equipe_|metas_acompanhar/.test(c.url)),
      ).toEqual([]);
      expect(escritas()).toEqual([]);
    });

    it("T26: nada de V1/V2 nem ticket médio em nenhum nível", async () => {
      executados++;
      const proibido = /\bV1\b|\bV2\b|funil|ticket/i;
      await abrir(P.admin);
      expect(txtTela()).not.toMatch(proibido);
      await tocar(`acomp-equipe-${T1}`);
      expect(txtTela()).not.toMatch(proibido);
      await tocar(`acomp-corretor-${U.ana}`);
      expect(txtTela()).not.toMatch(proibido);
      const fontes = ["Acompanhar.tsx", "AcompanharCartoes.tsx", "AcompanharDados.ts"].map((f) =>
        readFileSync(path.join(process.cwd(), "src/components/metas-2027", f), "utf8"),
      );
      for (const s of fontes) expect(s).not.toMatch(/\bV1\b|\bV2\b|ticketPonderado|funil/);
    });

    it("T27: visao-executiva.tsx (Desempenho) sem diferença — mesmo conteúdo da main", () => {
      executados++;
      // sha256 de src/routes/_authenticated/visao-executiva.tsx na origin/main 45918a0b (base desta fatia).
      const conteudo = readFileSync(
        path.join(process.cwd(), "src/routes/_authenticated/visao-executiva.tsx"),
      );
      expect(createHash("sha256").update(conteudo).digest("hex")).toBe(
        "af47978e6700b56a2d6461d1fc9e4a41c7ed808cbb30d2b8beb090f3efe47d78",
      );
    });

    // ================================================================ total conferido (1)
    it("TOTAL: rodou exatamente 28 casos (9 matriz + 18 tela + este)", () => {
      executados++;
      expect(executados).toBe(TOTAL_ESPERADO);
    });
  },
);

// =====================================================================================================
// Jornada no Chrome real a 390 px (rota viva com AppShell, vite dev do repositório, banco falso local).
// Molde: jornadaNoChrome390 de corretor-x-imobiliaria.route.test.ts. O navegador fica em 30/06/2027 (só o Date).
// =====================================================================================================
type Medida = {
  nivel: string;
  caminho: string;
  viewport: number;
  larguraUtil: number;
  rolagemHorizontal: boolean;
  dentroDoAppShell: boolean;
  cartoes: number;
  colunas: number;
  vazando: number;
  legenda: string | null;
  toques: {
    texto: string;
    altura: number;
    largura: number;
    esquerda: number;
    direita: number;
    livreParaToque: boolean;
  }[];
};

async function jornadaNoChrome390(
  pessoa: Pessoa,
): Promise<{ medidas: Medida[]; errosPagina: string[]; escritas: string[] }> {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const escritasVivas: string[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    let cru = "";
    for await (const b of req) cru += String(b);
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    if (req.method !== "GET" && ESCRITA.test(url) && !RPCS_METAS.some((n) => url.includes(n)))
      escritasVivas.push(url.split("?")[0]);
    let corpo: Record<string, unknown> | null = null;
    try {
      corpo = cru ? (JSON.parse(cru) as Record<string, unknown>) : null;
    } catch {
      corpo = null;
    }
    const r = banco(
      url,
      uidDoAuth(req.headers.authorization),
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
      corpo,
    );
    return envia(r.status, r.body);
  });
  await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", () => ok()));
  const urlBanco = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const app = `http://127.0.0.1:${livre}`;
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: urlBanco,
    SUPABASE_URL: urlBanco,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    NODE_ENV: "development",
  };
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/painel-metas`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    // Sessão com validade no "hoje" do navegador (30/06/2027).
    const agoraReal = Date.now;
    Date.now = () => JUN30.getTime();
    const sessao = JSON.stringify(sessaoDe(pessoa));
    Date.now = agoraReal;
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/metas-acompanhar-390/medir.mjs")], {
        cwd: raiz,
        env: { ...process.env, APP: app, SESSAO: sessao, AGORA: String(JUN30.getTime()) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_ACOMP ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_ACOMP ") + 13).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    return { ...json, escritas: escritasVivas };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
