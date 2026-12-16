// @vitest-environment jsdom
/**
 * F4 da SPEC t_1931a294 (cartão t_d346878e): detalhe da ficha com Excluir, Arquivar e Reabrir (inclusive P3).
 * Kit da fábrica (modelo-rota-real): ROTA REAL `locacoes.$id.tsx` montada, guarda REAL `guardLocacaoRoute`,
 * chamadores REAIS (`locacao-db`, `locacao-ciclo-acoes`), supabase-js REAL e a server function REAL de avisos
 * (validador + handler; trava desligada). Só a REDE é falsa: um "banco" fictício que segue o contrato F1
 * (projeção `ciclo`, revisão opaca, operação idempotente, 42501 sem revelar, P3 atômico). O oráculo de
 * autorização continua sendo a suíte SQL F1 (328); aqui se prova que a tela mostra/chama só o que o banco permite.
 * Total fixo 328 = 20 atores × 16 colunas da matriz (SPEC §74–95) + 8 (SPEC §114). Dados 100% fictícios.
 */
import { createElement, type ComponentType, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const URL_SB = "https://locacao-f4.invalid";
vi.stubEnv("ENTRAR_COMO_LIDERES", "");
vi.stubEnv("LOCACAO_AVISOS_WHATSAPP", "");
vi.stubEnv("ZIONTALK_API_KEY", "");
const uid = (n: number) => `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fid = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let seq = 0;
const novaRev = () => `bb000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

// Matriz SPEC §74–95. Colunas: L D H M F T X Q C I J R K Excluir Arquivar Reabrir.
const COLS = [
  "L",
  "D",
  "H",
  "M",
  "F",
  "T",
  "X",
  "Q",
  "C",
  "I",
  "J",
  "R",
  "K",
  "Excluir",
  "Arquivar",
  "Reabrir",
] as const;
type Col = (typeof COLS)[number];
const LINHAS: [string, string][] = [
  ["Administrador", "VVVVVVVVVVNVNNVV"],
  ["Administrador principal", "VVVVVVVVVVNVNNVV"],
  ["Corretor responsável", "PPPPPPNPVPPNPPPP"],
  ["Outro corretor", "NNNNNNNNVNNNNNNN"],
  ["Gestora (só Locação)", "VVVVVVNNVNNNNNVV"],
  ["Contratos (só Locação)", "VVVVVVVVVNNVNNNN"],
  ["Vistoria (só Locação)", "VVVNVNNNVNNNNNNN"],
  ["Quem pediu (corretor da ficha)", "PPPPPPNPVPPNPPPP"],
  ["Staff", "VVVVVNNNNNNNNNNN"],
  ["Financeiro global", "VVVNNNNNNNNNNNNN"],
  ["Financeiro só Locação, não dono", "NNNNNNNNVNNNNNNN"],
  ["Gestor líder", "EEENNNNNVNNNNNNN"],
  ["Team Leader líder", "EEENNNNNVNNNNNNN"],
  ["Gestor não líder", "NNNNNNNNVNNNNNNN"],
  ["TL não líder", "NNNNNNNNVNNNNNNN"],
  ["Jurídico", "NNNNNNNNNNNNNNNN"],
  ["Administrador de B contra A", "NNNNNNNNNNNNNNNN"],
  ["Sem login (anon)", "NNNNNNNNNNNNNNNN"],
  ["Inativo", "NNNNNNNNNNNNNNNN"],
  ["Módulo desligado", "NNNNNNNNNNNNNNNN"],
];
const celula = (n: number, c: Col) => LINHAS[n - 1][1][COLS.indexOf(c)];
const SEM_GUARDA = new Set([18, 19, 20]);
const CORRETOR = new Set([3, 4, 8, 12, 13, 14, 15]); // papel `corretor` ativo na imobiliária A
const GESTAO_CICLO = new Set([1, 2, 5]); // admin/super_admin/gestora (loc_ciclo.gestao)
const PAPEIS: Record<number, string[]> = {
  5: ["gestora"],
  6: ["contratos"],
  7: ["vistoria"],
  11: ["financeiro"],
};
const LIDERADO = uid(8);
/** Dono das fichas do teste de um ator: o próprio (P), o liderado (E) ou o corretor 3. */
const donoPara = (n: number) => ([8, 12, 13].includes(n) ? LIDERADO : uid(3));
const outroDono = (n: number) => (donoPara(n) === LIDERADO ? uid(3) : LIDERADO);

// ------------------------------------------------------------------ "banco" fictício (contrato F1)
type Ev = { id: number; em: string; etapa: string; papel: string; descricao: string; ator: number };
type F = {
  id: string;
  numero: number;
  corretor_id: string;
  etapa: string;
  situacao: "ativa" | "encerrada";
  devolvida: boolean;
  motivo: string | null;
  etapa_desde: string;
  envio: "nunca" | "enviada" | "incerta";
  primeira: string | null;
  arquivada: string | null;
  revisao: string;
  ciclo: number;
  decisao: number | null;
  eventos: Ev[];
  chave_em: string | null;
  financeiro: { comissao: number };
  requisitosOk: boolean;
  falharEnvio: boolean;
  excluida: boolean;
};
let evId = 0;
const agora = () => new Date(Date.UTC(2026, 11, 16, 12, 0, evId)).toISOString();
function nova(n: number, o: Partial<F> = {}): F {
  const f: F = {
    id: fid(n),
    numero: n,
    corretor_id: uid(3),
    etapa: "pre_analise",
    situacao: "ativa",
    devolvida: false,
    motivo: null,
    etapa_desde: "2026-12-10T12:00:00.000Z",
    envio: "nunca",
    primeira: null,
    arquivada: null,
    revisao: novaRev(),
    ciclo: 0,
    decisao: null,
    eventos: [
      {
        id: ++evId,
        em: "2026-12-10T12:00:00.000Z",
        etapa: "pre_analise",
        papel: "corretor",
        descricao: "Pré-análise iniciada",
        ator: 3,
      },
    ],
    chave_em: null,
    financeiro: { comissao: 0 },
    requisitosOk: true,
    falharEnvio: false,
    excluida: false,
    ...o,
  };
  if (f.envio === "enviada" && !o.eventos) {
    f.primeira ??= "2026-12-11T12:00:00.000Z";
    f.eventos.push({
      id: ++evId,
      em: f.primeira,
      etapa: "aprovacao",
      papel: "corretor",
      descricao: "Pré-análise enviada à gestora",
      ator: 3,
    });
  }
  return f;
}
const banco = {
  fichas: new Map<string, F>(),
  ops: new Map<string, { loc: string; acao: string; origem: string; resposta: unknown }>(),
  recibos: new Map<string, { ator: number }>(),
  reprovadaVolta: false,
  externas: 0,
  chamadas: [] as {
    rpc: string;
    corpo: Record<string, unknown>;
    ator: number;
    rev: string | null;
  }[],
  perderProxima: null as string | null,
  atraso: new Map<string, number>(),
};
const pode = (n: number, c: Col, f: F) => {
  const v = celula(n, c);
  if (v === "V") return true;
  if (v === "P") return f.corretor_id === uid(n);
  if (v === "E") return f.corretor_id === LIDERADO;
  return false;
};
const local = (n: number) => n >= 1 && n <= 16;
function p3(f: F) {
  return (
    f.envio === "enviada" &&
    f.situacao === "encerrada" &&
    f.etapa === "aprovacao" &&
    !f.devolvida &&
    f.decisao !== null
  );
}
function projecao(n: number, f: F) {
  const dono = f.corretor_id === uid(n) && CORRETOR.has(n);
  const ger = GESTAO_CICLO.has(n);
  const agir = local(n) && (dono || ger);
  const x = agir && dono && f.envio === "nunca" && !f.arquivada;
  const a = agir && f.envio === "enviada" && !f.arquivada;
  const r = agir && f.envio === "enviada" && !!f.arquivada && (f.situacao === "ativa" || p3(f));
  const opera = local(n) && (f.corretor_id === uid(n) || n <= 2 || n === 5 || n === 6 || n === 7);
  return {
    arquivada: !!f.arquivada,
    arquivada_em: f.arquivada,
    envio: f.envio,
    primeiro_envio: f.primeira,
    reabrir_pre: r && p3(f),
    revisao: x || a || r || (opera && f.situacao === "ativa" && !f.arquivada) ? f.revisao : null,
    excluir: x,
    arquivar: a,
    reabrir: r,
  };
}
const nomes = (i: number) =>
  i === 5 ? "Gestora Fictícia" : i === 3 ? "Corretor Fictício A" : `Pessoa Fictícia ${i}`;
function json_(n: number, f: F) {
  return {
    id: f.id,
    numero: f.numero,
    codigo: `LOC-${String(f.numero).padStart(4, "0")}`,
    corretor_id: f.corretor_id,
    corretor_nome: f.corretor_id === LIDERADO ? "Corretora Fictícia B" : "Corretor Fictício A",
    etapa: f.etapa,
    situacao: f.situacao,
    devolvida: f.devolvida,
    motivo_devolucao: f.motivo,
    etapa_desde: f.etapa_desde,
    criado_em: "2026-12-10T12:00:00.000Z",
    imovel_tipo: "casa",
    candidato: {
      nome: `Candidato Fictício ${f.numero}`,
      cpf: "529.982.247-25",
      nascimento: "1990-01-01",
      telefone: "15999990000",
      email: "candidato@exemplo.invalid",
      renda: "",
    },
    endereco: "Rua Fictícia das Flores, 10",
    aluguel: 1500,
    condominio: 0,
    iptu: 0,
    garantia: "seguro_fianca",
    taxa_adm: 10,
    chave_em: f.chave_em,
    ficha: { cep: "18000-000", imovel_id: "" },
    eventos: f.eventos.map((e) => ({
      em: e.em,
      etapa: e.etapa,
      papel: e.papel,
      descricao: e.descricao,
      ator_nome: nomes(e.ator),
    })),
    finais: pode(n, "F", f)
      ? [
          {
            id: "d1",
            tipo: "laudo",
            nome_arquivo: "laudo-ficticio.pdf",
            enviado_em: f.etapa_desde,
            envios: [],
          },
        ]
      : [],
    ciclo: projecao(n, f),
  };
}
const ev = (f: F, etapa: string, papel: string, descricao: string, ator: number) => {
  const e = { id: ++evId, em: agora(), etapa, papel, descricao, ator };
  f.eventos.push(e);
  return e;
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const negar = () => json({ code: "42501", message: "Sem acesso." }, 403);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (n: number) =>
  `${b64({ alg: "HS256" })}.${b64({ sub: uid(n), exp: 4102444800, role: "authenticated" })}.x`;
function atorDe(h: HeadersInit | undefined): number {
  const a = new Headers(h).get("authorization") ?? "";
  for (let n = 1; n <= 20; n++) if (a === `Bearer ${token(n)}`) return n;
  return 0;
}
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Escrita operacional: loc_ciclo.atual (revisão exata) + ficha ativa não arquivada. */
function escrita(f: F | undefined, rev: string | null): f is F {
  if (!f || f.excluida || f.arquivada || f.situacao !== "ativa") return false;
  return (f.ciclo === 0 && !rev) || rev === f.revisao;
}
function ciclo(n: number, acao: "excluir" | "arquivar" | "reabrir", c: Record<string, unknown>) {
  const op = String(c.operacao ?? "");
  const f = banco.fichas.get(String(c.id));
  const chave = `${n}:${op}`;
  if (acao === "excluir" && c.confirmar !== true) return negar();
  const ant = banco.ops.get(chave);
  if (ant) {
    if (ant.loc !== c.id || ant.acao !== acao || ant.origem !== c.revisao) return negar();
    return json(ant.resposta);
  }
  if (!local(n) || !f || f.excluida || !pode(n, "D", f)) return negar();
  const p = projecao(n, f);
  if (p[acao] !== true || c.revisao !== f.revisao) return negar();
  let r: Record<string, unknown>;
  if (acao === "excluir") {
    f.excluida = true;
    const recibo = novaRev();
    banco.recibos.set(recibo, { ator: n });
    r = { ok: true, situacao: "excluida", recibo };
  } else if (acao === "arquivar") {
    const de = f.situacao;
    f.arquivada = agora();
    f.ciclo++;
    ev(f, f.etapa, "ciclo", `Ficha arquivada: ${de} → arquivada`, n);
    f.revisao = novaRev();
    r = { ok: true, situacao: "arquivada", revisao: f.revisao, reativada: false };
  } else {
    const reativa = p.reabrir_pre;
    f.arquivada = null;
    if (reativa) {
      f.situacao = "ativa";
      f.etapa = "pre_analise";
      f.devolvida = true;
      f.etapa_desde = agora();
      ev(
        f,
        "pre_analise",
        "ciclo",
        "Reaberta na Pré-análise: encerrada arquivada → ativa para correção",
        n,
      );
    } else ev(f, f.etapa, "ciclo", "Ficha reaberta: arquivada → ativa", n);
    f.revisao = novaRev();
    r = { ok: true, situacao: "ativa", revisao: f.revisao, reativada: reativa };
  }
  banco.ops.set(chave, { loc: String(c.id), acao, origem: String(c.revisao), resposta: r });
  return json(r);
}
function sucesso(f: F, extra: Record<string, unknown> = {}) {
  f.revisao = novaRev();
  return json({ ok: true, revisao_ficha: f.revisao, ...extra });
}

async function responder(url: string, init: RequestInit | undefined, n: number): Promise<Response> {
  const rpc = url.split("/").pop()!.split("?")[0];
  const c = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const rev = new Headers(init?.headers).get("x-locacao-revisao");
  banco.chamadas.push({ rpc, corpo: c, ator: n, rev });
  const atraso = banco.atraso.get(rpc);
  if (atraso) await espera(atraso);
  if (rpc === "locacao_enabled") return json(n >= 1 && n !== 19 && n !== 20);
  if (rpc === "ajuda_max_locacao_enabled") return json(false);
  if (n < 1 || n === 19 || n === 20) return negar();
  const f = banco.fichas.get(String(c._id ?? c.id ?? ""));
  const ve = (col: Col) => !!f && !f.excluida && local(n) && pode(n, col, f);
  switch (rpc) {
    case "locacao_contexto":
      return json({
        usuario_id: uid(n),
        papeis: PAPEIS[n] ?? [],
        admin: n === 1 || n === 2,
        gerencia: n === 1 || n === 2 || n === 9,
        ve_comissao: [1, 2, 3, 10].includes(n),
        config: { reprovada_volta_ao_corretor: banco.reprovadaVolta },
        pessoas: { gestora: ["Gestora Fictícia"] },
      });
    case "locacao_lista":
      return json(
        [...banco.fichas.values()]
          .filter((x) => !x.excluida && local(n) && pode(n, "L", x))
          .map((x) => ({ ...json_(n, x), eventos: undefined })),
      );
    case "locacao_detalhe":
      return ve("D") ? json(json_(n, f!)) : negar();
    case "locacao_moradores_ler":
      return ve("M") ? json({ ficha: true, pessoas: [] }) : negar();
    case "locacao_trocas_ler":
      return ve("T")
        ? json({
            atual: {},
            trocas: [
              {
                id: "t1",
                de_rotulo: "Fiador",
                para_rotulo: "Seguro fiança",
                motivo: "Troca fictícia",
                feito_em: f!.etapa_desde,
              },
            ],
            ...(pode(n, "X", f!) ? { docs_arquivados: [{ nome: "doc-ficticio.pdf" }] } : {}),
            ...(pode(n, "Q", f!)
              ? {
                  pedido_aberto: {
                    id: "q1",
                    para_garantia: "caucao",
                    motivo: "Pedido fictício",
                    pedido_por_nome: "Corretor Fictício A",
                  },
                }
              : {}),
          })
        : negar();
    case "locacao_criar":
      return local(n) && celula(n, "C") === "V" ? json({ id: fid(999) }) : negar();
    case "locacao_corretores":
      return json([]);
    case "locacao_pre_links_lista":
      return ve("D") ? json({ modo: "corretor", links: [] }) : negar();
    case "locacao_salvar_pre":
      if (!ve("I") || !escrita(f, rev) || f.etapa !== "pre_analise") return negar();
      return sucesso(f);
    case "locacao_enviar_pre": {
      if (!ve("I") || !escrita(f, rev) || f.etapa !== "pre_analise") return negar();
      if (f.falharEnvio)
        return json({ code: "XX000", message: "falha transacional fictícia" }, 500);
      if (!f.requisitosOk)
        return json({ code: "P0001", message: "Faltam dados da pré-análise." }, 400);
      f.etapa = "aprovacao";
      f.devolvida = false;
      f.motivo = null;
      f.etapa_desde = agora();
      const e = ev(f, "aprovacao", "corretor", "Pré-análise enviada à gestora", n);
      if (f.envio !== "enviada") {
        f.envio = "enviada";
        f.primeira = e.em;
      }
      return sucesso(f);
    }
    case "locacao_gestora_decidir": {
      if (!f || !GESTAO_CICLO.has(n) || !ve("D") || !escrita(f, rev) || f.etapa !== "aprovacao")
        return negar();
      if (c._aprovar === true) {
        f.etapa = "documentacao";
        f.etapa_desde = agora();
        ev(f, "documentacao", "gestora", "Pré-análise aprovada", n);
      } else if (banco.reprovadaVolta) {
        f.etapa = "pre_analise";
        f.devolvida = true;
        f.motivo = String(c._motivo);
        ev(f, "pre_analise", "gestora", `Pré-análise REPROVADA: ${f.motivo}`, n);
      } else {
        f.situacao = "encerrada";
        f.motivo = String(c._motivo);
        f.decisao = ev(
          f,
          "aprovacao",
          "gestora",
          `Pré-análise REPROVADA e locação encerrada: ${f.motivo}`,
          n,
        ).id;
      }
      return sucesso(f);
    }
    case "locacao_troca_pedir":
      return ve("J") && escrita(f, rev) ? sucesso(f!, { id: "q2", avisados: 0 }) : negar();
    case "locacao_troca_pedido_recusar":
    case "locacao_troca_pedido_cancelar": {
      const g = banco.fichas.get(String(c._pedido).slice(2));
      const col: Col = rpc.endsWith("recusar") ? "R" : "K";
      return g && !g.excluida && local(n) && pode(n, col, g) && escrita(g, rev)
        ? sucesso(g)
        : negar();
    }
    case "locacao_excluir":
      return ciclo(n, "excluir", c);
    case "locacao_arquivar":
      return ciclo(n, "arquivar", c);
    case "locacao_reabrir":
      return ciclo(n, "reabrir", c);
    case "locacao_recibo": {
      const r = banco.recibos.get(String(c.recibo));
      return r && r.ator === n ? json({ estado: "pendente" }) : negar();
    }
    case "locacao_lancamento_ler":
      return json({ pode_editar: false });
    default:
      return negar();
  }
}
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(URL_SB)) {
    banco.externas++;
    return json({}, 404);
  }
  const n = atorDe(init?.headers);
  if (url === `${URL_SB}/auth/v1/user`) return n ? json({ id: uid(n) }) : json({}, 401);
  if (!url.startsWith(`${URL_SB}/rest/v1/rpc/`)) return negar();
  const rpc = url.split("/").pop()!.split("?")[0];
  const resp = await responder(url, init, n);
  if (banco.perderProxima === rpc) {
    // Resposta perdida: o efeito aconteceu no banco, mas a rede caiu antes de chegar à aba.
    banco.perderProxima = null;
    throw new TypeError("Failed to fetch");
  }
  return resp;
});
vi.stubGlobal("fetch", fetchFalso);

// ------------------------------------------------------------------ server function real (avisos), sem rede
let contexto: { supabase: unknown; userId: string; claims: Record<string, unknown> } | null = null;
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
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
          if (!contexto) throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: contexto });
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://app.invalid"),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

const guardado = new Map<string, string>();
const CHAVE = "sb-f4-auth";
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient(URL_SB, "sb_publishable_ficticia", {
      auth: {
        persistSession: true,
        storage: {
          getItem: (k: string) => guardado.get(k) ?? null,
          setItem: (k: string, v: string) => void guardado.set(k, v),
          removeItem: (k: string) => void guardado.delete(k),
        },
        storageKey: CHAVE,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { fetch: fetchFalso as unknown as typeof fetch },
    }),
  };
});
const rota = { id: "" };
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useParams: () => ({ id: rota.id }),
    useSearch: () => ({}),
  }),
  Link: ({ children, ...p }: { children?: ReactNode }) => {
    const props = { ...p } as Record<string, unknown>;
    delete props.to;
    delete props.params;
    return createElement("a", { ...props, href: "/locacoes" }, children);
  },
  useNavigate: () => () => {},
  useRouterState: () => "/locacoes",
  redirect: (d: { to: string }) => ({ redirecionaPara: d.to }),
}));

function entrar(n: number) {
  guardado.clear();
  contexto = null;
  if (n === 18) return;
  guardado.set(
    CHAVE,
    JSON.stringify({
      access_token: token(n),
      refresh_token: `r-${n}`,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: 4102444800,
      user: {
        id: uid(n),
        aud: "authenticated",
        role: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    }),
  );
}
const db = await import("@/lib/locacao-db");
const acoes = await import("@/lib/locacao-ciclo-acoes");
const { supabase } = await import("@/integrations/supabase/client");
async function guarda(): Promise<string | null> {
  try {
    await db.guardLocacaoRoute();
    return null;
  } catch (e) {
    return (e as { redirecionaPara?: string }).redirecionaPara ?? "erro";
  }
}
const pausa = (ms: number) => act(() => espera(ms));
const corpo = () => document.body.textContent ?? "";
const q = (t: string) => screen.queryByTestId(t);
const btn = (nome: string | RegExp) => screen.queryByRole("button", { name: nome });
async function ate(cond: () => boolean, ms = 3000) {
  for (let i = 0; i < ms / 25; i++) {
    if (cond()) return;
    await pausa(25);
  }
}
/** Abre /locacoes/$id como o ator n (guarda real → componente real). null = carregou; senão o redirecionamento. */
async function abrir(n: number, id: string): Promise<string | null> {
  cleanup();
  entrar(n);
  contexto = n === 18 ? null : { supabase, userId: uid(n), claims: {} };
  rota.id = id;
  const destino = await guarda();
  if (destino) return destino;
  const { Route } = await import("./locacoes.$id");
  const Tela = (Route as unknown as { options: { component: ComponentType } }).options.component;
  render(createElement(Tela));
  await ate(() => !!q("locacao-historico") || !!btn("Tentar de novo"));
  return null;
}
const chamadasDe = (rpc: string) => banco.chamadas.filter((c) => c.rpc === rpc);
async function clicar(el: HTMLElement | null) {
  expect(el).toBeTruthy();
  await act(async () => {
    fireEvent.click(el!);
  });
  await pausa(60);
}
async function focar() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await pausa(120);
}
/** Outra sessão (outra aba ou pessoa): chama a RPC direto pela rede, com o token e a revisão que ela tem. */
async function outraSessao(
  n: number,
  rpc: string,
  corpoRpc: Record<string, unknown>,
  rev?: string,
) {
  const h: Record<string, string> = {
    authorization: `Bearer ${token(n)}`,
    "content-type": "application/json",
  };
  if (rev) h["x-locacao-revisao"] = rev;
  const r = await responder(
    `${URL_SB}/rest/v1/rpc/${rpc}`,
    { method: "POST", headers: h, body: JSON.stringify(corpoRpc) },
    n,
  );
  return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
}
const foto = (f: F) => JSON.stringify({ ...f, eventos: f.eventos.length });
const DIRETO_NEGADO = async (n: number, rpc: string, c: Record<string, unknown>) => {
  const r = await outraSessao(n, rpc, c);
  expect(r.status).toBe(403);
  expect(r.corpo).toEqual({ code: "42501", message: "Sem acesso." });
};

let executados = 0;
const TOTAL = 328;
beforeEach(() => {
  banco.fichas.clear();
  banco.ops.clear();
  banco.recibos.clear();
  banco.chamadas = [];
  banco.externas = 0;
  banco.reprovadaVolta = false;
  banco.perderProxima = null;
  banco.atraso.clear();
  for (let i = 1; i <= 120; i++) db.iniciarRevisao(fid(i), null);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => cleanup());
afterAll(() => {
  vi.unstubAllGlobals();
  expect(executados).toBe(TOTAL);
});

/** Fichas de uma célula: a do dono do ator (P/E) e a de outro dono (P/E do outro lado). */
function par(n: number, o: Partial<F>) {
  const a = nova(1, { corretor_id: donoPara(n), ...o });
  const b = nova(2, { corretor_id: outroDono(n), ...o });
  banco.fichas.set(a.id, a);
  banco.fichas.set(b.id, b);
  return [a, b] as const;
}
const espera_ = (n: number, c: Col, f: F) => local(n) && pode(n, c, f);

describe(
  "F4 /locacoes/$id — matriz 20 × 16 (rota, guarda e cliente reais; só a rede é falsa)",
  { timeout: 300_000 },
  () => {
    for (let n = 1; n <= 20; n++) {
      const papel = LINHAS[n - 1][0];
      for (const col of COLS) {
        it(`${col} · ${papel} (${celula(n, col)})`, async () => {
          executados++;
          const sem = SEM_GUARDA.has(n);
          if (sem) {
            entrar(n);
            expect(await guarda()).toBe("/dashboard");
          }
          switch (col) {
            case "L": {
              const [a, b] = par(n, {
                envio: "enviada",
                etapa: "aprovacao",
                arquivada: "2026-12-12T12:00:00.000Z",
              });
              entrar(n);
              const p = db.listarLocacoes();
              if (sem || celula(n, "L") === "N") {
                // Sem guarda: negado. Demais N (inclusive admin de B no contexto de B): lista sem nada de A.
                if (sem) await expect(p).rejects.toThrow();
                else expect(await p).toEqual([]);
              } else {
                const ids = ((await p) as { id: string }[]).map((x) => x.id);
                expect(ids.includes(a.id)).toBe(espera_(n, "L", a));
                expect(ids.includes(b.id)).toBe(espera_(n, "L", b));
              }
              break;
            }
            case "D":
            case "H": {
              const [a, b] = par(n, {
                envio: "enviada",
                etapa: "aprovacao",
                arquivada: "2026-12-12T12:00:00.000Z",
              });
              a.eventos.push({
                id: ++evId,
                em: "2026-12-12T12:00:00.000Z",
                etapa: "aprovacao",
                papel: "ciclo",
                descricao: "Ficha arquivada: ativa → arquivada",
                ator: 5,
              });
              for (const f of [a, b]) {
                const destino = await abrir(n, f.id);
                if (sem) {
                  expect(destino).toBe("/dashboard");
                  continue;
                }
                const vejo = espera_(n, col, f);
                if (vejo) {
                  expect(corpo()).toContain(`Candidato Fictício ${f.numero}`);
                  if (col === "H") {
                    const h = q("locacao-historico")!.textContent!;
                    expect(h).toContain("Pré-análise enviada à gestora");
                    if (f === a) {
                      // Data e autor do arquivo no histórico permitido.
                      expect(h).toContain("Ficha arquivada: ativa → arquivada");
                      expect(h).toContain("Gestora Fictícia");
                    }
                  } else
                    expect(q("locacao-ciclo-arquivada")?.textContent).toContain(
                      "Arquivada · só consulta",
                    );
                } else {
                  expect(btn("Tentar de novo")).toBeTruthy();
                  expect(corpo()).not.toContain(`Candidato Fictício ${f.numero}`);
                  expect(q("locacao-historico")).toBeNull();
                }
              }
              break;
            }
            case "M":
            case "F":
            case "T":
            case "X":
            case "Q": {
              // Status de arquivo não altera a leitura: a mesma resposta na ativa e na arquivada.
              for (const arq of [null, "2026-12-12T12:00:00.000Z"]) {
                banco.fichas.clear();
                const [a, b] = par(n, { envio: "enviada", etapa: "documentacao", arquivada: arq });
                entrar(n);
                for (const f of [a, b]) {
                  const ok = espera_(n, col, f);
                  const leitura =
                    col === "M"
                      ? db.lerMoradores(f.id)
                      : col === "F"
                        ? db.detalheLocacao(f.id).then((r) => (r as { finais: unknown[] }).finais)
                        : db.lerTrocasGarantia(f.id);
                  if (col === "M" || col === "T") {
                    if (ok) await expect(leitura).resolves.toBeTruthy();
                    else await expect(leitura).rejects.toThrow();
                  } else if (col === "F") {
                    if (espera_(n, "D", f))
                      expect(((await leitura) as unknown[]).length).toBe(ok ? 1 : 0);
                    else await expect(leitura).rejects.toThrow();
                  } else {
                    const campo = col === "X" ? "docs_arquivados" : "pedido_aberto";
                    if (espera_(n, "T", f)) expect(campo in ((await leitura) as object)).toBe(ok);
                    else await expect(leitura).rejects.toThrow();
                  }
                }
              }
              break;
            }
            case "C": {
              entrar(n);
              const p = db.criarLocacao("casa");
              if (espera_(n, "C", nova(9))) expect(await p).toEqual({ id: fid(999) });
              else await expect(p).rejects.toThrow();
              break;
            }
            case "I": {
              const [a, b] = par(n, {});
              const arq = nova(3, {
                corretor_id: donoPara(n),
                envio: "enviada",
                devolvida: true,
                motivo: "Ajustar renda",
                arquivada: "2026-12-12T12:00:00.000Z",
                ciclo: 1,
              });
              banco.fichas.set(arq.id, arq);
              entrar(n);
              for (const f of [a, b]) {
                const antes = foto(f);
                if (espera_(n, "D", f)) await db.detalheLocacao(f.id);
                const p = db.salvarPreAnalise(f.id, { garantia: "seguro_fianca" });
                if (espera_(n, "I", f)) {
                  await p;
                  expect(f.etapa).toBe("pre_analise"); // salvar não envia
                } else {
                  await expect(p).rejects.toThrow();
                  expect(foto(f)).toBe(antes);
                }
              }
              // Arquivada: sem controle de edição/envio na tela e chamada direta negada.
              const antes = foto(arq);
              const destino = await abrir(n, arq.id);
              if (!destino && espera_(n, "D", arq)) {
                expect(btn("Salvar rascunho")).toBeNull();
                expect(q("locacao-pre-enviar")).toBeNull();
              }
              entrar(n);
              await expect(db.salvarPreAnalise(arq.id, {})).rejects.toThrow();
              await expect(db.enviarPreAnalise(arq.id)).rejects.toThrow();
              expect(foto(arq)).toBe(antes);
              break;
            }
            case "J":
            case "R":
            case "K": {
              const [a, b] = par(n, { envio: "enviada", etapa: "documentacao" });
              const arq = nova(3, {
                corretor_id: donoPara(n),
                envio: "enviada",
                etapa: "documentacao",
                arquivada: "2026-12-12T12:00:00.000Z",
                ciclo: 1,
              });
              banco.fichas.set(arq.id, arq);
              entrar(n);
              const chamar = (f: F) =>
                col === "J"
                  ? db.pedirTrocaGarantia(f.id, { garantia: "caucao", motivo: "Troca fictícia" })
                  : col === "R"
                    ? db.recusarPedidoTroca(`q-${f.id}`, "Recusa fictícia", f.id)
                    : db.cancelarPedidoTroca(`q-${f.id}`, f.id);
              for (const f of [a, b]) {
                if (espera_(n, "D", f)) await db.detalheLocacao(f.id);
                const antes = foto(f);
                if (espera_(n, col, f)) await chamar(f);
                else {
                  await expect(chamar(f)).rejects.toThrow();
                  expect(foto(f)).toBe(antes);
                }
              }
              const antes = foto(arq);
              if (espera_(n, "D", arq)) await db.detalheLocacao(arq.id);
              await expect(chamar(arq)).rejects.toThrow();
              expect(foto(arq)).toBe(antes);
              break;
            }
            case "Excluir":
            case "Arquivar":
            case "Reabrir": {
              const o: Partial<F> =
                col === "Excluir"
                  ? {}
                  : col === "Arquivar"
                    ? { envio: "enviada", etapa: "aprovacao" }
                    : {
                        envio: "enviada",
                        etapa: "documentacao",
                        arquivada: "2026-12-12T12:00:00.000Z",
                        ciclo: 1,
                      };
              const [a, b] = par(n, o);
              const tid = `locacao-ciclo-${col.toLowerCase()}`;
              for (const f of [a, b]) {
                const ok = espera_(n, col, f);
                const antes = foto(f);
                const destino = await abrir(n, f.id);
                if (sem) expect(destino).toBe("/dashboard");
                if (!ok) {
                  expect(q(tid)).toBeNull();
                  // Chamada direta com a revisão vazada também é negada, sem efeito.
                  const rpc = {
                    Excluir: "locacao_excluir",
                    Arquivar: "locacao_arquivar",
                    Reabrir: "locacao_reabrir",
                  }[col];
                  await DIRETO_NEGADO(n, rpc, {
                    id: f.id,
                    revisao: f.revisao,
                    confirmar: true,
                    operacao: novaRev(),
                  });
                  expect(foto(f)).toBe(antes);
                  continue;
                }
                await clicar(q(tid));
                if (col === "Excluir") await clicar(q("locacao-ciclo-excluir-confirmar"));
                await ate(
                  () =>
                    !!q("locacao-excluida") ||
                    /Arquivada\.|reaberta/i.test(q("locacao-ciclo-msg")?.textContent ?? ""),
                );
                if (col === "Excluir") {
                  expect(f.excluida).toBe(true);
                  expect(q("locacao-excluida")?.textContent).toContain("LOC-0001 excluída");
                } else if (col === "Arquivar") {
                  expect(f.arquivada).not.toBeNull();
                  expect(q("locacao-ciclo-msg")?.textContent).toBe(
                    "Arquivada. Edição, links e envios estão suspensos. O financeiro e a situação do imóvel não mudaram.",
                  );
                  await ate(() => !!q("locacao-ciclo-reabrir"));
                  expect(q("locacao-ciclo-reabrir")).toBeTruthy(); // estado novo sem recarga manual
                } else {
                  expect(f.arquivada).toBeNull();
                  expect(f.etapa).toBe("documentacao");
                  expect(q("locacao-ciclo-msg")?.textContent).toBe(
                    "Ficha reaberta. Etapa mantida: Documentação.",
                  );
                }
                const nomeRpc =
                  "locacao_" +
                  (col === "Excluir" ? "excluir" : col === "Arquivar" ? "arquivar" : "reabrir");
                expect(chamadasDe(nomeRpc).filter((c) => c.corpo.id === f.id)).toHaveLength(1);
              }
              break;
            }
          }
          expect(banco.externas).toBe(0);
        });
      }
    }
  },
);

describe("F4 — 8 cenários (SPEC §114)", { timeout: 300_000 }, () => {
  it("1 · cancelar, Esc e foco em Cancelar não gravam nada", async () => {
    executados++;
    const f = nova(41);
    banco.fichas.set(f.id, f);
    await abrir(3, f.id);
    const antes = foto(f);
    await clicar(q("locacao-ciclo-excluir"));
    expect(q("locacao-ciclo-confirmar")?.textContent).toContain("Excluir LOC-0041?");
    expect(q("locacao-ciclo-confirmar")?.textContent).toContain(
      "A ficha, os anexos e os links serão apagados. Não dá para desfazer.",
    );
    expect(document.activeElement?.textContent).toBe("Cancelar");
    await clicar(btn("Cancelar"));
    expect(q("locacao-ciclo-confirmar")).toBeNull();
    await clicar(q("locacao-ciclo-excluir"));
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" });
    });
    await pausa(60);
    expect(q("locacao-ciclo-confirmar")).toBeNull();
    expect(chamadasDe("locacao_excluir")).toHaveLength(0);
    expect(foto(f)).toBe(antes);
    expect(banco.externas).toBe(0);
  });

  it("2 · confirmação estrita: ID, revisão, confirmar=true booleano e operação UUID; recibo e limpeza separados", async () => {
    executados++;
    const f = nova(41);
    const g = nova(42, { envio: "enviada", etapa: "aprovacao" });
    banco.fichas.set(f.id, f);
    banco.fichas.set(g.id, g);
    await abrir(3, f.id);
    const rev = f.revisao;
    await clicar(q("locacao-ciclo-excluir"));
    await clicar(q("locacao-ciclo-excluir-confirmar"));
    await ate(() => !!q("locacao-excluida"));
    const [ch] = chamadasDe("locacao_excluir");
    expect(Object.keys(ch.corpo).sort()).toEqual(["confirmar", "id", "operacao", "revisao"]);
    expect(ch.corpo.confirmar).toBe(true);
    expect(ch.corpo.id).toBe(f.id);
    expect(ch.corpo.revisao).toBe(rev);
    expect(String(ch.corpo.operacao)).toMatch(UUID);
    await ate(() => /pendente/.test(q("locacao-excluida-limpeza")?.textContent ?? ""));
    expect(q("locacao-excluida-limpeza")?.textContent).toBe("Limpeza dos arquivos: pendente.");
    expect(q("locacao-excluida")?.textContent).toContain("saiu da lista");
    // A lista não traz mais a ficha; a outra continua.
    const ids = ((await db.listarLocacoes()) as { id: string }[]).map((x) => x.id);
    expect(ids).toEqual([g.id]);
    // Carga não estrita é recusada (string "true", 1) e o recibo é só de quem pediu.
    const h = nova(43);
    banco.fichas.set(h.id, h);
    for (const conf of ["true", 1, "on", null])
      await DIRETO_NEGADO(3, "locacao_excluir", {
        id: h.id,
        revisao: h.revisao,
        confirmar: conf,
        operacao: novaRev(),
      });
    expect(h.excluida).toBe(false);
    const recibo = [...banco.recibos.keys()][0];
    expect(await outraSessao(5, "locacao_recibo", { recibo })).toMatchObject({ status: 403 });
    // Excluir não aparece para ficha já enviada, nem para admin/gestora em ficha nunca enviada.
    await abrir(3, g.id);
    expect(q("locacao-ciclo-excluir")).toBeNull();
    for (const n of [1, 2, 5]) {
      await abrir(n, h.id);
      expect(q("locacao-ciclo-excluir")).toBeNull();
      await DIRETO_NEGADO(n, "locacao_excluir", {
        id: h.id,
        revisao: h.revisao,
        confirmar: true,
        operacao: novaRev(),
      });
    }
    expect(h.excluida).toBe(false);
    expect(banco.externas).toBe(0);
  });

  it("3 · toque duplo faz uma chamada; resposta perdida → Verificar situação repete a MESMA operação", async () => {
    executados++;
    const f = nova(44, { envio: "enviada", etapa: "aprovacao" });
    banco.fichas.set(f.id, f);
    await abrir(5, f.id);
    banco.atraso.set("locacao_arquivar", 200);
    banco.perderProxima = "locacao_arquivar";
    const b = q("locacao-ciclo-arquivar")!;
    await act(async () => {
      fireEvent.click(b);
      fireEvent.click(b);
    });
    await ate(() => !!btn("Verificar situação"));
    expect(chamadasDe("locacao_arquivar")).toHaveLength(1);
    expect(f.arquivada).not.toBeNull(); // o efeito ocorreu
    expect(q("locacao-ciclo-msg")?.textContent).toContain("Sem resposta do servidor");
    expect(q("locacao-ciclo-arquivar")).toBeNull(); // sem nova intenção enquanto incerto
    banco.atraso.clear();
    await clicar(btn("Verificar situação"));
    await ate(() => /Arquivada\./.test(q("locacao-ciclo-msg")?.textContent ?? ""));
    const [c1, c2] = chamadasDe("locacao_arquivar");
    expect(c2.corpo).toEqual(c1.corpo); // mesma operação e revisão de origem
    expect(f.ciclo).toBe(1);
    expect(f.eventos.filter((e) => e.descricao.startsWith("Ficha arquivada"))).toHaveLength(1);
    // Reuso da operação com outra carga é recusado.
    await DIRETO_NEGADO(5, "locacao_reabrir", {
      id: f.id,
      revisao: f.revisao,
      operacao: c1.corpo.operacao,
    });
    expect(banco.externas).toBe(0);
  });

  it("4 · corrida com envio em 2 sessões: envio vence, exclusão recusada sem apagar; foco atualiza sem recarga", async () => {
    executados++;
    const f = nova(45);
    banco.fichas.set(f.id, f);
    await abrir(3, f.id);
    const revAba = f.revisao;
    expect(q("locacao-ciclo-excluir")).toBeTruthy();
    // Sessão B (outra aba do corretor) envia à gestora com a revisão vigente.
    const r = await outraSessao(3, "locacao_enviar_pre", { _id: f.id }, revAba);
    expect(r.status).toBe(200);
    await clicar(q("locacao-ciclo-excluir"));
    await clicar(q("locacao-ciclo-excluir-confirmar"));
    await ate(() => /Nada foi excluído/.test(q("locacao-ciclo-msg")?.textContent ?? ""));
    expect(q("locacao-ciclo-msg")?.textContent).toBe("Já foi enviada. Nada foi excluído.");
    expect(f.excluida).toBe(false);
    expect(f.etapa).toBe("aprovacao");
    expect(q("locacao-excluida")).toBeNull();
    await clicar(btn("Atualizar ficha"));
    await ate(() => !!q("locacao-ciclo-arquivar"));
    expect(q("locacao-ciclo-excluir")).toBeNull();
    // Sessão B (gestora) arquiva; a aba A atualiza ao voltar o foco, sem recarga manual.
    await outraSessao(5, "locacao_arquivar", { id: f.id, revisao: f.revisao, operacao: novaRev() });
    await focar();
    await ate(() => !!q("locacao-ciclo-arquivada"));
    expect(q("locacao-ciclo-arquivada")?.textContent).toContain("Arquivada · só consulta");
    expect(q("locacao-ciclo-arquivar")).toBeNull();
    // Aba velha (revisão anterior) não arquiva/reabre nada.
    await DIRETO_NEGADO(3, "locacao_reabrir", { id: f.id, revisao: revAba, operacao: novaRev() });
    expect(f.arquivada).not.toBeNull();
    expect(banco.externas).toBe(0);
  });

  it("5 · roteiro P3 completo na mesma LOC (da lista ao banco), com falha, correção e reenvio", async () => {
    executados++;
    const f = nova(46);
    banco.fichas.set(f.id, f);
    const excluirNegado = async () => {
      for (const n of [3, 1, 5])
        await DIRETO_NEGADO(n, "locacao_excluir", {
          id: f.id,
          revisao: f.revisao,
          confirmar: true,
          operacao: novaRev(),
        });
      expect(q("locacao-ciclo-excluir")).toBeNull();
    };
    // 1. enviar (corretor)
    await abrir(3, f.id);
    await clicar(q("locacao-pre-enviar"));
    await ate(() => f.etapa === "aprovacao");
    const primeira = f.primeira;
    expect(primeira).not.toBeNull();
    await excluirNegado();
    // 2. reprovar encerrando (gestora)
    await abrir(5, f.id);
    fireEvent.change(document.getElementById("motivo-gestora")!, {
      target: { value: "Conferir renda fictícia" },
    });
    await clicar(btn("Reprovar"));
    await ate(() => f.situacao === "encerrada");
    await ate(() => !!q("locacao-ciclo-encerrada"));
    expect(q("locacao-ciclo-encerrada")?.textContent).toContain(
      "primeiro arquive a ficha e depois reabra na Pré-análise",
    );
    await excluirNegado();
    // 3. arquivar em Encerradas (gestora): continua encerrada; o aviso P3 aparece antes do toque
    await clicar(q("locacao-ciclo-arquivar"));
    await ate(() => !!q("locacao-ciclo-p3"));
    expect(f.situacao).toBe("encerrada");
    expect(q("locacao-ciclo-p3")?.textContent).toBe(
      "Ao reabrir, o corretor poderá corrigir e reenviar. A reprovação ficará no histórico.",
    );
    expect(q("locacao-ciclo-reabrir")?.textContent).toContain("Reabrir na Pré-análise");
    await excluirNegado();
    // 4. reabrir na Pré-análise (gestora): mesma LOC, vez do corretor
    await clicar(q("locacao-ciclo-reabrir"));
    await ate(() => /Reaberta na Pré-análise/.test(q("locacao-ciclo-msg")?.textContent ?? ""));
    expect(q("locacao-ciclo-msg")?.textContent).toBe(
      "Reaberta na Pré-análise. Agora é a vez do corretor responsável.",
    );
    expect([f.situacao, f.etapa, f.devolvida, f.motivo]).toEqual([
      "ativa",
      "pre_analise",
      true,
      "Conferir renda fictícia",
    ]);
    expect(f.primeira).toBe(primeira);
    expect(chamadasDe("locacao_enviar_pre").filter((c) => c.ator !== 3)).toHaveLength(0); // ninguém enviou por ele
    // Lista: sai de Arquivadas/Encerradas, entra uma vez nas ativas.
    entrar(3);
    const lista = (await db.listarLocacoes()) as {
      id: string;
      situacao: string;
      ciclo: { arquivada: boolean };
    }[];
    expect(lista.filter((x) => x.id === f.id)).toHaveLength(1);
    expect(lista[0]).toMatchObject({ situacao: "ativa", ciclo: { arquivada: false } });
    await excluirNegado();
    // 5. corrigir (corretor): motivo junto da correção; salvar não envia
    await abrir(3, f.id);
    expect(corpo()).toContain("Conferir renda fictícia");
    expect(q("locacao-pre-enviar")?.textContent).toContain("Reenviar para Gestora");
    await clicar(btn("Salvar rascunho"));
    await pausa(150);
    expect(f.etapa).toBe("pre_analise");
    expect(f.devolvida).toBe(true);
    // tentativa sem requisitos e falha transacional: nada avança
    for (const k of ["requisitosOk", "falharEnvio"] as const) {
      if (k === "requisitosOk") f.requisitosOk = false;
      else {
        f.requisitosOk = true;
        f.falharEnvio = true;
      }
      await abrir(3, f.id);
      await clicar(q("locacao-pre-enviar"));
      await pausa(200);
      expect([f.etapa, f.devolvida]).toEqual(["pre_analise", true]);
    }
    f.falharEnvio = false;
    // 6. reenviar (corretor)
    await abrir(3, f.id);
    await clicar(q("locacao-pre-enviar"));
    await ate(() => f.etapa === "aprovacao");
    expect([f.devolvida, f.motivo]).toEqual([false, null]);
    await excluirNegado();
    // 7. aprovar (gestora)
    await abrir(5, f.id);
    await clicar(btn("Aprovar pré-análise"));
    await ate(() => f.etapa === "documentacao");
    // 8. arquivar (corretor) e 9. reabrir (corretor): retorno comum mantém a etapa
    await abrir(3, f.id);
    await clicar(q("locacao-ciclo-arquivar"));
    await ate(() => !!q("locacao-ciclo-reabrir"));
    expect(q("locacao-ciclo-p3")).toBeNull();
    await clicar(q("locacao-ciclo-reabrir"));
    await ate(() => /Etapa mantida/.test(q("locacao-ciclo-msg")?.textContent ?? ""));
    expect(q("locacao-ciclo-msg")?.textContent).toBe(
      "Ficha reaberta. Etapa mantida: Documentação.",
    );
    await excluirNegado();
    // Ao final: Documentação, 1ª data inalterada, 2 submissões, 1 reprovação da gestora, 1 reativação, 1 aprovação, 1 retorno comum.
    const d = (s: string) => f.eventos.filter((e) => e.descricao.startsWith(s));
    expect(f.etapa).toBe("documentacao");
    expect(f.primeira).toBe(primeira);
    expect(d("Pré-análise enviada à gestora")).toHaveLength(2);
    expect(d("Pré-análise REPROVADA e locação encerrada").map((e) => e.ator)).toEqual([5]);
    expect(d("Reaberta na Pré-análise")).toHaveLength(1);
    expect(d("Pré-análise aprovada")).toHaveLength(1);
    expect(d("Ficha reaberta: arquivada → ativa")).toHaveLength(1);
    expect(q("locacao-historico")?.textContent).toContain(
      "Pré-análise REPROVADA e locação encerrada: Conferir renda fictícia",
    );
    // Nova reprovação após reenvio segue a regra vigente (não reaproveita a decisão antiga).
    expect(f.decisao).not.toBeNull();
    expect(chamadasDe("locacao_excluir").filter((c) => c.ator === 0)).toHaveLength(0);
    expect(banco.externas).toBe(0);
  });

  it("6 · controle: reprovação que só devolve não é encerramento; devolvida e aprovada mantêm etapa e vez no retorno comum", async () => {
    executados++;
    banco.reprovadaVolta = true;
    const f = nova(47, { envio: "enviada", etapa: "aprovacao" });
    banco.fichas.set(f.id, f);
    await abrir(5, f.id);
    fireEvent.change(document.getElementById("motivo-gestora")!, {
      target: { value: "Ajustar renda fictícia" },
    });
    await clicar(btn("Reprovar"));
    await ate(() => f.devolvida);
    expect(f.situacao).toBe("ativa");
    await abrir(3, f.id);
    const etapaDesde = f.etapa_desde;
    await clicar(q("locacao-ciclo-arquivar"));
    await ate(() => !!q("locacao-ciclo-reabrir"));
    expect(q("locacao-ciclo-reabrir")?.textContent?.trim()).toBe("Reabrir"); // não é P3
    await clicar(q("locacao-ciclo-reabrir"));
    await ate(() => /Etapa mantida/.test(q("locacao-ciclo-msg")?.textContent ?? ""));
    expect([f.etapa, f.devolvida, f.motivo, f.etapa_desde]).toEqual([
      "pre_analise",
      true,
      "Ajustar renda fictícia",
      etapaDesde,
    ]);
    expect(f.eventos.some((e) => e.descricao.startsWith("Reaberta na Pré-análise"))).toBe(false);
    // Aprovada em Documentação continua aprovada após 2 ciclos.
    const g = nova(48, { envio: "enviada", etapa: "documentacao" });
    banco.fichas.set(g.id, g);
    for (let i = 0; i < 2; i++) {
      await abrir(1, g.id);
      await clicar(q("locacao-ciclo-arquivar"));
      await ate(() => !!q("locacao-ciclo-reabrir"));
      await clicar(q("locacao-ciclo-reabrir"));
      await ate(() => !!q("locacao-ciclo-arquivar"));
    }
    expect([g.etapa, g.situacao, g.ciclo]).toEqual(["documentacao", "ativa", 2]);
    expect(chamadasDe("locacao_gestora_decidir").filter((c) => c.corpo._id === g.id)).toHaveLength(
      0,
    );
    expect(banco.externas).toBe(0);
  });

  it("7 · arquivada: histórico e consulta preservados, sem edição/links/envios; imóvel e financeiro intactos", async () => {
    executados++;
    const f = nova(49, {
      envio: "enviada",
      etapa: "chaves",
      chave_em: "2026-12-14T12:00:00.000Z",
      financeiro: { comissao: 1500 },
    });
    banco.fichas.set(f.id, f);
    const fin = JSON.stringify([f.chave_em, f.financeiro]);
    await abrir(1, f.id);
    await clicar(q("locacao-ciclo-arquivar"));
    await ate(() => !!q("locacao-ciclo-arquivada"));
    expect(q("locacao-ciclo-arquivada")?.textContent).toContain(
      "Edição, links e envios suspensos. O financeiro e a situação do imóvel não mudaram.",
    );
    for (const t of [
      "Salvar rascunho",
      "Enviar",
      /Gerar link/,
      /Pedir troca/,
      /Trocar garantia/,
      "Registrar entrega das chaves",
    ])
      expect(screen.queryByRole("button", { name: t })).toBeNull();
    expect(q("locacao-historico")?.textContent).toContain("Ficha arquivada: ativa → arquivada");
    expect(JSON.stringify([f.chave_em, f.financeiro])).toBe(fin);
    // Escritas diretas negadas em arquivo (pré, decisão, troca) sem efeito.
    const antes = foto(f);
    await DIRETO_NEGADO(1, "locacao_salvar_pre", { _id: f.id, _dados: {} });
    await DIRETO_NEGADO(5, "locacao_gestora_decidir", { _id: f.id, _aprovar: true, _motivo: null });
    await DIRETO_NEGADO(3, "locacao_troca_pedir", { _id: f.id, _dados: {} });
    expect(foto(f)).toBe(antes);
    // Reabrir comum: chave e financeiro iguais, sem aviso (server function de avisos com trava desligada).
    await clicar(q("locacao-ciclo-reabrir"));
    await ate(() => !!q("locacao-ciclo-arquivar"));
    expect(JSON.stringify([f.chave_em, f.financeiro])).toBe(fin);
    expect(chamadasDe("locacao_avisos_pode")).toHaveLength(0);
    // Erro de leitura: Tentar de novo, sem vazio falso; ação sem revisão não vira botão.
    banco.fichas.delete(f.id);
    await abrir(1, f.id);
    expect(btn("Tentar de novo")).toBeTruthy();
    expect(q("locacao-ciclo")).toBeNull();
    const { lerLocacao } = await import("@/lib/locacao");
    const semRev = lerLocacao({
      id: f.id,
      ciclo: { arquivada: false, envio: "enviada", arquivar: true, revisao: null },
    });
    expect(semRev.ciclo?.arquivar).toBe(false);
    const incoerente = lerLocacao({
      id: f.id,
      ciclo: { arquivada: true, envio: "nunca", excluir: true, revisao: novaRev() },
    });
    expect(incoerente.ciclo?.excluir).toBe(false);
    expect(banco.externas).toBe(0);
  });

  it("8 · Chrome real 390 e 1280 px com CSS do app: sem rolagem lateral, toques ≥44 px e texto ≥16 px", async () => {
    executados++;
    const f = nova(50, {
      envio: "enviada",
      etapa: "aprovacao",
      situacao: "encerrada",
      decisao: 999,
      arquivada: "2026-12-12T12:00:00.000Z",
      ciclo: 1,
    });
    banco.fichas.set(f.id, f);
    await abrir(5, f.id);
    expect(q("locacao-ciclo-reabrir")?.textContent).toContain("Reabrir na Pré-análise");
    const html = q("locacao-ciclo")!.outerHTML;
    const css = await cssReal(html);
    for (const largura of [390, 1280]) {
      const m = medir(html, css, largura);
      expect(m.viewport).toBe(largura);
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
      expect(m.botoes).toBeGreaterThan(0);
      expect(m.menorBotao).toBeGreaterThanOrEqual(44);
      expect(m.menorLargura).toBeGreaterThanOrEqual(44);
      expect(m.menorTexto).toBeGreaterThanOrEqual(16);
    }
    // Controle: a medida acusa rolagem e botão pequeno quando existem.
    const ruim = html
      .replace('data-testid="locacao-ciclo"', 'data-testid="locacao-ciclo" style="width:2000px"')
      .replace(/min-h-11/g, "h-8");
    const m = medir(ruim, await cssReal(ruim), 390);
    expect(m.scrollWidth).toBeGreaterThan(390);
    expect(m.menorBotao).toBeLessThan(44);
    expect(banco.externas).toBe(0);
  });
});

async function cssReal(html: string): Promise<string> {
  const { compile } = await import("@tailwindcss/node");
  const raiz = process.cwd();
  const c = await compile(readFileSync(path.join(raiz, "src/styles.css"), "utf8"), {
    base: path.join(raiz, "src"),
    onDependency: () => {},
  });
  const classes = new Set<string>();
  for (const m of html.matchAll(/class="([^"]*)"/g))
    for (const x of m[1].split(/\s+/)) if (x) classes.add(x.replace(/&amp;/g, "&"));
  return c.build([...classes]);
}
const CHROME = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
].find((c) => existsSync(c));
type Medida = {
  viewport: number;
  clientWidth: number;
  scrollWidth: number;
  botoes: number;
  menorBotao: number;
  menorLargura: number;
  menorTexto: number;
};
function medir(corpoHtml: string, css: string, largura: number): Medida {
  if (!CHROME)
    throw new Error("Chrome não encontrado: o cenário 8 precisa de navegador real (não pula).");
  const interno = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main><div class="mx-auto max-w-6xl p-4 md:p-8">${corpoHtml}</div></main></body></html>`;
  const js = `window.addEventListener('load',()=>{const f=document.querySelector('iframe'),d=f.contentDocument,w=f.contentWindow;
  const area=d.querySelector('[data-testid="locacao-ciclo"]');const out=document.querySelector('output');
  if(!area){out.textContent=JSON.stringify({erro:'sem painel'});return;}
  const r=[...area.querySelectorAll('a,button')].map(e=>e.getBoundingClientRect());
  const textos=[...area.querySelectorAll('p,button')].filter(e=>e.textContent.trim()).map(e=>parseFloat(w.getComputedStyle(e).fontSize));
  out.textContent=JSON.stringify({viewport:w.innerWidth,clientWidth:d.documentElement.clientWidth,scrollWidth:d.documentElement.scrollWidth,
  botoes:r.length,menorBotao:Math.min(...r.map(x=>x.height)),menorLargura:Math.min(...r.map(x=>x.width)),menorTexto:Math.min(...textos)});});`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "locacao-f4-"));
  try {
    const pagina = path.join(pasta, "m.html");
    writeFileSync(
      pagina,
      `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><iframe width="${largura}" height="900" style="border:0;display:block" srcdoc="${esc(interno)}"></iframe><output></output><script>${js}</script>`,
    );
    const saida = execFileSync(
      CHROME,
      [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        `--user-data-dir=${path.join(pasta, "perfil")}`,
        `--window-size=${largura + 40},1000`,
        "--virtual-time-budget=5000",
        "--dump-dom",
        pathToFileURL(pagina).href,
      ],
      { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const bruto = /<output>([\s\S]*?)<\/output>/.exec(saida)?.[1];
    if (!bruto) throw new Error("Chrome não devolveu a medida");
    const m = JSON.parse(
      bruto
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    );
    if (m.erro) throw new Error(m.erro);
    return m as Medida;
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
