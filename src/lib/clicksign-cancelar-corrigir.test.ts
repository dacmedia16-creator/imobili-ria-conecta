// "Cancelar envio e corrigir" (SPEC t_b5013681 §12, cartão t_56fe674e) — servidor (handleManage) com mock da
// Clicksign: sem rede, sem envio real, e-mails fictícios. T1..T10 da SPEC.
import { describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../../supabase/functions/_shared/clicksign.ts";
import { handleManage, type ManageDeps } from "../../supabase/functions/clicksign-manage/core.ts";
import {
  CORRIGIR_TEXTOS,
  motivoCorrigirErro,
} from "../../supabase/functions/_shared/clicksign-corrigir.ts";

const CAP = "11111111-1111-4111-8111-111111111111";
const ENV = "77777777-7777-4777-8777-777777777777";
const DOC = "66666666-6666-4666-8666-666666666666";
const S = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const people = [
  { papel: "proprietario_1", nome: "Ana Teste", email: "ana.prop@example.com" },
  { papel: "corretor", nome: "Carlos Corretor", email: "corretor@example.com" },
  { papel: "testemunha", nome: "Tânia Testemunha", email: "tania@example.com" },
] as const;
const MOTIVO = "Valor do imóvel errado";
const ENVIO = "2026-12-08T00:00:00.000Z";
const body = (extra: Record<string, unknown> = {}) => ({
  capture_id: CAP,
  envio: ENVIO,
  action: "cancel_corrigir",
  motivo: MOTIVO,
  ...extra,
});

type Opts = {
  signed?: string[];
  /** status do documento no GET (sequência: 1ª leitura, 2ª leitura…). */
  docStatus?: string[];
  cancelFails?: boolean;
  listFails?: boolean;
  lock?: "ok" | "busy" | "cooldown";
  already?: boolean;
  markFails?: boolean;
  markResult?: string;
  remoteSign?: string;
  malformedEvents?: boolean;
  fullEvents?: boolean;
  partialEvents?: boolean;
  patchStatus?: string;
  webhookBeforeMark?: boolean;
};

async function setup(opts: Opts = {}) {
  const stored = await Promise.all(
    people.map(async (p) => ({
      papel: p.papel,
      nome: p.nome,
      email_sha256: await sha256Hex(p.email),
    })),
  );
  const calls: string[] = [];
  const docSeq = [...(opts.docStatus ?? ["running", "canceled"])];
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace(/^https:\/\/[^/]+\/api\/v3/, "").replace(/\?.*$/, "");
    const key = `${init.method} ${path.replace(/[0-9a-f-]{36}/g, ":id")}`;
    calls.push(key);
    if (key === "GET /envelopes/:id/signers") {
      if (opts.listFails) return new Response("x", { status: 500 });
      return Response.json({
        data: people.map((p, i) => ({
          id: S(i + 1),
          attributes: { name: p.nome, email: p.email },
        })),
      });
    }
    if (key === "GET /envelopes/:id/documents/:id/events")
      return Response.json(
        opts.malformedEvents
          ? {}
          : {
              ...(opts.partialEvents ? { links: { next: "https://example.test/page/2" } } : {}),
              data: opts.fullEvents
                ? Array.from({ length: 50 }, () => ({ attributes: { name: "view" } }))
                : [
                    ...(opts.signed ?? []).map((e) => ({
                      attributes: { name: "sign", data: { signer: { email: e } } },
                    })),
                    ...(opts.remoteSign
                      ? [
                          {
                            attributes: {
                              name: "sign",
                              data: { signer: { email: opts.remoteSign } },
                            },
                          },
                        ]
                      : []),
                  ],
            },
      );
    if (key === "GET /envelopes/:id/events") return Response.json({ data: [] });
    if (key === "GET /envelopes/:id/documents/:id") {
      const st = docSeq.length > 1 ? docSeq.shift() : docSeq[0];
      return Response.json({ data: { id: DOC, attributes: { status: st } } });
    }
    if (key === "PATCH /envelopes/:id/documents/:id") {
      if (opts.cancelFails)
        return new Response(JSON.stringify({ errors: [{ detail: "x" }] }), { status: 422 });
      return Response.json({ data: { attributes: { status: opts.patchStatus ?? "canceled" } } });
    }
    return Response.json({ data: {} });
  });
  const done = vi.fn(async () => undefined);
  const markCanceledCorrigir = vi.fn(async () => {
    if (opts.markFails) throw new Error("cancel_record_failed");
    return opts.markResult ?? "canceled";
  });
  const authorizeCancel = vi.fn(
    async (): Promise<{
      org: string;
      envelope: string;
      created_at: string;
      already?: boolean;
      recover?: boolean;
    }> => ({
      org: "org",
      envelope: "row-1",
      created_at: ENVIO,
      ...(opts.already ? { already: true } : {}),
    }),
  );
  const lock = vi.fn(async () => opts.lock ?? "ok");
  const deps: ManageDeps = {
    actorId: "actor",
    fetch,
    authorize: vi.fn(async () => {
      throw new Error("não deve usar o authorize de gerenciar");
    }),
    authorizeCancel,
    loadContext: vi.fn(async () => ({
      envelopeRow: "row-1",
      envelopeKey: ENV,
      documentKey: DOC,
      isTest: true,
      signers: stored,
      testMode: false,
      allowlistSha256: [],
      token: "tok-fake",
    })),
    lock,
    done,
    markCanceledCorrigir,
  };
  const cancels = () => calls.filter((c) => c === "PATCH /envelopes/:id/documents/:id").length;
  return { deps, calls, done, fetch, markCanceledCorrigir, authorizeCancel, lock, cancels };
}

describe("cancel_corrigir — servidor (T1..T10)", () => {
  it("R1 evento remoto de outro signatário bloqueia cancelamento", async () => {
    const t = await setup({ remoteSign: "fora@example.com" });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(409);
    expect(t.cancels()).toBe(0);
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
  });

  it.each([{ malformedEvents: true }, { fullEvents: true }, { partialEvents: true }])(
    "R1 consulta incompleta falha fechada (%j)",
    async (o) => {
      const t = await setup(o);
      const r = await handleManage(t.deps, body());
      expect(r.status).toBe(502);
      expect(t.cancels()).toBe(0);
      expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
    },
  );

  it("R7 PATCH sem canceled e GET running não grava", async () => {
    const t = await setup({ patchStatus: "running", docStatus: ["running", "running"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(502);
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
  });

  it("R8 aba obsoleta não cancela envio novo", async () => {
    const t = await setup();
    t.authorizeCancel.mockResolvedValueOnce({
      org: "org",
      envelope: "row-new",
      created_at: "2026-12-09T00:00:00Z",
    });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(409);
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.lock).not.toHaveBeenCalled();
  });

  it("R9 webhook antes da gravação, falha na RPC, retry sobre o mesmo canceled conclui", async () => {
    const t = await setup({ docStatus: ["running", "canceled"] });
    t.markCanceledCorrigir.mockRejectedValueOnce(new Error("db_failed"));
    const first = await handleManage(t.deps, body());
    expect(first.body.result).toBe("unrecorded");
    t.authorizeCancel.mockResolvedValueOnce({
      org: "org",
      envelope: "row-1",
      created_at: ENVIO,
      recover: true,
    });
    const second = await handleManage(t.deps, body());
    expect(second.body.result).toBe("canceled");
    expect(t.cancels()).toBe(1);
    expect(t.markCanceledCorrigir).toHaveBeenCalledTimes(2);
  });

  it("R9 retry depois de webhook não toca outro envio e só altera o mesmo", async () => {
    const t = await setup({ docStatus: ["canceled"] });
    t.authorizeCancel.mockResolvedValueOnce({
      org: "org",
      envelope: "row-1",
      created_at: ENVIO,
      recover: true,
    });
    const r = await handleManage(t.deps, body());
    expect(r.body.result).toBe("canceled");
    expect(t.lock).not.toHaveBeenCalled();
    expect(t.cancels()).toBe(0);
  });

  it("T1 ninguém assinou: cancela 1x na Clicksign e grava 1x com o motivo", async () => {
    const t = await setup();
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, result: "canceled" });
    expect(t.cancels()).toBe(1);
    expect(t.markCanceledCorrigir).toHaveBeenCalledTimes(1);
    expect(t.markCanceledCorrigir).toHaveBeenCalledWith("row-1", MOTIVO);
    expect(t.authorizeCancel).toHaveBeenCalledWith(CAP);
    expect(t.lock).toHaveBeenCalledWith("row-1", "edit");
    // A gravação solta a trava no banco; a edge não chama done (que poderia gravar outra coisa).
    expect(t.done).not.toHaveBeenCalled();
    // A ordem: consulta (signatários) antes de cancelar, cancelar antes de gravar.
    const iCancel = t.calls.indexOf("PATCH /envelopes/:id/documents/:id");
    expect(t.calls.indexOf("GET /envelopes/:id/signers")).toBeLessThan(iCancel);
  });

  it("T2 alguém assinou: 409, não cancela, não grava, solta a trava", async () => {
    const t = await setup({ signed: ["ana.prop@example.com"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(409);
    expect(r.body.error).toBe(CORRIGIR_TEXTOS.jaAssinou);
    expect(t.cancels()).toBe(0);
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
    expect(t.done).toHaveBeenCalledWith("row-1", { action: null });
  });

  it("T3 documento já fechado na Clicksign: 409 sem cancelar", async () => {
    const t = await setup({ docStatus: ["closed"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(409);
    expect(t.cancels()).toBe(0);
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
    expect(t.done).toHaveBeenCalledWith("row-1", { action: null });
  });

  it("T4 cancelamento falha e o documento segue running: 502 'Nada mudou', banco intocado, trava solta", async () => {
    const t = await setup({ cancelFails: true, docStatus: ["running", "running"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(502);
    expect(r.body.error).toBe(CORRIGIR_TEXTOS.falhaClicksign);
    expect(String(r.body.error)).toContain("Nada mudou");
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
    expect(t.done).toHaveBeenCalledWith("row-1", { action: null });
  });

  it("T4b falha na consulta da Clicksign: 502, nada cancela nem grava", async () => {
    const t = await setup({ listFails: true });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(502);
    expect(t.cancels()).toBe(0);
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
    expect(t.done).toHaveBeenCalledWith("row-1", { action: null });
  });

  it("T5 cancelamento falha mas o documento já está canceled (duas abas): segue e grava", async () => {
    const t = await setup({ cancelFails: true, docStatus: ["running", "canceled"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(200);
    expect(t.markCanceledCorrigir).toHaveBeenCalledTimes(1);
  });

  it("T5b webhook 'cancel' chegou antes (documento já canceled): não cancela de novo e grava (R9)", async () => {
    const t = await setup({ docStatus: ["canceled"] });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(200);
    expect(t.cancels()).toBe(0);
    expect(t.markCanceledCorrigir).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["vazio", ""],
    ["curto", "abc"],
    ["só espaços", "        "],
    ["longo", "x".repeat(201)],
    ["com e-mail", "trocar para ana@example.com"],
    ["com CPF", "CPF 111.444.777-35 errado"],
    ["não texto", 12345],
  ])("T6 motivo %s: 422 sem tocar na Clicksign nem no banco", async (_n, motivo) => {
    const t = await setup();
    const r = await handleManage(t.deps, body({ motivo }));
    expect(r.status).toBe(422);
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.authorizeCancel).not.toHaveBeenCalled();
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
  });

  it("T7 trava ocupada (outra aba/ação): 409 sem tocar na Clicksign", async () => {
    const t = await setup({ lock: "busy" });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(409);
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
  });

  it("T7b já cancelado por outra aba (authorize already): 200 already, sem Clicksign nem trava", async () => {
    const t = await setup({ already: true });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, already: true, message: CORRIGIR_TEXTOS.ja });
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.lock).not.toHaveBeenCalled();
    expect(t.markCanceledCorrigir).not.toHaveBeenCalled();
  });

  it("T7c banco devolve already (outra aba gravou no meio): 200 already e solta a trava", async () => {
    const t = await setup({ markResult: "already" });
    const r = await handleManage(t.deps, body());
    expect(r.body).toMatchObject({ ok: true, already: true });
    expect(t.done).toHaveBeenCalledWith("row-1", { action: null });
  });

  it("T8 banco falha depois do cancelamento: 200 com aviso 'Cancelado na Clicksign, mas o registro falhou'", async () => {
    const t = await setup({ markFails: true });
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(200);
    expect(String(r.body.warning)).toContain("Cancelado na Clicksign, mas o registro");
    expect(t.cancels()).toBe(1);
  });

  it("T9 sem capture_id UUID ou em venda: recusado sem autorizar", async () => {
    const t = await setup();
    expect((await handleManage(t.deps, body({ capture_id: "x" }))).status).toBe(400);
    const v = await handleManage(
      t.deps,
      { sale_id: CAP, action: "cancel_corrigir", motivo: MOTIVO },
      "venda",
    );
    expect(v.status).toBe(400);
    expect(v.body.error).toBe("Ação inválida");
    expect(t.authorizeCancel).not.toHaveBeenCalled();
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it("T9b sem permissão (authorize recusa): 403 sem Clicksign", async () => {
    const t = await setup();
    t.authorizeCancel.mockRejectedValueOnce(new Error("Só o gestor … cancelam o envio"));
    const r = await handleManage(t.deps, body());
    expect(r.status).toBe(403);
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it("T10 nenhuma resposta nem log leva e-mail em claro", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cenarios: Opts[] = [
      {},
      { signed: ["ana.prop@example.com"] },
      { cancelFails: true, docStatus: ["running", "running"] },
      { markFails: true },
      { listFails: true },
    ];
    for (const o of cenarios) {
      const t = await setup(o);
      const r = await handleManage(t.deps, body());
      expect(JSON.stringify(r.body)).not.toMatch(/@/);
    }
    const tudo = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    expect(tudo).not.toMatch(/example\.com/);
    log.mockRestore();
    err.mockRestore();
  });
});

describe("motivoCorrigirErro (R2)", () => {
  it("aceita 5..200, recusa e-mail/CPF", () => {
    expect(motivoCorrigirErro("Prazo errado")).toBeNull();
    expect(motivoCorrigirErro("12345")).toBeNull();
    expect(motivoCorrigirErro("abcd")).not.toBeNull();
    expect(motivoCorrigirErro("x".repeat(200))).toBeNull();
    expect(motivoCorrigirErro("x".repeat(201))).not.toBeNull();
    expect(motivoCorrigirErro("a@b")).not.toBeNull();
    expect(motivoCorrigirErro("cpf 11144477735")).not.toBeNull();
  });
});
