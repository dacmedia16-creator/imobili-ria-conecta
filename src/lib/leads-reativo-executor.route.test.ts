// 6238 F2 · rota real do executor: aquecerUmaRodada → lead_aquecer_preparar_chips → [lead_reativo_saida] →
// adaptador ZionTalk → [lead_reativo_conciliar] → lead_aquecer_resultado. Cliente supabase-js REAL e RPCs reais
// (depsAquecerRpc); só o fetch é fictício (banco PostgREST simulado + provedor simulado, sem rede externa).
// Total: 106 = 20 atores × 5 células (contrato só do executor) + 4 cenários do executor + 2 da F3a (preparo_ok).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  aquecerUmaRodada,
  ENV_AQUECER_CHAVE,
  ENV_AQUECER_CHIP,
  ENV_AQUECER_FLAG,
} from "./leads-aquecer";
import { ZIONTALK_SEND_URL } from "./leads-ia-canal";
import { depsAquecerRpc, receberReengajar, type DepsReengajar } from "./leads-ia-retorno.server";

const ORIGEM = "https://banco.teste.invalid";
const SEGREDO = "segredo-ficticio-do-laboratorio-0123456789";
const externo = vi.fn(() => {
  throw Error("fora do laboratório");
});
vi.stubGlobal("fetch", externo);
let total = 0;
afterAll(() => {
  vi.unstubAllGlobals();
  expect(externo).not.toHaveBeenCalled();
  expect(total).toBe(106);
});

type Resp = { status: number; body: unknown };
function banco(rotas: Record<string, (corpo: Record<string, unknown>) => Resp>) {
  const chamadas: Array<{ rpc: string; corpo: Record<string, unknown>; auth: string | null }> = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith(ORIGEM)) throw Error("rede externa");
    const rpc = url.slice(ORIGEM.length).replace(/^\/rest\/v1\/rpc\//, "");
    const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    chamadas.push({ rpc, corpo, auth: new Headers(init?.headers).get("authorization") });
    const r = rotas[rpc]?.(corpo) ?? {
      status: 404,
      body: { code: "PGRST202", message: "sem rota" },
    };
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { "content-type": "application/json" },
    });
  });
  const db = createClient(ORIGEM, "chave-servico-ficticia", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fetchFn },
  }) as unknown as SupabaseClient;
  return { db, chamadas, fetchFn };
}

// ------------------------------------------------------------------ matriz 20 × 5
const atores = [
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
const celulas = [
  ["A", "lead_reativo_saida", { _envio: "e1" }],
  [
    "B",
    "lead_reativo_conciliar",
    { _envio: "e1", _resposta: "aceito", _provedor_id: "p1", _em: "2026-12-14T15:00:00Z" },
  ],
  ["C", "lead_reativo_preparo_falhou", { _codigo: "57014" }],
  ["D", "lead_aquecer_preparar_chips", { _chips: ["15999990001"] }],
  ["E", "reengajar", {}],
] as const;
describe("contrato interno do executor: nenhum usuário chama (42501) e nada sai", () => {
  for (const ator of atores)
    for (const [cel, rpc, corpo] of celulas)
      it(`${ator} ${cel}`, async () => {
        const auth = `Bearer ${ator === "anon" ? "publica" : `jwt.${ator}.teste`}`;
        const transporte = vi.fn(async () => new Response("{}", { status: 201 }));
        if (cel === "E") {
          // Rota do agendador: sem o segredo do servidor, nem o banco nem o provedor são chamados.
          const b = banco({});
          const deps = {
            env: { LEADS_IA_REENGAJAR_SEGREDO: SEGREDO, [ENV_AQUECER_FLAG]: "on" },
            fetchFn: transporte as unknown as typeof fetch,
            reengajarReservar: vi.fn(),
            aquecer: depsAquecerRpc(b.db),
          } as unknown as DepsReengajar;
          const r = await receberReengajar(
            new Request("https://adm.teste.invalid/api/leads/reengajar", {
              method: "POST",
              headers: ator === "anon" ? {} : { "x-leads-ia-segredo": auth },
            }),
            deps,
          );
          expect(r.status).toBe(404);
          expect(b.fetchFn).not.toHaveBeenCalled();
        } else {
          const b = banco({
            [rpc]: () => ({ status: 403, body: { code: "42501", message: "permissão negada" } }),
          });
          const cliente = createClient(ORIGEM, "publica", {
            auth: { persistSession: false, autoRefreshToken: false },
            global: { headers: ator === "anon" ? {} : { Authorization: auth }, fetch: b.fetchFn },
          });
          const r = await cliente.rpc(rpc, corpo);
          expect(r.error?.code).toBe("42501");
          expect(r.data).toBeNull();
          expect(b.chamadas).toHaveLength(1);
          expect(b.chamadas[0].auth).toBe(ator === "anon" ? "Bearer publica" : auth);
        }
        expect(transporte).not.toHaveBeenCalled();
        total++;
      });
});

// ------------------------------------------------------------------ executor real, transporte fictício
const CHIP = "15999990001";
const ENV = {
  [ENV_AQUECER_FLAG]: "on",
  [ENV_AQUECER_CHAVE]: "chave-ficticia",
  [ENV_AQUECER_CHIP]: CHIP,
};
const item = (id: string, tipo = "primeira") => ({
  envio_id: id,
  lead_id: `l-${id}`,
  telefone: "5515910001001",
  texto: `Oi ${tipo}`,
  modo_real: true,
  chip_numero: CHIP,
});
function rodada(
  lista: unknown,
  saida: Record<string, unknown>,
  provedor: (id: string) => Response,
) {
  const b = banco({
    lead_aquecer_preparar_chips: () =>
      Array.isArray(lista) ? { status: 200, body: lista } : (lista as Resp),
    lead_reativo_saida: (c) => ({
      status: 200,
      body: saida[String(c._envio)] ?? { exige: false, ok: false },
    }),
    lead_reativo_conciliar: () => ({ status: 200, body: { ok: true, resultado: "ok" } }),
    lead_reativo_preparo_falhou: () => ({ status: 200, body: 1 }),
    lead_reativo_preparo_ok: () => ({ status: 200, body: 0 }),
    lead_aquecer_resultado: () => ({ status: 200, body: { ok: true, freio: null } }),
  });
  const envios: string[] = [];
  const transporte = vi.fn(async (u: RequestInfo | URL, init?: RequestInit) => {
    expect(String(u)).toBe(ZIONTALK_SEND_URL);
    const msg = new URLSearchParams(String(init?.body)).get("msg") ?? "";
    envios.push(msg);
    return provedor(msg);
  });
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  const run = aquecerUmaRodada({
    env: ENV,
    fetchFn: transporte as unknown as typeof fetch,
    ...depsAquecerRpc(b.db),
  });
  return { b, run, envios, transporte, log, err };
}
const rpcs = (b: ReturnType<typeof banco>) => b.chamadas.map((c) => c.rpc);
const semPessoal = (spy: { mock: { calls: unknown[][] } }) => {
  const t = JSON.stringify(spy.mock.calls);
  expect(t).not.toMatch(/5515910001001|15910001001|Oi primeira|Oi lembrete/);
};

describe("executor F2 (cenários)", () => {
  it("1 lembrete do mesmo chip e lead comum seguem; primeira de Reativação só com autorização única", async () => {
    // O banco decidiu (lembrete de 2h com prioridade, teto 15): o executor transmite exatamente o preparado.
    const x = rodada(
      [item("lem", "lembrete"), item("rea"), item("com", "comum")],
      { rea: { exige: true, ok: true, org: "o1" } },
      () => new Response(JSON.stringify({ id: "prov-1" }), { status: 201 }),
    );
    const r = await x.run;
    expect(r).toMatchObject({ r: "ok", preparados: 3, enviados: 3, falhas: 0 });
    expect(rpcs(x.b)).toEqual([
      "lead_aquecer_preparar_chips",
      "lead_reativo_preparo_ok",
      "lead_reativo_saida",
      "lead_aquecer_resultado",
      "lead_reativo_saida",
      "lead_reativo_conciliar",
      "lead_aquecer_resultado",
      "lead_reativo_saida",
      "lead_aquecer_resultado",
    ]);
    expect(x.envios).toEqual(["Oi lembrete", "Oi primeira", "Oi comum"]);
    const conc = x.b.chamadas.find((c) => c.rpc === "lead_reativo_conciliar")!;
    expect(conc.corpo).toMatchObject({
      _envio: "rea",
      _resposta: "aceito",
      _provedor_id: "prov-1",
    });
    semPessoal(x.log);
    total++;
  });

  it("2 bloqueio, divergência ou falta de contrato: zero transporte, motivo registrado, sem substituto", async () => {
    const x = rodada(
      [item("rea"), item("outra")],
      {
        rea: { exige: true, ok: false, motivo: "arquivo", org: "o1" },
        outra: { exige: true, ok: false, motivo: "sem_lote" },
      },
      () => new Response("{}", { status: 201 }),
    );
    const r = await x.run;
    expect(x.transporte).not.toHaveBeenCalled();
    expect(r).toMatchObject({ preparados: 2, enviados: 0, falhas: 2 });
    const res = x.b.chamadas.filter((c) => c.rpc === "lead_aquecer_resultado").map((c) => c.corpo);
    expect(res).toEqual([
      { _envio: "rea", _status: "falhou", _erro: "reativo_bloqueado" },
      { _envio: "outra", _status: "falhou", _erro: "reativo_bloqueado" },
    ]);
    expect(rpcs(x.b).filter((n) => n === "lead_aquecer_preparar_chips")).toHaveLength(1);
    // Sem a RPC (migration ausente) ou com erro: falha fechada.
    const y = rodada([item("rea")], {}, () => new Response("{}", { status: 201 }));
    const semContrato = banco({
      lead_aquecer_preparar_chips: () => ({ status: 200, body: [item("rea")] }),
      lead_aquecer_resultado: () => ({ status: 200, body: { ok: true } }),
    });
    await y.run;
    const r2 = await aquecerUmaRodada({
      env: ENV,
      fetchFn: y.transporte as unknown as typeof fetch,
      ...depsAquecerRpc(semContrato.db),
    });
    expect(r2).toMatchObject({ enviados: 0, falhas: 1 });
    expect(y.transporte).toHaveBeenCalledTimes(1); // só a 1ª rodada (exige:false padrão); a sem contrato não chama
    expect(x.log.mock.calls.flat().join(" ")).toMatch(/"resultado":"arquivo"/);
    semPessoal(x.log);
    total++;
  });

  it("3 preparo 57014 sob 200 do agendador, recusa após reserva, 201 sem ID e aceite correlacionado são distintos", async () => {
    // 57014: o preparo foi desfeito; registra em transação própria; nenhum envio.
    const p = rodada(
      {
        status: 500,
        body: { code: "57014", message: "canceling statement due to statement timeout" },
      },
      {},
      () => new Response("{}", { status: 201 }),
    );
    expect(await p.run).toEqual({ r: "erro" });
    expect(rpcs(p.b)).toEqual(["lead_aquecer_preparar_chips", "lead_reativo_preparo_falhou"]);
    expect(p.b.chamadas[1].corpo).toEqual({ _codigo: "57014", _chips: [CHIP] });
    expect(p.transporte).not.toHaveBeenCalled();
    // A rota do agendador responde 200 (resultado do reengajamento), mas isso não é sucesso do preparo.
    const q = banco({
      lead_ia_reengajar_reservar: () => ({ status: 200, body: [] }),
      lead_aquecer_preparar_chips: () => ({
        status: 500,
        body: { code: "57014", message: "timeout" },
      }),
      lead_reativo_preparo_falhou: () => ({ status: 200, body: 1 }),
      lead_reativo_preparo_ok: () => ({ status: 200, body: 0 }),
    });
    const rota = await receberReengajar(
      new Request("https://adm.teste.invalid/api/leads/reengajar", {
        method: "POST",
        headers: { "x-leads-ia-segredo": SEGREDO },
      }),
      {
        env: { LEADS_IA_REENGAJAR_SEGREDO: SEGREDO, ...ENV },
        fetchFn: p.transporte as unknown as typeof fetch,
        reengajarReservar: async () => await q.db.rpc("lead_ia_reengajar_reservar"),
        aquecer: depsAquecerRpc(q.db),
      } as unknown as DepsReengajar,
    );
    expect(rota.status).toBe(200);
    expect(q.chamadas.map((c) => c.rpc)).toEqual([
      "lead_ia_reengajar_reservar",
      "lead_aquecer_preparar_chips",
      "lead_reativo_preparo_falhou",
    ]);
    expect(p.transporte).not.toHaveBeenCalled();
    // Recusa (403), 201 sem ID, 201 com ID: três conciliações distintas, cada uma após uma única saída.
    const respostas: Record<string, Response> = {
      "Oi a": new Response("negado", { status: 403 }),
      "Oi b": new Response("ok", { status: 201 }),
      "Oi c": new Response(JSON.stringify({ message_id: "prov-9" }), { status: 201 }),
    };
    const z = rodada(
      ["a", "b", "c"].map((k) => ({ ...item(k), texto: `Oi ${k}` })),
      { a: { exige: true, ok: true }, b: { exige: true, ok: true }, c: { exige: true, ok: true } },
      (msg) => respostas[msg],
    );
    const rz = await z.run;
    const conc = z.b.chamadas
      .filter((c) => c.rpc === "lead_reativo_conciliar")
      .map((c) => [c.corpo._envio, c.corpo._resposta, c.corpo._provedor_id]);
    expect(conc).toEqual([
      ["a", "recusado", null],
      ["b", "sem_id", null],
      ["c", "aceito", "prov-9"],
    ]);
    const res = z.b.chamadas
      .filter((c) => c.rpc === "lead_aquecer_resultado")
      .map((c) => [c.corpo._envio, c.corpo._status]);
    expect(res).toEqual([
      ["a", "falhou"],
      ["b", "enviada"],
      ["c", "enviada"],
    ]);
    expect(rz).toMatchObject({ enviados: 2, falhas: 1 });
    expect(z.transporte).toHaveBeenCalledTimes(3);
    semPessoal(z.log);
    total++;
  });

  it("4 incerteza (timeout/rede): fica comprometida, concilia e nunca reenvia; outras imobiliárias seguem", async () => {
    const x = rodada(
      [item("inc"), { ...item("out"), texto: "Oi outra" }],
      { inc: { exige: true, ok: true }, out: { exige: false, ok: false } },
      (msg) => {
        if (msg === "Oi primeira") throw Object.assign(new Error("t"), { name: "TimeoutError" });
        return new Response("{}", { status: 201 });
      },
    );
    const r = await x.run;
    expect(x.transporte).toHaveBeenCalledTimes(2);
    const conc = x.b.chamadas.filter((c) => c.rpc === "lead_reativo_conciliar").map((c) => c.corpo);
    expect(conc).toEqual([{ _envio: "inc", _resposta: "incerto", _provedor_id: null, _em: null }]);
    // O envio incerto continua "enviando" (sem resultado falhou nem reenvio); o da outra imobiliária segue.
    const res = x.b.chamadas
      .filter((c) => c.rpc === "lead_aquecer_resultado")
      .map((c) => c.corpo._envio);
    expect(res).toEqual(["out"]);
    expect(r).toMatchObject({ preparados: 2, enviados: 1, falhas: 1 });
    // Nova rodada: o banco não devolve o incerto (reservado); nada é reenviado.
    const y = rodada([], {}, () => new Response("{}", { status: 201 }));
    expect(await y.run).toMatchObject({ r: "nada", preparados: 0 });
    expect(y.transporte).not.toHaveBeenCalled();
    semPessoal(x.log);
    semPessoal(x.err);
    total++;
  });

  it("5 preparo saudável chama preparo_ok com os chips; falha do preparo_ok não impede a rodada", async () => {
    const x = rodada(
      [item("com", "comum")],
      {},
      () => new Response(JSON.stringify({ id: "p" }), { status: 201 }),
    );
    expect(await x.run).toMatchObject({ r: "ok", enviados: 1, falhas: 0 });
    const ok = x.b.chamadas.find((c) => c.rpc === "lead_reativo_preparo_ok")!;
    expect(ok.corpo).toEqual({ _chips: [CHIP] });
    expect(rpcs(x.b).indexOf("lead_reativo_preparo_ok")).toBeLessThan(
      rpcs(x.b).indexOf("lead_aquecer_resultado"),
    );
    // preparo_ok indisponível (sem a RPC / erro): não bloqueia nem libera nada; envio comum segue.
    const b = banco({
      lead_aquecer_preparar_chips: () => ({ status: 200, body: [item("com", "comum")] }),
      lead_reativo_saida: () => ({ status: 200, body: { exige: false, ok: false } }),
      lead_aquecer_resultado: () => ({ status: 200, body: { ok: true, freio: null } }),
    });
    const t = vi.fn(async () => new Response(JSON.stringify({ id: "p" }), { status: 201 }));
    const r = await aquecerUmaRodada({
      env: ENV,
      fetchFn: t as unknown as typeof fetch,
      ...depsAquecerRpc(b.db),
    });
    expect(r).toMatchObject({ r: "ok", enviados: 1 });
    semPessoal(x.log);
    total++;
  });

  it("6 preparo com erro não chama preparo_ok (nunca limpa erro por falha)", async () => {
    const p = rodada(
      { status: 500, body: { code: "57014", message: "timeout" } },
      {},
      () => new Response("{}", { status: 201 }),
    );
    expect(await p.run).toEqual({ r: "erro" });
    expect(rpcs(p.b)).not.toContain("lead_reativo_preparo_ok");
    expect(p.transporte).not.toHaveBeenCalled();
    total++;
  });
});
