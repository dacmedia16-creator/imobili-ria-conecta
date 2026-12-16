// F3b (t_fee4419c): rota real das 3 funções da tela do lote (previaLote / iniciarLote / estadoLote),
// pelo modelo-rota-real do kit: supabase-js de verdade, só o transporte (fetch) é fictício.
// Matriz M = 20 atores × 5 casos (A–E) = 100, mais 5 rótulos de jornada = 105.
// Formato real do banco: com a chave desligada, estado() devolve o objeto completo com
// estado:'desligado' e lote:null (nunca só {impedimento:'desligado'}).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGEM = "https://teste.invalid";
let atual: SupabaseClient | null = null;
vi.mock("@/integrations/supabase/client", () => ({
  supabase: new Proxy(
    {},
    { get: (_t, prop) => (atual as unknown as Record<string | symbol, unknown>)[prop] },
  ),
}));
const externo = vi.fn(() => {
  throw Error("fora do laboratório");
});
vi.stubGlobal("fetch", externo);

const { previaLote, iniciarLote, estadoLote } = await import("@/lib/leads-reativo-db");
const { ErroLote, ehEstado, ehPrevia } = await import("@/lib/leads-reativo-lote");

const ATORES = [
  "titular",
  "admin",
  "super_admin",
  "gestor",
  "team_leader",
  "staff",
  "juridico",
  "financeiro",
  "lancamento",
  "fotografo",
  "locacao",
  "contratos",
  "corretor_locacao",
  "gestora",
  "vistoria",
  "corretor",
  "outro_titular",
  "plataforma",
  "outra_org",
  "anon",
];
const ID_A = "10000000-0000-4000-8000-00000000000a";
const ID_B = "10000000-0000-4000-8000-00000000000b";
const REV = "20000000-0000-4000-8000-000000000001";
const LOTE = "30000000-0000-4000-8000-000000000001";
const ESTADO_BASE = {
  lote: null,
  total: 0,
  restantes: 0,
  bloqueados: 0,
  aceitos: 0,
  falhas: 0,
  inconclusivos: 0,
  comprometidos: 0,
  chips: [],
  estado: "selecao",
  proxima: null,
  motivos: {},
};
const ESTADO_LOTE = {
  ...ESTADO_BASE,
  lote: LOTE,
  total: 1,
  restantes: 1,
  comprometidos: 1,
  estado: "horario",
};
const PREVIA_VAZIA = {
  opcoes: [{ id: ID_A, nome: "Ana Fictícia", data_arquivo: "2026-12-14T12:00:00Z" }],
  exclusoes: { historico: 2 },
  selecionados: [],
  saldo: 50,
  impedimento: "vazio",
  revisao: null,
};
const PREVIA_A = {
  ...PREVIA_VAZIA,
  selecionados: [{ id: ID_A, nome: "Ana Fictícia", primeira: "Olá, Ana!", lembrete: "Oi" }],
  impedimento: null,
  revisao: REV,
};

type Resp = { status: number; body: unknown };
type Chamada = { rota: string; auth: string | null; corpo: unknown };
let chamadas: Chamada[] = [];
let banco: (rota: string, corpo: unknown, ator: string) => Resp = () => ({ status: 404, body: {} });

function entrarComo(ator: string) {
  const auth = `Bearer ${ator === "anon" ? "publica" : `jwt.${ator}.teste`}`;
  const rede = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    expect(url.startsWith(`${ORIGEM}/rest/v1/rpc/`)).toBe(true);
    expect(init?.method).toBe("POST");
    const rota = url.slice(`${ORIGEM}/rest/v1/rpc/`.length);
    const corpo = init?.body ? JSON.parse(String(init.body)) : {};
    chamadas.push({ rota, auth: new Headers(init?.headers).get("authorization"), corpo });
    const r = banco(rota, corpo, ator);
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  });
  atual = createClient(ORIGEM, "publica", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: ator === "anon" ? {} : { Authorization: auth },
      fetch: rede as unknown as typeof fetch,
    },
  });
  return auth;
}
const negado = { status: 403, body: { code: "42501", message: "acesso negado" } };
const soTitular = (ator: string, ok: unknown): Resp =>
  ator === "titular" ? { status: 200, body: ok } : negado;

const CASOS = [
  { id: "A", nome: "previa vazia (abrir o painel)" },
  { id: "B", nome: "previa com A (texto efetivo)" },
  { id: "C", nome: "iniciar a revisão conferida" },
  { id: "D", nome: "estado do lote em andamento" },
  { id: "E", nome: "estado com a chave desligada (formato real)" },
] as const;

let total = 0;
beforeEach(() => {
  chamadas = [];
  banco = (rota, corpo, ator) => {
    if (rota === "lead_reativo_lote_previa")
      return soTitular(ator, (corpo as { _ids: string[] })._ids.length ? PREVIA_A : PREVIA_VAZIA);
    if (rota === "lead_reativo_lote_iniciar") return soTitular(ator, ESTADO_LOTE);
    if (rota === "lead_reativo_lote_estado") return soTitular(ator, ESTADO_LOTE);
    return { status: 404, body: {} };
  };
});
afterAll(() => {
  vi.unstubAllGlobals();
  expect(externo).not.toHaveBeenCalled();
  expect(total).toBe(105);
});

async function executar(caso: string) {
  switch (caso) {
    case "A":
      return previaLote([]);
    case "B":
      return previaLote([ID_A]);
    case "C":
      return iniciarLote(REV);
    case "D":
      return estadoLote();
    default:
      return estadoLote();
  }
}

describe("rota real × matriz 20 atores × 5 casos", () => {
  for (const ator of ATORES)
    for (const caso of CASOS) {
      it(`${ator} ${caso.id} — ${caso.nome}`, async () => {
        const auth = entrarComo(ator);
        if (caso.id === "E")
          banco = (_r, _c, a) => soTitular(a, { ...ESTADO_BASE, estado: "desligado", lote: null });
        const titular = ator === "titular";
        const p = executar(caso.id);
        if (!titular) {
          const erro = await p.catch((e) => e);
          expect(erro).toBeInstanceOf(ErroLote);
          expect((erro as InstanceType<typeof ErroLote>).semAcesso).toBe(true);
        } else {
          const r = await p;
          if (caso.id === "A") {
            expect(ehPrevia(r) && r.opcoes).toEqual(PREVIA_VAZIA.opcoes);
            expect(ehPrevia(r) && r.saldo).toBe(50);
            expect(chamadas[0].corpo).toEqual({ _ids: [] });
          } else if (caso.id === "B") {
            expect(ehPrevia(r) && r.selecionados[0].primeira).toBe("Olá, Ana!");
            expect(ehPrevia(r) && r.revisao).toBe(REV);
            expect(chamadas[0].corpo).toEqual({ _ids: [ID_A] });
          } else if (caso.id === "C") {
            expect(ehEstado(r) && r.lote).toBe(LOTE);
            expect(chamadas[0].corpo).toEqual({ _revisao: REV });
          } else if (caso.id === "D") {
            expect(ehEstado(r) && r.comprometidos).toBe(1);
            expect(ehEstado(r) && r.estado).toBe("horario");
          } else {
            expect(ehEstado(r)).toBe(true);
            expect(ehEstado(r) && r.estado).toBe("desligado");
            expect(ehEstado(r) && r.lote).toBeNull();
          }
        }
        // sempre com o JWT de quem age, uma chamada só
        expect(chamadas).toHaveLength(1);
        expect(chamadas[0].auth).toBe(auth);
        total++;
      });
    }
});

describe("rótulos das 5 jornadas (funções reais da tela)", () => {
  it("J1 marcar A e B, desmarcar B, conferir A e iniciar uma vez", async () => {
    entrarComo("titular");
    const ab = await previaLote([ID_A, ID_B]);
    const a = await previaLote([ID_A]);
    expect(ehPrevia(ab) && ehPrevia(a) && a.selecionados.map((s) => s.id)).toEqual([ID_A]);
    const r = await iniciarLote(REV);
    expect(ehEstado(r) && r.lote).toBe(LOTE);
    expect(chamadas.map((c) => c.rota)).toEqual([
      "lead_reativo_lote_previa",
      "lead_reativo_lote_previa",
      "lead_reativo_lote_iniciar",
    ]);
    total++;
  });
  it("J2 vazio e erro de leitura (500) nunca viram lista vazia nem sem acesso", async () => {
    entrarComo("titular");
    banco = () => ({ status: 500, body: { code: "XX000", message: "falha simulada" } });
    for (const f of [() => previaLote([]), () => estadoLote()]) {
      const erro = await f().catch((e) => e);
      expect(erro).toBeInstanceOf(ErroLote);
      expect((erro as InstanceType<typeof ErroLote>).semAcesso).toBe(false);
    }
    banco = () => ({ status: 200, body: { opcoes: "x" } });
    await expect(previaLote([])).rejects.toBeInstanceOf(ErroLote);
    total++;
  });
  it("J3 mudança de titular no meio: a próxima chamada vira sem acesso", async () => {
    entrarComo("titular");
    await expect(previaLote([ID_A])).resolves.toBeTruthy();
    entrarComo("outro_titular");
    const erro = await previaLote([ID_A]).catch((e) => e);
    expect((erro as InstanceType<typeof ErroLote>).semAcesso).toBe(true);
    total++;
  });
  it("J4 toque duplo e recarga: a mesma revisão devolve o mesmo lote", async () => {
    entrarComo("titular");
    const [x, y] = await Promise.all([iniciarLote(REV), iniciarLote(REV)]);
    const z = await estadoLote();
    expect(ehEstado(x) && ehEstado(y) && ehEstado(z) && [x.lote, y.lote, z.lote]).toEqual([
      LOTE,
      LOTE,
      LOTE,
    ]);
    expect(
      chamadas.every(
        (c) => c.corpo === undefined || JSON.stringify(c.corpo) !== '{"_revisao":"outra"}',
      ),
    ).toBe(true);
    total++;
  });
  it("J5 espera × falha × encerrado e recusas (iniciar devolve só o impedimento)", async () => {
    entrarComo("titular");
    for (const estado of ["horario", "intervalo", "cota", "pausa", "andamento", "encerrado"]) {
      banco = () => ({ status: 200, body: { ...ESTADO_LOTE, estado, falhas: 1 } });
      const r = await estadoLote();
      expect(ehEstado(r) && [r.estado, r.falhas]).toEqual([estado, 1]);
    }
    banco = () => ({ status: 200, body: { impedimento: "revisao" } });
    const rec = await iniciarLote(REV);
    expect(ehEstado(rec)).toBe(false);
    expect(rec).toEqual({ impedimento: "revisao" });
    total++;
  });
});
