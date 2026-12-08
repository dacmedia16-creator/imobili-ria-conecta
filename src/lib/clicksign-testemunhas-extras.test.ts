// Testemunhas EXTRAS da captação (t_e0053841, SPEC t_79718a84, Fatia F2 — envio). Só mock: sem rede,
// sem Clicksign real, dados fictícios. Confere o PAYLOAD HTTP postado ao cliente Clicksign mockado.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildCaptureSigners,
  MAX_TESTEMUNHAS_EXTRAS,
  sha256Hex,
  WITNESS_COUNT,
} from "../../supabase/functions/_shared/clicksign.ts";
import { buildSaleSigners } from "../../supabase/functions/_shared/clicksign-venda.ts";
import {
  extrasDoBanco,
  handleSend,
  type SendDeps,
  testemunhasDoBanco,
} from "../../supabase/functions/clicksign-send/core.ts";

const CAP = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const IMOB = "33333333-3333-4333-8333-333333333333";
const CAPTOR = "44444444-4444-4444-8444-444444444444";
const GESTOR = "66666666-6666-4666-8666-666666666666";
const TL = "77777777-7777-4777-8777-777777777777";
const DOC = "55555555-5555-4555-8555-555555555555";
const form = { proprietario_1: { nome_completo: "Ana Teste Silva", email: "ana@example.com" } };

const resolver = (over: Record<string, unknown> = {}) => ({
  modo: "captador_corretor",
  ok: true,
  captador_nome: "Caio Comcreci",
  contrato: { id: CAPTOR, nome: "Caio Comcreci", email: "caio@example.com", ok: true },
  corretor: { id: GESTOR, nome: "Gina Gestora", email: "gina@example.com" },
  gestor: { id: TL, nome: "Tiago Lider", email: "tiago@example.com" },
  problemas: [],
  pdf_ok: true,
  ...over,
});
const extra = (nome: string, email: string, over: Record<string, unknown> = {}) => ({
  id: "x",
  nome,
  email,
  origem: "manual",
  ok: true,
  falta: [],
  ...over,
});
const PAULA = extra("Paula Avulsa Exemplo", "paula@example.com");
const OTAVIO = extra("Otavio Outro", "otavio@example.com", { origem: "usuario" });
const VERA = { id: IMOB, nome: "Vera Imobiliária", email: "vera@example.com" };

function deps(extrasRaw: unknown, opts: { testMode?: boolean; allow?: string[] } = {}) {
  const posted: Array<{ key: string; body: unknown }> = [];
  let n = 0;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^https:\/\/[^/]+\/api\/v3/, "").replace(/[0-9a-f-]{36}/g, ":id");
    const key = `${init.method ?? "GET"} ${path}`;
    if (init.body && typeof init.body === "string")
      posted.push({ key, body: JSON.parse(init.body) });
    n += 1;
    return Response.json(
      { data: { id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` } },
      { status: 201 },
    );
  });
  const d: SendDeps = {
    actorId: "actor",
    fetch,
    authorize: vi.fn(async () => ORG),
    loadContext: vi.fn(async () => ({
      organizationId: ORG,
      form,
      testemunhas: testemunhasDoBanco(resolver()),
      ...(extrasRaw === "ausente" ? {} : { testemunhasExtras: extrasDoBanco(extrasRaw) }),
      imobiliaria: [VERA],
      testMode: opts.testMode ?? false,
      allowlistSha256: opts.allow ?? [],
      deadlineDays: 30,
      token: "tok-fake",
      gerado: { id: DOC, fileName: "c.pdf" },
    })),
    loadPdf: vi.fn(async () => new TextEncoder().encode("%PDF-1.4 TESTE")),
    insertEnvelope: vi.fn(async () => "row-1"),
    updateEnvelope: vi.fn(async () => undefined),
    markSent: vi.fn(async () => undefined),
  };
  return { d, fetch, posted };
}
const signersPosted = (posted: Array<{ key: string; body: unknown }>) =>
  posted
    .filter((p) => p.key === "POST /envelopes/:id/signers")
    .map((p) => (p.body as { data: { attributes: Record<string, unknown> } }).data.attributes);
const rolesPosted = (posted: Array<{ key: string; body: unknown }>) =>
  posted
    .filter((p) => p.key === "POST /envelopes/:id/requirements")
    .map((p) => (p.body as { data: { attributes: { role?: string } } }).data.attributes.role)
    .filter(Boolean);
const linha = (d: SendDeps) =>
  (d.insertEnvelope as ReturnType<typeof vi.fn>).mock.calls[0][0] as {
    signers: Array<{ papel: string; nome: string; email_sha256: string; cadastro?: boolean }>;
  };
const body = { capture_id: CAP, imobiliaria_ids: [IMOB] };

describe("envio Clicksign com testemunhas extras (t_e0053841)", () => {
  it("P12/P16: 2 + N extras viram witness, com nome/e-mail certos e SEM documentation/has_documentation", async () => {
    const { d, posted } = deps([OTAVIO, PAULA]);
    const r = await handleSend(d, body);
    expect(r.status).toBe(200);
    expect(r.body.signers).toBe(7);
    const s = signersPosted(posted);
    expect(s.map((x) => x.email)).toEqual([
      "ana@example.com",
      "caio@example.com",
      "vera@example.com",
      "gina@example.com",
      "tiago@example.com",
      "otavio@example.com",
      "paula@example.com",
    ]);
    // Payload real: extras só com nome + e-mail (a Clicksign pede o CPF à testemunha ao assinar).
    for (const x of s.slice(5)) {
      expect(Object.keys(x).sort()).toEqual(["email", "name"]);
      expect(x).not.toHaveProperty("documentation");
      expect(x).not.toHaveProperty("has_documentation");
    }
    expect(s[5].name).toBe("Otavio Outro");
    expect(s[6].name).toBe("Paula Avulsa Exemplo");
    expect(rolesPosted(posted)).toEqual([
      "contractor",
      "real_estate_broker",
      "contractee",
      "witness",
      "witness",
      "witness",
      "witness",
    ]);
  });

  it("P15: linha gravada (sem e-mail em claro) com as extras no FIM, para virarem Testemunha 3, 4…", async () => {
    const { d } = deps([OTAVIO, PAULA]);
    await handleSend(d, body);
    const sg = linha(d).signers;
    expect(sg.map((x) => x.papel)).toEqual([
      "proprietario_1",
      "corretor",
      "imobiliaria",
      "testemunha",
      "testemunha",
      "testemunha",
      "testemunha",
    ]);
    expect(sg[6]).toMatchObject({
      papel: "testemunha",
      nome: "Paula Avulsa Exemplo",
      email_sha256: await sha256Hex("paula@example.com"),
    });
    expect(JSON.stringify(sg)).not.toContain("@");
    // Rótulo do aviso = ordem do papel (mesma conta de clicksign_papel_por_sha / signerLabel).
    const n = sg.slice(0, 7).filter((x) => x.papel === "testemunha").length;
    expect(n).toBe(WITNESS_COUNT + 2);
  });

  it("P13: sem extras = payload e linha IDÊNTICOS ao de hoje (lista vazia ou campo ausente)", async () => {
    const a = deps("ausente");
    const b = deps([]);
    const ra = await handleSend(a.d, body);
    const rb = await handleSend(b.d, body);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    expect(ra.body.signers).toBe(5);
    // Tudo igual, exceto o prazo (deadline_at depende do relógio de cada chamada).
    const semPrazo = (p: Array<{ key: string; body: unknown }>) =>
      JSON.parse(JSON.stringify(p).replace(/"deadline_at":"[^"]*"/g, '"deadline_at":"X"'));
    expect(semPrazo(b.posted)).toEqual(semPrazo(a.posted));
    expect(b.posted.length).toBe(a.posted.length);
    expect(linha(b.d)).toEqual(linha(a.d));
    expect(rolesPosted(a.posted).filter((x) => x === "witness")).toHaveLength(2);
  });

  it("N18: extra com e-mail igual ao proprietário, à imobiliária ou a outra extra: 422 sem e-mail na mensagem", async () => {
    for (const email of ["ana@example.com", "VERA@example.com ", "paula@example.com"]) {
      const { d, fetch } = deps([PAULA, extra("Outra Pessoa", email)]);
      const r = await handleSend(d, body);
      expect(r.status).toBe(422);
      const txt = JSON.stringify(r.body);
      expect(txt).toContain("A mesma pessoa não pode assinar duas vezes");
      expect(txt).not.toContain("@");
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it("extra marcada pelo banco (conflito novo depois de salvar): 422 com o nome e o que fazer, nada enviado", async () => {
    const { d, fetch } = deps([
      extra("Tiago Copia", "tc@example.com", {
        ok: false,
        falta: ["ser outra pessoa (já é a testemunha 1)"],
      }),
    ]);
    const r = await handleSend(d, body);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("testemunhas:extras");
    expect(String((r.body.details as string[])[0])).toMatch(/Tiago Copia.*testemunha 1.*Remova/);
    expect(JSON.stringify(r.body)).not.toContain("@");
    expect(fetch).not.toHaveBeenCalled();
    expect(d.insertEnvelope).not.toHaveBeenCalled();
  });

  it("revisão 1 item 1: reserva recusada pelo banco (extras mudaram) = 409, nada vai à Clicksign", async () => {
    const { d, fetch } = deps([OTAVIO, PAULA]);
    (d.insertEnvelope as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("testemunhas_mudaram"),
    );
    const r = await handleSend(d, body);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("testemunhas:mudaram");
    expect(String(r.body.error)).toMatch(/Nada foi enviado/);
    expect(JSON.stringify(r.body)).not.toContain("@");
    expect(fetch).not.toHaveBeenCalled();
    expect(d.updateEnvelope).not.toHaveBeenCalled();
    expect(d.markSent).not.toHaveBeenCalled();
  });

  it("revisão 2 (#544 + #545): papel já anexado e extras alteradas são dois 409 distintos, nada vai à Clicksign", async () => {
    const casos = [
      { erro: "captacao_mudou", code: "captacao_mudou" },
      { erro: "testemunhas_mudaram", code: "testemunhas:mudaram" },
    ];
    const codigos: string[] = [];
    for (const c of casos) {
      const { d, fetch } = deps([OTAVIO, PAULA]);
      (d.insertEnvelope as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error(c.erro));
      const r = await handleSend(d, body);
      expect(r.status).toBe(409);
      expect(r.body.code).toBe(c.code);
      expect(JSON.stringify(r.body)).not.toContain("@");
      expect(fetch).not.toHaveBeenCalled();
      expect(d.updateEnvelope).not.toHaveBeenCalled();
      codigos.push(String(r.body.code));
    }
    expect(new Set(codigos).size).toBe(2);
    // A edge converte cada recusa do banco no seu código (MXC01 do B1; mensagem do gatilho das extras).
    const idx = readFileSync(
      resolve(process.cwd(), "supabase/functions/clicksign-send/index.ts"),
      "utf8",
    );
    expect(idx).toContain('if (error?.code === "MXC01") throw new Error("captacao_mudou");');
    expect(idx).toContain(
      'if (error?.message?.includes("testemunhas_mudaram")) throw new Error("testemunhas_mudaram");',
    );
  });

  it("fail-closed: falha ao ler as extras (null) ou formato estranho recusa o envio", async () => {
    for (const raw of [{ nao: "lista" }, [{ nome: "Sem Email" }], ["x"]]) {
      expect(extrasDoBanco(raw)).toBeNull();
      const { d, fetch } = deps(raw);
      const r = await handleSend(d, body);
      expect(r.status).toBe(422);
      expect(r.body.code).toBe("testemunhas:extras");
      expect(fetch).not.toHaveBeenCalled();
    }
    expect(extrasDoBanco(null)).toEqual([]);
    expect(extrasDoBanco(undefined)).toEqual([]);
  });

  it("N19: modo teste com extra fora da allowlist: 422, nada enviado; dentro da allowlist: envia", async () => {
    const base = [
      "ana@example.com",
      "caio@example.com",
      "vera@example.com",
      "gina@example.com",
      "tiago@example.com",
    ];
    const allow = await Promise.all(base.map((e) => sha256Hex(e)));
    const fora = deps([PAULA], { testMode: true, allow });
    const r1 = await handleSend(fora.d, body);
    expect(r1.status).toBe(422);
    expect(String(r1.body.error)).toContain("Modo teste");
    expect(fora.fetch).not.toHaveBeenCalled();
    const dentro = deps([PAULA], {
      testMode: true,
      allow: [...allow, await sha256Hex("paula@example.com")],
    });
    expect((await handleSend(dentro.d, body)).status).toBe(200);
  });

  it("extra com nome sem sobrenome ou e-mail inválido (defesa do envio): 422", () => {
    const { errors } = buildCaptureSigners({
      form,
      imobiliaria: [VERA],
      testemunhas: [
        { nome: "Gina Gestora", email: "gina@example.com" },
        { nome: "Tiago Lider", email: "tiago@example.com" },
      ],
      testemunhasExtras: [{ nome: "Paula", email: "paula@" }],
    });
    expect(errors).toEqual([
      "Testemunha 3: informe nome e sobrenome",
      "Testemunha 3: e-mail ausente ou inválido",
    ]);
  });

  it("teto: mais de 10 extras é recusado no envio", () => {
    const muitas = Array.from({ length: MAX_TESTEMUNHAS_EXTRAS + 1 }, (_, i) => ({
      nome: `Extra Numero ${i}`,
      email: `e${i}@example.com`,
    }));
    const { errors, signers } = buildCaptureSigners({
      form,
      imobiliaria: [VERA],
      testemunhas: [
        { nome: "Gina Gestora", email: "gina@example.com" },
        { nome: "Tiago Lider", email: "tiago@example.com" },
      ],
      testemunhasExtras: muitas,
    });
    expect(errors).toContain("No máximo 10 testemunhas extras");
    expect(signers.filter((s) => s.papel === "testemunha")).toHaveLength(
      2 + MAX_TESTEMUNHAS_EXTRAS,
    );
  });

  it("captação continua exigindo exatamente 2 testemunhas do sistema (extras não substituem)", () => {
    const { errors } = buildCaptureSigners({
      form,
      imobiliaria: [VERA],
      testemunhas: [{ nome: "Gina Gestora", email: "gina@example.com" }],
      testemunhasExtras: [{ nome: "Paula Avulsa", email: "paula@example.com" }],
    });
    expect(errors).toContain("Informe exatamente 2 testemunhas");
  });
});

describe("venda não muda (t_e0053841)", () => {
  it("P14/N17: a venda continua exigindo exatamente 2 testemunhas (WITNESS_COUNT = 2)", () => {
    expect(WITNESS_COUNT).toBe(2);
    const r = buildSaleSigners({
      parties: [],
      corretores: [],
      imobiliaria: [],
      extras: [],
      testemunhas: [
        { nome: "Gina Gestora", email: "gina@example.com" },
        { nome: "Tiago Lider", email: "tiago@example.com" },
        { nome: "Paula Avulsa", email: "paula@example.com" },
      ],
    });
    expect(r.errors).toContain("Informe exatamente 2 testemunhas");
  });
});
