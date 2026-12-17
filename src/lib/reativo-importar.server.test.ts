// t_ce96f5bf (Fatia 2): "Importar lote" com C2S falsa e RPC falsa (dados fictícios). Contrato da Fatia 1:
// importar_pagina(registros ≤100, contagens {total,...}). Filtros do lote 6 (lote6.py) antes de gravar.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  arquivadoEm,
  ateISO,
  classificarLead,
  desdeISO,
  ErroImportar,
  importarDesfazer,
  importarGravar,
  importarPasso,
  mensagemSegura,
  normalizarTelefone,
  POR_PAGINA,
  prepararPagina,
  TIMEOUT_PAGINA_MS,
  type DepsImportar,
} from "@/lib/reativo-importar.server";
import { lerEnviar, linhasDescarte } from "@/lib/leads-reativo-enviar";

const ID = "30000000-0000-4000-8000-000000000001";

function lead(id: string, o: Record<string, unknown> = {}) {
  return {
    id,
    attributes: {
      lead_status: { alias: "lost" },
      customer: { name: "  Ana   Teste ", phone: "+55 (15) 99876-5432" },
      product: {
        real_estate_detail: { negotiation_name: "Compra" },
        prop_ref: "AP001",
        city: "Sorocaba",
      },
      lost_reasons: { name: "Preço" },
      archive_details: { archive_notes: "sem retorno" },
      log: [{ body: "Lead arquivado", created_at: "2026-09-10T10:00:00Z" }],
      created_at: "2026-05-01T10:00:00Z",
      updated_at: "2026-09-11T10:00:00Z",
      ...o,
    },
  };
}
const com = (id: string, patch: (a: Record<string, unknown>) => void) => {
  const l = lead(id);
  patch(l.attributes);
  return l;
};

describe("filtros do lote 6, no TS", () => {
  it("lead bom vira registro com telefone normalizado, nome limpo e data do arquivamento", () => {
    const c = classificarLead(lead("a1"));
    expect(c).toEqual({
      tipo: "registro",
      registro: {
        c2s: "a1",
        tel: "15998765432",
        nome: "Ana Teste",
        cod: "AP001",
        cidade: "Sorocaba",
        aberto: false,
        arquivado: "2026-09-10T10:00:00Z",
        criado: "2026-05-01T10:00:00Z",
      },
    });
  });
  it.each([
    [
      "status que não é lost",
      (a: Record<string, unknown>) => (a.lead_status = { alias: "won" }),
      "nao_arquivado",
    ],
    [
      "não é Compra",
      (a: Record<string, unknown>) =>
        (a.product = { real_estate_detail: { negotiation_name: "Aluguel" } }),
      "nao_venda",
    ],
    [
      "telefone inválido",
      (a: Record<string, unknown>) => (a.customer = { phone: "123" }),
      "sem_celular_valido",
    ],
    [
      "fixo",
      (a: Record<string, unknown>) => (a.customer = { phone: "1533334444" }),
      "sem_celular_valido",
    ],
    [
      "motivo: já comprou",
      (a: Record<string, unknown>) => (a.lost_reasons = { name: "Já comprou outro" }),
      "motivo_saida_ou_comprou",
    ],
    [
      "notas: não quer mais contato",
      (a: Record<string, unknown>) =>
        (a.archive_details = { archive_notes: "Não quer mais contato" }),
      "motivo_saida_ou_comprou",
    ],
  ])("descarta: %s", (_n, f, motivo) => {
    expect(classificarLead(com("x", f))).toEqual({ tipo: "descartado", motivo });
  });
  it("id fora do padrão é descartado (nunca vai ao banco)", () => {
    expect(classificarLead({ id: "a b;--", attributes: {} })).toEqual({
      tipo: "descartado",
      motivo: "sem_id",
    });
  });
  it("aberto na C2S vai ao banco só com o telefone (corretor_cuidando) e conta como não arquivado", () => {
    const l = com("ab", (a) => (a.lead_status = { alias: "under_negotiation" }));
    const c = classificarLead(l);
    expect(c.tipo === "registro" && c.registro.aberto && c.registro.nome === "").toBe(true);
    expect(c.tipo === "registro" && c.motivo).toBe("nao_arquivado");
  });
  it("arquivamento: sem registro no histórico usa updated_at; vence o mais recente", () => {
    expect(arquivadoEm({ updated_at: "U", log: [] })).toBe("U");
    expect(
      arquivadoEm({
        updated_at: "U",
        log: [
          { body: "arquivado", created_at: "2026-08-01T00:00:00Z" },
          { body: "Arquivado de novo", created_at: "2026-09-01T00:00:00Z" },
          { body: "outra coisa", created_at: "2026-12-01T00:00:00Z" },
        ],
      }),
    ).toBe("2026-09-01T00:00:00Z");
  });
  it("normaliza 55 só com 12+ dígitos", () => {
    expect(normalizarTelefone("5515998765432")).toBe("15998765432");
    expect(normalizarTelefone("15998765432")).toBe("15998765432");
    expect(normalizarTelefone(null)).toBe("");
  });
  it("página: contagem própria por motivo, total e sem duplicar o mesmo id", () => {
    const r = prepararPagina([
      lead("a"),
      lead("a"),
      com("b", (a) => (a.lead_status = { alias: "won" })),
      com("c", (a) => (a.customer = { phone: "1" })),
      com("d", (a) => (a.product = { real_estate_detail: { negotiation_name: "Locação" } })),
    ]);
    expect(r.registros.map((x) => x.c2s)).toEqual(["a"]);
    expect(r.contagens).toEqual({
      total: 5,
      nao_arquivado: 1,
      sem_celular_valido: 1,
      nao_venda: 1,
    });
  });
  it("janela de busca: 6 meses atrás, no dia 1", () => {
    expect(desdeISO(Date.parse("2026-12-17T15:00:00Z"))).toBe("2026-06-01T00:00:00Z");
  });
  it("formato exato da C2S (%FT%TZ), sem milissegundos, em qualquer horário", () => {
    for (const t of [
      "2026-12-17T15:00:00.123Z",
      "2027-01-31T23:59:59.999Z",
      "2026-07-01T00:00:00Z",
    ])
      expect(desdeISO(Date.parse(t))).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });
});

// --------------------------------------------------------------------------- passo / gravar com rede falsa
type Chamada = { fn: string; args: Record<string, unknown> };
function montar(opts: {
  paginas: unknown[][];
  iniciar?: unknown;
  paginaErro?: (n: number) => Response | null;
  rpcErro?: (fn: string) => { code?: string } | null;
  tempo?: () => number;
  orcamentoMs?: number;
}) {
  const chamadas: Chamada[] = [];
  const urls: string[] = [];
  const headers: string[] = [];
  let salvas = 0;
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    headers.push(String(new Headers(init?.headers).get("authorization")));
    const gte = new URL(url).searchParams.get("updated_gte") ?? "";
    // Como a C2S real: data fora de %FT%TZ (ex.: com milissegundos) = 403.
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(gte))
      return new Response(JSON.stringify({ message: "invalid date or strptime format" }), {
        status: 403,
      });
    const n = Number(new URL(url).searchParams.get("page"));
    const e = opts.paginaErro?.(n);
    if (e) return e;
    return new Response(JSON.stringify({ data: opts.paginas[n - 1] ?? [] }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps: DepsImportar = {
    token: "token-ficticio",
    fetchFn,
    requestId: "req-1",
    espera: async () => {},
    agora: opts.tempo,
    orcamentoMs: opts.orcamentoMs,
    usuario: {
      rpc: async (fn, args) => {
        chamadas.push({ fn, args });
        const er = opts.rpcErro?.(fn);
        if (er) return { data: null, error: er };
        if (fn === "lead_reativo_importar_iniciar")
          return {
            data: opts.iniciar ?? {
              importacao: { id: ID, estado: "baixando", pagina: 0, baixados: 0 },
              pendentes: 0,
            },
            error: null,
          };
        if (fn === "lead_reativo_importar_pagina") {
          salvas = args._pagina as number;
          return {
            data: {
              importacao: {
                id: ID,
                estado: args._ultima ? "pronta" : "baixando",
                pagina: salvas,
                baixados: salvas * POR_PAGINA,
              },
            },
            error: null,
          };
        }
        return { data: { impedimento: "x" }, error: null };
      },
    },
  };
  return { deps, chamadas, urls, headers };
}
const cheia = (p: number) => Array.from({ length: POR_PAGINA }, (_, i) => lead(`p${p}-${i}`));

afterEach(() => vi.restoreAllMocks());

describe("importarPasso", () => {
  it("baixa até a página curta, manda registros (≤100) e contagens ao banco e marca a última", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [cheia(1), cheia(2), [lead("fim")]] });
    const r = await importarPasso(m.deps);
    expect(r).toMatchObject({ concluido: true, completo: false, importacao: ID, pagina: 3 });
    const pags = m.chamadas.filter((c) => c.fn === "lead_reativo_importar_pagina");
    expect(pags.map((c) => [c.args._pagina, c.args._ultima])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
    expect((pags[0].args._registros as unknown[]).length).toBe(POR_PAGINA);
    expect(pags[0].args._contagens).toEqual({ total: POR_PAGINA });
    expect(m.headers.every((h) => h === "Bearer token-ficticio")).toBe(true);
    expect(m.urls[0]).toContain("perpage=20&page=1&sort=-updated_at&updated_gte=");
    expect(new URL(m.urls[0]).searchParams.get("updated_gte")).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/,
    );
  });
  it("progresso: sem tempo (limite do Worker) para na página salva e devolve concluido=false", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    let t = 0;
    const m = montar({
      paginas: [cheia(1), cheia(2), cheia(3)],
      tempo: () => (t += 10_000),
      orcamentoMs: 15_000,
    });
    const r = await importarPasso(m.deps);
    expect(r.concluido).toBe(false);
    expect(r.pagina).toBeGreaterThanOrEqual(1);
    expect(r.pagina).toBeLessThan(3);
  });
  it("retoma de onde parou (pagina vinda do banco) e não repete as já salvas", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({
      paginas: [cheia(1), cheia(2), [lead("fim")]],
      iniciar: {
        importacao: { id: ID, estado: "baixando", pagina: 2, baixados: 100 },
        pendentes: 0,
      },
    });
    await importarPasso(m.deps);
    expect(m.urls.length).toBe(1);
    expect(new URL(m.urls[0]).searchParams.get("page")).toBe("3");
  });
  it("importação já pronta: não baixa de novo (idempotente)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({
      paginas: [],
      iniciar: {
        importacao: { id: ID, estado: "pronta", pagina: 4, baixados: 200 },
        pendentes: 10,
      },
    });
    const r = await importarPasso(m.deps);
    expect(r.concluido).toBe(true);
    expect(m.urls.length).toBe(0);
  });
  it("rodada com 300 pendentes: nada a importar e nenhuma chamada à C2S", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({
      paginas: [],
      iniciar: { importacao: null, completo: true, pendentes: 300 },
    });
    const r = await importarPasso(m.deps);
    expect(r).toMatchObject({ completo: true, pendentes: 300 });
    expect(m.urls.length).toBe(0);
  });
  it("sem chave no servidor: erro claro e nenhuma chamada (nem ao banco)", async () => {
    const m = montar({ paginas: [] });
    m.deps.token = undefined;
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "sem_chave" });
    expect(m.chamadas.length).toBe(0);
  });
  it("outro usuário (42501) é recusado pelo banco com mensagem simples", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [], rpcErro: () => ({ code: "42501" }) });
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "sem_permissao" });
    expect(m.urls.length).toBe(0);
  });
  it("C2S fora do ar: uma tentativa por passo (a tela insiste), erro c2s_falhou, sem gravar página", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [], paginaErro: () => new Response("x", { status: 502 }) });
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "c2s_falhou" });
    expect(m.urls.length).toBe(1);
    expect(m.chamadas.some((c) => c.fn === "lead_reativo_importar_pagina")).toBe(false);
  });
  it("C2S lenta (t_25f59705): timeouts nas primeiras chamadas e depois sucesso — retoma a importação travada em 'baixando' página 0 sem duplicar", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    let tentativas = 0;
    const m = montar({
      paginas: [cheia(1), [lead("fim")]],
      // importação travada: 'baixando', página 0 (criada antes), reaproveitada pelo banco, sem recomeçar
      iniciar: { importacao: { id: ID, estado: "baixando", pagina: 0, baixados: 0 }, pendentes: 0 },
      paginaErro: () => (++tentativas <= 3 ? new Response("timeout", { status: 504 }) : null),
    });
    const falhas: string[] = [];
    let r;
    for (let passo = 0; passo < 10 && !r?.concluido; passo++) {
      try {
        r = await importarPasso(m.deps);
      } catch (e) {
        falhas.push((e as ErroImportar).codigo);
      }
    }
    expect(falhas).toEqual(["c2s_falhou", "c2s_falhou", "c2s_falhou"]);
    expect(r).toMatchObject({ concluido: true, importacao: ID, pagina: 2 });
    const pags = m.chamadas.filter((c) => c.fn === "lead_reativo_importar_pagina");
    // nenhuma página gravada durante os timeouts; depois, páginas 1 e 2 uma única vez cada
    expect(pags.map((c) => c.args._pagina)).toEqual([1, 2]);
    expect(new Set(pags.map((c) => c.args._importacao))).toEqual(new Set([ID]));
    // nunca pediu para recomeçar (o que apagaria o que já foi baixado)
    expect(
      m.chamadas
        .filter((c) => c.fn === "lead_reativo_importar_iniciar")
        .every((c) => c.args._recomecar === false),
    ).toBe(true);
  });
  it("t_804a2a35: fetch do Workers recusa `this` != global (Illegal invocation) — o passo tem de chamar a C2S e gravar a página (importação 'baixando' pág. 0 antiga, C2S em 75 s)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), ms);
        return c.signal;
      });
      const m = montar({
        paginas: [[lead("fim")]],
        iniciar: {
          importacao: { id: ID, estado: "baixando", pagina: 0, baixados: 0 },
          pendentes: 0,
        },
      });
      let chamouC2s = 0;
      // Como o fetch real do Cloudflare Workers: só funciona chamado solto (this undefined/global).
      m.deps.fetchFn = function (this: unknown) {
        if (this !== undefined && this !== globalThis)
          throw new TypeError(
            "Illegal invocation: function called with incorrect `this` reference.",
          );
        chamouC2s++;
        return new Promise<Response>((ok) =>
          setTimeout(
            () => ok(new Response(JSON.stringify({ data: [lead("fim")] }), { status: 200 })),
            75_000,
          ),
        );
      } as unknown as typeof fetch;
      const p = importarPasso(m.deps).then(
        (v) => v,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(75_000);
      const r = await p;
      expect(chamouC2s).toBe(1);
      expect(r).toMatchObject({ concluido: true, importacao: ID, pagina: 1 });
      const pags = m.chamadas.filter((c) => c.fn === "lead_reativo_importar_pagina");
      expect(pags.map((c) => c.args._pagina)).toEqual([1]);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
    void info;
  });
  it("erro do fetch não é engolido: deixa linha de log só com o nome do erro (sem mensagem/URL)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [[lead("fim")]] });
    m.deps.fetchFn = (async () => {
      throw new TypeError("https://x/leads?telefone=5511999999999");
    }) as unknown as typeof fetch;
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "c2s_falhou" });
    const linhas = info.mock.calls.map((c) => String(c[0]));
    expect(
      linhas.some((l) => l.includes('"operacao":"c2s_fetch"') && l.includes('"erro":"TypeError"')),
    ).toBe(true);
    expect(linhas.join("\n")).not.toMatch(/5511999999999|leads\?/);
  });
  it("timeout de verdade (AbortSignal) na 2ª página: devolve o progresso salvo com lenta=true", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({
      paginas: [cheia(1), cheia(2)],
      paginaErro: (n) => (n === 2 ? new Response("x", { status: 504 }) : null),
    });
    const r = await importarPasso(m.deps);
    expect(r).toMatchObject({ concluido: false, lenta: true, pagina: 1, baixados: POR_PAGINA });
  });
  it("timeout por página cobre a latência real da C2S (90 s precisa caber)", async () => {
    expect(POR_PAGINA).toBe(20);
    expect(TIMEOUT_PAGINA_MS).toBeGreaterThanOrEqual(120_000);
  });
  it("C2S que responde só depois de 90 s é ACEITA (não abortada); a de 151 s é abortada", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      // AbortSignal.timeout usa timer interno (não é falsificado); troca por um controlado pelo relógio falso.
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), ms);
        return c.signal;
      });
      const demora = (ms: number) =>
        montar({ paginas: [[lead("fim")]] }).deps.fetchFn &&
        ((async (_u: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((ok, ruim) => {
            const t = setTimeout(
              () => ok(new Response(JSON.stringify({ data: [lead("fim")] }), { status: 200 })),
              ms,
            );
            init?.signal?.addEventListener("abort", () => {
              clearTimeout(t);
              ruim(new DOMException("timeout", "TimeoutError"));
            });
          })) as unknown as typeof fetch);
      // 90 s: aceita
      const a = montar({ paginas: [[lead("fim")]] });
      a.deps.fetchFn = demora(90_000)!;
      const pa = importarPasso(a.deps);
      await vi.advanceTimersByTimeAsync(90_000);
      const ra = await pa;
      expect(ra).toMatchObject({ concluido: true });
      expect(ra.lenta).toBeFalsy();
      // 151 s: passa do TIMEOUT_PAGINA_MS (150 s) e é abortada como C2S lenta
      const b = montar({ paginas: [[lead("fim")]] });
      b.deps.fetchFn = demora(151_000)!;
      const pb = importarPasso(b.deps).then(
        () => null,
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(TIMEOUT_PAGINA_MS + 1);
      expect(await pb).toMatchObject({ codigo: "c2s_falhou" });
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
  it("C2S recusa a chave (401): não insiste", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [], paginaErro: () => new Response("x", { status: 401 }) });
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "sem_chave" });
    expect(m.urls.length).toBe(1);
  });
  it("impedimento do banco (página fora de ordem) vira texto em português, sem o código cru", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [[lead("a")]] });
    const orig = m.deps.usuario.rpc;
    m.deps.usuario.rpc = async (fn, args) =>
      fn === "lead_reativo_importar_pagina"
        ? { data: { impedimento: "pagina_fora_de_ordem" }, error: null }
        : orig(fn, args);
    const e = await importarPasso(m.deps).catch((x) => x);
    expect(e).toBeInstanceOf(ErroImportar);
    expect(e.message).toMatch(/saiu da ordem/);
  });
  it("log estruturado sem dado pessoal nem chave", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [[lead("a")]] });
    await importarPasso(m.deps);
    const saida = info.mock.calls.map((c) => String(c[0])).join("\n");
    expect(saida).toContain('"evento":"reativo_importar"');
    expect(saida).not.toMatch(/Ana|99876|token-ficticio|a1\b/);
  });
});

describe("gravar e desfazer", () => {
  it("resumo: baixados, descartes por motivo e gravados (contrato da Fatia 1)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [] });
    m.deps.usuario.rpc = async () => ({
      data: {
        importacao: ID,
        baixou: 900,
        descartes: { nao_venda: 500, optout: 3, ja_aquecido: 2 },
        aptos_total: 310,
        faltavam: 300,
        gravou: 300,
        elegiveis_agora: 300,
        pendentes: 300,
      },
      error: null,
    });
    const r = await importarGravar(m.deps, ID);
    expect(r).toMatchObject({ baixou: 900, gravou: 300, pendentes: 300, elegiveis_agora: 300 });
    expect(linhasDescarte(r.descartes).map((l) => l.n)).toEqual([500, 3, 2]);
  });
  it("gravar repetido devolve o mesmo resumo marcado como repetida (nada duplicado)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [] });
    m.deps.usuario.rpc = async () => ({
      data: { baixou: 1, gravou: 1, descartes: {}, pendentes: 1, repetida: true },
      error: null,
    });
    expect((await importarGravar(m.deps, ID)).repetida).toBe(true);
  });
  it("gravar com download incompleto: erro em português", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [] });
    m.deps.usuario.rpc = async () => ({
      data: { impedimento: "download_incompleto" },
      error: null,
    });
    await expect(importarGravar(m.deps, ID)).rejects.toThrow(/download ainda não terminou/);
  });
  it("desfazer devolve removidos e mantidos; outro usuário é recusado", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [] });
    m.deps.usuario.rpc = async () => ({
      data: { removidos: 290, mantidos_ja_usados: 10 },
      error: null,
    });
    expect(await importarDesfazer(m.deps, ID)).toEqual({ removidos: 290, mantidos_ja_usados: 10 });
    m.deps.usuario.rpc = async () => ({ data: null, error: { code: "42501" } });
    await expect(importarDesfazer(m.deps, ID)).rejects.toMatchObject({ codigo: "sem_permissao" });
  });
});

describe("Enviar: leitura da resposta da RPC", () => {
  it("ok: quantidade liberada", () => {
    expect(lerEnviar({ enviando: 50, lote: "x" })).toEqual({ ok: true, enviando: 50 });
  });
  it("lote em andamento só renova", () => {
    expect(lerEnviar({ renovado: true, liberado_ate: "x" })).toEqual({ ok: true, enviando: 0 });
  });
  it("chip desconectado: mostra só os 4 últimos dígitos", () => {
    const r = lerEnviar({ impedimento: "saude", detalhe: { chips: 1, pausados: ["4321"] } });
    expect(r).toMatchObject({ ok: false, codigo: "saude" });
    expect(!r.ok && r.motivo).toBe("chip 4321 desconectado. Sem chip ativo, nada foi enviado.");
  });
  it("limite, conciliação e vazio em português simples", () => {
    for (const c of ["limite", "conciliacao", "vazio"]) {
      const r = lerEnviar({ impedimento: c });
      expect(!r.ok && r.motivo).toMatch(/[a-z]/);
      expect(!r.ok && r.motivo).not.toContain(c === "vazio" ? "impedimento" : "undefined");
    }
  });
  it("resposta desconhecida nunca vira sucesso", () => {
    expect(lerEnviar(null)).toMatchObject({ ok: false });
    expect(lerEnviar({})).toMatchObject({ ok: false });
  });
});

// --------------------------------------------------------------------------- t_4efb8cf0: mesmo recorte do baixa_delta/lote6
describe("recorte da consulta à C2S (t_4efb8cf0)", () => {
  it("ateISO: 31 dias atrás, no começo do dia UTC, formato %FT%TZ, estável durante o dia", () => {
    expect(ateISO(Date.parse("2026-12-17T09:07:00Z"))).toBe("2026-11-16T00:00:00Z");
    expect(ateISO(Date.parse("2026-12-17T23:59:59.999Z"))).toBe("2026-11-16T00:00:00Z");
    expect(ateISO(Date.parse("2026-12-18T00:00:00Z"))).toBe("2026-11-17T00:00:00Z");
    expect(ateISO(Date.parse("2027-03-01T10:00:00Z"))).toBe("2027-01-29T00:00:00Z");
  });

  it("a consulta pede do mais novo para o mais antigo, com updated_gte e updated_lt (e não do mais antigo para o novo)", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({ paginas: [[lead("fim")]] });
    m.deps.agora = () => Date.parse("2026-12-17T09:07:00Z");
    await importarPasso(m.deps);
    const q = new URL(m.urls[0]).searchParams;
    expect(q.get("sort")).toBe("-updated_at");
    expect(q.get("updated_gte")).toBe("2026-06-01T00:00:00Z");
    expect(q.get("updated_lt")).toBe("2026-11-16T00:00:00Z");
    expect(q.get("perpage")).toBe("20");
  });

  // Reproduz o caso: C2S falsa com 2 meses de "lost/Compra" arquivados (updated_at = data do arquivamento) mais as
  // atualizações recentes (últimos 31 dias, não podem receber) cheias de não-venda. A consulta antiga (ordem crescente,
  // sem teto) gasta páginas em jun/jul e nunca chega nos elegíveis de set/out; a nova chega logo e grava.
  function c2sFalsa() {
    const itens: { id: string; upd: string; l: ReturnType<typeof lead> }[] = [];
    // 60 elegíveis (Compra, celular válido) arquivados entre 20/09 e 19/10
    for (let i = 0; i < 60; i++) {
      const dia = new Date(Date.UTC(2026, 8, 20 + Math.floor(i / 2), 10, i % 60));
      const upd = dia.toISOString().replace(/\.\d{3}Z$/, "Z");
      const tel = `1599${String(1000000 + i).padStart(7, "0")}`;
      itens.push({
        id: `ok${i}`,
        upd,
        l: com(`ok${i}`, (a) => {
          a.customer = { name: "Fulano", phone: tel };
          a.updated_at = upd;
          a.log = [{ body: "Lead arquivado", created_at: upd }];
        }),
      });
    }
    // 800 não-venda antigos (junho) e 800 não-venda recentes (dezembro)
    for (let i = 0; i < 800; i++) {
      const u1 = `2026-06-${String(2 + (i % 20)).padStart(2, "0")}T10:00:00Z`;
      const u2 = `2026-12-${String(1 + (i % 15)).padStart(2, "0")}T10:00:00Z`;
      for (const [k, u] of [
        ["ve", u1],
        ["rc", u2],
      ] as const)
        itens.push({
          id: `${k}${i}`,
          upd: u,
          l: com(`${k}${i}`, (a) => {
            a.product = { real_estate_detail: { negotiation_name: "Aluguel" } };
            a.updated_at = u;
          }),
        });
    }
    return itens;
  }
  function pagina(itens: ReturnType<typeof c2sFalsa>, url: string): unknown[] {
    const q = new URL(url).searchParams;
    const gte = q.get("updated_gte") ?? "";
    const lt = q.get("updated_lt");
    const desc = (q.get("sort") ?? "").startsWith("-");
    const f = itens
      .filter((x) => x.upd >= gte && (lt === null || x.upd < lt))
      .sort((a, b) => (desc ? b.upd.localeCompare(a.upd) : a.upd.localeCompare(b.upd)));
    const n = Number(q.get("page"));
    return f.slice((n - 1) * 20, n * 20).map((x) => x.l);
  }

  it("com a consulta nova, os elegíveis do recorte chegam ao banco nas primeiras páginas; com a antiga, não", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const itens = c2sFalsa();
    const agora = () => Date.parse("2026-12-17T09:07:00Z");
    const rodar = async (antiga: boolean, limite: number) => {
      const gravados: string[] = [];
      let paginas = 0;
      const fetchFn = (async (input: RequestInfo | URL) => {
        let url = String(input);
        if (antiga) {
          const u = new URL(url);
          u.searchParams.delete("updated_lt");
          u.searchParams.set("sort", "updated_at");
          url = u.toString();
        }
        paginas++;
        return new Response(JSON.stringify({ data: pagina(itens, url) }), { status: 200 });
      }) as unknown as typeof fetch;
      let pg = 0;
      const deps: DepsImportar = {
        token: "token-ficticio",
        fetchFn,
        requestId: "r",
        espera: async () => {},
        agora,
        orcamentoMs: 1_000_000,
        usuario: {
          rpc: async (fn, args) => {
            if (fn === "lead_reativo_importar_iniciar")
              return {
                data: {
                  importacao: { id: ID, estado: "baixando", pagina: 0, baixados: 0 },
                  pendentes: 0,
                },
                error: null,
              };
            if (fn === "lead_reativo_importar_pagina") {
              pg = args._pagina as number;
              for (const r of args._registros as { c2s: string; aberto: boolean }[])
                if (!r.aberto) gravados.push(r.c2s);
              // simulação: ambas leem o mesmo orçamento de páginas (20) e param
              const parar = pg >= limite;
              return {
                data: {
                  importacao: {
                    id: ID,
                    estado: args._ultima || parar ? "pronta" : "baixando",
                    pagina: pg,
                    baixados: pg * 20,
                  },
                },
                error: null,
              };
            }
            return { data: { impedimento: "x" }, error: null };
          },
        },
      };
      await importarPasso(deps);
      return { gravados, paginas };
    };
    const nova = await rodar(false, 20);
    const antiga = await rodar(true, 20);
    // nova: os 60 elegíveis (set/out) são os mais novos da janela: ficam nas 3 primeiras páginas
    expect(nova.gravados.filter((c) => c.startsWith("ok")).length).toBe(60);
    expect(nova.gravados.some((c) => c.startsWith("rc"))).toBe(false); // recentes (últimos 31 dias) nem são lidos
    expect(nova.paginas).toBe(20);
    // antiga: 20 páginas só de junho/não-venda (800 itens = 40 páginas): nenhum elegível
    expect(antiga.gravados.filter((c) => c.startsWith("ok")).length).toBe(0);
  });

  it("c2s_falhou deixa no log o status e a mensagem real da C2S (sem chave, URL nem número longo)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const m = montar({
      paginas: [[lead("fim")]],
      paginaErro: () =>
        new Response(
          JSON.stringify({
            success: false,
            message:
              "Too many requests for Bearer token-ficticio at https://api.x/leads?phone=5511999999999",
          }),
          { status: 429 },
        ),
    });
    await expect(importarPasso(m.deps)).rejects.toMatchObject({ codigo: "c2s_falhou" });
    const saida = info.mock.calls.map((c) => String(c[0])).join("\n");
    expect(saida).toContain('"status":429');
    expect(saida).toContain("Too many requests");
    expect(saida).not.toMatch(/token-ficticio|5511999999999|api\.x/);
  });

  it("mensagemSegura: limita tamanho, tira URL/chave/números longos e aceita Error", () => {
    expect(mensagemSegura(new Error("falhou 5511999999999 em https://a.b/c?d=1"), "k")).toBe(
      "falhou [n] em [url]",
    );
    expect(mensagemSegura("x".repeat(500)).length).toBe(200);
    expect(mensagemSegura("chave segredo123 ok", "segredo123")).toBe("chave [chave] ok");
    expect(mensagemSegura(undefined)).toBe("");
  });
});
