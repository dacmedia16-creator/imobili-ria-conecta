// Recepção do Chaves na Mão (t_11a77c19, PR2a da SPEC t_96df44f9). O banco real tem a suíte SQL própria
// (scripts/leads-origens-test, BEGIN…ROLLBACK na homologação); aqui: o handler com o banco simulado, a rota, o texto do
// painel e as travas do texto da migration/rollback.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RpcReceber } from "./leads-grupo-olx.server";
import { _zerarFalhasToken } from "./leads-grupo-olx.server";
import {
  CHAVESNAMAO_MAX_BYTES,
  receberLeadChavesNaMao,
  STATUS_CHAVES,
} from "./leads-chavesnamao.server";
import { ORIGEM_LABEL, ORIGENS, ORIGENS_TODAS, resumoPortal } from "./leads";
import {
  emailAtivacaoChaves,
  estadoCartao,
  ORIGEM_PASSO,
  urlChavesNaMao,
  urlDaOrigem,
} from "./leads-origens";

const MIG = readFileSync("supabase/migrations/20270223120000_leads_chavesnamao.sql", "utf8");
const RB = readFileSync("docs/sql/rollback/20270223120000_leads_chavesnamao.rollback.sql", "utf8");
const ROTA = readFileSync("src/routes/api/leads/chavesnamao.$token.ts", "utf8");
const DOC = readFileSync("docs/leads-origens.md", "utf8");
const TOKEN = "K".repeat(43);
// Credencial de exemplo (fictícia) no formato da doc: base64("cliente@exemplo.test:abc123xyz789").
const BASIC = `Basic ${Buffer.from("cliente@exemplo.test:abc123xyz789").toString("base64")}`;

// Payload no formato da doc oficial (webhook de imóveis), com dados fictícios.
const LEAD = {
  id: "12345",
  name: "Cliente Ficticio Silva",
  email: "cliente.ficticio@exemplo.test",
  phone: "15988776655",
  message: "Tenho interesse neste imóvel ficticio",
  createdAt: "2026-12-06 14:30:00",
  sendAt: "2026-12-06 14:30:05",
  segment: "REALTY",
  proposeTypeName: "Formulário WhatsApp",
  ad: {
    id: "98765",
    title: "Apartamento ficticio",
    reference: "IMOB-2026-045",
    realtyType: "Apartamento",
    purpose: "Venda",
    url: "https://exemplo.test/imovel/98765",
    value: 850000,
  },
  client: { name: "Imobiliaria Ficticia", tradeName: null, document: "00.000.000/0001-00" },
};

const post = (
  rpc: RpcReceber,
  body: unknown,
  token = TOKEN,
  headers: Record<string, string> = {},
) =>
  receberLeadChavesNaMao(
    new Request(`https://app/api/leads/chavesnamao/${token}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "chavesnamao-leads-api",
        authorization: BASIC,
        ...headers,
      },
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

describe("recepção Chaves na Mão: código HTTP (2xx = recebido; 4xx/5xx = o portal reenvia)", () => {
  it.each([
    ["ok", 200],
    ["duplicado", 200],
    ["juntado", 200],
    ["sem_contato", 200],
    ["ignorado", 200],
    ["token", 401],
    ["modulo", 404],
    ["invalido", 400],
    ["limite", 429],
  ])("banco %s -> %i", async (r, status) => {
    const res = await post(banco(r), LEAD);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ r });
  });

  it("tabela de códigos cobre todos os resultados do banco", () => {
    expect(Object.keys(STATUS_CHAVES).sort()).toEqual(
      [
        "duplicado",
        "ignorado",
        "invalido",
        "juntado",
        "limite",
        "modulo",
        "ok",
        "sem_contato",
        "token",
      ].sort(),
    );
  });

  it("erro do banco, exceção ou resposta estranha -> 503 (o portal reenvia)", async () => {
    const comErro: RpcReceber = async () => ({ data: null, error: { code: "XX000" } });
    const explode: RpcReceber = async () => {
      throw new Error("rede");
    };
    expect((await post(comErro, LEAD)).status).toBe(503);
    expect((await post(explode, LEAD)).status).toBe(503);
    expect((await post(banco("???"), LEAD)).status).toBe(503);
    expect((await post(banco("toString"), LEAD)).status).toBe(503);
  });

  it("sem token (ou mal formado): 401 sem chamar o banco", async () => {
    const rpc = banco("ok");
    expect((await post(rpc, LEAD, "")).status).toBe(401);
    expect((await post(rpc, LEAD, "curto")).status).toBe(401);
    expect((await post(rpc, LEAD, "x".repeat(43) + "/../")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("JSON inválido, lista ou corpo grande: recusa sem chamar o banco", async () => {
    const rpc = banco("ok");
    expect((await post(rpc, "{x")).status).toBe(400);
    expect((await post(rpc, [LEAD])).status).toBe(400);
    expect((await post(rpc, { ...LEAD, message: "a".repeat(CHAVESNAMAO_MAX_BYTES) })).status).toBe(
      413,
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("GET e outros métodos: 405", async () => {
    const res = await receberLeadChavesNaMao(
      new Request(`https://app/api/leads/chavesnamao/${TOKEN}`),
      TOKEN,
      banco("ok"),
    );
    expect(res.status).toBe(405);
  });

  it("muitos tokens errados do mesmo IP -> 429 sem chamar o banco", async () => {
    const rpc = banco("token");
    for (let i = 0; i < 30; i++)
      await post(rpc, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.9" });
    const ok = banco("ok");
    expect((await post(ok, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.9" })).status).toBe(429);
    expect(ok).not.toHaveBeenCalled();
    expect((await post(ok, LEAD, TOKEN, { "cf-connecting-ip": "203.0.113.10" })).status).toBe(200);
  });

  it("repassa ao banco o token da URL e o corpo; o Basic Auth do portal NÃO vai ao banco", async () => {
    const rpc = banco("ok");
    await post(rpc, LEAD);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [tok, corpo] = rpc.mock.calls[0];
    expect(tok).toBe(TOKEN);
    expect(corpo).toEqual(LEAD);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(BASIC.slice(6));
    expect(JSON.stringify(rpc.mock.calls)).not.toMatch(/abc123xyz789/);
  });

  it("veículo (segment VEHICLE): o banco decide 'ignorado' -> 200, o portal não reenvia", async () => {
    const rpc = banco("ignorado");
    const res = await post(rpc, { ...LEAD, segment: "VEHICLE" });
    expect(res.status).toBe(200);
    expect((rpc.mock.calls[0][1] as { segment: string }).segment).toBe("VEHICLE");
  });
});

describe("LGPD: log sem dado pessoal, sem Basic e sem token (SPEC 14 f)", () => {
  const proibidos = [
    TOKEN,
    BASIC,
    BASIC.slice(6),
    "abc123xyz789",
    "cliente@exemplo.test",
    LEAD.name,
    "Ficticio",
    LEAD.phone,
    "988776655",
    LEAD.email,
    LEAD.message,
    LEAD.ad.reference,
    "00.000.000/0001-00",
  ];
  it.each([
    ["ok", { data: { r: "ok" }, error: null }],
    [
      "erro do banco com mensagem citando valores",
      { data: null, error: { code: "23514", message: `fone ${LEAD.phone}` } },
    ],
    ["resposta estranha", { data: { r: "???", eco: LEAD }, error: null }],
  ])("%s: nenhum log contém dado do cliente, credencial ou token", async (_n, resp) => {
    await post(async () => resp as Awaited<ReturnType<RpcReceber>>, LEAD);
    const tudo = logs.join("\n");
    for (const p of proibidos) expect(tudo).not.toContain(p);
  });
  it("exceção do banco com o corpo na mensagem: log só genérico", async () => {
    await post(async () => {
      throw new Error(JSON.stringify(LEAD) + BASIC);
    }, LEAD);
    const tudo = logs.join("\n");
    expect(logs).toEqual(["leads chavesnamao: falha inesperada"]);
    for (const p of proibidos) expect(tudo).not.toContain(p);
  });
  it("token errado e corpo inválido não geram log com token/corpo", async () => {
    await post(banco("token"), LEAD);
    await post(banco("ok"), "{x" + LEAD.phone);
    await post(banco("ok"), LEAD, "curto");
    for (const p of proibidos) expect(logs.join("\n")).not.toContain(p);
  });
  it("o código-fonte do receptor não lê o cabeçalho Authorization", () => {
    const src = readFileSync("src/lib/leads-chavesnamao.server.ts", "utf8");
    expect(src).not.toMatch(/headers\.get\(\s*["']authorization["']/i);
    expect(ROTA).not.toMatch(/authorization/i);
  });
});

describe("rota /api/leads/chavesnamao/$token", () => {
  it("só POST (GET = 405) e usa a RPC lead_chavesnamao_receber", () => {
    expect(ROTA).toContain('createFileRoute("/api/leads/chavesnamao/$token")');
    expect(ROTA).toContain("receberLeadChavesNaMao");
    expect(ROTA).toMatch(/GET: \(\) => new Response\(null, \{ status: 405/);
    const srv = readFileSync("src/lib/leads-chavesnamao.server.ts", "utf8");
    expect(srv).toContain('db.rpc("lead_chavesnamao_receber", { _token: token, _lead: lead })');
  });
  it("rota registrada na árvore de rotas", () => {
    expect(readFileSync("src/routeTree.gen.ts", "utf8")).toContain(
      "'/api/leads/chavesnamao/$token'",
    );
  });
});

describe("painel e rótulos", () => {
  it("origem chavesnamao no app (rótulo), fora do cadastro manual", () => {
    expect(ORIGENS_TODAS).toContain("chavesnamao");
    expect(ORIGENS as readonly string[]).not.toContain("chavesnamao");
    expect(ORIGEM_LABEL.chavesnamao).toBe("Chaves na Mão");
  });
  it("resumo do anúncio também para o Chaves na Mão", () => {
    expect(
      resumoPortal({
        origem: "chavesnamao",
        anuncio_codigo: "IMOB-1",
        anuncio_portal_id: "98765",
        portal_tipo: "FORMULARIO_WHATSAPP",
        portal_temperatura: null,
        portal_transacao: "aluguel",
      }),
    ).toBe("Anúncio IMOB-1 · FORMULARIO_WHATSAPP · Aluguel");
  });
  it("cartão ativo, URL de leads e passo a passo do e-mail ao atendimento (não é a URL do XML)", () => {
    expect(estadoCartao({ origem: "chavesnamao", ligado: false })).toBe("desligado");
    expect(urlDaOrigem("chavesnamao", "https://app/", TOKEN)).toBe(
      `https://app/api/leads/chavesnamao/${TOKEN}`,
    );
    expect(urlChavesNaMao("https://app", "x")).toBe("https://app/api/leads/chavesnamao/x");
    expect(ORIGEM_PASSO.chavesnamao).toMatch(/atendimento@chavesnamao\.com\.br/);
    expect(ORIGEM_PASSO.chavesnamao).toMatch(/ativação do recebimento de leads no CRM/);
    expect(ORIGEM_PASSO.chavesnamao).toMatch(/não é a URL do XML/);
    const e = emailAtivacaoChaves(`https://app/api/leads/chavesnamao/${TOKEN}`);
    expect(e.mailto.startsWith("mailto:atendimento@chavesnamao.com.br?subject=")).toBe(true);
    expect(e.corpo).toContain(`/api/leads/chavesnamao/${TOKEN}`);
    expect(e.corpo).toMatch(/não é a URL do XML/);
    expect(e.assunto).toBe("Ativação do recebimento de leads no CRM");
  });
  it("docs/leads-origens.md com o passo a passo do Chaves (ativo) e Imovelweb/Cliquei Mudei ainda aguardando", () => {
    expect(DOC).toMatch(/### Chaves na Mão — disponível/);
    expect(DOC).toContain("atendimento@chavesnamao.com.br");
    expect(DOC).toMatch(/não é a URL do XML/);
    expect(DOC).toMatch(/### Imovelweb — aguardando o portal/);
    // t_9da5244f: a Cliquei Mudei passou a disponível (asserção própria em leads-cliqueimudei.test.ts).
    expect(DOC).toMatch(/### Cliquei Mudei — disponível/);
  });
});

describe("migration 20270223120000: travas", () => {
  it("parte dos corpos de produção (lead_inserir) e do PR1 (ZAP e link) conferidos por md5", () => {
    for (const m of [
      "0e78be1f9e1b8ca5305db28bbb91b927",
      "d65f99b3f15691d1dfa3b07ddce9af98",
      "be7f2e5189fd919814f06b690a3333f2",
    ])
      expect(MIG).toContain(m);
  });
  it("lead_inserir: copia o corpo de produção e só acrescenta 'chavesnamao' (atributos iguais)", () => {
    const corpo = MIG.slice(MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_inserir"));
    expect(corpo).toMatch(
      /^CREATE OR REPLACE FUNCTION public\.lead_inserir\(.*\)\n RETURNS uuid\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS \$function\$/,
    );
    expect(corpo).toContain(
      "_origem NOT IN ('manual', 'formulario', 'simulador', 'whatsapp', 'olx', 'meta', 'site', 'outro', 'grupo_olx', 'c2s', 'chavesnamao')",
    );
  });
  it("CHECK de origem só com chavesnamao (Imovelweb e Cliquei Mudei ficam para PR2b/PR2c)", () => {
    const chk = MIG.slice(
      MIG.indexOf("ADD CONSTRAINT leads_origem_check"),
      MIG.indexOf("-- lead_inserir:"),
    );
    expect(chk).toContain("'chavesnamao'");
    expect(chk).not.toMatch(/imovelweb|cliqueimudei/);
  });
  it("recepção e dedupe só para service_role; C2S fora de lead_portal_juntar", () => {
    expect(MIG).toContain(
      "REVOKE ALL ON FUNCTION public.lead_chavesnamao_receber(text, jsonb) FROM PUBLIC, anon, authenticated;",
    );
    expect(MIG).toContain(
      "REVOKE ALL ON FUNCTION public.lead_portal_juntar(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;",
    );
    expect(MIG).not.toMatch(/FUNCTION public\.lead_c2s_receber/);
    expect(MIG).toMatch(
      /_origem NOT IN \('grupo_olx', 'imovelweb', 'chavesnamao', 'cliqueimudei'\)/,
    );
  });
  it("token do Chaves só como hash em lead_origens; ignora veículos; Basic nunca chega ao banco", () => {
    expect(MIG).toMatch(
      /g\.origem = 'chavesnamao' AND g\.token_hash = encode\(extensions\.digest\(_token, 'sha256'\), 'hex'\)/,
    );
    // Org sem linha em lead_config: a janela de juntar cai no padrão de 24 h (o token do Chaves mora em lead_origens).
    expect(MIG).toContain(
      "_horas := coalesce((SELECT c.leads_juntar_horas FROM public.lead_config c WHERE c.organization_id = _org), 24);",
    );
    // Só veículo é ignorado; segmento desconhecido vira "invalido" (o portal reenvia; nunca some em silêncio).
    expect(MIG).toMatch(/IF _seg IN \('VEHICLE', 'VEHICLES'\) THEN[\s\S]*?'ignorado'/);
    expect(MIG).toMatch(/ELSIF _seg <> 'REALTY' THEN[\s\S]*?'invalido'/);
    // Só o código SQL (sem comentários): nenhuma referência ao cabeçalho Authorization/Basic.
    const codigo = MIG.split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .join("\n");
    expect(codigo).not.toMatch(/authorization|basic/i);
  });
  it("migration e rollback com BEGIN/COMMIT; rollback para se já houver lead do Chaves", () => {
    for (const s of [MIG, RB]) {
      expect(s).toMatch(/^BEGIN;$/m);
      expect(s).toMatch(/^COMMIT;$/m);
    }
    expect(RB).toMatch(/Há leads do Chaves na Mão/);
    expect(RB).toContain("DROP FUNCTION IF EXISTS public.lead_chavesnamao_receber(text, jsonb);");
    expect(RB).toContain(
      "DROP FUNCTION IF EXISTS public.lead_portal_juntar(uuid, text, text, text, text, text, text);",
    );
    // Rollback devolve exatamente os corpos de produção/PR1 (o md5 é conferido no fim do próprio rollback).
    expect(RB).toContain("'0e78be1f9e1b8ca5305db28bbb91b927'");
    expect(RB).toContain("'d65f99b3f15691d1dfa3b07ddce9af98'");
    expect(RB).toContain("'be7f2e5189fd919814f06b690a3333f2'");
  });
  it("rollback apaga só os registros técnicos de origem 'chavesnamao' (C2S/ZAP/outras preservadas)", () => {
    const deletes = RB.split("\n").filter((l) =>
      /^DELETE FROM public\.lead_portal_(avisos|recebimentos) WHERE origem/.test(l),
    );
    expect(deletes).toEqual([
      "DELETE FROM public.lead_portal_avisos WHERE origem = 'chavesnamao';",
      "DELETE FROM public.lead_portal_recebimentos WHERE origem = 'chavesnamao';",
    ]);
    expect(RB).not.toMatch(/origem\s*<>\s*'grupo_olx'/);
  });
  it("timestamp da migration é único e maior que o da main (PR1 e PR2b) e o do PR #523", () => {
    expect("20270223120000" > "20270222120000").toBe(true);
  });
});
