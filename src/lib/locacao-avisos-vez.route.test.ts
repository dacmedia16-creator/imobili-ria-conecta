// Kit modelo-rota-real (F2A · avisos de mudança de vez, t_cb2d39b9). ENTRADAS REAIS: a server function da aba
// (enviarAvisosLocacao, validador e handler reais) e o handler POST real da rota /api/leads/reengajar (pg_cron),
// com depsReengajarReais → consumidor real avisosVezRodada → enviarFilaLocacao. supabase-js real (usuário e
// service_role de client.server.ts). Só a REDE é fictícia: um "banco" com o contrato F1 (fila/retomar do
// locacao_ciclo_servico, reserva com loc_ciclo.valido, concluir, ACL da tabela só service_role) e o transporte
// ZionTalk simulado. Nenhuma rede externa, nenhum envio real. O oráculo das regras do banco é a suíte SQL F1.
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://avisos-vez.invalid";
const SERVICO = "sb_secret_ficticia";
const PUB = "sb_publishable_ficticia";
const SEGREDO = "S".repeat(40);
vi.stubEnv("SUPABASE_URL", URL_SB);
vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", SERVICO);
vi.stubEnv("ENTRAR_COMO_LIDERES", "");
vi.stubEnv("LEADS_IA_ENVIO_REAL", "");
vi.stubEnv("LEADS_IA_REENGAJAR_SEGREDO", SEGREDO);
vi.stubEnv("ZIONTALK_API_KEY", "chave-ficticia");
vi.stubEnv("LOCACAO_AVISOS_WHATSAPP", "on");

const ORG = "0a000000-0000-4000-8000-00000000000a";
const LOC = "10000000-0000-4000-8000-000000000001";
const ZION = "https://app.ziontalk.com/api/send_message/";

const matriz = [
  "Administrador",
  "Administrador principal",
  "Corretor responsável",
  "Outro corretor",
  "Gestora",
  "Contratos",
  "Vistoria",
  "Quem pediu",
  "Staff",
  "Financeiro global",
  "Financeiro só Locação",
  "Gestor líder",
  "Team Leader líder",
  "Gestor não líder",
  "TL não líder",
  "Jurídico",
  "Administrador de B",
  "Sem login",
  "Inativo",
  "Módulo desligado",
] as const;
/** Quem enxerga a ficha (coluna L/H da matriz): V, P (próprio) e E (líder do titular). */
const VE = new Set([1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 13]);
// Pessoas extras: 21 = 2ª gestora (inativa), 22 = titular só-Locação, 23 = gestora titular sem papel corretor,
// 24 = 3ª gestora ativa.
const GESTORAS = [5, 21, 24];

// ------------------------------------------------------------------ createServerFn real (validador + handler)
let contextoAtual: { supabase: unknown; userId: string; claims: Record<string, unknown> } | null =
  null;
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validar: (x: unknown) => unknown = (x) => x;
    let autenticada = false;
    const b = {
      middleware: () => ((autenticada = true), b),
      validator: (v: (x: unknown) => unknown) => ((validar = v), b),
      inputValidator: (v: (x: unknown) => unknown) => ((validar = v), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) => {
          if (autenticada && !contextoAtual)
            throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validar(data), context: contextoAtual });
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://app.invalid"),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

// ------------------------------------------------------------------ "banco" fictício com o contrato F1
type Aviso = {
  id: string;
  evento: string;
  chave: string;
  destinatario: number;
  status: string;
  criado: number;
  reservado: number | null;
  texto: string;
  erro: string | null;
  tentativas: number;
};
type Estado = {
  situacao: "ativa" | "encerrada";
  etapa: string;
  devolvida: boolean;
  arquivada: boolean;
  ciclo: number;
  submissao: number;
  reativada: boolean;
  corretor: number;
  porta: boolean;
  modulo: boolean;
};
let st: Estado;
let avisos: Aviso[];
let inativos: Set<number>;
let semWhats: Set<number>;
let enviados: { para: number; msg: string }[];
let transporte: "ok" | "429" | "500" | "timeout";
let chamadas: { rpc: string; servico: boolean }[];
let leiturasDiretas: { quem: string; status: number }[];
let externas = 0;
let executados = 0;
let filaFora = false;
const agora = () => Date.now();
const H24 = 24 * 3600 * 1000;

const subDe = (n: number) => `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nDe = (sub: string) => Number(sub.slice(-12));
const telDe = (n: number) => `1590000${String(n).padStart(4, "0")}`;
function jwt(n: number) {
  return [
    btoa('{"alg":"HS256"}'),
    btoa(JSON.stringify({ sub: subDe(n), exp: 4102444800 })),
    btoa("t"),
  ]
    .map((x) => x.replaceAll("=", ""))
    .join(".");
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const negar = () => json({ code: "42501", message: "permission denied" }, 403);

const ativo = (n: number) => !inativos.has(n) && st.modulo;
const chaveAtual = (ev: string, dest: number) =>
  `${LOC}:${ev}:${st.ciclo}:${st.submissao}:${subDe(dest)}`;
/** loc_ciclo.valido */
function valido(a: Aviso) {
  if (!["correcao_pre", "reenvio_pre"].includes(a.evento)) return true;
  return (
    st.porta &&
    !st.arquivada &&
    st.situacao === "ativa" &&
    ativo(a.destinatario) &&
    a.chave === chaveAtual(a.evento, a.destinatario) &&
    ((a.evento === "correcao_pre" &&
      st.corretor === a.destinatario &&
      st.etapa === "pre_analise" &&
      st.devolvida) ||
      (a.evento === "reenvio_pre" && st.etapa === "aprovacao" && GESTORAS.includes(a.destinatario)))
  );
}
/** loc_ciclo.aviso: insert … on conflict(chave) do nothing */
function gerar(ev: "correcao_pre" | "reenvio_pre") {
  const dest = ev === "correcao_pre" ? [st.corretor] : GESTORAS;
  for (const d of dest.filter(ativo)) {
    const chave = chaveAtual(ev, d);
    if (avisos.some((a) => a.chave === chave)) continue;
    avisos.push({
      id: crypto.randomUUID(),
      evento: ev,
      chave,
      destinatario: d,
      status: "pendente",
      criado: agora(),
      reservado: null,
      texto:
        ev === "correcao_pre"
          ? "Reaberta na Pré-análise. Corrija os dados e reenvie à gestora."
          : "Pré-análise reenviada. Confira para decidir.",
      erro: null,
      tentativas: 0,
    });
  }
}
// Transições do F1 (feitas pelo banco, fora destas rotas): só mudam o estado que o contrato expõe.
function reprovarEncerrando() {
  Object.assign(st, { situacao: "encerrada", etapa: "aprovacao", devolvida: false });
}
function arquivar() {
  for (const a of avisos) if (["pendente", "falhou"].includes(a.status)) a.status = "expirado";
  st.arquivada = true;
  st.ciclo++;
}
function reabrir() {
  const p3 = st.situacao === "encerrada";
  st.arquivada = false;
  if (p3) {
    Object.assign(st, {
      situacao: "ativa",
      etapa: "pre_analise",
      devolvida: true,
      reativada: true,
    });
    gerar("correcao_pre");
  }
}
function reenviar() {
  Object.assign(st, { etapa: "aprovacao", devolvida: false, submissao: st.submissao + 1 });
  if (st.reativada) gerar("reenvio_pre");
}
/** Devolução comum pela gestora (F1): volta à Pré-análise; o reenvio_pre ainda pendente fica obsoleto. */
function devolverPelaGestora() {
  Object.assign(st, { etapa: "pre_analise", devolvida: true });
}
function legado(evento: string, texto = "Pendencia: conferir documento.") {
  avisos.push({
    id: crypto.randomUUID(),
    evento,
    chave: `${LOC}:${evento}:${crypto.randomUUID()}`,
    destinatario: st.corretor,
    status: "pendente",
    criado: agora(),
    reservado: null,
    texto,
    erro: null,
    tentativas: 0,
  });
}

function rpcServico(nome: string, corpo: Record<string, unknown>) {
  if (nome === "locacao_ciclo_servico") {
    if (corpo.modo === "fila") {
      if (filaFora) return json({ code: "57014", message: "fora" }, 503);
      const ok = avisos.some(
        (a) =>
          ["correcao_pre", "reenvio_pre"].includes(a.evento) &&
          a.status === "pendente" &&
          a.criado >= agora() - H24 &&
          valido(a),
      );
      return json(ok ? [LOC] : []);
    }
    if (corpo.modo === "retomar") {
      const a = avisos.find((x) => x.id === corpo.chave);
      if (
        !a ||
        st.arquivada ||
        a.status !== "falhou" ||
        !["correcao_pre", "reenvio_pre"].includes(a.evento) ||
        !valido(a) ||
        a.criado < agora() - H24
      )
        return negar();
      a.status = "pendente";
      a.erro = null;
      return json({ ok: true });
    }
    return negar();
  }
  if (nome === "locacao_avisos_reservar") {
    if (corpo._id !== LOC || st.situacao !== "ativa" || st.arquivada) return json([]);
    for (const a of avisos)
      if (a.status === "pendente" && a.criado < agora() - H24) a.status = "expirado";
    const alvo = avisos
      .filter((a) => a.status === "pendente" && valido(a))
      .slice(0, Math.min(5, Number(corpo._limite) || 5));
    return json(
      alvo.map((a) => {
        a.status = "enviando";
        a.tentativas++;
        a.reservado = agora();
        return {
          aviso_id: a.id,
          evento: a.evento,
          texto: a.texto,
          codigo: "LOC-0041",
          endereco: null,
          telefone: telDe(a.destinatario),
          ativo:
            !inativos.has(a.destinatario) &&
            (st.corretor === a.destinatario || a.evento === "reenvio_pre"),
          quer_whatsapp: !semWhats.has(a.destinatario),
          locacao_id: LOC,
          organization_id: ORG,
        };
      }),
    );
  }
  if (nome === "locacao_avisos_concluir") {
    const a = avisos.find((x) => x.id === corpo._aviso && x.status === "enviando");
    if (!a) return json(false);
    a.status = String(corpo._status);
    a.erro = (corpo._erro as string | null) ?? null;
    return json(true);
  }
  // Demais RPCs da rodada do pg_cron (leads, vistoria): nada a fazer neste recorte.
  if (nome.startsWith("lead_") || nome === "locacao_vistoria_lembretes_gerar") return json([]);
  return negar();
}

const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : null;
  const url = String(req ? req.url : input);
  const h = new Headers(req?.headers);
  new Headers(init?.headers).forEach((v, k) => h.set(k, v));
  if (url === ZION) {
    // Transporte simulado: nunca sai para a rede.
    const corpo = new URLSearchParams(String(init?.body));
    if (transporte === "timeout") {
      const e = new Error("tempo");
      e.name = "TimeoutError";
      throw e;
    }
    if (transporte === "ok")
      enviados.push({
        para: Number(String(corpo.get("mobile_phone")).slice(-4)),
        msg: String(corpo.get("msg")),
      });
    return new Response(`falha 15 99999-0000`, {
      status: transporte === "ok" ? 201 : Number(transporte),
    });
  }
  if (!url.startsWith(URL_SB)) {
    externas++;
    return json({}, 599);
  }
  const auth = h.get("authorization");
  const ehServico = h.get("apikey") === SERVICO && !auth;
  const rota = url.slice(URL_SB.length).split("?")[0];
  const corpo = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : {};
  if (rota.startsWith("/rest/v1/rpc/")) {
    const nome = rota.slice("/rest/v1/rpc/".length);
    chamadas.push({ rpc: nome, servico: ehServico });
    if (ehServico) return rpcServico(nome, corpo);
    const n = auth?.startsWith("Bearer ") ? whoFromJwt(auth.slice(7)) : null;
    if (nome === "platform_current_org") return json(null);
    if (nome === "locacao_avisos_pode")
      return json(n !== null && VE.has(n) && st.modulo && !inativos.has(n) && !st.arquivada);
    // Fila, serviço e reserva: só service_role (ACL do F1). Usuário e anon → 42501.
    leiturasDiretas.push({ quem: `rpc:${nome}`, status: 403 });
    return negar();
  }
  if (rota === "/rest/v1/locacao_avisos") {
    if (!ehServico) {
      leiturasDiretas.push({ quem: "tabela", status: 403 });
      return negar();
    }
    const q = new URL(url).searchParams;
    const evs = (q.get("evento") ?? "").replace(/^in\.\(|\)$/g, "").split(",");
    const sts = (q.get("status") ?? "").replace(/^in\.\(|\)$/g, "").split(",");
    const desde = Date.parse((q.get("criado_em") ?? "gte.1970-01-01").slice(4));
    const linhas = avisos.filter(
      (a) => evs.includes(a.evento) && sts.includes(a.status) && a.criado >= desde,
    );
    return json(linhas.slice(0, 1).map((a) => ({ id: a.id })));
  }
  externas++;
  return json({}, 404);
});
function whoFromJwt(t: string): number | null {
  try {
    return nDe(JSON.parse(atob(t.split(".")[1])).sub);
  } catch {
    return null;
  }
}
vi.stubGlobal("fetch", fetchFalso);

const { enviarAvisosLocacao } = await import("@/lib/locacao-avisos.functions");
const { Route } = await import("@/routes/api/leads/reengajar");
type Fn<T = Record<string, unknown>> = (a: { data: unknown }) => Promise<T>;
const aba = enviarAvisosLocacao as unknown as Fn<{ enviados: number; desligado?: boolean }>;
type Handler = (ctx: { request: Request }) => Promise<Response>;
const POST = (Route.options as unknown as { server: { handlers: Record<string, Handler> } }).server
  .handlers.POST;
/** Rodada do pg_cron (/api/leads/reengajar) com o segredo: entrada real do consumidor interno. */
const rodada = async () => {
  const r = await POST({
    request: new Request("https://app.invalid/api/leads/reengajar", {
      method: "POST",
      headers: { "x-leads-ia-segredo": SEGREDO },
    }),
  });
  expect(r.status).toBe(200);
};

function clienteDe(n: number | null) {
  return createClient(URL_SB, PUB, {
    global: n === null ? {} : { headers: { Authorization: `Bearer ${jwt(n)}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
function loginComo(n: number | null) {
  if (n === null || n === 18) return void (contextoAtual = null);
  contextoAtual = {
    userId: subDe(n),
    claims: { sub: subDe(n), role: "authenticated" },
    supabase: clienteDe(n),
  };
}
const vez = (ev: string) => avisos.filter((a) => a.evento === ev);
const status = () => avisos.map((a) => `${a.evento}:${a.destinatario}:${a.status}`).sort();
/** P3 completo até a reativação: enviar (submissão 1) → reprovar encerrando → arquivar → reabrir. */
function ateReativar() {
  reprovarEncerrando();
  arquivar();
  reabrir();
}

beforeEach(() => {
  st = {
    situacao: "ativa",
    etapa: "aprovacao",
    devolvida: false,
    arquivada: false,
    ciclo: 0,
    submissao: 1,
    reativada: false,
    corretor: 3,
    porta: true,
    modulo: true,
  };
  avisos = [];
  inativos = new Set([19, 21]);
  semWhats = new Set();
  enviados = [];
  transporte = "ok";
  chamadas = [];
  leiturasDiretas = [];
  externas = 0;
  filaFora = false;
  contextoAtual = null;
  vi.stubEnv("LOCACAO_AVISOS_WHATSAPP", "on");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(executados).toBe(26);
});

describe("Locação F2A · avisos de mudança de vez: entradas reais, transporte simulado", () => {
  // 20 × 1: com um aviso de correção pendente, NENHUM ator o consome pela aba nem lê a fila diretamente.
  matriz.forEach((papel, i) => {
    const n = i + 1;
    it(`aba não consome aviso de vez e fila só do serviço: ${papel}`, async () => {
      ateReativar();
      if (n === 20) st.modulo = false;
      const antes = status();
      loginComo(n);
      if (n === 18) {
        await expect(aba({ data: { locacaoId: LOC } })).rejects.toThrow("Unauthorized");
      } else {
        const r = await aba({ data: { locacaoId: LOC } });
        expect(r.enviados).toBe(0);
      }
      // Sem reserva nem transporte; o aviso continua para o consumidor interno.
      expect(chamadas.some((c) => c.rpc === "locacao_avisos_reservar")).toBe(false);
      expect(enviados).toEqual([]);
      expect(status()).toEqual(antes);
      // Quem não vê a ficha não passa da guarda (nenhuma chamada privilegiada).
      if (!VE.has(n) || n === 20) expect(chamadas.filter((c) => c.servico)).toEqual([]);
      // Leitura direta da fila e do serviço pelo próprio ator (ou anon): 42501, sem dados.
      const u = clienteDe(n === 18 ? null : n);
      const t = await u.from("locacao_avisos").select("*");
      const f = await u.rpc("locacao_ciclo_servico", { id: null, modo: "fila", chave: null });
      const rt = await u.rpc("locacao_ciclo_servico", {
        id: null,
        modo: "retomar",
        chave: avisos[0]?.id ?? null,
      });
      expect([t.error?.code, f.error?.code, rt.error?.code]).toEqual(["42501", "42501", "42501"]);
      expect([t.data, f.data, rt.data]).toEqual([null, null, null]);
      expect(status()).toEqual(antes);
      expect(externas).toBe(0);
      executados++;
    });
  });

  it("P3: reativação avisa só o titular ativo atual (corretor, só-Locação, gestora sem papel corretor), sem substituto", async () => {
    for (const titular of [3, 22, 23]) {
      avisos = [];
      enviados = [];
      st = { ...st, situacao: "ativa", etapa: "aprovacao", devolvida: false, arquivada: false };
      st.corretor = titular;
      st.reativada = false;
      ateReativar();
      expect(vez("correcao_pre").map((a) => a.destinatario)).toEqual([titular]);
      expect(vez("reenvio_pre")).toEqual([]); // gestora só depois do reenvio confirmado
      await rodada();
      expect(enviados.map((e) => e.para)).toEqual([titular]);
      expect(enviados[0].msg).toContain("*Corrigir a pre-analise*");
      expect(enviados[0].msg).toContain("Corrija os dados e reenvie a gestora");
      expect(enviados[0].msg).not.toMatch(/devolv|reprov|motivo/i); // sem devolução falsa nem motivo livre
      expect(vez("correcao_pre")[0].status).toBe("enviado");
    }
    // Titular inativo: ninguém recebe no lugar dele.
    avisos = [];
    enviados = [];
    st = { ...st, situacao: "ativa", etapa: "aprovacao", devolvida: false, corretor: 19 };
    ateReativar();
    expect(avisos).toEqual([]);
    await rodada();
    expect(enviados).toEqual([]);
    expect(externas).toBe(0);
    executados++;
  });

  it("reenvio confirmado: só as gestoras habilitadas por papel; a correção pendente fica obsoleta e não sai", async () => {
    ateReativar();
    // Correção ainda não despachada quando o corretor reenvia: a vez mudou.
    reenviar();
    expect(
      vez("reenvio_pre")
        .map((a) => a.destinatario)
        .sort(),
    ).toEqual([24, 5]);
    await rodada();
    expect(enviados.map((e) => e.para).sort((a, b) => a - b)).toEqual([5, 24]);
    expect(enviados.every((e) => e.msg.includes("*Pre-analise reenviada*"))).toBe(true);
    expect(enviados.some((e) => e.para === 3 || e.para === 21)).toBe(false); // obsoleto e inativa
    expect(vez("correcao_pre")[0].status).toBe("pendente"); // nunca reservado
    expect(valido(vez("correcao_pre")[0])).toBe(false);
    // Repetir a rodada não reenvia a ninguém.
    await rodada();
    expect(enviados).toHaveLength(2);
    // Subcaso B (devolução 1 do revisor): reenvio e devolução pela gestora ANTES da rodada. O reenvio_pre
    // pendente fica obsoleto (fora da fila F1) e não pode travar o aviso comum "devolvida" ao corretor.
    avisos = [];
    enviados = [];
    st = { ...st, situacao: "ativa", etapa: "aprovacao", devolvida: false, reativada: false };
    ateReativar();
    await rodada(); // correção sai ao titular
    reenviar();
    devolverPelaGestora();
    legado("devolvida", "Devolvida: confira o que mudar.");
    const obsoletos = vez("reenvio_pre");
    expect(obsoletos).toHaveLength(2);
    expect(obsoletos.some(valido)).toBe(false);
    enviados = [];
    loginComo(3);
    await aba({ data: { locacaoId: LOC } });
    expect(enviados.map((e) => e.para)).toEqual([3]); // o aviso antigo sai exatamente 1 vez pela aba
    expect(avisos.find((a) => a.evento === "devolvida")?.status).toBe("enviado");
    // O aviso de vez obsoleto não teve transporte nem reserva.
    expect(obsoletos.every((a) => a.status === "pendente" && a.tentativas === 0)).toBe(true);
    await rodada();
    await aba({ data: { locacaoId: LOC } });
    expect(enviados).toHaveLength(1);
    expect(externas).toBe(0);
    executados++;
  });

  it("arquivo e retorno comum silenciosos: pendências suspensas não voltam na reabertura", async () => {
    ateReativar();
    arquivar(); // arquiva a reativada antes do despacho
    expect(vez("correcao_pre")[0].status).toBe("expirado");
    await rodada();
    loginComo(3);
    await aba({ data: { locacaoId: LOC } });
    expect(enviados).toEqual([]);
    reabrir(); // origem ativa: retorno comum, sem novo aviso
    expect(avisos).toHaveLength(1);
    await rodada();
    await aba({ data: { locacaoId: LOC } });
    expect(enviados).toEqual([]);
    // Mesmo um 'falhou' antigo não é retomado após o arquivo (outro ciclo).
    const a = vez("correcao_pre")[0];
    a.status = "falhou";
    const r = await clienteDe(null).rpc("locacao_ciclo_servico", {
      id: null,
      modo: "retomar",
      chave: a.id,
    });
    expect(r.error?.code).toBe("42501");
    await rodada();
    expect(enviados).toEqual([]);
    expect(externas).toBe(0);
    executados++;
  });

  it("trava desligada, porta do F1 desligada e módulo desligado: nada lido, reservado nem transportado", async () => {
    ateReativar();
    const antes = status();
    for (const v of ["", "off", "ON", "true", "on "]) {
      vi.stubEnv("LOCACAO_AVISOS_WHATSAPP", v);
      await rodada();
      loginComo(5);
      expect((await aba({ data: { locacaoId: LOC } })).desligado).toBe(true);
    }
    expect(chamadas.filter((c) => c.rpc.startsWith("locacao_"))).toEqual([]);
    vi.stubEnv("LOCACAO_AVISOS_WHATSAPP", "on");
    st.porta = false;
    await rodada();
    st.porta = true;
    st.modulo = false;
    await rodada();
    st.modulo = true;
    expect(enviados).toEqual([]);
    expect(status()).toEqual(antes);
    expect(chamadas.some((c) => c.rpc === "locacao_avisos_reservar")).toBe(false);
    // Controle positivo: tudo ligado → sai uma vez.
    await rodada();
    expect(enviados.map((e) => e.para)).toEqual([3]);
    // Subcaso A (devolução 1 do revisor): trava global ligada e porta `avisos` do F1 DESLIGADA (cenário normal
    // antes de ligar a porta). A correção pendente é inválida para o F1 e não pode travar o aviso comum da ficha.
    avisos = [];
    enviados = [];
    st = { ...st, situacao: "ativa", etapa: "aprovacao", devolvida: false, reativada: false };
    ateReativar();
    st.porta = false;
    legado("pendencia");
    loginComo(3);
    // Falha fechada: sem conseguir ler a fila F1, a aba não reserva nada (nem o comum) e tenta depois.
    filaFora = true;
    chamadas = [];
    expect((await aba({ data: { locacaoId: LOC } })).enviados).toBe(0);
    expect(chamadas.some((c) => c.rpc === "locacao_avisos_reservar")).toBe(false);
    filaFora = false;
    const r = await aba({ data: { locacaoId: LOC } });
    expect(r.enviados).toBe(1);
    expect(enviados.map((e) => e.para)).toEqual([3]); // o aviso antigo sai exatamente 1 vez
    expect(enviados[0].msg).not.toContain("Corrigir a pre-analise");
    expect(vez("correcao_pre")[0]).toMatchObject({ status: "pendente", tentativas: 0 });
    await rodada();
    await aba({ data: { locacaoId: LOC } });
    expect(enviados).toHaveLength(1);
    expect(externas).toBe(0);
    executados++;
  });

  it("deduplicação: rodadas repetidas, aba concorrente e gatilho legado — um aviso por destinatário e transição", async () => {
    ateReativar();
    legado("pendencia"); // aviso comum da ficha: a aba continua enviando o legado quando não há vez pendente
    gerar("correcao_pre"); // mesma transição de novo (on conflict): não duplica
    expect(vez("correcao_pre")).toHaveLength(1);
    loginComo(3);
    await Promise.all([rodada(), rodada(), aba({ data: { locacaoId: LOC } })]);
    expect(enviados.filter((e) => e.msg.includes("Corrigir a pre-analise"))).toHaveLength(1);
    expect(avisos.some((a) => a.evento === "devolvida")).toBe(false); // sem aviso falso de devolução
    // Corrida: a aba reservou um aviso de vez (leitura anterior ao insert) → devolve à fila sem transportar.
    reenviar();
    const pendentes = avisos.filter((a) => a.evento === "reenvio_pre");
    expect(pendentes).toHaveLength(2);
    const { enviarFilaLocacao } = await import("@/lib/locacao-avisos.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const adm = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
    const antes = enviados.length;
    await enviarFilaLocacao(
      LOC,
      { rpc: (fn, args) => adm.rpc(fn, args), env: process.env as Record<string, string> },
      { adiarVez: true, pendenteVez: async () => false },
    );
    expect(enviados.slice(antes)).toEqual([]); // nada transportado pela aba
    expect(pendentes.every((a) => a.status === "pendente" && a.erro === null)).toBe(true);
    expect(pendentes.every((a) => a.tentativas === 1)).toBe(true);
    await rodada();
    await rodada();
    const gest = enviados
      .filter((e) => e.msg.includes("*Pre-analise reenviada*"))
      .map((e) => e.para);
    expect(gest.sort((a, b) => a - b)).toEqual([5, 24]);
    // O legado saiu uma vez só, pela aba ou pela rodada normal da ficha.
    expect(enviados.filter((e) => e.msg.includes("Pendencia"))).toHaveLength(1);
    expect(externas).toBe(0);
    executados++;
  });

  it("falha e retomada: 429 retoma só o aviso válido; 5xx/timeout ficam incertos; vez mudou = destinatário obsoleto não recebe", async () => {
    // Incerto: o consumidor nem pede retomada (o F1 também recusaria). Contagem pela diferença neste teste.
    const retomadas = () =>
      fetchFalso.mock.calls.filter(
        ([u, i]) =>
          String(u).endsWith("/rpc/locacao_ciclo_servico") &&
          JSON.parse(String((i as RequestInit).body)).modo === "retomar",
      ).length;
    const retomadasInicio = retomadas();
    ateReativar();
    transporte = "429";
    await rodada();
    const c = vez("correcao_pre")[0];
    expect(c.status).toBe("pendente"); // retomado pelo F1 (falhou → pendente), transição não repetida
    expect(c.erro).toBeNull();
    expect(vez("correcao_pre")).toHaveLength(1);
    transporte = "ok";
    await rodada();
    expect(enviados.map((e) => e.para)).toEqual([3]);
    expect(c.tentativas).toBe(2);
    // 5xx: pode ter saído → incerto, nunca repetido; diagnóstico sem telefone nem corpo.
    const retomadasAntes = retomadas();
    expect(retomadasAntes - retomadasInicio).toBe(1); // só a do 429
    reenviar();
    transporte = "500";
    await rodada();
    const r = vez("reenvio_pre");
    expect(r.map((a) => a.status)).toEqual(["incerto", "incerto"]);
    expect(r.map((a) => a.erro)).toEqual(["http_500", "http_500"]);
    expect(retomadas()).toBe(retomadasAntes);
    transporte = "ok";
    await rodada();
    expect(enviados).toHaveLength(1);
    // Timeout também incerto, sem retomada.
    avisos = [];
    enviados = [];
    st = {
      ...st,
      situacao: "ativa",
      etapa: "aprovacao",
      devolvida: false,
      arquivada: false,
      reativada: false,
    };
    ateReativar();
    transporte = "timeout";
    await rodada();
    expect(vez("correcao_pre")[0]).toMatchObject({ status: "incerto", erro: "timeout" });
    expect(retomadas()).toBe(retomadasAntes);
    // Falha conhecida e depois a vez muda: retomar é recusado e o titular antigo não recebe.
    avisos = [];
    st = {
      ...st,
      situacao: "ativa",
      etapa: "aprovacao",
      devolvida: false,
      arquivada: false,
      reativada: false,
    };
    ateReativar();
    transporte = "429";
    st.corretor = 22; // responsável trocado antes da retomada (vínculo/titularidade mudou)
    await rodada();
    expect(vez("correcao_pre")[0].status).toBe("pendente"); // nem entrou na fila: inválido
    transporte = "ok";
    await rodada();
    expect(enviados).toEqual([]);
    expect(externas).toBe(0);
    executados++;
  });
});
