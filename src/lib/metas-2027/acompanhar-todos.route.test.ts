// @vitest-environment jsdom
/**
 * Metas 2027 · Acompanhar — fatia F4 "Todos os corretores" (cartão t_6bad9a1f; SPEC t_b487d1eb §5, §8 e §10 F4).
 * Mesmo arcabouço da F3 (acompanhar-tela.route.test.ts, t_df62e2b7) — fixture fictícia + um corretor a mais (Érico,
 * Equipe Beta) para o desempate por nome e a busca sem acento.
 *
 * TOTAL = 16 = 12 tela (L1–L12) + 3 matriz (Cor negado, OI só dados B, SL redireciona) + 1 total conferido.
 * Ordem esperada (30/06/2027; % de ritmo da COMISSÃO = concluído ÷ esperado): Edu 0%, Érico 0%, Sol 0% (empate →
 * nome), Bruno 80%, Ana 100%, Dora 120%, e Caio (sem meta de comissão) no fim. A Dora tem curva mês a mês concentrada
 * no 2º semestre (1/6 da meta esperado em 30/06): pela comissão em R$ (Dora 20 mil < Bruno 40 < Ana 100) e pelo %
 * anual (20% < 40% < 50%) a ordem seria outra — só o % de ritmo dá Bruno → Ana → Dora.
 *
 * Texto herdado da F3:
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
  erico: "c0000000-0000-4000-8000-000000000007",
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
/** Respostas do plano com a comissão mês a mês: jan–jun 1.000, jul–dez 5.000 → em 30/06 esperado = 6/36 = 1/6. */
const CURVA_2O_SEMESTRE: Record<string, string> = {
  "mt.tCapt": "12",
  "mt.tVenda": "12",
  "mt.comMedia": "3000",
  "m.ticket": "200000",
  ...Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`mt.mes.com.${i + 1}`, i < 6 ? "1000" : "5000"]),
  ),
};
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
    respostas: CURVA_2O_SEMESTRE, // ritmo: esperado 1/6 em 30/06 → 20 mil ÷ 16.666,67 = 120%
  },
  {
    // F4: na entrada ANTES do Edu, mas pelo nome vem DEPOIS (empate em 0% → desempate por nome; acento na busca).
    user_id: U.erico,
    nome: "Corretor Érico (fict.)",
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
// Dora 20 mil (120% do esperado de 16.666,67 pela curva dela → 🟢). A venda de julho só volta se o período pedido passar de 30/06; a do ex-colaborador fica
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
  [U.erico]: { comissao: 0, vendas: 0, vgv: 0, captacoes: 0 },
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
  /** Ajustes a mais só para um caso (ex.: ajuste só de VGV). */
  ajustesExtra: [] as Record<string, unknown>[],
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
          body: {
            ano: 2027,
            ajustes: [...AJUSTES_A, ...estado.ajustesExtra].filter((a) =>
              e.ids.has(String(a.user_id)),
            ),
          },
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

// ---------------------------------------------------------------- ajudantes da F4
const N = {
  ana: "Corretora Ana (fict.)",
  bruno: "Corretor Bruno (fict.)",
  caio: "Corretor Caio (fict.)",
  dora: "Corretora Dora (fict.)",
  edu: "Corretor Edu (fict.)",
  erico: "Corretor Érico (fict.)",
  sol: "Corretora Sol (fict.)",
};
/** Nomes na ordem em que a pessoa vê a lista "Todos os corretores". */
const nomesTodos = () =>
  screen
    .queryAllByTestId(/^acomp-todos-item-/)
    .map((e) => so(e.querySelector(".font-semibold")?.textContent));
const item = (uid: string) => screen.getByTestId(`acomp-todos-item-${uid}`);
const campoBusca = () => screen.getByTestId("acomp-todos-busca") as HTMLInputElement;
async function buscar(termo: string) {
  fireEvent.change(campoBusca(), { target: { value: termo } });
  await esperar(30);
}
/** Entra pela rota real e toca em "Todos os corretores". */
async function abrirTodos(pessoa: Pessoa) {
  expect(await abrir(pessoa)).toBeNull();
  await tocar("acomp-ver-todos");
  expect(screen.getByTestId("acomp-ver-todos").getAttribute("aria-pressed")).toBe("true");
}

const TOTAL_ESPERADO = 16;
let executados = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    falha: null,
    andamentoCorpo: undefined,
    mexerRealizado: null,
    segurar: null,
    ajustesExtra: [],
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
  'Metas 2027 · Acompanhar (F4): "Todos os corretores" na rota real /painel-metas?v=acompanhar, supabase-js real',
  { timeout: 240_000 },
  () => {
    // ================================================================ TELA (12): L1–L12
    it("L1 ordem pela % de ritmo da comissão, do mais atrasado ao mais adiantado; empate por nome", async () => {
      executados++;
      await abrirTodos(P.admin);
      // Edu/Érico/Sol 0%, Bruno 80%, Ana 100%, Dora 120% (30/06/2027). Érico vem ANTES do Edu nos dados do banco:
      // a ordem por nome no empate é da lista, não da entrada.
      const ritmo = [N.edu, N.erico, N.sol, N.bruno, N.ana, N.dora];
      expect(nomesTodos().slice(0, 6)).toEqual(ritmo);
      // Controle: pela comissão em R$ (Dora 20 mil, Bruno 40, Ana 100) ou pelo % anual (20%, 40%, 50%) — os números
      // que o próprio item mostra — Dora viria antes de Bruno e Ana. Só o % de ritmo põe a Dora por último.
      const comissaoAno = (uid: string) =>
        Number(/Comissão\s*:\s*(\d+)%/.exec(lido(item(uid)))?.[1] ?? NaN);
      expect([comissaoAno(U.dora), comissaoAno(U.bruno), comissaoAno(U.ana)]).toEqual([20, 40, 50]);
      // O farol de cada item é o da comissão, coerente com a ordem.
      const farol = (uid: string) => so(within(item(uid)).getByTestId("item-farol").textContent);
      expect(farol(U.edu)).toContain("Atrás");
      expect(farol(U.bruno)).toContain("Atenção");
      expect(farol(U.ana)).toContain("No ritmo");
      expect(farol(U.dora)).toContain("No ritmo");
      expect(screen.getByTestId("acomp-todos-ordem").textContent).toContain(
        "do mais atrasado para o mais adiantado (pela comissão)",
      );
    });

    it("L2 sem meta de comissão vai para o fim — sem plano, com ajuste só de VGV e também antes de janeiro", async () => {
      executados++;
      await abrirTodos(P.admin);
      const nomes = nomesTodos();
      expect(nomes).toHaveLength(7);
      expect(nomes[nomes.length - 1]).toBe(N.caio);
      expect(so(within(item(U.caio)).getByTestId("item-farol").textContent)).toContain("Sem meta");
      // Caio passa a ter ajuste SÓ de VGV (tem meta, mas não de comissão): continua no fim.
      cleanup();
      estado.ajustesExtra = [{ ...ajuste(U.caio, null, "diretoria"), vgv: 500000 }];
      await abrirTodos(P.admin);
      expect(nomesTodos()[6]).toBe(N.caio);
      expect(lido(item(U.caio))).toContain("meta ajustada pela imobiliária");
      // 10/12/2026 (antes de janeiro): ninguém tem % de ritmo. Quem tem meta de comissão vem por nome e o Caio
      // (só VGV) continua no fim — pelo nome ele seria o 2º ("Corretor " vem antes de "Corretora").
      cleanup();
      fixarHoje(DEZ10);
      await abrirTodos(P.admin);
      expect(screen.getByTestId("acomp-antes-jan")).toBeTruthy();
      expect(nomesTodos()).toEqual([N.bruno, N.edu, N.erico, N.ana, N.dora, N.sol, N.caio]);
      // Sem percentuais na lista antes de janeiro.
      expect(lido(screen.getByTestId("acomp-todos"))).not.toMatch(/\d+%/);
      expect(escritas()).toEqual([]);
    });

    it("L3 busca por nome filtra a lista e mantém a ordem", async () => {
      executados++;
      await abrirTodos(P.admin);
      await buscar("Dora");
      expect(nomesTodos()).toEqual([N.dora]);
      await buscar("Corretora");
      expect(nomesTodos()).toEqual([N.sol, N.ana, N.dora]); // 0% → 100% → 120%
      await buscar("");
      expect(nomesTodos()).toHaveLength(7);
    });

    it("L4 busca ignora acento e caixa", async () => {
      executados++;
      await abrirTodos(P.admin);
      await buscar("erico");
      expect(nomesTodos()).toEqual([N.erico]);
      await buscar("ÉRICO");
      expect(nomesTodos()).toEqual([N.erico]);
      await buscar("  corretor edu ");
      expect(nomesTodos()).toEqual([N.edu]);
      await buscar("CORRETORA SOL");
      expect(nomesTodos()).toEqual([N.sol]);
    });

    it('L5 busca sem resultado: "Nenhum corretor encontrado" e "Limpar busca" volta a lista', async () => {
      executados++;
      await abrirTodos(P.admin);
      await buscar("zzz");
      expect(nomesTodos()).toEqual([]);
      expect(so(screen.getByTestId("acomp-todos-nenhum").textContent)).toContain(
        "Nenhum corretor encontrado.",
      );
      // Não confunde com equipe vazia nem com zero.
      expect(screen.queryByTestId("acomp-todos-vazio")).toBeNull();
      await tocar("acomp-todos-limpar");
      expect(campoBusca().value).toBe("");
      expect(nomesTodos()).toHaveLength(7);
    });

    it("L6 toque no item abre o corretor (4 cartões, números dele)", async () => {
      executados++;
      await abrirTodos(P.admin);
      await tocar(`acomp-todos-item-${U.dora}`);
      expect(nivel().dataset.nivel).toBe("corretor");
      expect(nivel().textContent).toBe(N.dora);
      expect(screen.getAllByTestId(/^cartao-/)).toHaveLength(4);
      expect(dentro("comissao", "concluido")).toContain("R$ 20.000");
      expect(screen.getByTestId("acomp-voltar").textContent).toContain(
        "Voltar para Todos os corretores",
      );
      expect(screen.queryByTestId("acomp-todos")).toBeNull();
    });

    it("L7 TL vê só a própria equipe na lista (Beta); a busca não acha gente de fora", async () => {
      executados++;
      await abrirTodos(P.tl);
      expect(nomesTodos()).toEqual([N.edu, N.erico, N.dora]);
      expect(txtTela()).not.toMatch(/Ana|Bruno|Caio|Sol|Equipe Alfa/);
      await buscar("ana");
      expect(nomesTodos()).toEqual([]);
      expect(screen.getByTestId("acomp-todos-nenhum")).toBeTruthy();
      expect(rpcsMetas().every((c) => c.uid === P.tl.id)).toBe(true);
    });

    it("L8 Gestor vê só a própria equipe na lista (Alfa), em ordem de ritmo", async () => {
      executados++;
      await abrirTodos(P.gestor);
      // Na equipe a ordem é a do banco (Ana, Bruno, Caio); na lista é a do ritmo: Bruno 80%, Ana 100%, Caio sem meta.
      expect(nomesTodos()).toEqual([N.bruno, N.ana, N.caio]);
      expect(txtTela()).not.toMatch(/Dora|Edu|Érico|Sol|Equipe Beta/);
      await buscar("dora");
      expect(nomesTodos()).toEqual([]);
      expect(rpcsMetas().every((c) => c.uid === P.gestor.id)).toBe(true);
    });

    it("L9 Diretoria vê todos (inclusive Sem equipe); ex-colaborador fora", async () => {
      executados++;
      await abrirTodos(P.admin);
      expect([...nomesTodos()].sort()).toEqual(Object.values(N).sort());
      expect(screen.queryByTestId(`acomp-todos-item-${U.ex}`)).toBeNull();
      expect(txtTela()).not.toMatch(/999\.000/);
    });

    it('L10 cada item mostra a equipe e "sem ajuste: usa a meta dele" / "meta ajustada pela imobiliária"', async () => {
      executados++;
      await abrirTodos(P.admin);
      const t = (uid: string) => lido(item(uid));
      expect(t(U.ana)).toContain("Equipe Alfa · meta ajustada pela imobiliária");
      expect(t(U.bruno)).toContain("Equipe Alfa · sem ajuste: usa a meta dele");
      expect(t(U.edu)).toContain("Equipe Beta · meta ajustada pela imobiliária");
      expect(t(U.dora)).toContain("Equipe Beta · sem ajuste: usa a meta dele");
      expect(t(U.sol)).toContain("Sem equipe · sem ajuste: usa a meta dele");
      expect(t(U.caio)).toContain("Equipe Alfa · sem meta");
      // A lista não mostra quem ajustou nem quando (fica em Ajustar metas).
      expect(txtTela()).not.toMatch(/Diretora Fictícia|09\/12\/2026/);
    });

    it("L11 voltar do corretor mantém a busca e a lista (Dir e Gestor)", async () => {
      executados++;
      await abrirTodos(P.admin);
      await buscar("dora");
      await tocar(`acomp-todos-item-${U.dora}`);
      expect(nivel().dataset.nivel).toBe("corretor");
      await tocar("acomp-voltar");
      expect(nivel().dataset.nivel).toBe("imobiliaria");
      expect(campoBusca().value).toBe("dora");
      expect(nomesTodos()).toEqual([N.dora]);
      // Gestor (abre direto na equipe): mesma coisa, sem cair na imobiliária.
      cleanup();
      estado.chamadas = [];
      await abrirTodos(P.gestor);
      await buscar("BRU");
      await tocar(`acomp-todos-item-${U.bruno}`);
      expect(nivel().textContent).toBe(N.bruno);
      await tocar("acomp-voltar");
      expect(nivel().textContent).toBe("Equipe Alfa");
      expect(campoBusca().value).toBe("BRU");
      expect(nomesTodos()).toEqual([N.bruno]);
      // Nada novo foi pedido ao banco ao abrir/voltar (a busca é local) e nada foi gravado.
      expect(rpcsMetas()).toHaveLength(4);
      expect(escritas()).toEqual([]);
    });

    it("L12 390 px no Chrome real (rota viva): toques reais, sem rolagem lateral, alvos ≥ 44 px, busca mantida", async () => {
      executados++;
      vi.useRealTimers();
      const r = await jornadaNoChrome390(P.admin);
      console.log(
        "medida Chrome 390px Todos os corretores (rota viva, dados fictícios):",
        JSON.stringify({
          medidas: r.medidas.map((m) => ({ ...m, nomes: m.nomes.length, toques: m.toques.length })),
        }),
      );
      expect(r.errosPagina).toEqual([]);
      expect(r.escritas).toEqual([]);
      const [inteira, filtrada, depois] = r.medidas;
      expect(r.medidas).toHaveLength(3);
      expect(inteira.nomes).toEqual([N.edu, N.erico, N.sol, N.bruno, N.ana, N.dora, N.caio]);
      expect(filtrada.busca).toBe("dora");
      expect(filtrada.nomes).toEqual([N.dora]);
      expect(r.corretor).toEqual({ nome: N.dora, voltar: "Voltar para Todos os corretores" });
      expect(depois.busca).toBe("dora");
      expect(depois.nomes).toEqual([N.dora]);
      for (const m of r.medidas) {
        expect(m.caminho).toBe(`/painel-metas?v=${ABA}`);
        expect(m.nivel).toBe("imobiliaria");
        expect(m.dentroDoAppShell).toBe(true);
        expect(m.viewport).toBe(390);
        expect(m.rolagemHorizontal).toBe(false);
        expect(m.colunas).toBe(1);
        expect(m.vazando).toBe(0);
        expect(m.fonteBusca).toBeGreaterThanOrEqual(16); // sem zoom automático do iPhone ao tocar na busca
        expect(m.toques.length).toBeGreaterThanOrEqual(4);
        for (const t of m.toques) {
          expect(t.altura, t.texto).toBeGreaterThanOrEqual(44);
          expect(t.esquerda).toBeGreaterThanOrEqual(0);
          expect(t.direita).toBeLessThanOrEqual(m.larguraUtil);
          expect(t.livreParaToque, t.texto).toBe(true);
        }
      }
      expect(inteira.larguraUtil).toBe(390); // barra sobreposta
      expect(depois.larguraUtil).toBeLessThan(390); // barra clássica
    });

    // ================================================================ MATRIZ (3)
    it("X1 Cor negado: guarda redireciona, zero RPC de metas; montada à força, o banco recusa e não há lista nem nomes", async () => {
      executados++;
      expect(await abrir(P.corretor)).toBe("/dashboard");
      expect(rpcsMetas()).toEqual([]);
      expect(screen.queryByTestId("acomp")).toBeNull();
      estado.chamadas = [];
      await abrir(P.corretor, { pularGuarda: true });
      expect(screen.getByTestId("acomp-erro")).toBeTruthy();
      expect(screen.queryByTestId("acomp-ver-todos")).toBeNull();
      expect(screen.queryByTestId("acomp-todos")).toBeNull();
      expect(txtTela()).not.toMatch(/Ana|Bruno|Dora|Edu|Érico|Sol|R\$/);
      expect(escritas()).toEqual([]);
    });

    it("X2 OI: admin da imobiliária B só vê e só acha corretores da B", async () => {
      executados++;
      await abrirTodos(P.adminOutra);
      expect(nomesTodos()).toEqual(["Corretor Xis (fict.)"]);
      expect(lido(item(U.xis))).toContain("Equipe Outra Org · sem ajuste: usa a meta dele");
      await buscar("ana");
      expect(nomesTodos()).toEqual([]);
      expect(txtTela()).not.toMatch(/Ana|Bruno|Caio|Dora|Edu|Érico|Sol|Equipe Alfa|Equipe Beta/);
      expect(rpcsMetas().every((c) => c.uid === P.adminOutra.id)).toBe(true);
    });

    it("X3 SL (sem login): a guarda real redireciona para /auth; zero RPC; nada renderizado", async () => {
      executados++;
      expect(await abrir(null)).toBe("/auth");
      expect(rpcsMetas()).toEqual([]);
      expect(screen.queryByTestId("acomp")).toBeNull();
      expect(screen.queryByTestId("acomp-todos")).toBeNull();
    });

    // ================================================================ total conferido (1)
    it("TOTAL: rodou exatamente 16 casos (12 tela + 3 matriz + este)", () => {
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
  itens: number;
  colunas: number;
  vazando: number;
  nomes: string[];
  busca: string | null;
  fonteBusca: number | null;
  toques: {
    texto: string;
    altura: number;
    largura: number;
    esquerda: number;
    direita: number;
    livreParaToque: boolean;
  }[];
};

async function jornadaNoChrome390(pessoa: Pessoa): Promise<{
  medidas: Medida[];
  corretor: { nome: string; voltar: string };
  errosPagina: string[];
  escritas: string[];
}> {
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
      const p = spawn(
        process.execPath,
        [path.join(raiz, "e2e/metas-acompanhar-todos-390/medir.mjs")],
        {
          cwd: raiz,
          env: { ...process.env, APP: app, SESSAO: sessao, AGORA: String(JUN30.getTime()) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_TODOS ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_TODOS ") + 13).split("\n")[0]);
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
