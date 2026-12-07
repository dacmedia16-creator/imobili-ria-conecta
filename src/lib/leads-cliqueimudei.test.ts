// Recepção da Cliquei Mudei / Leads4Sales (t_9da5244f, SPEC t_44f532fc seção 10, V1–V14). O banco real tem a suíte
// SQL própria (scripts/leads-origens-test/test_cliqueimudei.sql, BEGIN…ROLLBACK na homologação); aqui: o handler com o
// banco simulado, a rota, o painel/rótulos e as travas do texto da migration/rollback.
import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RpcReceber } from "./leads-grupo-olx.server";
import { _zerarFalhasToken } from "./leads-grupo-olx.server";
import {
  CLIQUEIMUDEI_MAX_BYTES,
  receberLeadCliqueiMudei,
  STATUS_CLIQUEIMUDEI,
} from "./leads-cliqueimudei.server";
import { ORIGEM_LABEL, ORIGENS, ORIGENS_TODAS, resumoPortal, textoEvento } from "./leads";
import {
  CLIQUEIMUDEI_EMAIL_ATIVACAO,
  emailAtivacaoCliqueiMudei,
  estadoCartao,
  ORIGEM_PASSO,
  urlCliqueiMudei,
  urlDaOrigem,
} from "./leads-origens";

const TS = "20270303120000";
const MIG_ARQ = `supabase/migrations/${TS}_leads_cliqueimudei.sql`;
const RB_ARQ = `docs/sql/rollback/${TS}_leads_cliqueimudei.rollback.sql`;
const ler = (a: string) => (existsSync(a) ? readFileSync(a, "utf8") : "");
const MIG = ler(MIG_ARQ);
const RB = ler(RB_ARQ);
const ROTA = ler("src/routes/api/leads/cliqueimudei.$token.ts");
const SRV = ler("src/lib/leads-cliqueimudei.server.ts");
const DOC = readFileSync("docs/leads-origens.md", "utf8");
const TOKEN = "M".repeat(43);
// Cabeçalho fictício que algum cliente HTTP pode mandar: nunca chega ao banco nem ao log.
const AUTH = "Bearer segredo-ficticio-l4s-123456";

// Payload do manual Leads4Sales (Integração de Leads JSON), com dados fictícios (SPEC seção 2).
const LEAD = {
  leadOrigin: "Leads4Sales",
  timestamp: "2026-12-08T14:30:00.000Z",
  originLeadId: "L4S-100234",
  originListingId: "CM-778899",
  clientListingId: "IMOB-2026-045",
  name: "Cliente Ficticio Silva",
  email: "cliente.ficticio@exemplo.test",
  ddd: "15",
  phone: "988776655",
  phoneNumber: "15988776655",
  message: "Tenho interesse neste imovel ficticio",
};

const post = (
  rpc: RpcReceber,
  body: unknown,
  token = TOKEN,
  headers: Record<string, string> = {},
) =>
  receberLeadCliqueiMudei(
    new Request(`https://app/api/leads/cliqueimudei/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: AUTH, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    token,
    rpc,
  );
const banco = (r: string) => vi.fn<RpcReceber>(async () => ({ data: { r }, error: null }));

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  _zerarFalhasToken();
  for (const m of ["log", "error", "warn", "info", "debug"] as const)
    vi.spyOn(console, m).mockImplementation(
      (...a: unknown[]) =>
        void logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
    );
});
afterEach(() => vi.restoreAllMocks());

describe("V1–V4 recepção Cliquei Mudei: só o código HTTP vale (2xx = recebido)", () => {
  it.each([
    ["ok", 200],
    ["duplicado", 200],
    ["juntado", 200],
    ["sem_contato", 200],
    ["token", 401],
    ["modulo", 404],
    ["invalido", 400],
    ["limite", 429],
  ])("banco %s -> %i, corpo só {r}", async (r, status) => {
    const res = await post(banco(r), LEAD);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ r });
  });

  it("tabela de códigos cobre exatamente os resultados do banco (sem 'ignorado')", () => {
    expect(Object.keys(STATUS_CLIQUEIMUDEI).sort()).toEqual(
      ["duplicado", "invalido", "juntado", "limite", "modulo", "ok", "sem_contato", "token"].sort(),
    );
  });

  it("V4 erro do banco, exceção ou resposta fora da tabela -> 503 (a Cliquei Mudei reenvia)", async () => {
    const comErro: RpcReceber = async () => ({ data: null, error: { code: "XX000" } });
    const explode: RpcReceber = async () => {
      throw new Error("rede");
    };
    expect((await post(comErro, LEAD)).status).toBe(503);
    expect((await post(explode, LEAD)).status).toBe(503);
    for (const r of ["???", "ignorado", "toString", "__proto__", "constructor"])
      expect((await post(banco(r), LEAD)).status, r).toBe(503);
    expect((await post(async () => ({ data: null, error: null }), LEAD)).status).toBe(503);
  });

  it("V2 token ausente/mal formado: 401 sem chamar o banco", async () => {
    const rpc = banco("ok");
    expect((await post(rpc, LEAD, "")).status).toBe(401);
    expect((await post(rpc, LEAD, "curto")).status).toBe(401);
    expect((await post(rpc, LEAD, "x".repeat(43) + "/../")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("V2 30 falhas de token do mesmo IP -> 429 sem chamar o banco; outro IP segue", async () => {
    const rpc = banco("token");
    for (let i = 0; i < 30; i++)
      await post(rpc, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.21" });
    const ok = banco("ok");
    expect((await post(ok, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.21" })).status).toBe(429);
    expect(ok).not.toHaveBeenCalled();
    expect((await post(ok, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.22" })).status).toBe(200);
  });
});

describe("V5–V6 método, tamanho e formato do corpo", () => {
  it("V5 GET: 405 sem chamar o banco", async () => {
    const rpc = banco("ok");
    const res = await receberLeadCliqueiMudei(
      new Request(`https://app/api/leads/cliqueimudei/${TOKEN}`),
      TOKEN,
      rpc,
    );
    expect(res.status).toBe(405);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("V5 corpo > 20 KB: 413 com e sem content-length", async () => {
    const rpc = banco("ok");
    const grande = JSON.stringify({ ...LEAD, message: "a".repeat(CLIQUEIMUDEI_MAX_BYTES) });
    expect((await post(rpc, grande)).status).toBe(413);
    // content-length mentindo (pequeno): mede os bytes lidos.
    expect((await post(rpc, grande, TOKEN, { "content-length": "10" })).status).toBe(413);
    // content-length declarado grande: recusa antes de ler.
    expect(
      (await post(rpc, "{}", TOKEN, { "content-length": String(CLIQUEIMUDEI_MAX_BYTES + 1) }))
        .status,
    ).toBe(413);
    expect(CLIQUEIMUDEI_MAX_BYTES).toBe(20_000);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("V6 JSON inválido, lista, número ou null: 400 sem chamar o banco", async () => {
    const rpc = banco("ok");
    for (const b of ["{x", JSON.stringify([LEAD]), "42", "null", '"texto"'])
      expect((await post(rpc, b)).status, b).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("V7–V8 LGPD: nada do cliente, do token ou do Authorization em log ou no banco", () => {
  const proibidos = [
    TOKEN,
    AUTH,
    "segredo-ficticio",
    LEAD.name,
    "Ficticio",
    LEAD.phone,
    LEAD.phoneNumber,
    LEAD.email,
    LEAD.message,
    LEAD.originLeadId,
    LEAD.clientListingId,
  ];
  it.each([
    ["ok", { data: { r: "ok" }, error: null }],
    [
      "erro do banco com mensagem citando valores",
      { data: null, error: { code: "23514", message: `fone ${LEAD.phoneNumber} ${LEAD.email}` } },
    ],
    ["resposta estranha ecoando o lead", { data: { r: "???", eco: LEAD }, error: null }],
  ])("V7 %s: nenhum console.* contém dado do cliente, token ou authorization", async (_n, resp) => {
    await post(async () => resp as Awaited<ReturnType<RpcReceber>>, LEAD);
    const tudo = logs.join("\n");
    for (const p of proibidos) expect(tudo).not.toContain(p);
  });
  it("V7 exceção com o corpo na mensagem: log só genérico", async () => {
    await post(async () => {
      throw new Error(JSON.stringify(LEAD) + AUTH);
    }, LEAD);
    expect(logs).toEqual(["leads cliqueimudei: falha inesperada"]);
  });
  it("V7 token errado, corpo inválido e corpo grande não geram log com token/corpo", async () => {
    await post(banco("token"), LEAD);
    await post(banco("ok"), "{x" + LEAD.phoneNumber);
    await post(banco("ok"), LEAD, "curto");
    for (const p of proibidos) expect(logs.join("\n")).not.toContain(p);
  });
  it("V8 o RPC recebe só o token da URL e o corpo; o Authorization não chega", async () => {
    const rpc = banco("ok");
    await post(rpc, LEAD);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [tok, corpo] = rpc.mock.calls[0];
    expect(tok).toBe(TOKEN);
    expect(corpo).toEqual(LEAD);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("segredo-ficticio");
    expect(SRV).not.toMatch(/authorization/i);
    expect(ROTA).not.toMatch(/authorization/i);
  });
});

describe("V9 rota /api/leads/cliqueimudei/$token", () => {
  it("só POST (GET = 405 com allow), RPC lead_cliqueimudei_receber, 1ª mensagem só com 200", () => {
    expect(ROTA).toContain('createFileRoute("/api/leads/cliqueimudei/$token")');
    expect(ROTA).toContain("receberLeadCliqueiMudei");
    expect(ROTA).toMatch(
      /GET: \(\) => new Response\(null, \{ status: 405, headers: \{ allow: "POST" \} \}\)/,
    );
    expect(ROTA).toMatch(/if \(res\.status === 200\) await dispararPrimeiraAuto\(request\)/);
    expect(SRV).toContain('db.rpc("lead_cliqueimudei_receber", { _token: token, _lead: lead })');
  });
  it("rota registrada na árvore de rotas", () => {
    expect(readFileSync("src/routeTree.gen.ts", "utf8")).toContain(
      "'/api/leads/cliqueimudei/$token'",
    );
  });
});

describe("V10–V12 painel e rótulos", () => {
  it("V10 cartão cliqueimudei ativo (ligado/desligado), Imovelweb continua aguardando", () => {
    expect(estadoCartao({ origem: "cliqueimudei", ligado: false })).toBe("desligado");
    expect(estadoCartao({ origem: "cliqueimudei", ligado: true })).toBe("ligado");
    expect(estadoCartao({ origem: "imovelweb", ligado: true })).toBe("aguardando");
  });
  it("V10 URL de leads e passo a passo com contato@leads4sales.com.br", () => {
    expect(urlDaOrigem("cliqueimudei", "https://app/", TOKEN)).toBe(
      `https://app/api/leads/cliqueimudei/${TOKEN}`,
    );
    expect(urlCliqueiMudei("https://app", "x")).toBe("https://app/api/leads/cliqueimudei/x");
    expect(CLIQUEIMUDEI_EMAIL_ATIVACAO).toBe("contato@leads4sales.com.br");
    expect(ORIGEM_PASSO.cliqueimudei).toBe(
      "Gere o link e envie por e-mail a contato@leads4sales.com.br pedindo a ativação do webhook de leads para esta URL (peça 1 lead de teste no nome da atendente). Volte aqui: o contador sobe com o primeiro lead.",
    );
  });
  it("V10 e-mail de ativação (botão Abrir e-mail): só a URL, sem dado pessoal", () => {
    const url = `https://app/api/leads/cliqueimudei/${TOKEN}`;
    const e = emailAtivacaoCliqueiMudei(url);
    expect(e.mailto.startsWith("mailto:contato@leads4sales.com.br?subject=")).toBe(true);
    expect(e.corpo).toContain(url);
    expect(e.corpo).toMatch(/webhook de leads/);
    expect(e.corpo).toMatch(/lead de teste/);
    expect(decodeURIComponent(e.mailto)).toContain(url);
  });
  it("V11 rótulo 'Cliquei Mudei', histórico e resumo do anúncio", () => {
    expect(ORIGENS_TODAS).toContain("cliqueimudei");
    expect(ORIGEM_LABEL.cliqueimudei).toBe("Cliquei Mudei");
    expect(textoEvento({ tipo: "criado", para: "cliqueimudei" } as never, () => "")).toBe(
      "Lead criado (origem: Cliquei Mudei)",
    );
    const base = {
      origem: "cliqueimudei" as const,
      portal_tipo: null,
      portal_temperatura: null,
      portal_transacao: null,
    };
    expect(
      resumoPortal({ ...base, anuncio_codigo: "IMOB-2026-045", anuncio_portal_id: "CM-1" }),
    ).toBe("Anúncio IMOB-2026-045");
    expect(resumoPortal({ ...base, anuncio_codigo: null, anuncio_portal_id: "CM-778899" })).toBe(
      "Anúncio no portal CM-778899",
    );
  });
  it("V12 cadastro manual (ORIGENS) não inclui cliqueimudei", () => {
    expect(ORIGENS as readonly string[]).not.toContain("cliqueimudei");
  });
  it("docs/leads-origens.md: Cliquei Mudei disponível; Imovelweb segue aguardando", () => {
    expect(DOC).toMatch(/### Cliquei Mudei — disponível/);
    expect(DOC).toContain("contato@leads4sales.com.br");
    expect(DOC).toContain("/api/leads/cliqueimudei/");
    expect(DOC).toMatch(/### Imovelweb — aguardando o portal/);
  });
});

describe(`V13 migration ${TS}: travas do texto`, () => {
  it("arquivos existem com BEGIN/COMMIT", () => {
    expect(MIG, MIG_ARQ).not.toBe("");
    expect(RB, RB_ARQ).not.toBe("");
    for (const s of [MIG, RB]) {
      expect(s).toMatch(/^BEGIN;$/m);
      expect(s).toMatch(/^COMMIT;$/m);
    }
  });
  it("trava de md5 no começo: corpos de produção pós-PR2a de lead_inserir e lead_origem_token", () => {
    const trava = MIG.slice(0, MIG.indexOf("ALTER TABLE"));
    expect(trava).toContain("0564de47603e4b0b8b6d19cea7b6b88d");
    expect(trava).toContain("2097262e59783c1459203f52d5d3d78e");
    expect(trava).toContain("'chavesnamao''::text])))'");
  });
  it("CHECK e lead_inserir: só acrescentam 'cliqueimudei' (atributos copiados)", () => {
    expect(MIG).toContain(
      "'manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s',\n                    'chavesnamao', 'cliqueimudei'",
    );
    const corpo = MIG.slice(MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_inserir"));
    expect(corpo).toMatch(
      /^CREATE OR REPLACE FUNCTION public\.lead_inserir\(.*\)\n RETURNS uuid\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS \$function\$/,
    );
    expect(corpo).toContain(
      "_origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s', 'chavesnamao', 'cliqueimudei')",
    );
    expect(MIG).not.toMatch(/imovelweb'\)\)|'imovelweb', 'cliqueimudei'\)\n/);
    // S18: cadastro manual (autor preenchido) com 'cliqueimudei' é recusado; lead_criar não é recriado aqui (#532).
    expect(corpo).toContain("IF _origem = 'cliqueimudei' AND _autor IS NOT NULL THEN");
    expect(MIG).not.toMatch(/FUNCTION public\.lead_criar/);
  });
  it("recepção só para service_role (REVOKE de PUBLIC/anon/authenticated + GRANT)", () => {
    expect(MIG).toContain(
      "REVOKE ALL ON FUNCTION public.lead_cliqueimudei_receber(text, jsonb) FROM PUBLIC, anon, authenticated;",
    );
    expect(MIG).toContain(
      "GRANT EXECUTE ON FUNCTION public.lead_cliqueimudei_receber(text, jsonb) TO service_role;",
    );
    expect(MIG).toMatch(
      /has_function_privilege\('authenticated', 'public\.lead_cliqueimudei_receber/,
    );
  });
  it("conferência de proconfig/SECURITY DEFINER/volatilidade no fim", () => {
    const fim = MIG.slice(MIG.lastIndexOf("DO $c$"));
    expect(fim).toContain(`proconfig::text <> '{"search_path=\\"\\""}'`);
    for (const f of [
      "lead_inserir(uuid,text,text,text,text,text,uuid,uuid,boolean,text,text)",
      "lead_origem_token(text,text)",
      "lead_cliqueimudei_receber(text,jsonb)",
    ])
      expect(fim).toContain(f);
  });
  it("token só como hash em lead_origens; mesma trava do ZAP/Chaves; limite por origem; Authorization nunca", () => {
    expect(MIG).toMatch(
      /g\.origem = 'cliqueimudei' AND g\.token_hash = encode\(extensions\.digest\(_token, 'sha256'\), 'hex'\)/,
    );
    expect(MIG).toContain(
      "pg_advisory_xact_lock(hashtextextended('lead_grupo_olx:' || _org::text, 0))",
    );
    expect(MIG).toMatch(
      /origem = 'cliqueimudei' AND created_at > now\(\) - interval '1 hour'\) >= 600/,
    );
    expect(MIG).toContain(
      "public.lead_portal_juntar(_org, _tel, _ext, 'cliqueimudei', _cli, _por, NULL)",
    );
    expect(MIG).toContain("public.lead_distribuir(_id, NULL, 'cliquei mudei', NULL)");
    const codigo = MIG.split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n");
    expect(codigo).not.toMatch(/authorization|bearer/i);
  });
  it("D1: sem clientListingId não recusa (nenhum IF exige o campo)", () => {
    const fn = MIG.slice(MIG.indexOf("FUNCTION public.lead_cliqueimudei_receber"));
    expect(fn).not.toMatch(/_cli IS NULL[^\n]*invalido/);
    expect(fn).toMatch(/_ext IS NULL OR char_length\(_ext\) NOT BETWEEN 1 AND 200/);
  });
  it("rollback: derruba o receptor, PARA com lead cliqueimudei, apaga só o técnico da origem e volta md5", () => {
    expect(
      RB.indexOf("DROP FUNCTION IF EXISTS public.lead_cliqueimudei_receber(text, jsonb);"),
    ).toBeLessThan(RB.indexOf("Há leads da Cliquei Mudei"));
    expect(RB).toMatch(/IF EXISTS \(SELECT 1 FROM public\.leads WHERE origem = 'cliqueimudei'\)/);
    const deletes = RB.split("\n").filter((l) => /^DELETE FROM /.test(l));
    expect(deletes).toEqual([
      "DELETE FROM public.lead_portal_avisos WHERE origem = 'cliqueimudei';",
      "DELETE FROM public.lead_portal_recebimentos WHERE origem = 'cliqueimudei';",
    ]);
    expect(RB).toContain("'0564de47603e4b0b8b6d19cea7b6b88d'");
    expect(RB).toContain("'2097262e59783c1459203f52d5d3d78e'");
    expect(RB).toMatch(/WHERE origem = 'cliqueimudei' AND token_hash IS NOT NULL/);
  });
  it("timestamp acima do maior da main e do PR #532 (20270302120000)", () => {
    expect(TS > "20270302120000").toBe(true);
  });
});
