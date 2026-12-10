// @vitest-environment jsdom
/**
 * Metas 2027 — Corretor × Imobiliária, fatia F3 (cartão t_eb423a31; SPEC t_5dadbee1 §11 "F3 — vitest rota real").
 * Edição + histórico. Molde do kit da fábrica (kit-testes/modelo-rota-real.test.ts) e da suíte da F2: a ROTA REAL
 * /painel-metas (guardas `beforeLoad` reais do layout e da rota, componente real) no AuthProvider REAL, com o
 * supabase-js REAL; só o `fetch` é falso e registra cada chamada (com o token de quem age).
 *
 * O "banco" falso aqui TEM ESTADO: metas_quadro_ajustar grava ajuste + histórico como a F1 (papel decidido pelo
 * servidor; alvo fora do escopo de quem chama = 42501 sem gravar nada; VGV/VGC recalculados pelo servidor ao mexer em
 * transações/ticket — decisão de Denis 09/12). A prova de que o banco REAL faz isso está na suíte SQL da F1
 * (supabase/tests/metas_quadro.sql: ajustar:*, gestor_fora_da_equipe_recusa, negativas_nada_gravado,
 * editar_transacoes_recalcula_vgv_vgc…). Aqui se prova a TELA: quem tem campo editável, o que ela envia, o que mostra
 * depois e o que faz quando o banco recusa ou cai.
 *
 * TOTAL = 18 = edição por papel 4 + apagar 1 + formato 1 + erro 1 + colunas 5 + histórico 2 + 390px 1
 *   + recálculo pelo servidor 1 + sem aviso 1 + payload 1. Conferido no afterAll.
 * Nota de catálogo: a SPEC §11 lista `editar_transacoes_nao_muda_vgv_vgc`; a seção final "Decisão Denis 09/12 —
 * recálculo automático (SUBSTITUI R5 e o teste editar_transacoes_nao_muda_vgv_vgc)" troca esse caso por
 * `editar_transacoes_recalcula_vgv_vgc` (a tela não faz conta: mostra o que o servidor gravou). O total não muda.
 * Dados 100% fictícios.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- pessoas fictícias (matriz §6)
const ORG_A = "0a000000-0000-4000-8000-00000000000a";
const ORG_B = "0b000000-0000-4000-8000-00000000000b";
type Pessoa = { id: string; org: string; roles: string[] };
const P = {
  admin: { id: "a0000000-0000-4000-8000-000000000001", org: ORG_A, roles: ["admin"] },
  superAdmin: { id: "a0000000-0000-4000-8000-000000000002", org: ORG_A, roles: ["super_admin"] },
  gestor: { id: "a0000000-0000-4000-8000-000000000003", org: ORG_A, roles: ["gestor"] }, // lidera t1
  tl: { id: "a0000000-0000-4000-8000-000000000004", org: ORG_A, roles: ["team_leader"] }, // lidera t2
  corretor: { id: "a0000000-0000-4000-8000-000000000005", org: ORG_A, roles: ["corretor"] }, // = Ana
  locacao: { id: "a0000000-0000-4000-8000-000000000006", org: ORG_A, roles: ["locacao"] },
  adminOutra: { id: "b0000000-0000-4000-8000-000000000001", org: ORG_B, roles: ["admin"] },
} satisfies Record<string, Pessoa>;
const porId = new Map<string, Pessoa>(Object.values(P).map((p) => [p.id, p]));
const NOMES: Record<string, string> = {
  [P.admin.id]: "Diretora Fictícia",
  [P.superAdmin.id]: "Diretor Fictício",
  [P.gestor.id]: "Gestor Alfa (fict.)",
  [P.tl.id]: "TL Beta (fict.)",
  [P.adminOutra.id]: "Admin Outra (fict.)",
};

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
  xis: "c0000000-0000-4000-8000-0000000000b1",
};
const gravada = (capt: number, vendas: number, vgv: number, vgc: number, ticket: number) => ({
  tem_plano: true,
  respostas: { "m.ticket": String(ticket) } as Record<string, unknown> | null,
  assinado_em: "2026-12-01T13:00:00Z" as string | null,
  meta_oficial: {
    meta_captacoes: capt,
    meta_vendas: vendas,
    meta_vgv: vgv,
    meta_comissao: vgc,
  } as Record<string, number> | null,
  meta_oficial_em: "2026-12-01T13:00:00Z" as string | null,
});
const PESSOAS_A = [
  {
    user_id: U.ana,
    nome: "Corretor Ana (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(24, 18, 4680000, 234000, 520000),
  },
  {
    user_id: U.bruno,
    nome: "Corretor Bruno (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    ...gravada(30, 20, 4500000, 225000, 450000),
  },
  {
    user_id: U.caio,
    nome: "Corretor Caio (fict.)",
    team_id: T1,
    papeis: ["corretor"],
    tem_plano: false,
    respostas: null,
    assinado_em: null,
    meta_oficial: null,
    meta_oficial_em: null,
  },
  {
    user_id: U.dora,
    nome: "Corretora Dora (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    tem_plano: true,
    respostas: { "m.ticket": "300000" },
    assinado_em: null,
    meta_oficial: null,
    meta_oficial_em: null,
  },
  {
    user_id: U.edu,
    nome: "Corretor Edu (fict.)",
    team_id: T2,
    papeis: ["corretor"],
    ...gravada(10, 10, 2000000, 100000, 400000),
  },
  {
    user_id: U.sol,
    nome: "Corretora Sol (fict.)",
    team_id: null,
    papeis: ["corretor"],
    ...gravada(5, 4, 600000, 30000, 300000),
  },
];
type PessoaPlano = (typeof PESSOAS_A)[number];
const EQUIPES_A = [
  { id: T1, nome: "Equipe Alfa", lider_id: P.gestor.id, lider_nome: "Gestor Alfa (fict.)" },
  { id: T2, nome: "Equipe Beta", lider_id: P.tl.id, lider_nome: "TL Beta (fict.)" },
];
const PESSOAS_B: PessoaPlano[] = [
  {
    user_id: U.xis,
    nome: "Corretor Xis (fict.)",
    team_id: TB,
    papeis: ["corretor"],
    ...gravada(7, 6, 900000, 45000, 300000),
  },
];
const EQUIPES_B: {
  id: string;
  nome: string;
  lider_id: string | null;
  lider_nome: string | null;
}[] = [{ id: TB, nome: "Equipe Outra Org", lider_id: null, lider_nome: null }];

type Linha = {
  user_id: string;
  captacoes: number | null;
  transacoes: number | null;
  ticket: number | null;
  vgv: number | null;
  vgc: number | null;
  updated_by: string;
  updated_por_papel: "diretoria" | "gestor" | "tl";
  updated_at: string;
};
const AJUSTES_INICIAIS: Linha[] = [
  {
    user_id: U.ana,
    captacoes: null,
    transacoes: 14,
    ticket: null,
    vgv: 3640000,
    vgc: 182000,
    updated_by: P.admin.id,
    updated_por_papel: "diretoria",
    updated_at: "2026-12-09T13:14:00Z",
  },
  {
    user_id: U.bruno,
    captacoes: 36,
    transacoes: null,
    ticket: null,
    vgv: null,
    vgc: null,
    updated_by: P.gestor.id,
    updated_por_papel: "gestor",
    updated_at: "2026-12-09T12:40:00Z",
  },
  {
    user_id: U.caio,
    captacoes: 12,
    transacoes: 8,
    ticket: 400000,
    vgv: 1600000,
    vgc: 80000,
    updated_by: P.admin.id,
    updated_por_papel: "diretoria",
    updated_at: "2026-12-09T13:20:00Z",
  },
  {
    user_id: U.edu,
    captacoes: null,
    transacoes: 14,
    ticket: null,
    vgv: 2800000,
    vgc: 140000,
    updated_by: P.tl.id,
    updated_por_papel: "tl",
    updated_at: "2026-12-10T02:30:00Z",
  },
];
type Hist = {
  id: number;
  org: string;
  user_id: string;
  campo: string;
  valor_antes: number | null;
  valor_depois: number | null;
  por: string;
  por_papel: string;
  origem: "manual" | "recalculado";
  em: string;
};
const HIST_INICIAL: Omit<Hist, "id" | "org">[] = [
  {
    user_id: U.ana,
    campo: "transacoes",
    valor_antes: null,
    valor_depois: 14,
    por: P.admin.id,
    por_papel: "diretoria",
    origem: "manual",
    em: "2026-12-09T13:14:00Z",
  },
  {
    user_id: U.ana,
    campo: "vgv",
    valor_antes: null,
    valor_depois: 3640000,
    por: P.admin.id,
    por_papel: "diretoria",
    origem: "recalculado",
    em: "2026-12-09T13:14:00Z",
  },
  {
    user_id: U.ana,
    campo: "vgc",
    valor_antes: null,
    valor_depois: 182000,
    por: P.admin.id,
    por_papel: "diretoria",
    origem: "recalculado",
    em: "2026-12-09T13:14:00Z",
  },
  {
    user_id: U.bruno,
    campo: "captacoes",
    valor_antes: null,
    valor_depois: 36,
    por: P.gestor.id,
    por_papel: "gestor",
    origem: "manual",
    em: "2026-12-09T12:40:00Z",
  },
  {
    user_id: U.caio,
    campo: "vgv",
    valor_antes: null,
    valor_depois: 1600000,
    por: P.admin.id,
    por_papel: "diretoria",
    origem: "manual",
    em: "2026-12-09T13:20:00Z",
  },
  {
    user_id: U.edu,
    campo: "transacoes",
    valor_antes: null,
    valor_depois: 14,
    por: P.tl.id,
    por_papel: "tl",
    origem: "manual",
    em: "2026-12-10T02:30:00Z",
  },
];

/** Escopo que o banco devolve a cada papel (espelho de metas_equipe_escopo; provado na suíte SQL da F1). */
function escopo(
  uid: string | null,
): { org: string; todas: boolean; equipes: typeof EQUIPES_B; pessoas: PessoaPlano[] } | "42501" {
  const p = uid ? porId.get(uid) : undefined;
  if (!p) return "42501";
  if (p.org === ORG_B)
    return p.roles.includes("admin")
      ? { org: ORG_B, todas: true, equipes: EQUIPES_B, pessoas: PESSOAS_B }
      : "42501";
  if (estado.foraDoEscopo.has(p.id)) return { org: ORG_A, todas: false, equipes: [], pessoas: [] };
  if (p.roles.some((r) => r === "admin" || r === "super_admin"))
    return { org: ORG_A, todas: true, equipes: EQUIPES_A, pessoas: PESSOAS_A };
  if (p.roles.includes("gestor"))
    return {
      org: ORG_A,
      todas: false,
      equipes: [EQUIPES_A[0]],
      pessoas: PESSOAS_A.filter((x) => x.team_id === T1),
    };
  if (p.roles.includes("team_leader"))
    return {
      org: ORG_A,
      todas: false,
      equipes: [EQUIPES_A[1]],
      pessoas: PESSOAS_A.filter((x) => x.team_id === T2),
    };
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
  /** Tabela metas_quadro_ajuste (org A + org B), por user_id. */
  ajustes: new Map<string, Linha & { org: string }>(),
  /** Tabela metas_quadro_historico. */
  historico: [] as Hist[],
  falhaAjustar: false,
  falhaHistorico: false,
  /** metas_quadro_ajustes_ler cai (releitura depois de gravar). */
  falhaLerAjustes: false,
  /** O servidor não recalcula (controle: prova que a tela não faz conta sozinha). */
  semRecalculo: false,
  /** Pessoas que perderam o escopo DEPOIS de a tela abrir (ex.: gestor trocado de equipe). */
  foraDoEscopo: new Set<string>(),
  /** Relógio do banco (updated_at/em). */
  agora: "2026-12-09T18:05:00Z",
};
const COLS = ["captacoes", "transacoes", "ticket", "vgv", "vgc"] as const;
type Col = (typeof COLS)[number];
const r2 = (v: number) => Math.round(v * 100) / 100;

function reiniciarBanco() {
  estado.ajustes = new Map(AJUSTES_INICIAIS.map((a) => [a.user_id, { ...a, org: ORG_A }]));
  estado.historico = HIST_INICIAL.map((h, i) => ({ ...h, id: i + 1, org: ORG_A }));
  // Outra imobiliária com dados PRÓPRIOS (distinguíveis): o isolamento não pode ser confundido com "sem dados".
  estado.ajustes.set(U.xis, {
    user_id: U.xis,
    captacoes: 77,
    transacoes: null,
    ticket: null,
    vgv: null,
    vgc: null,
    updated_by: P.adminOutra.id,
    updated_por_papel: "diretoria",
    updated_at: "2026-12-08T11:00:00Z",
    org: ORG_B,
  });
  estado.historico.push({
    id: estado.historico.length + 1,
    org: ORG_B,
    user_id: U.xis,
    campo: "captacoes",
    valor_antes: null,
    valor_depois: 77,
    por: P.adminOutra.id,
    por_papel: "diretoria",
    origem: "manual",
    em: "2026-12-08T11:00:00Z",
  });
}
const fotoBanco = () =>
  JSON.stringify({ a: [...estado.ajustes.entries()].sort(), h: estado.historico });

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

const linhaLida = (a: Linha) => ({
  user_id: a.user_id,
  captacoes: a.captacoes,
  transacoes: a.transacoes,
  ticket: a.ticket,
  vgv: a.vgv,
  vgc: a.vgc,
  updated_by: a.updated_by,
  updated_by_nome: NOMES[a.updated_by] ?? null,
  updated_por_papel: a.updated_por_papel,
  updated_at: a.updated_at,
});

/** metas_quadro_ajustar (espelho da F1, 20270328130000). Devolve {status, body}. */
function ajustar(uid: string, corpo: Record<string, unknown>) {
  const erro = (status: number, code: string, message: string) => ({
    status,
    body: { code, message, details: null, hint: null },
  });
  const e = escopo(uid);
  const alvo = corpo._corretor as string;
  // Permissão primeiro: alvo tem de estar no escopo de quem chama (diretoria = imobiliária; gestor/TL = equipe).
  if (e === "42501" || !e.pessoas.some((x) => x.user_id === alvo))
    return erro(403, "42501", "Sem acesso a este corretor");
  const pessoa = porId.get(uid)!;
  const papel = pessoa.roles.some((r) => r === "admin" || r === "super_admin")
    ? "diretoria"
    : pessoa.roles.includes("gestor")
      ? "gestor"
      : "tl";
  if (corpo._ano !== 2027) return erro(400, "22023", "Ano inválido");
  const campo = corpo._campo as Col;
  if (!COLS.includes(campo)) return erro(400, "22023", "Campo inválido");
  const valor = corpo._valor as number | null;
  if (
    valor != null &&
    (valor < 0 || ((campo === "captacoes" || campo === "transacoes") && !Number.isInteger(valor)))
  )
    return erro(400, "22023", "Valor inválido");
  if (estado.falhaAjustar) return erro(500, "XX000", "falha simulada");
  const novo = valor == null ? null : r2(valor);
  const atual = estado.ajustes.get(alvo);
  const antes = atual ? atual[campo] : null;
  const hist = (c: Col, a: number | null, d: number | null, origem: Hist["origem"]) =>
    estado.historico.push({
      id: estado.historico.length + 1,
      org: e.org,
      user_id: alvo,
      campo: c,
      valor_antes: a,
      valor_depois: d,
      por: uid,
      por_papel: papel,
      origem,
      em: estado.agora,
    });
  if (antes !== novo) {
    const linha: Linha & { org: string } = atual ?? {
      user_id: alvo,
      captacoes: null,
      transacoes: null,
      ticket: null,
      vgv: null,
      vgc: null,
      updated_by: uid,
      updated_por_papel: papel,
      updated_at: estado.agora,
      org: e.org,
    };
    linha[campo] = novo;
    Object.assign(linha, { updated_by: uid, updated_por_papel: papel, updated_at: estado.agora });
    estado.ajustes.set(alvo, linha);
    hist(campo, antes, novo, "manual");
    // Recálculo no SERVIDOR (Denis 09/12; regra do Meu Plano): VGV = (transações ÷ 2) × ticket;
    // VGC = transações × (VGC original ÷ transações original). Valor efetivo = ajuste ou original.
    if (!estado.semRecalculo && (campo === "transacoes" || campo === "ticket")) {
      const p = e.pessoas.find((x) => x.user_id === alvo)!;
      const trO = p.meta_oficial?.meta_vendas ?? null;
      const vgcO = p.meta_oficial?.meta_comissao ?? null;
      const tkO = p.meta_oficial ? Number(p.respostas?.["m.ticket"]) : null;
      const tr = linha.transacoes ?? trO;
      const tk = linha.ticket ?? tkO;
      if ((linha.transacoes != null || linha.ticket != null) && tr != null && tk != null) {
        const vgv = r2((tr / 2) * tk);
        if (vgv !== linha.vgv) {
          hist("vgv", linha.vgv, vgv, "recalculado");
          linha.vgv = vgv;
        }
      }
      if (campo === "transacoes" && linha.transacoes != null && trO && vgcO != null) {
        const vgc = r2(linha.transacoes * (vgcO / trO));
        if (vgc !== linha.vgc) {
          hist("vgc", linha.vgc, vgc, "recalculado");
          linha.vgc = vgc;
        }
      }
    }
  }
  const a = estado.ajustes.get(alvo);
  return {
    status: 200,
    body: {
      user_id: alvo,
      ano: 2027,
      campo,
      valor: novo,
      alterado: antes !== novo,
      captacoes: a?.captacoes ?? null,
      transacoes: a?.transacoes ?? null,
      ticket: a?.ticket ?? null,
      vgv: a?.vgv ?? null,
      vgc: a?.vgc ?? null,
      updated_by: a?.updated_by ?? null,
      updated_por_papel: a?.updated_por_papel ?? null,
      updated_at: a?.updated_at ?? null,
    },
  };
}

function banco(
  caminho: string,
  uid: string | null,
  objeto: boolean,
  corpo: Record<string, unknown> | null,
) {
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
    const e = escopo(uid);
    if (rpc === "metas_equipe_planos") {
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      return {
        status: 200,
        body: { todas: e.todas, modulo_plano: true, equipes: e.equipes, pessoas: e.pessoas },
      };
    }
    if (rpc === "metas_quadro_ajustes_ler") {
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      if (estado.falhaLerAjustes) return erro(500, "XX000", "falha simulada");
      const ids = new Set(e.pessoas.map((x) => x.user_id));
      return {
        status: 200,
        body: {
          ano: 2027,
          ajustes: [...estado.ajustes.values()]
            .filter((a) => a.org === e.org && ids.has(a.user_id))
            .sort((x, y) => x.user_id.localeCompare(y.user_id))
            .map(linhaLida),
        },
      };
    }
    if (rpc === "metas_quadro_ajustar") return ajustar(uid!, corpo ?? {});
    if (rpc === "metas_quadro_historico_ler") {
      if (e === "42501") return erro(403, "42501", "Sem acesso");
      const ids = new Set(e.pessoas.map((x) => x.user_id));
      const alvo = (corpo?._corretor as string | null | undefined) ?? null;
      if (alvo && !ids.has(alvo)) return erro(403, "42501", "Sem acesso a este corretor");
      if (estado.falhaHistorico) return erro(500, "XX000", "falha simulada");
      return {
        status: 200,
        body: {
          ano: 2027,
          itens: estado.historico
            .filter((h) => h.org === e.org && ids.has(h.user_id) && (!alvo || h.user_id === alvo))
            .sort((x, y) => (x.em === y.em ? y.id - x.id : y.em.localeCompare(x.em)))
            .slice(0, 200)
            .map((h) => ({
              user_id: h.user_id,
              campo: h.campo,
              valor_antes: h.valor_antes,
              valor_depois: h.valor_depois,
              por: h.por,
              por_nome: NOMES[h.por] ?? null,
              por_papel: h.por_papel,
              origem: h.origem,
              em: h.em,
            })),
        },
      };
    }
    return { status: 200, body: null };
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
const ABA = "corretor-x-imobiliaria";
const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
async function ate(cond: () => boolean, ms = 4000) {
  for (let i = 0; i < ms / 50 && !cond(); i++) await esperar(50);
}
const so = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const chamadasDe = (rpc: string) =>
  estado.chamadas.filter((c) => c.url.startsWith(`/rest/v1/rpc/${rpc}`));
const gravacoes = () => chamadasDe("metas_quadro_ajustar");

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

/** Entra, passa pelas guardas reais e monta /painel-metas na aba "Metas 2027 — Corretor × Imobiliária". */
async function abrir(pessoa: Pessoa) {
  await entrarComo(pessoa);
  buscaCrua = { v: ABA };
  expect(await guarda()).toBeNull();
  const [{ Route }, { AuthProvider }] = await Promise.all([
    import("@/routes/_authenticated/painel-metas"),
    import("@/lib/auth"),
  ]);
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(AuthProvider, null, createElement(Tela)));
  await ate(() => {
    const c = document.querySelector('[data-testid="cxi"]');
    return (
      !!c &&
      !c.querySelector('[aria-busy="true"]') &&
      !!c.querySelector('[data-testid^="cxi-corretor-"], [data-testid="cxi-erro"]')
    );
  });
  await esperar(50);
}
const cartao = (uid: string) => screen.getByTestId(`cxi-corretor-${uid}`);
const linha = (uid: string, k: string) => within(cartao(uid)).getByTestId(`cxi-${k}`);
const imob = (uid: string, k: string) => within(linha(uid, k)).getByTestId("imob");
const ultimo = (uid: string) =>
  so(within(cartao(uid)).getByTestId("cxi-ultimo-ajuste").textContent);

/** Tocar no valor → digitar → OK (no cartão do celular). Espera o campo fechar ou um erro aparecer. */
async function editar(uid: string, k: string, texto: string) {
  fireEvent.click(within(linha(uid, k)).getByTestId(`editar-${k}`));
  const campo = within(linha(uid, k)).getByTestId(`campo-${k}`) as HTMLInputElement;
  fireEvent.change(campo, { target: { value: texto } });
  fireEvent.click(within(linha(uid, k)).getByTestId("ok"));
  await ate(
    () =>
      !within(linha(uid, k)).queryByTestId(`campo-${k}`) ||
      !!within(linha(uid, k)).queryByTestId(`erro-${k}`),
  );
  await esperar(150);
}
/** Chamada DIRETA pelo supabase-js real com o login de quem age (o que um cliente adulterado faria). */
async function rpcDireto(pessoa: Pessoa | null, rpc: string, args: Record<string, unknown>) {
  await entrarComo(pessoa);
  const { supabase } = await import("@/integrations/supabase/client");
  return (
    supabase as unknown as {
      rpc: (n: string, a: unknown) => Promise<{ error: { code?: string } | null; data: unknown }>;
    }
  ).rpc(rpc, args);
}
async function abrirHistorico(uid: string) {
  fireEvent.click(within(cartao(uid)).getByTestId("historico"));
  await ate(() => {
    const d = document.querySelector('[data-testid="cxi-historico"][data-state="open"]');
    return (
      !!d &&
      !!d.querySelector(
        '[data-testid="cxi-historico-lista"], [data-testid="cxi-historico-vazio"], [data-testid="cxi-historico-erro"]',
      )
    );
  });
  return document.querySelector('[data-testid="cxi-historico"][data-state="open"]') as HTMLElement;
}

const TOTAL_ESPERADO = 18;
let executados = 0;
beforeEach(() => {
  Object.assign(estado, {
    chamadas: [],
    externas: 0,
    falhaAjustar: false,
    falhaHistorico: false,
    falhaLerAjustes: false,
    semRecalculo: false,
    foraDoEscopo: new Set<string>(),
    agora: "2026-12-09T18:05:00Z",
  });
  reiniciarBanco();
  buscaCrua = { v: ABA };
});
afterEach(() => cleanup());
afterAll(() => {
  // it.skip, .only, filtro ou caso a menos: a suíte falha.
  expect(executados).toBe(TOTAL_ESPERADO);
});

describe(
  "Metas 2027 — Corretor × Imobiliária (F3): edição + histórico na rota real /painel-metas",
  { timeout: 120_000 },
  () => {
    // ---------------------------------------------------------------- edição por papel (4)
    it("admin_edita: diretoria tem campo editável em todas as equipes e em Sem equipe; grava como Diretoria", async () => {
      executados++;
      await abrir(P.admin);
      // Todos os 6 corretores da imobiliária (Alfa, Beta e Sem equipe), 5 colunas cada, no cartão do celular.
      for (const u of [U.ana, U.bruno, U.caio, U.dora, U.edu, U.sol])
        for (const k of COLS) expect(within(linha(u, k)).getByTestId(`editar-${k}`)).toBeTruthy();
      // Edita o Edu (Equipe Beta, que não é de nenhum gestor dela) e a Sol (Sem equipe). Virada: 02:30 UTC = 23:30 SP.
      estado.agora = "2026-12-10T02:30:00Z";
      await editar(U.edu, "captacoes", "15");
      await editar(U.sol, "vgc", "40.000");
      expect(
        gravacoes().map((c) => [c.uid, c.corpo?._corretor, c.corpo?._campo, c.corpo?._valor]),
      ).toEqual([
        [P.admin.id, U.edu, "captacoes", 15],
        [P.admin.id, U.sol, "vgc", 40000],
      ]);
      // Banco: papel 'diretoria' decidido pelo servidor; 1 linha de histórico por campo.
      expect(estado.ajustes.get(U.edu)).toMatchObject({
        captacoes: 15,
        updated_por_papel: "diretoria",
        updated_by: P.admin.id,
      });
      expect(
        estado.historico
          .filter((h) => h.por === P.admin.id && h.em === estado.agora)
          .map((h) => [h.user_id, h.campo, h.valor_antes, h.valor_depois, h.por_papel]),
      ).toEqual([
        [U.edu, "captacoes", null, 15, "diretoria"],
        [U.sol, "vgc", null, 40000, "diretoria"],
      ]);
      // Tela: valor da imobiliária ajustado (●), diferença em R$ e "último ajuste" com papel e hora de São Paulo.
      expect(imob(U.edu, "captacoes").dataset.ajustado).toBe("sim");
      expect(so(imob(U.edu, "captacoes").textContent)).toBe("● Imobiliária 15");
      expect(so(linha(U.edu, "captacoes").textContent)).toMatch(/▲ \+5/);
      expect(so(imob(U.sol, "vgc").textContent)).toBe("● Imobiliária R$ 40.000");
      expect(ultimo(U.edu)).toBe("Último ajuste: Diretora Fictícia (Diretoria) · 09/12 23:30");
      expect(ultimo(U.sol)).toBe("Último ajuste: Diretora Fictícia (Diretoria) · 09/12 23:30");
      // Depois de gravar, relê os ajustes com o token dela (nome e recálculo vêm do banco).
      expect(chamadasDe("metas_quadro_ajustes_ler").length).toBeGreaterThanOrEqual(3);
      expect(
        estado.chamadas.every(
          (c) => !c.url.startsWith("/rest/v1/rpc/metas") || c.uid === P.admin.id,
        ),
      ).toBe(true);
      expect(estado.externas).toBe(0);
    });

    it("gestor_edita_so_a_propria_equipe: gestor só tem campo nos 3 da Equipe Alfa e grava como Gestor", async () => {
      executados++;
      await abrir(P.gestor);
      expect(
        screen
          .queryAllByTestId(/^cxi-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.ana, U.bruno, U.caio].map((u) => `cxi-corretor-${u}`).sort());
      // Todo campo editável da tela é de um corretor da Alfa (cartões + tabela).
      const donos = new Set(
        screen.getAllByTestId(/^editar-/).map((b) =>
          b
            .closest("[data-testid^='cxi-corretor-'], [data-testid^='cxi-tlinha-']")
            ?.getAttribute("data-testid")
            ?.replace(/^cxi-(corretor|tlinha)-/, ""),
        ),
      );
      expect([...donos].sort()).toEqual([U.ana, U.bruno, U.caio].sort());
      await editar(U.ana, "vgc", "200.000");
      expect(gravacoes().map((c) => [c.uid, c.corpo])).toEqual([
        [P.gestor.id, { _corretor: U.ana, _ano: 2027, _campo: "vgc", _valor: 200000 }],
      ]);
      expect(estado.ajustes.get(U.ana)).toMatchObject({
        vgc: 200000,
        updated_por_papel: "gestor",
        updated_by: P.gestor.id,
      });
      expect(estado.historico.at(-1)).toMatchObject({
        user_id: U.ana,
        campo: "vgc",
        valor_antes: 182000,
        valor_depois: 200000,
        por_papel: "gestor",
      });
      expect(so(imob(U.ana, "vgc").textContent)).toBe("● Imobiliária R$ 200.000");
      expect(so(linha(U.ana, "vgc").textContent)).toMatch(/▼ −R\$ 34\.000/);
      expect(ultimo(U.ana)).toBe("Último ajuste: Gestor Alfa (fict.) (Gestor) · 09/12 15:05");
    });

    it("tl_edita_so_a_propria_equipe: TL só tem campo na Equipe Beta e grava como TL", async () => {
      executados++;
      await abrir(P.tl);
      expect(
        screen
          .queryAllByTestId(/^cxi-corretor-/)
          .map((e) => e.dataset.testid)
          .sort(),
      ).toEqual([U.dora, U.edu].map((u) => `cxi-corretor-${u}`).sort());
      expect(screen.queryByTestId(`cxi-corretor-${U.ana}`)).toBeNull();
      // Dora (em preenchimento, sem original): a imobiliária pode digitar o valor dela.
      await editar(U.dora, "captacoes", "9");
      expect(gravacoes().map((c) => [c.uid, c.corpo])).toEqual([
        [P.tl.id, { _corretor: U.dora, _ano: 2027, _campo: "captacoes", _valor: 9 }],
      ]);
      expect(estado.ajustes.get(U.dora)).toMatchObject({
        captacoes: 9,
        updated_por_papel: "tl",
        updated_by: P.tl.id,
      });
      expect(so(imob(U.dora, "captacoes").textContent)).toBe("● Imobiliária 9");
      expect(ultimo(U.dora)).toBe("Último ajuste: TL Beta (fict.) (TL) · 09/12 15:05");
    });

    it("gestor_sem_campo_editavel_em_outra_equipe: sem campo da Beta; chamada direta e perda de escopo = 42501 e nada gravado", async () => {
      executados++;
      await abrir(P.gestor);
      // 1) Na tela: nenhum cartão, linha ou campo da Equipe Beta / Sem equipe.
      for (const u of [U.dora, U.edu, U.sol]) {
        expect(screen.queryByTestId(`cxi-corretor-${u}`)).toBeNull();
        expect(screen.queryByTestId(`cxi-tlinha-${u}`)).toBeNull();
      }
      expect(screen.getByTestId("cxi").textContent).not.toMatch(/Edu|Dora|Sol/);
      cleanup();
      // 2) Chamada DIRETA (cliente adulterado) do gestor no Edu (Beta): 42501 e banco idêntico.
      const antes = fotoBanco();
      const r = await rpcDireto(P.gestor, "metas_quadro_ajustar", {
        _corretor: U.edu,
        _ano: 2027,
        _campo: "vgv",
        _valor: 1,
      });
      expect(r.error?.code).toBe("42501");
      expect(fotoBanco()).toBe(antes);
      // Matriz §6 (ajustar): TL na Alfa, corretor (o próprio dono), locação, admin de outra imobiliária e sem login.
      for (const [quem, alvo] of [
        [P.tl, U.ana],
        [P.corretor, U.ana],
        [P.locacao, U.ana],
        [P.adminOutra, U.ana],
        [null, U.ana],
      ] as [Pessoa | null, string][]) {
        const x = await rpcDireto(quem, "metas_quadro_ajustar", {
          _corretor: alvo,
          _ano: 2027,
          _campo: "vgc",
          _valor: 1,
        });
        expect(x.error?.code, quem?.roles.join() ?? "sem login").toBe("42501");
        expect(fotoBanco(), quem?.roles.join() ?? "sem login").toBe(antes);
      }
      // 3) Pela TELA: o gestor perde a equipe depois de abrir; o banco recusa (42501), a tela diz e mantém o digitado.
      await abrir(P.gestor);
      estado.foraDoEscopo.add(P.gestor.id);
      estado.chamadas = [];
      await editar(U.ana, "vgc", "1.000");
      expect(gravacoes().map((c) => c.uid)).toEqual([P.gestor.id]);
      expect(so(within(linha(U.ana, "vgc")).getByTestId("erro-vgc").textContent)).toBe(
        "Você não pode ajustar este corretor. Nada foi gravado.",
      );
      expect((within(linha(U.ana, "vgc")).getByTestId("campo-vgc") as HTMLInputElement).value).toBe(
        "1.000",
      );
      expect(fotoBanco()).toBe(antes);
      // Cancelar: o valor mostrado continua o do banco (R$ 182.000), nada de 1.000.
      fireEvent.click(within(linha(U.ana, "vgc")).getByTestId("cancelar"));
      expect(so(imob(U.ana, "vgc").textContent)).toBe("● Imobiliária R$ 182.000");
    });

    // ---------------------------------------------------------------- apagar (1)
    it("apagar_volta_ao_original: 'Voltar ao original' e campo vazio enviam _valor null; a tela volta a herdar o original", async () => {
      executados++;
      await abrir(P.admin);
      // Ana: transações 14 (ajustado) → Voltar ao original.
      fireEvent.click(within(linha(U.ana, "transacoes")).getByTestId("editar-transacoes"));
      expect(
        (within(linha(U.ana, "transacoes")).getByTestId("campo-transacoes") as HTMLInputElement)
          .value,
      ).toBe("14");
      fireEvent.click(within(linha(U.ana, "transacoes")).getByTestId("voltar-original"));
      await ate(() => !within(linha(U.ana, "transacoes")).queryByTestId("campo-transacoes"));
      await esperar(150);
      // Bruno: captações 36 → apaga o campo e OK.
      await editar(U.bruno, "captacoes", "");
      expect(gravacoes().map((c) => c.corpo)).toEqual([
        { _corretor: U.ana, _ano: 2027, _campo: "transacoes", _valor: null },
        { _corretor: U.bruno, _ano: 2027, _campo: "captacoes", _valor: null },
      ]);
      expect(estado.ajustes.get(U.ana)?.transacoes).toBeNull();
      expect(estado.ajustes.get(U.bruno)?.captacoes).toBeNull();
      expect(
        estado.historico
          .filter((h) => h.valor_depois === null && h.origem === "manual")
          .map((h) => [h.user_id, h.campo, h.valor_antes]),
      ).toEqual([
        [U.ana, "transacoes", 14],
        [U.bruno, "captacoes", 36],
      ]);
      // Herda o original: "sem ajuste", sem ●, sem diferença.
      expect(imob(U.ana, "transacoes").dataset.ajustado).toBe("nao");
      expect(so(linha(U.ana, "transacoes").textContent)).toBe(
        "Transaçõesorig. 18Imobiliária 18(sem ajuste)",
      );
      expect(imob(U.bruno, "captacoes").dataset.ajustado).toBe("nao");
      expect(so(linha(U.bruno, "captacoes").textContent)).toBe(
        "Captaçõesorig. 30Imobiliária 30(sem ajuste)",
      );
      // Campo que já herda não oferece "Voltar ao original" (nada a apagar).
      fireEvent.click(within(linha(U.bruno, "captacoes")).getByTestId("editar-captacoes"));
      expect(within(linha(U.bruno, "captacoes")).queryByTestId("voltar-original")).toBeNull();
      expect(
        (within(linha(U.bruno, "captacoes")).getByTestId("campo-captacoes") as HTMLInputElement)
          .placeholder,
      ).toBe("30");
    });

    // ---------------------------------------------------------------- formato (1)
    it("numero_formato_br: aceita 3.640.000,50 e 1.234; recusa 12,5 em transações, letras e negativo sem chamar o banco", async () => {
      executados++;
      await abrir(P.admin);
      // O campo abre com o valor atual no jeito brasileiro.
      fireEvent.click(within(linha(U.ana, "vgv")).getByTestId("editar-vgv"));
      const c = within(linha(U.ana, "vgv")).getByTestId("campo-vgv") as HTMLInputElement;
      expect(c.value).toBe("3.640.000");
      expect(c.getAttribute("inputmode")).toBe("decimal");
      fireEvent.click(within(linha(U.ana, "vgv")).getByTestId("cancelar"));
      await editar(U.ana, "vgv", "3.700.000,50");
      await editar(U.bruno, "transacoes", "1.234");
      await editar(U.bruno, "ticket", "R$ 455.000");
      expect(gravacoes().map((x) => [x.corpo?._campo, x.corpo?._valor])).toEqual([
        ["vgv", 3700000.5],
        ["transacoes", 1234],
        ["ticket", 455000],
      ]);
      expect(within(linha(U.bruno, "transacoes")).queryByTestId("campo-transacoes")).toBeNull();
      fireEvent.click(within(linha(U.bruno, "captacoes")).getByTestId("editar-captacoes"));
      expect(
        within(linha(U.bruno, "captacoes"))
          .getByTestId("campo-captacoes")
          .getAttribute("inputmode"),
      ).toBe("numeric");
      fireEvent.click(within(linha(U.bruno, "captacoes")).getByTestId("cancelar"));
      // Recusados na tela, com motivo claro e sem chamar o banco.
      const n = gravacoes().length;
      for (const [k, t, motivo] of [
        ["transacoes", "12,5", "Use um número inteiro (sem vírgula)."],
        ["vgc", "abc", "Digite só números, como 450.000 ou 450.000,50."],
        ["vgc", "-10", "O valor não pode ser negativo."],
        ["captacoes", "2.000.000", "Valor acima do limite."],
      ] as const) {
        await editar(U.ana, k, t);
        expect(so(within(linha(U.ana, k)).getByTestId(`erro-${k}`).textContent), t).toBe(motivo);
        expect(
          (within(linha(U.ana, k)).getByTestId(`campo-${k}`) as HTMLInputElement).value,
          t,
        ).toBe(t);
        fireEvent.click(within(linha(U.ana, k)).getByTestId("cancelar"));
      }
      expect(gravacoes().length).toBe(n);
      // Só o símbolo "R$" (sem número) num campo JÁ ajustado NÃO é apagar: erro, texto mantido, nada enviado/gravado.
      const fotoAntesSimbolo = fotoBanco();
      for (const t of ["R$", " r$  "]) {
        await editar(U.ana, "vgc", t);
        expect(so(within(linha(U.ana, "vgc")).getByTestId("erro-vgc").textContent), t).toBe(
          "Digite o valor, ou apague tudo para voltar ao original.",
        );
        expect(
          (within(linha(U.ana, "vgc")).getByTestId("campo-vgc") as HTMLInputElement).value,
        ).toBe(t);
        fireEvent.click(within(linha(U.ana, "vgc")).getByTestId("cancelar"));
      }
      expect(gravacoes().length).toBe(n);
      expect(fotoBanco()).toBe(fotoAntesSimbolo);
      expect(so(imob(U.ana, "vgc").textContent)).toBe("● Imobiliária R$ 182.000");
      // Com número, "R$ 100,02" continua aceito (centavos preservados no envio).
      await editar(U.ana, "vgc", "R$ 100,02");
      expect(gravacoes().at(-1)?.corpo?._valor).toBe(100.02);
      expect(estado.ajustes.get(U.ana)?.vgc).toBe(100.02);
      // Mostrado em R$ sem centavos, como o resto da tela.
      expect(so(imob(U.ana, "vgv").textContent)).toMatch(/^● Imobiliária R\$ 3\.700\.00[01]$/);
    });

    // ---------------------------------------------------------------- erro (1)
    it("erro_ao_salvar_mantem_valor: queda do banco mantém o digitado, avisa, nada gravado; OK de novo salva", async () => {
      executados++;
      await abrir(P.admin);
      const antes = fotoBanco();
      estado.falhaAjustar = true;
      await editar(U.bruno, "vgv", "5.000.000");
      const l = () => linha(U.bruno, "vgv");
      expect((within(l()).getByTestId("campo-vgv") as HTMLInputElement).value).toBe("5.000.000");
      expect(within(l()).getByTestId("erro-vgv").getAttribute("role")).toBe("alert");
      expect(so(within(l()).getByTestId("erro-vgv").textContent)).toBe(
        "Não consegui salvar agora. O valor digitado continua aqui; toque em OK para tentar de novo.",
      );
      expect(fotoBanco()).toBe(antes);
      // Não fingiu salvar: o valor mostrado não mudou (e a linha continua sem o valor novo).
      expect(screen.getByTestId("cxi").textContent).not.toMatch(/5\.000\.000/);
      // Banco de volta: um toque em OK grava o MESMO valor digitado.
      estado.falhaAjustar = false;
      fireEvent.click(within(l()).getByTestId("ok"));
      await ate(() => !within(l()).queryByTestId("campo-vgv"));
      await esperar(150);
      expect(gravacoes().map((c) => c.corpo?._valor)).toEqual([5000000, 5000000]);
      expect(estado.ajustes.get(U.bruno)?.vgv).toBe(5000000);
      expect(so(imob(U.bruno, "vgv").textContent)).toBe("● Imobiliária R$ 5.000.000");
      // Gravou, mas a releitura falhou: o valor gravado (devolvido pelo banco) fica, nada vira zero; aviso + retry.
      estado.falhaLerAjustes = true;
      await editar(U.bruno, "captacoes", "40");
      expect(estado.ajustes.get(U.bruno)?.captacoes).toBe(40);
      expect(so(imob(U.bruno, "captacoes").textContent)).toBe("● Imobiliária 40");
      expect(so(screen.getByTestId("cxi-aviso-reler").textContent)).toMatch(
        /^Salvo, mas não consegui atualizar a lista agora\./,
      );
      expect(so(imob(U.ana, "vgc").textContent)).toBe("● Imobiliária R$ 182.000"); // o resto da tela continua
      estado.falhaLerAjustes = false;
      fireEvent.click(
        within(screen.getByTestId("cxi-aviso-reler")).getByRole("button", {
          name: /Tentar de novo/,
        }),
      );
      await ate(() => !screen.queryByTestId("cxi-aviso-reler"));
      expect(screen.queryByTestId("cxi-aviso-reler")).toBeNull();
      expect(ultimo(U.bruno)).toBe("Último ajuste: Diretora Fictícia (Diretoria) · 09/12 15:05");

      // Autoria (R8/R11): OUTRA pessoa (Diretor) grava no Bruno depois que a tela abriu; a Diretora digita o MESMO
      // valor (banco responde alterado:false, updated_by = Diretor) e a releitura cai. Nada é gravado de novo e a
      // tela NÃO atribui o ajuste a ela ("Você"/"Diretora"); depois do retry, mostra o autor verdadeiro.
      estado.agora = "2026-12-09T19:00:00Z";
      expect(
        ajustar(P.superAdmin.id, { _corretor: U.bruno, _ano: 2027, _campo: "vgc", _valor: 230000 })
          .status,
      ).toBe(200);
      estado.agora = "2026-12-09T20:00:00Z";
      const fotoOutro = fotoBanco();
      const nHist = estado.historico.length;
      estado.falhaLerAjustes = true;
      estado.chamadas = [];
      await editar(U.bruno, "vgc", "230.000");
      expect(gravacoes().map((c) => [c.uid, c.corpo?._valor])).toEqual([[P.admin.id, 230000]]);
      expect(fotoBanco()).toBe(fotoOutro); // alterado:false: nenhuma gravação nem histórico novo
      expect(estado.historico.length).toBe(nHist);
      expect(estado.ajustes.get(U.bruno)).toMatchObject({
        vgc: 230000,
        updated_by: P.superAdmin.id,
      });
      expect(so(imob(U.bruno, "vgc").textContent)).toBe("● Imobiliária R$ 230.000");
      expect(ultimo(U.bruno)).toBe(
        "Último ajuste: Alguém da imobiliária (Diretoria) · 09/12 16:00",
      );
      expect(ultimo(U.bruno)).not.toMatch(/Você|Diretora/);
      expect(screen.getByTestId("cxi-aviso-reler")).toBeTruthy();
      estado.falhaLerAjustes = false;
      fireEvent.click(
        within(screen.getByTestId("cxi-aviso-reler")).getByRole("button", {
          name: /Tentar de novo/,
        }),
      );
      await ate(() => !screen.queryByTestId("cxi-aviso-reler"));
      expect(ultimo(U.bruno)).toBe("Último ajuste: Diretor Fictício (Diretoria) · 09/12 16:00");
      expect(fotoBanco()).toBe(fotoOutro);
      // Autoria CONHECIDA é preservada: mesmo valor de novo, releitura caindo, autor igual ao já lido → nome mantido.
      estado.falhaLerAjustes = true;
      await editar(U.bruno, "vgc", "230.000");
      expect(fotoBanco()).toBe(fotoOutro);
      expect(ultimo(U.bruno)).toBe("Último ajuste: Diretor Fictício (Diretoria) · 09/12 16:00");
    });

    // ---------------------------------------------------------------- colunas (5)
    for (const k of COLS) {
      it(`col_${k}: o campo ${k} chama metas_quadro_ajustar com _campo='${k}' e mostra o valor gravado`, async () => {
        executados++;
        estado.semRecalculo = true; // isola a coluna (o recálculo tem caso próprio)
        await abrir(P.admin);
        const valor = {
          captacoes: "41",
          transacoes: "22",
          ticket: "470.000",
          vgv: "5.100.000",
          vgc: "260.000",
        }[k];
        const esperado = {
          captacoes: 41,
          transacoes: 22,
          ticket: 470000,
          vgv: 5100000,
          vgc: 260000,
        }[k];
        await editar(U.bruno, k, valor);
        expect(gravacoes().map((c) => c.corpo)).toEqual([
          { _corretor: U.bruno, _ano: 2027, _campo: k, _valor: esperado },
        ]);
        expect(estado.ajustes.get(U.bruno)?.[k]).toBe(esperado);
        expect(imob(U.bruno, k).dataset.ajustado).toBe("sim");
        expect(so(imob(U.bruno, k).textContent)).toBe(
          `● Imobiliária ${k === "captacoes" || k === "transacoes" ? valor : `R$ ${valor}`}`,
        );
        // Só esta coluna mudou no banco (as outras do Bruno seguem como estavam).
        for (const o of COLS.filter((x) => x !== k))
          expect(estado.ajustes.get(U.bruno)?.[o], o).toBe(AJUSTES_INICIAIS[1][o]);
      });
    }

    // ---------------------------------------------------------------- histórico (2)
    it("historico_admin_todos: diretoria abre o histórico de qualquer corretor (quem, papel, quando em SP, antes → depois)", async () => {
      executados++;
      await abrir(P.admin);
      // Edu (Beta), ajustado pelo TL às 02:30 UTC = 09/12 23:30 em São Paulo.
      let d = await abrirHistorico(U.edu);
      expect(so(within(d).getByRole("heading").textContent)).toBe(
        "Histórico · Corretor Edu (fict.)",
      );
      expect(
        within(d)
          .getAllByTestId("cxi-historico-item")
          .map((i) => so(i.textContent)),
      ).toEqual(["Transações: original → 14TL Beta (fict.) (TL) · 09/12 23:30"]);
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      // Ana: a diretoria mudou transações e o servidor recalculou VGV/VGC (marcado "recalculado").
      d = await abrirHistorico(U.ana);
      expect(
        within(d)
          .getAllByTestId("h-mudanca")
          .map((i) => so(i.textContent)),
      ).toEqual([
        "VGC: original → R$ 182.000 (recalculado)",
        "VGV: original → R$ 3.640.000 (recalculado)",
        "Transações: original → 14",
      ]);
      expect(
        within(d)
          .getAllByTestId("h-quem")
          .map((i) => so(i.textContent)),
      ).toEqual(Array(3).fill("Diretora Fictícia (Diretoria) · 09/12 10:14"));
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      // Sol (Sem equipe, sem ajuste): histórico vazio diz que vale o original.
      d = await abrirHistorico(U.sol);
      expect(within(d).getByTestId("cxi-historico-vazio").textContent).toBe(
        "Nenhum ajuste ainda. Vale o original do Meu Plano.",
      );
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      // Depois de ajustar, o histórico mostra o antes → depois novo no topo.
      estado.agora = "2026-12-10T12:00:00Z"; // depois do ajuste do TL (10/12 02:30 UTC)
      await editar(U.edu, "captacoes", "12");
      d = await abrirHistorico(U.edu);
      expect(
        within(d)
          .getAllByTestId("cxi-historico-item")
          .map((i) => so(i.textContent)),
      ).toEqual([
        "Captações: original → 12Diretora Fictícia (Diretoria) · 10/12 09:00",
        "Transações: original → 14TL Beta (fict.) (TL) · 09/12 23:30",
      ]);
      // Cada leitura pede só aquele corretor, com o token dela.
      expect(chamadasDe("metas_quadro_historico_ler").map((c) => [c.uid, c.corpo])).toEqual([
        [P.admin.id, { _ano: 2027, _corretor: U.edu }],
        [P.admin.id, { _ano: 2027, _corretor: U.ana }],
        [P.admin.id, { _ano: 2027, _corretor: U.sol }],
        [P.admin.id, { _ano: 2027, _corretor: U.edu }],
      ]);
      // Centavos (R8): uma alteração SÓ de centavos aparece com os dois valores reais, distintos.
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      await editar(U.sol, "vgc", "100,01");
      await editar(U.sol, "vgc", "100,02");
      await editar(U.sol, "captacoes", "6"); // quantidade continua sem casas decimais
      expect(
        estado.historico
          .filter((h) => h.user_id === U.sol)
          .map((h) => [h.campo, h.valor_antes, h.valor_depois]),
      ).toEqual([
        ["vgc", null, 100.01],
        ["vgc", 100.01, 100.02],
        ["captacoes", null, 6],
      ]);
      d = await abrirHistorico(U.sol);
      expect(
        within(d)
          .getAllByTestId("h-mudanca")
          .map((i) => so(i.textContent)),
      ).toEqual([
        "Captações: original → 6",
        "VGC: R$ 100,01 → R$ 100,02",
        "VGC: original → R$ 100,01",
      ]);
      // Falha ao ler o histórico: erro + Tentar de novo (nunca "nenhum ajuste").
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      estado.falhaHistorico = true;
      d = await abrirHistorico(U.bruno);
      expect(within(d).getByTestId("cxi-historico-erro").textContent).toContain(
        "Não consegui carregar o histórico agora.",
      );
      expect(within(d).queryByTestId("cxi-historico-vazio")).toBeNull();
      estado.falhaHistorico = false;
      fireEvent.click(within(d).getByRole("button", { name: /Tentar de novo/ }));
      await ate(() => !!d.querySelector('[data-testid="cxi-historico-lista"]'));
      expect(so(within(d).getAllByTestId("h-mudanca")[0].textContent)).toBe(
        "Captações: original → 36",
      );
    });

    it("historico_gestor_so_equipe: gestor vê o histórico só da Alfa; Beta = 42501 sem itens; a tela mostra a recusa", async () => {
      executados++;
      await abrir(P.gestor);
      // Botão Histórico só nos corretores da Alfa.
      const donos = new Set(
        screen.getAllByTestId("historico").map((b) =>
          b
            .closest("[data-testid^='cxi-corretor-'], [data-testid^='cxi-tlinha-']")
            ?.getAttribute("data-testid")
            ?.replace(/^cxi-(corretor|tlinha)-/, ""),
        ),
      );
      expect([...donos].sort()).toEqual([U.ana, U.bruno, U.caio].sort());
      const d = await abrirHistorico(U.bruno);
      expect(
        within(d)
          .getAllByTestId("cxi-historico-item")
          .map((i) => so(i.textContent)),
      ).toEqual(["Captações: original → 36Gestor Alfa (fict.) (Gestor) · 09/12 09:40"]);
      fireEvent.keyDown(d, { key: "Escape" });
      await ate(() => !document.querySelector('[data-testid="cxi-historico"][data-state="open"]'));
      // Pela tela: perdeu a equipe depois de abrir → o banco recusa e a tela diz, sem nenhum item.
      estado.foraDoEscopo.add(P.gestor.id);
      const d2 = await abrirHistorico(U.ana);
      expect(within(d2).getByTestId("cxi-historico-erro").textContent).toContain(
        "Você não pode ver o histórico deste corretor.",
      );
      expect(within(d2).queryAllByTestId("cxi-historico-item")).toHaveLength(0);
      estado.foraDoEscopo.delete(P.gestor.id);
      cleanup();
      // Direto: gestor pede o Edu (Beta) = 42501; sem corretor = só itens da Alfa.
      const r = await rpcDireto(P.gestor, "metas_quadro_historico_ler", {
        _ano: 2027,
        _corretor: U.edu,
      });
      expect(r.error?.code).toBe("42501");
      const todos = await rpcDireto(P.gestor, "metas_quadro_historico_ler", { _ano: 2027 });
      const ids = new Set(
        (todos.data as { itens: { user_id: string }[] }).itens.map((i) => i.user_id),
      );
      expect([...ids].sort()).toEqual([U.ana, U.bruno, U.caio].sort());
      // Corretor, locação, outra imobiliária (0 da org A) e sem login.
      for (const quem of [P.corretor, P.locacao, null]) {
        const x = await rpcDireto(quem, "metas_quadro_historico_ler", {
          _ano: 2027,
          _corretor: U.ana,
        });
        expect(x.error?.code, quem?.roles.join() ?? "sem login").toBe("42501");
      }
      // Admin da OUTRA imobiliária: vê o PRÓPRIO histórico (Xis, 77) e nada da org A; pedir a Ana = 42501.
      const outra = await rpcDireto(P.adminOutra, "metas_quadro_historico_ler", { _ano: 2027 });
      expect(outra.error).toBeNull();
      expect(
        (outra.data as { itens: { user_id: string; valor_depois: number }[] }).itens.map((i) => [
          i.user_id,
          i.valor_depois,
        ]),
      ).toEqual([[U.xis, 77]]);
      const outraNaA = await rpcDireto(P.adminOutra, "metas_quadro_historico_ler", {
        _ano: 2027,
        _corretor: U.ana,
      });
      expect(outraNaA.error?.code).toBe("42501");
      expect(outraNaA.data).toBeNull();
      // E a diretoria da org A não enxerga o Xis (da outra imobiliária).
      const aNaOutra = await rpcDireto(P.admin, "metas_quadro_historico_ler", {
        _ano: 2027,
        _corretor: U.xis,
      });
      expect(aNaOutra.error?.code).toBe("42501");
      const aTodos = await rpcDireto(P.admin, "metas_quadro_historico_ler", { _ano: 2027 });
      expect(
        (aTodos.data as { itens: { user_id: string }[] }).itens.some((i) => i.user_id === U.xis),
      ).toBe(false);

      // TL: pela TELA vê o histórico da própria equipe (Edu, Beta); fora dela (Ana, Alfa) = 42501.
      await abrir(P.tl);
      const botoesTl = new Set(
        screen.getAllByTestId("historico").map((b) =>
          b
            .closest("[data-testid^='cxi-corretor-'], [data-testid^='cxi-tlinha-']")
            ?.getAttribute("data-testid")
            ?.replace(/^cxi-(corretor|tlinha)-/, ""),
        ),
      );
      expect([...botoesTl].sort()).toEqual([U.dora, U.edu].sort());
      const dTl = await abrirHistorico(U.edu);
      expect(
        within(dTl)
          .getAllByTestId("cxi-historico-item")
          .map((i) => so(i.textContent)),
      ).toEqual(["Transações: original → 14TL Beta (fict.) (TL) · 09/12 23:30"]);
      cleanup();
      const tlFora = await rpcDireto(P.tl, "metas_quadro_historico_ler", {
        _ano: 2027,
        _corretor: U.ana,
      });
      expect(tlFora.error?.code).toBe("42501");
      const tlTodos = await rpcDireto(P.tl, "metas_quadro_historico_ler", { _ano: 2027 });
      expect(
        [
          ...new Set(
            (tlTodos.data as { itens: { user_id: string }[] }).itens.map((i) => i.user_id),
          ),
        ].sort(),
      ).toEqual([U.edu]); // Dora (Beta) não tem histórico; nada da Alfa nem da outra org
    });

    // ---------------------------------------------------------------- 390 px no Chrome real (1)
    it("jornada_390px_editar_e_salvar: Chrome real a 390 px, gestor toca na aba → no valor → digita → OK; alvos ≥ 44 px, sem rolagem lateral", async () => {
      executados++;
      const r = await jornadaEditarNoChrome390(P.gestor, U.ana, "vgc", "200.000");
      console.log("medida Chrome 390px editar (rota viva, dados fictícios):", JSON.stringify(r));
      expect(r.errosPagina).toEqual([]);
      expect(r.toques).toEqual(["aba", "valor", "ok"]); // poucos toques: aba, valor, OK
      expect(r.editarAltura).toBeGreaterThanOrEqual(44);
      expect(r.editando.focado).toBe(true); // teclado já abre no campo
      expect(r.editando.inputMode).toBe("decimal");
      expect(r.editando.valorInicial).toBe("182.000");
      expect(r.editando.campo.altura).toBeGreaterThanOrEqual(44);
      expect(r.editando.campo.esquerda).toBeGreaterThanOrEqual(0);
      expect(r.editando.campo.direita).toBeLessThanOrEqual(r.editando.larguraUtil);
      expect(r.editando.botoes.map((b: { texto: string }) => b.texto)).toEqual([
        "OK",
        "Voltar ao original",
        "Cancelar",
      ]);
      for (const b of r.editando.botoes) {
        expect(b.altura, b.texto).toBeGreaterThanOrEqual(44);
        expect(b.esquerda).toBeGreaterThanOrEqual(0);
        expect(b.direita).toBeLessThanOrEqual(r.editando.larguraUtil);
      }
      expect(r.editando.rolagemHorizontal).toBe(false);
      expect(r.digitado).toBe("200.000");
      expect(r.depois.imob).toBe("● Imobiliária R$ 200.000");
      expect(r.depois.ultimoAjuste).toMatch(
        /^Último ajuste: Gestor Alfa \(fict\.\) \(Gestor\) · \d\d\/\d\d \d\d:\d\d$/,
      );
      expect(r.depois.rolagemHorizontal).toBe(false);
      expect(r.depois.erros).toBe(0);
      // Gravou no "banco" com o token do gestor, só os 4 campos.
      expect(r.gravacoes).toEqual([
        {
          uid: P.gestor.id,
          corpo: { _corretor: U.ana, _ano: 2027, _campo: "vgc", _valor: 200000 },
        },
      ]);
      expect(estado.ajustes.get(U.ana)).toMatchObject({ vgc: 200000, updated_por_papel: "gestor" });
    }, 400_000);

    // ---------------------------------------------------------------- recálculo pelo servidor (1)
    it("editar_transacoes_recalcula_vgv_vgc: a tela envia só transações e mostra o VGV/VGC que o servidor recalculou; sem servidor, não inventa", async () => {
      executados++;
      await abrir(P.admin);
      // Bruno: 20 transações, ticket R$ 450.000, VGC R$ 225.000 → 24 transações.
      await editar(U.bruno, "transacoes", "24");
      // UMA gravação, só do campo transações (a tela não manda VGV nem VGC).
      expect(gravacoes().map((c) => c.corpo)).toEqual([
        { _corretor: U.bruno, _ano: 2027, _campo: "transacoes", _valor: 24 },
      ]);
      // Servidor: VGV = 24 ÷ 2 × 450.000 = 5.400.000; VGC = 24 × (225.000 ÷ 20) = 270.000.
      expect(so(imob(U.bruno, "vgv").textContent)).toBe("● Imobiliária R$ 5.400.000");
      expect(so(imob(U.bruno, "vgc").textContent)).toBe("● Imobiliária R$ 270.000");
      expect(so(linha(U.bruno, "vgv").textContent)).toMatch(/▲ \+R\$ 900\.000/);
      // Ticket (Ana: 14 transações ajustadas) → servidor recalcula só o VGV: 14 ÷ 2 × 500.000 = 3.500.000.
      await editar(U.ana, "ticket", "500.000");
      expect(gravacoes().at(-1)?.corpo).toEqual({
        _corretor: U.ana,
        _ano: 2027,
        _campo: "ticket",
        _valor: 500000,
      });
      expect(so(imob(U.ana, "vgv").textContent)).toBe("● Imobiliária R$ 3.500.000");
      expect(so(imob(U.ana, "vgc").textContent)).toBe("● Imobiliária R$ 182.000");
      // VGC digitado à mão depois do recálculo prevalece (vale o último).
      await editar(U.bruno, "vgc", "250.000");
      expect(so(imob(U.bruno, "vgc").textContent)).toBe("● Imobiliária R$ 250.000");
      // Controle: se o servidor NÃO recalculasse, a tela também não (nenhuma conta no cliente).
      cleanup();
      reiniciarBanco();
      estado.semRecalculo = true;
      await abrir(P.admin);
      await editar(U.bruno, "transacoes", "24");
      expect(so(imob(U.bruno, "vgv").textContent)).toBe("Imobiliária R$ 4.500.000");
      expect(imob(U.bruno, "vgv").dataset.ajustado).toBe("nao");
      expect(so(imob(U.bruno, "vgc").textContent)).toBe("Imobiliária R$ 225.000");
      const fonte = ["CorretorXImobiliaria.tsx", "CorretorXImobiliariaAjuste.ts"]
        .map((f) => readFileSync(path.join(process.cwd(), "src/components/metas-2027", f), "utf8"))
        .join("\n");
      expect(fonte).not.toMatch(/\/\s*2\s*\)\s*\*|transacoes\s*\/\s*2|\*\s*ticket/);
    });

    // ---------------------------------------------------------------- sem aviso (1)
    it("sem_aviso_de_incoerencia: VGV que não bate com transações × ticket não gera aviso, alerta nem bloqueio", async () => {
      executados++;
      estado.semRecalculo = true;
      await abrir(P.admin);
      // Bruno: transações 2 e VGV 9.000.000 (muito acima de 2 ÷ 2 × 450.000): grava sem pergunta.
      await editar(U.bruno, "transacoes", "2");
      await editar(U.bruno, "vgv", "9.000.000");
      expect(gravacoes().length).toBe(2);
      const card = cartao(U.bruno);
      expect(within(card).queryAllByRole("alert")).toHaveLength(0);
      expect(document.querySelectorAll('[role="alertdialog"]').length).toBe(0);
      const txt = so(screen.getByTestId("cxi").textContent);
      expect(txt).not.toMatch(/incoer|não bate|nao bate|confira|verifique|inconsist|atenção/i);
      const fonte = [
        "CorretorXImobiliaria.tsx",
        "CorretorXImobiliariaAjuste.ts",
        "CorretorXImobiliariaCalc.ts",
      ]
        .map((f) => readFileSync(path.join(process.cwd(), "src/components/metas-2027", f), "utf8"))
        .join("\n");
      expect(fonte).not.toMatch(/incoer/i);
    });

    // ---------------------------------------------------------------- payload (1)
    it("payload_sem_papel_so_corretor_ano_campo_valor: toda gravação leva só _corretor, _ano, _campo, _valor e o token de quem age", async () => {
      executados++;
      for (const [quem, alvo] of [
        [P.admin, U.sol],
        [P.superAdmin, U.caio],
        [P.gestor, U.bruno],
        [P.tl, U.edu],
      ] as [Pessoa, string][]) {
        cleanup();
        await abrir(quem);
        await editar(alvo, "captacoes", "7");
        await editar(alvo, "captacoes", ""); // apagar o que acabou de gravar (_valor null)
      }
      const g = gravacoes();
      expect(g).toHaveLength(8);
      for (const c of g) {
        expect(Object.keys(c.corpo ?? {}).sort()).toEqual([
          "_ano",
          "_campo",
          "_corretor",
          "_valor",
        ]);
        expect(c.metodo).toBe("POST");
        expect(JSON.stringify(c.corpo)).not.toMatch(
          /papel|role|org|diretoria|gestor|"tl"|updated/i,
        );
      }
      expect(g.map((c) => c.uid)).toEqual([
        P.admin.id,
        P.admin.id,
        P.superAdmin.id,
        P.superAdmin.id,
        P.gestor.id,
        P.gestor.id,
        P.tl.id,
        P.tl.id,
      ]);
      // O papel gravado veio do servidor (diretoria, diretoria, gestor, tl), não do cliente.
      expect(
        [U.sol, U.caio, U.bruno, U.edu].map((u) => estado.ajustes.get(u)?.updated_por_papel),
      ).toEqual(["diretoria", "diretoria", "gestor", "tl"]);
      // Nenhuma escrita direta em tabela (só a RPC).
      expect(
        estado.chamadas.filter((c) => c.metodo !== "GET" && /\/rest\/v1\/metas_quadro/.test(c.url)),
      ).toEqual([]);
      expect(estado.externas).toBe(0);
    });
  },
);

// =====================================================================================================
// Jornada EDITAR E SALVAR no Chrome real a 390 px (rota viva com AppShell, vite dev, banco falso local COM ESTADO).
// Molde: jornadaNoChrome390 da F2 (corretor-x-imobiliaria.route.test.ts).
// =====================================================================================================
async function jornadaEditarNoChrome390(
  pessoa: Pessoa,
  alvo: string,
  campo: string,
  valor: string,
) {
  const http = await import("node:http");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const gravadas: { uid: string | null; corpo: Record<string, unknown> | null }[] = [];
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const servidor = http.createServer(async (req, res) => {
    let txt = "";
    for await (const b of req) txt += String(b);
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    const uid = uidDoAuth(req.headers.authorization);
    let corpo: Record<string, unknown> | null = null;
    try {
      corpo = txt ? JSON.parse(txt) : null;
    } catch {
      corpo = null;
    }
    if (url.startsWith("/rest/v1/rpc/metas_quadro_ajustar")) gravadas.push({ uid, corpo });
    const r = banco(url, uid, (req.headers.accept ?? "").includes("vnd.pgrst.object"), corpo);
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
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(process.execPath, [path.join(raiz, "e2e/metas-cxi-390/editar.mjs")], {
        cwd: raiz,
        env: {
          ...process.env,
          APP: app,
          SESSAO: JSON.stringify(sessaoDe(pessoa)),
          ALVO: alvo,
          CAMPO: campo,
          VALOR: valor,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_CXI_ED ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_CXI_ED ") + 14).split("\n")[0]);
    if (json.erro) throw new Error(`jornada no Chrome falhou: ${json.erro}`);
    return { ...json, gravacoes: gravadas };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => servidor.close(() => ok()));
  }
}
