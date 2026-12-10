// @vitest-environment jsdom
/**
 * Metas 2027 — fatia F5 "menu único Metas 2027, abas e redirecionamentos" (cartão t_dee500c4; SPEC t_b487d1eb §3
 * decisão 1, §9 D1/D2/D5 e §10 F5; decisão de Denis P2 de 10/12/2026).
 * Mesmo arcabouço das F3/F4 (acompanhar-tela.route.test.ts t_df62e2b7, acompanhar-todos.route.test.ts t_6bad9a1f):
 * mesma fixture fictícia, mais o dono (super_admin), a lista de Preenchimento (carreira_plano_equipe) e o módulo
 * Meu Plano 2027 ligável/desligável.
 *
 * TOTAL = 21 = M1–M20 + M21 (total conferido; último `it` e afterAll).
 *   Menu: M1 Ges, M2 TL, M3 admin, M4 super_admin veem 1 item "Metas 2027" (e a guarda real deixa entrar); M5 Cor e
 *   M6 financeiro não veem (e a guarda real manda para /dashboard sem nenhuma RPC de metas); M7 os 3 rótulos antigos
 *   não existem mais em nenhum papel/módulo; M16 teste de menu existente atualizado.
 *   Abas: M8 Acompanhar é a aba padrão (1ª da barra); M9 Ajustar metas abre Corretor × Imobiliária; M10 Preenchimento só
 *   com módulo ligado e broker/líder; M12 /painel-metas sem v → Acompanhar; M13 ?v=corretor-x-imobiliaria continua;
 *   M14 /minha-carreira/plano?v=equipe com a barra; M15 Meu Plano sem a barra; M18 aria-current na aba atual; M19 390 px
 *   no Chrome real (rota viva, toques reais) com as 3 abas visíveis.
 *   Rotas: M11 /painel-metas-imobiliaria → /painel-metas?v=acompanhar; M17 sem login → /auth; M20 PainelMetasGestor e
 *   PainelMetasImobiliaria seguem no repositório e compilando (fora das rotas).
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
  dono: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["super_admin"] },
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
  /** Módulo Meu Plano 2027 da imobiliária (meu_plano_2027_enabled). */
  moduloPlano: true,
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
    if (rpc === "meu_plano_2027_enabled") return { status: 200, body: estado.moduloPlano };
    if (rpc === "carreira_plano_equipe") {
      // Lista do Preenchimento (espelho de carreira_plano_equipe): módulo ligado; diretoria = imobiliária, gestor/TL =
      // a equipe que lidera; os demais = 42501.
      if (!estado.moduloPlano) return erro(403, "42501", "Meu Plano 2027 não está ligado");
      const e = escopo(uid);
      if (e === "42501" || e === "B") return erro(403, "42501", "Sem acesso");
      return {
        status: 200,
        body: PESSOAS_A.filter((x) => e.ids.has(x.user_id)).map((x) => ({
          user_id: x.user_id,
          nome: x.nome,
          trilha: null,
          ativacao_inicio: null,
          respostas: x.respostas ?? null,
          assinado_corretor_em: x.assinado_em ?? null,
          assinado_broker_em: null,
          meta_oficial_em: null,
          updated_at: null,
        })),
      };
    }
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
    redirect: (destino: { to: string; search?: Record<string, string> }) => ({
      redirecionaPara: destino.to,
      buscaDestino: destino.search,
    }),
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

// sha256 de src/routes/_authenticated/visao-executiva.tsx na base desta fatia (F4 fc9ffc90 = main 7d8b2bea).
const SHA_VISAO_EXECUTIVA = "af47978e6700b56a2d6461d1fc9e4a41c7ed808cbb30d2b8beb090f3efe47d78";

// ---------------------------------------------------------------- ajudantes da F5
const ABA_CXI = "corretor-x-imobiliaria";
const JUN30 = new Date("2027-06-30T15:00:00Z"); // 30/06/2027 12:00 em SP
function fixarHoje(d: Date) {
  vi.useRealTimers();
  vi.useFakeTimers({ now: d, toFake: ["Date"], shouldAdvanceTime: true });
}
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const rpcsMetas = () =>
  estado.chamadas.filter((c) => RPCS_METAS.some((n) => c.url.startsWith(`/rest/v1/rpc/${n}`)));
const chamou = (rpc: string) =>
  estado.chamadas.some((c) => c.url.startsWith(`/rest/v1/rpc/${rpc}`));
/** Leituras que casam com o padrão de escrita (prefixo carreira_plano_) e não gravam nada. */
const LEITURAS = ["carreira_plano_equipe"];
const escritas = () =>
  estado.chamadas.filter(
    (c) =>
      c.metodo !== "GET" &&
      ESCRITA.test(c.url) &&
      ![...RPCS_METAS, ...LEITURAS].some((n) => c.url.includes(n)),
  );
const so = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const ROTULOS_ANTIGOS = [
  "Metas 2027 · Equipes",
  "Metas 2027 · Imobiliária",
  "Planos 2027 · Preenchimento",
];

type Destino = { para: string; busca?: Record<string, string> } | null;
type Opc = {
  beforeLoad?: (a: unknown) => Promise<unknown> | unknown;
  component?: ComponentType;
  validateSearch?: (r: Record<string, unknown>) => Record<string, unknown>;
  head?: () => { meta: { title: string }[] };
};
const opc = (r: unknown) => (r as { options: Opc }).options;
/** Roda uma guarda e traduz o redirect (objeto lançado pelo mock) em destino. null = deixou passar. */
async function rodar(f: () => unknown): Promise<Destino> {
  try {
    await f();
    return null;
  } catch (e) {
    const d = e as { redirecionaPara?: string; buscaDestino?: Record<string, string> };
    if (!d.redirecionaPara) throw e;
    return { para: d.redirecionaPara, busca: d.buscaDestino };
  }
}
/** Guardas REAIS: layout _authenticated e depois a da rota /painel-metas, com a busca já validada pela rota. */
async function guardaPainel(busca: Record<string, unknown>): Promise<Destino> {
  const [{ Route: Layout }, { Route: Rota }, { routerAuth }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/route-access"),
  ]);
  const search = opc(Rota).validateSearch!(busca);
  const fora = await rodar(() =>
    opc(Layout).beforeLoad!({ location: { pathname: "/painel-metas" } }),
  );
  if (fora) return fora;
  return rodar(() =>
    opc(Rota).beforeLoad!({
      context: { auth: routerAuth },
      search,
      location: { pathname: "/painel-metas", search },
    }),
  );
}
/** Entra, passa pelas guardas reais e, se deixarem, monta /painel-metas com a busca dada no AuthProvider real. */
async function abrirPainel(pessoa: Pessoa | null, busca: Record<string, unknown>) {
  await entrarComo(pessoa);
  buscaCrua = busca;
  const destino = await guardaPainel(busca);
  if (destino) return destino;
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/auth"),
  ]);
  render(createElement(AuthProvider, null, createElement(opc(Route).component!)));
  await esperarAbas();
  return null;
}
/** Espera a barra e a leitura do módulo Meu Plano (a aba Preenchimento depende dela e dos papéis). */
async function esperarAbas(com = 3) {
  for (let i = 0; i < 100; i++) {
    await esperar(50);
    const n = screen.queryAllByTestId(/^aba-/).length;
    if (n >= com && !screen.queryByTestId("acomp-carregando")) break;
  }
  await esperar(100);
}
/** Meu Plano: guardas reais do layout e do plano; monta /minha-carreira/plano com a busca dada. */
async function abrirPlano(pessoa: Pessoa | null, busca: Record<string, unknown>) {
  await entrarComo(pessoa);
  buscaCrua = busca;
  const [{ Route: Layout }, { Route: Plano }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/route"),
    import("@/routes/_authenticated/minha-carreira_.plano"),
    import("@/lib/auth"),
  ]);
  const fora =
    (await rodar(() =>
      opc(Layout).beforeLoad!({ location: { pathname: "/minha-carreira/plano" } }),
    )) ?? (await rodar(() => opc(Plano).beforeLoad!({})));
  if (fora) return fora;
  render(createElement(AuthProvider, null, createElement(opc(Plano).component!)));
  return null;
}
async function ate(cond: () => boolean, nome: string) {
  for (let i = 0; i < 120 && !cond(); i++) await esperar(50);
  expect(cond(), nome).toBe(true);
}
/** A barra como a pessoa vê: [testid, texto, link, aria-current]. */
const abas = () =>
  screen
    .queryAllByTestId(/^aba-/)
    .map((a) => [
      a.dataset.testid,
      so(a.textContent),
      a.getAttribute("href"),
      a.getAttribute("aria-current"),
    ]);
const atual = () =>
  within(screen.getByTestId("abas-metas-2027"))
    .queryAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.dataset.testid);
const BARRA_3 = [
  ["aba-acompanhar", "Acompanhar", "/painel-metas?v=acompanhar"],
  ["aba-cxi", "Ajustar metas", "/painel-metas?v=corretor-x-imobiliaria"],
  ["aba-preenchimento", "Preenchimento", "/minha-carreira/plano?v=equipe"],
];
const semCurrent = () => abas().map((a) => a.slice(0, 3));

async function menuDe(roles: string[], meuPlanoVisible = true) {
  const { montarMenuLateral } = await import("@/lib/menu-lateral");
  return montarMenuLateral({
    roles,
    platformAdmin: false,
    exclusiveVisible: true,
    roomVisible: true,
    feedbackVisible: true,
    carreiraVisible: true,
    meuPlanoVisible,
  });
}
/** Itens de metas/planos que a pessoa vê no menu: [rota, rótulo]. */
async function itensMetas(roles: string[], meuPlanoVisible = true) {
  return (await menuDe(roles, meuPlanoVisible))
    .flatMap((g) => g.items)
    .filter((i) => i.show && /metas|plano/i.test(`${i.to} ${i.label}`))
    .map((i) => [i.to, i.label, i.search ?? null]);
}
/** Caso positivo de menu + rota: 1 item "Metas 2027", a guarda real deixa entrar e a barra tem as 3 abas. */
async function positivo(p: Pessoa) {
  expect(await itensMetas(p.roles)).toEqual([["/painel-metas", "Metas 2027", null]]);
  expect(await itensMetas(p.roles, false)).toEqual([["/painel-metas", "Metas 2027", null]]);
  expect(await abrirPainel(p, {})).toBeNull();
  expect(semCurrent()).toEqual(BARRA_3);
  expect(screen.getByTestId("acomp")).toBeTruthy();
  expect(rpcsMetas().every((c) => c.uid === p.id)).toBe(true);
}
/** Caso negativo: nenhum item de metas/planos no menu; a guarda real manda para /dashboard sem RPC de metas. */
async function negativo(p: Pessoa) {
  expect(await itensMetas(p.roles)).toEqual([]);
  expect(await itensMetas(p.roles, false)).toEqual([]);
  for (const busca of [{}, { v: "acompanhar" }, { v: ABA_CXI }, { v: "preenchimento" }])
    expect(await abrirPainel(p, busca), JSON.stringify(busca)).toEqual({
      para: "/dashboard",
      busca: undefined,
    });
  expect(screen.queryByTestId("abas-metas-2027")).toBeNull();
  expect(rpcsMetas()).toEqual([]);
  expect(chamou("carreira_plano_equipe")).toBe(false);
}

const TOTAL_ESPERADO = 21;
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
    moduloPlano: true,
  });
  buscaCrua = {};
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
  'Metas 2027 (F5): menu único "Metas 2027", 3 abas e redirecionamentos — rotas reais, supabase-js real',
  { timeout: 240_000 },
  () => {
    // ================================================================ MENU POR PAPEL (6)
    it('M1 Gestor vê 1 item "Metas 2027" e entra na tela com as 3 abas', async () => {
      executados++;
      await positivo(P.gestor);
      // Gestor abre na própria equipe (Alfa), como na F3.
      expect(screen.getByTestId("acomp-nivel").dataset.nivel).toBe("equipe");
    });

    it('M2 Team Leader vê 1 item "Metas 2027" e entra na tela com as 3 abas', async () => {
      executados++;
      await positivo(P.tl);
      expect(screen.getByTestId("acomp-nivel").dataset.nivel).toBe("equipe");
    });

    it('M3 Admin vê 1 item "Metas 2027" e entra na tela com as 3 abas', async () => {
      executados++;
      await positivo(P.admin);
      expect(screen.getByTestId("acomp-nivel").dataset.nivel).toBe("imobiliaria");
    });

    it('M4 Administrador principal (super_admin) vê 1 item "Metas 2027" e entra com as 3 abas', async () => {
      executados++;
      await positivo(P.dono);
      expect(screen.getByTestId("acomp-nivel").dataset.nivel).toBe("imobiliaria");
    });

    it("M5 Corretor não vê o item; a guarda real o manda para /dashboard sem nenhuma RPC de metas", async () => {
      executados++;
      await negativo(P.corretor);
    });

    it("M6 Financeiro não vê o item; a guarda real o manda para /dashboard sem nenhuma RPC de metas", async () => {
      executados++;
      await negativo(P.financeiro);
    });

    // ================================================================ RÓTULOS ANTIGOS (1)
    it("M7 os 3 rótulos antigos não existem mais (nenhum papel, sozinho ou em dupla, módulo ligado ou não)", async () => {
      executados++;
      const papeis = [
        "corretor",
        "gestor",
        "team_leader",
        "financeiro",
        "admin",
        "super_admin",
        "staff",
        "juridico",
        "lancamento",
        "locacao",
      ];
      const combos: string[][] = [[], ...papeis.map((p) => [p])];
      for (let i = 0; i < papeis.length; i++)
        for (let j = i + 1; j < papeis.length; j++) combos.push([papeis[i], papeis[j]]);
      let vistos = 0;
      for (const roles of combos)
        for (const modulo of [true, false]) {
          const itens = (await menuDe(roles, modulo)).flatMap((g) => g.items);
          for (const r of ROTULOS_ANTIGOS)
            expect(
              itens.some((i) => i.label === r),
              `${roles.join("+")} ${r}`,
            ).toBe(false);
          expect(itens.some((i) => i.to === "/painel-metas-imobiliaria")).toBe(false);
          expect(itens.some((i) => i.to === "/minha-carreira/plano")).toBe(false);
          vistos++;
        }
      expect(vistos).toBe(combos.length * 2);
      // Nem na tela nem no título da aba do navegador.
      await abrirPainel(P.admin, {});
      const { Route } = await import("@/routes/_authenticated/painel-metas");
      expect(opc(Route).head!().meta[0].title).toBe("Metas 2027");
      const txt = so(document.body.textContent);
      for (const r of [...ROTULOS_ANTIGOS, "Visão geral", "Corretor × Imobiliária"])
        expect(txt).not.toContain(r);
    });

    // ================================================================ ABAS (4)
    it("M8 Acompanhar é a aba padrão: 1ª da barra e a tela que abre", async () => {
      executados++;
      await abrirPainel(P.admin, { v: "acompanhar" });
      expect(abas()[0]).toEqual([
        "aba-acompanhar",
        "Acompanhar",
        "/painel-metas?v=acompanhar",
        "page",
      ]);
      expect(screen.getByTestId("acomp")).toBeTruthy();
      expect(screen.queryByTestId("cxi")).toBeNull();
      expect(screen.queryByTestId("painel-metas-gestor")).toBeNull();
      expect(screen.queryByTestId("painel-metas-imobiliaria")).toBeNull();
    });

    it("M9 Ajustar metas abre a tela Corretor × Imobiliária (o link da aba leva a ela)", async () => {
      executados++;
      const { NOME_ABA } = await import("@/components/metas-2027/CorretorXImobiliariaCalc");
      expect(NOME_ABA).toBe("Ajustar metas");
      await abrirPainel(P.admin, {});
      const href = screen.getByTestId("aba-cxi").getAttribute("href")!;
      expect(href).toBe("/painel-metas?v=corretor-x-imobiliaria");
      // Segue o link da aba: a mesma rota, com a busca que ele leva.
      cleanup();
      estado.chamadas = [];
      expect(
        await abrirPainel(P.admin, Object.fromEntries(new URL(href, "http://x").searchParams)),
      ).toBeNull();
      await ate(() => !!screen.queryByTestId("cxi-titulo"), "a tela Ajustar metas");
      expect(so(screen.getByTestId("cxi-titulo").textContent)).toBe("Ajustar metas");
      expect(screen.queryByTestId("acomp")).toBeNull();
      expect(chamou("metas_quadro_ajustes_ler")).toBe(true);
      expect(escritas()).toEqual([]);
    });

    it("M10 Preenchimento só com o módulo ligado e para broker/líder; ?v=preenchimento leva à lista", async () => {
      executados++;
      // Módulo desligado: a aba some (depois de o banco responder).
      estado.moduloPlano = false;
      await abrirPainel(P.admin, {});
      await ate(() => chamou("meu_plano_2027_enabled"), "leu o módulo");
      await esperar(150);
      expect(semCurrent()).toEqual(BARRA_3.slice(0, 2));
      cleanup();
      // Módulo ligado: aparece, levando a /minha-carreira/plano?v=equipe.
      estado.moduloPlano = true;
      await abrirPainel(P.admin, {});
      expect(semCurrent()).toEqual(BARRA_3);
      cleanup();
      // Papel sem broker/líder (corretor), barra montada à força: só 2 abas, mesmo com o módulo ligado.
      await entrarComo(P.corretor);
      const [{ AbasMetas2027 }, { AuthProvider }] = await Promise.all([
        import("@/components/metas-2027/AbasMetas2027"),
        import("@/lib/auth"),
      ]);
      render(
        createElement(AuthProvider, null, createElement(AbasMetas2027, { atual: "acompanhar" })),
      );
      await ate(
        () =>
          chamou("user_roles") ||
          estado.chamadas.some((c) => c.url.startsWith("/rest/v1/user_roles")),
        "leu os papéis",
      );
      await ate(() => chamou("meu_plano_2027_enabled"), "leu o módulo");
      await esperar(150);
      expect(semCurrent()).toEqual(BARRA_3.slice(0, 2));
      cleanup();
      // ?v=preenchimento: a guarda deixa o admin passar e manda para a lista (D2: a tela não é re-hospedada).
      await entrarComo(P.admin);
      expect(await guardaPainel({ v: "preenchimento" })).toEqual({
        para: "/minha-carreira/plano",
        busca: { v: "equipe" },
      });
    });

    // ================================================================ REDIRECIONAMENTOS E LINKS ANTIGOS (4)
    it("M11 /painel-metas-imobiliaria → /painel-metas?v=acompanhar (e lá vale a guarda de papel)", async () => {
      executados++;
      const [{ Route: Layout }, { Route: Imob }] = await Promise.all([
        import("@/routes/_authenticated/route"),
        import("@/routes/_authenticated/painel-metas-imobiliaria"),
      ]);
      expect(opc(Imob).component).toBeUndefined(); // não monta mais o painel antigo
      for (const p of [P.admin, P.dono, P.gestor, P.corretor]) {
        await entrarComo(p);
        expect(
          await rodar(() =>
            opc(Layout).beforeLoad!({ location: { pathname: "/painel-metas-imobiliaria" } }),
          ),
        ).toBeNull();
        const destino = await rodar(() => opc(Imob).beforeLoad!({}));
        expect(destino, p.roles.join()).toEqual({
          para: "/painel-metas",
          busca: { v: "acompanhar" },
        });
        // Chegando lá: diretoria/gestor entram no Acompanhar; corretor é barrado.
        expect(await guardaPainel(destino!.busca!)).toEqual(
          p === P.corretor ? { para: "/dashboard", busca: undefined } : null,
        );
      }
      cleanup();
      estado.chamadas = [];
      await abrirPainel(P.admin, { v: "acompanhar" });
      expect(atual()).toEqual(["aba-acompanhar"]);
      expect(screen.getByTestId("acomp")).toBeTruthy();
      expect(screen.queryByTestId("painel-metas-imobiliaria")).toBeNull();
    });

    it("M12 /painel-metas sem v (ou com v desconhecido) → Acompanhar", async () => {
      executados++;
      const { Route } = await import("@/routes/_authenticated/painel-metas");
      const vs = opc(Route).validateSearch!;
      expect(vs({})).toEqual({});
      expect(vs({ v: "outra" })).toEqual({});
      expect(vs({ v: "acompanhar" })).toEqual({ v: "acompanhar" });
      for (const busca of [{}, { v: "outra" }]) {
        await abrirPainel(P.gestor, busca);
        expect(atual(), JSON.stringify(busca)).toEqual(["aba-acompanhar"]);
        expect(screen.getByTestId("acomp")).toBeTruthy();
        expect(screen.queryByTestId("painel-metas-gestor")).toBeNull();
        cleanup();
      }
    });

    it("M13 o link antigo ?v=corretor-x-imobiliaria continua abrindo Ajustar metas (gestor: só a equipe dele)", async () => {
      executados++;
      const { Route } = await import("@/routes/_authenticated/painel-metas");
      expect(opc(Route).validateSearch!({ v: ABA_CXI })).toEqual({ v: ABA_CXI });
      expect(await abrirPainel(P.gestor, { v: ABA_CXI })).toBeNull();
      await ate(() => screen.queryAllByTestId(/^cxi-corretor-/).length > 0, "a lista do gestor");
      expect(atual()).toEqual(["aba-cxi"]);
      expect(
        screen
          .queryAllByTestId(/^cxi-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.ana, U.bruno, U.caio].map((u) => `cxi-corretor-${u}`).sort());
    });

    it("M14 /minha-carreira/plano?v=equipe abre a lista com a mesma barra (Preenchimento atual)", async () => {
      executados++;
      for (const p of [P.admin, P.tl]) {
        estado.chamadas = [];
        expect(await abrirPlano(p, { v: "equipe" })).toBeNull();
        await ate(() => !!screen.queryByTestId("abas-metas-2027"), "a barra");
        await ate(() => chamou("carreira_plano_equipe"), "leu a lista");
        await esperar(200);
        expect(semCurrent(), p.roles.join()).toEqual(BARRA_3);
        expect(atual()).toEqual(["aba-preenchimento"]);
        expect(so(document.body.textContent)).toContain("Meu Plano 2027 — equipe");
        // A rota já sabe que o módulo está ligado: a barra não relê o módulo por conta própria.
        expect(escritas()).toEqual([]);
        cleanup();
      }
    });

    it("M15 Corretor no Meu Plano: sem barra de abas (nem com ?v=equipe); o Meu Plano dele não muda", async () => {
      executados++;
      for (const busca of [{ v: "tela", id: "p32" }, { v: "equipe" }]) {
        estado.chamadas = [];
        expect(await abrirPlano(P.corretor, busca)).toBeNull();
        await ate(
          () => /Meta oficial gravada|O book do Agent Summit/.test(document.body.textContent ?? ""),
          `Meu Plano ${JSON.stringify(busca)}`,
        );
        await esperar(200);
        expect(screen.queryByTestId("abas-metas-2027")).toBeNull();
        expect(screen.queryAllByTestId(/^aba-/)).toEqual([]);
        expect(so(document.body.textContent)).not.toMatch(/Acompanhar|Ajustar metas|Preenchimento/);
        expect(chamou("carreira_plano_equipe")).toBe(false);
        expect(
          estado.chamadas.filter((c) => /metas_quadro|metas_equipe_|metas_acompanhar/.test(c.url)),
        ).toEqual([]);
        cleanup();
      }
      // Gestor no próprio Meu Plano (sem ?v=equipe): também sem a barra.
      expect(await abrirPlano(P.gestor, {})).toBeNull();
      await ate(
        () => /O book do Agent Summit/.test(document.body.textContent ?? ""),
        "Meu Plano do gestor",
      );
      await esperar(200);
      expect(screen.queryByTestId("abas-metas-2027")).toBeNull();
    });

    // ================================================================ TESTE DE MENU EXISTENTE (1)
    it('M16 os testes de menu existentes foram atualizados (grupo Equipe com "Metas 2027"; cópia congelada coerente)', async () => {
      executados++;
      const raiz = process.cwd();
      const teste = readFileSync(path.join(raiz, "src/lib/menu-lateral.test.ts"), "utf8");
      expect(teste).toContain('"Desempenho",\n      "Metas 2027",\n      "Mural de Conquistas",');
      expect(teste).toContain("Metas 2027 (F5 t_dee500c4): um só item no grupo Equipe");
      for (const r of ROTULOS_ANTIGOS) expect(teste).not.toContain(`"${r}",`);
      // O grupo Equipe que o teste espera é o que o menu monta (todos os itens, com qualquer papel/módulo).
      const equipe = (
        await menuDe(["gestor", "team_leader", "admin", "super_admin", "staff", "financeiro"])
      )
        .find((g) => g.label === "Equipe")!
        .items.map((i) => i.label);
      expect(equipe.slice(0, 5)).toEqual([
        "Painel da Equipe",
        "Equipes",
        "Desempenho",
        "Metas 2027",
        "Mural de Conquistas",
      ]);
      // A cópia congelada usada pela equivalência tem a mesma troca (e só ela) para o resto seguir igual.
      const { montarMenuLateral: anterior } =
        await import("@/lib/__fixtures__/menu-lateral-anterior");
      const { montarMenuLateral: atualMenu } = await import("@/lib/menu-lateral");
      const ctx = {
        roles: ["admin", "gestor"],
        platformAdmin: false,
        exclusiveVisible: true,
        roomVisible: true,
        feedbackVisible: true,
        carreiraVisible: true,
        meuPlanoVisible: true,
      };
      const metasDe = (gs: { items: { to: string; label: string; show: boolean }[] }[]) =>
        gs
          .flatMap((g) => g.items)
          .filter((i) => i.show && /metas|plano/i.test(i.to))
          .map((i) => [i.to, i.label]);
      expect(metasDe(anterior(ctx))).toEqual([["/painel-metas", "Metas 2027"]]);
      expect(metasDe(atualMenu(ctx))).toEqual([["/painel-metas", "Metas 2027"]]);
    });

    // ================================================================ SEM LOGIN (1)
    it("M17 sem login: todas as entradas (menu único, link antigo e Preenchimento) vão para /auth sem nenhuma RPC", async () => {
      executados++;
      for (const busca of [{}, { v: "acompanhar" }, { v: ABA_CXI }, { v: "preenchimento" }])
        expect(await abrirPainel(null, busca), JSON.stringify(busca)).toEqual({
          para: "/auth",
          busca: undefined,
        });
      await entrarComo(null);
      const { Route: Layout } = await import("@/routes/_authenticated/route");
      expect(
        await rodar(() =>
          opc(Layout).beforeLoad!({ location: { pathname: "/painel-metas-imobiliaria" } }),
        ),
      ).toEqual({ para: "/auth", busca: undefined });
      expect(await abrirPlano(null, { v: "equipe" })).toEqual({ para: "/auth", busca: undefined });
      expect(screen.queryByTestId("abas-metas-2027")).toBeNull();
      expect(rpcsMetas()).toEqual([]);
      expect(chamou("carreira_plano_equipe")).toBe(false);
    });

    // ================================================================ aria-current (1)
    it('M18 a aba atual tem aria-current="page" (e só ela) nas 3 telas', async () => {
      executados++;
      await abrirPainel(P.admin, { v: "acompanhar" });
      expect(atual()).toEqual(["aba-acompanhar"]);
      cleanup();
      await abrirPainel(P.admin, { v: ABA_CXI });
      expect(atual()).toEqual(["aba-cxi"]);
      cleanup();
      await abrirPlano(P.admin, { v: "equipe" });
      await ate(() => !!screen.queryByTestId("abas-metas-2027"), "a barra no Preenchimento");
      expect(atual()).toEqual(["aba-preenchimento"]);
      expect(screen.getByTestId("abas-metas-2027").getAttribute("aria-label")).toBe(
        "Abas de Metas 2027",
      );
    });

    // ================================================================ 390 px NO CHROME REAL (1)
    it("M19 390 px no Chrome real (rota viva, toques reais): as 3 abas visíveis, inteiras e ≥ 44 px nas 3 telas", async () => {
      executados++;
      vi.useRealTimers();
      const r = await jornadaNoChrome390(P.gestor);
      console.log(
        "medida Chrome 390px barra Metas 2027 (rota viva, dados fictícios):",
        JSON.stringify(r.medidas),
      );
      expect(r.errosPagina).toEqual([]);
      expect(r.escritas).toEqual([]);
      expect(r.medidas.map((m) => m.caminho)).toEqual([
        "/painel-metas",
        "/painel-metas?v=corretor-x-imobiliaria",
        "/minha-carreira/plano?v=equipe",
      ]);
      expect(r.medidas.map((m) => m.atual)).toEqual([
        "Acompanhar",
        "Ajustar metas",
        "Preenchimento",
      ]);
      for (const m of r.medidas) {
        expect(m.viewport).toBe(390);
        expect(m.dentroDoAppShell).toBe(true);
        expect(m.rolagemHorizontal).toBe(false);
        expect(m.abas.map((a) => a.texto)).toEqual([
          "Acompanhar",
          "Ajustar metas",
          "Preenchimento",
        ]);
        expect(m.linhas).toBe(1); // as 3 lado a lado, numa linha só
        expect(m.barras).toBe(1); // uma barra só na tela (nenhuma sobra da tela anterior)
        expect(m.marcadas).toBe(1); // e só uma aba marcada como atual
        for (const a of m.abas) {
          expect(a.altura, a.texto).toBeGreaterThanOrEqual(44);
          expect(a.esquerda, a.texto).toBeGreaterThanOrEqual(0);
          expect(a.direita, a.texto).toBeLessThanOrEqual(m.larguraUtil);
          expect(a.cortado, a.texto).toBe(false);
          expect(a.livreParaToque, a.texto).toBe(true);
        }
      }
      expect(r.medidas[0].larguraUtil).toBe(390);
      expect(r.medidas[2].larguraUtil).toBeLessThan(390); // barra de rolagem clássica no fim
    });

    // ================================================================ CÓDIGO ANTIGO MANTIDO (1)
    it("M20 PainelMetasGestor e PainelMetasImobiliaria não foram apagados e seguem compilando (fora das rotas)", async () => {
      executados++;
      const raiz = process.cwd();
      const [g, i] = await Promise.all([
        import("@/components/metas-2027/PainelMetasGestor"),
        import("@/components/metas-2027/PainelMetasImobiliaria"),
      ]);
      expect(typeof g.PainelMetasGestor).toBe("function");
      expect(typeof i.PainelMetasImobiliaria).toBe("function");
      // Os testes de tela de cada um continuam no repositório (rodam na regressão).
      for (const f of ["painel-gestor-tela.test.ts", "painel-imobiliaria-tela.test.ts"])
        expect(readFileSync(path.join(raiz, "src/lib/metas-2027", f), "utf8")).toMatch(/render\(/);
      // Nenhuma rota os monta mais.
      for (const f of ["painel-metas.tsx", "painel-metas-imobiliaria.tsx"]) {
        const s = readFileSync(path.join(raiz, "src/routes/_authenticated", f), "utf8");
        // Nem import nem JSX (o nome pode aparecer só em comentário explicando a decisão P2).
        expect(s, f).not.toMatch(/components\/metas-2027\/PainelMetas(Gestor|Imobiliaria)"/);
        expect(s, f).not.toMatch(/<PainelMetas(Gestor|Imobiliaria)\b/);
      }
      // E o Desempenho não mudou (mesmo conteúdo da base F4).
      const ve = readFileSync(path.join(raiz, "src/routes/_authenticated/visao-executiva.tsx"));
      expect(createHash("sha256").update(ve).digest("hex")).toBe(SHA_VISAO_EXECUTIVA);
    });

    // ================================================================ total conferido (1)
    it("M21 TOTAL: rodou exatamente 21 casos (M1–M20 + este)", () => {
      executados++;
      expect(executados).toBe(TOTAL_ESPERADO);
    });
  },
);

// =====================================================================================================
// Jornada no Chrome real a 390 px (rota viva com AppShell, vite dev do repositório, banco falso local).
// Molde: jornadaNoChrome390 de acompanhar-todos.route.test.ts (F4). O navegador fica em 30/06/2027 (só o Date).
// =====================================================================================================
type Medida = {
  caminho: string;
  atual: string;
  viewport: number;
  larguraUtil: number;
  rolagemHorizontal: boolean;
  dentroDoAppShell: boolean;
  linhas: number;
  barras: number;
  marcadas: number;
  abas: {
    texto: string;
    altura: number;
    largura: number;
    esquerda: number;
    direita: number;
    cortado: boolean;
    livreParaToque: boolean;
  }[];
};

async function jornadaNoChrome390(pessoa: Pessoa): Promise<{
  medidas: Medida[];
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
    if (
      req.method !== "GET" &&
      ESCRITA.test(url) &&
      !RPCS_METAS.some((n) => url.includes(n)) &&
      !url.includes("carreira_plano_equipe")
    )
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
      const p = spawn(process.execPath, [path.join(raiz, "e2e/metas-menu-unico-390/medir.mjs")], {
        cwd: raiz,
        env: { ...process.env, APP: app, SESSAO: sessao, AGORA: String(JUN30.getTime()) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_MENU ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_MENU ") + 12).split("\n")[0]);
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
