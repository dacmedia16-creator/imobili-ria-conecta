import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  groupByListing,
  IMOVELWEB_CONTATOS_JANELAS,
  reportLines,
  type Snapshot,
} from "./owner-feedback";
import { buildOwnerFeedbackPdf, pdfFileName, pdfSafe } from "./owner-feedback-pdf";
import { summarizeActions, type FeedbackAction } from "./owner-feedback-actions";

const snap = (p: Partial<Snapshot>): Snapshot => ({
  portal: "imovelweb",
  collected_on: "2026-10-06",
  listing_code: "630601001-12",
  broker_id: "b1",
  window_kind: "last30",
  window_from: "2026-09-06",
  window_to: "2026-10-05",
  impressions: 900,
  views: 120,
  contacts: 3,
  error: null,
  ...p,
});

describe("PDF do feedback", () => {
  it("gera PDF sem plano: 1 página com logo, sem quebrar com emoji", async () => {
    const listing = groupByListing([
      snap({}),
      snap({ portal: "zap", window_kind: "unknown", views: 999 }),
      snap({ portal: "cliqueimudei", error: "timeout", views: null }),
    ])[0];
    const bytes = await buildOwnerFeedbackPdf({
      listing,
      brokerName: "Ana Corretora",
      ownerName: "João 😊",
      recommendation: "Ótima exposição — seguimos acompanhando os interessados.",
      logoPng: new Uint8Array(readFileSync("public/remax-logo-transparent.png")),
      issuedAt: new Date("2026-10-06T12:00:00Z"),
    });
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(bytes.length).toBeGreaterThan(5000);
  });
  it("faixa do topo usa o nome da imobiliária; sem nome, sai neutra (t_475d2778)", async () => {
    const listing = groupByListing([snap({})])[0];
    const { PDFDocument } = await import("pdf-lib");
    for (const agencyName of ["RE/MAX Volute", null]) {
      const bytes = await buildOwnerFeedbackPdf({
        listing,
        brokerName: "Ana",
        ownerName: "João",
        recommendation: "Seguimos.",
        agencyName,
        logoPng: null,
        issuedAt: new Date("2026-10-06T12:00:00Z"),
      });
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    }
  });
  it("limpa caracteres fora da fonte e monta nome do arquivo", () => {
    expect(pdfSafe("Oi 😊 “ok” — já")).toBe('Oi  "ok" - já');
    expect(pdfFileName("630601001-12")).toBe("feedback-630601001-12.pdf");
  });
  describe("quadro de portais (t_056d5a01, decisão de Denis 13/12)", () => {
    // Dado da leitura de 13/12 do imóvel 630601093-103 (só números, sem dado pessoal).
    const real = (iw: Partial<Snapshot> = {}) =>
      groupByListing([
        snap({
          collected_on: "2026-12-13",
          listing_code: "630601093-103",
          window_from: "2026-11-13",
          window_to: "2026-12-12",
          views: 154,
          contacts: 5,
          impressions: 4000,
          views_180d: 716,
          impressions_180d: 21000,
          contacts_180d: 17,
          window_180_from: "2026-06-16",
          window_180_to: "2026-12-13",
          error_180d: null,
          views_total: 1529,
          contacts_total: 33,
          error_total: null,
          ...iw,
        }),
        ...(
          [
            ["zap", 918, 11],
            ["chavesnamao", 1512, 32],
            ["cliqueimudei", 192, 55],
          ] as const
        ).map(([portal, views, contacts]) =>
          snap({
            portal,
            collected_on: "2026-12-13",
            listing_code: "630601093-103",
            window_kind: "unknown",
            window_from: null,
            window_to: null,
            impressions: null,
            views,
            contacts,
          }),
        ),
      ])[0];
    const textoPdf = async (listing: ReturnType<typeof real>) => {
      const bytes = await buildOwnerFeedbackPdf({
        listing,
        brokerName: "Corretor Fictício",
        ownerName: "Proprietário Fictício",
        recommendation: "Seguimos.",
        issuedAt: new Date("2026-12-13T12:00:00Z"),
        hoje: "2026-12-13",
      });
      if (process.env.EXEMPLO_PDF_FEEDBACK_PATH)
        writeFileSync(process.env.EXEMPLO_PDF_FEEDBACK_PATH, bytes);
      const tmp = join(
        tmpdir(),
        `feedback-${process.pid}-${Math.random().toString(16).slice(2)}.pdf`,
      );
      writeFileSync(tmp, bytes);
      try {
        return execFileSync("pdftotext", ["-raw", tmp, "-"], { encoding: "utf8" });
      } finally {
        unlinkSync(tmp);
      }
    };
    const linhas = (t: string) => t.split("\n").map((l) => l.trim());

    it("portal com período unknown entra na tabela com 'número informado pelo portal'", async () => {
      const t = await textoPdf(real());
      for (const p of ["ZAP, OLX e VivaReal", "Chaves na Mão", "Cliquei Mudei"])
        expect(t).toContain(p);
      expect(t).toMatch(/918/);
      expect(t).toMatch(/1\.512/);
      expect(t).toMatch(/192/);
      expect(t).toMatch(/55/);
      expect(t.match(/número informado pelo portal/g)?.length).toBe(3);
      expect(t).not.toMatch(/assim que o período for confirmado|Também anunciado em/);
    });
    it("Imovelweb com 180 dias: rótulo dd/mm e contatos de 30 dias com a flag desligada; sem total", async () => {
      const t = await textoPdf(real());
      expect(t).toContain("Período: últimos 180 dias (16/06 a 13/12)");
      expect(t).toMatch(/716/);
      expect(t).toContain("contatos: últimos 30 dias");
      // Contatos de 180 dias (17), total do Imovelweb (1.529/33) e o número de 30 dias (154) não aparecem.
      expect(t).not.toMatch(/\b17\b|1\.529|\b33\b|\b154\b/);
      // Sem linha TOTAL e sem cartões somados (períodos diferentes).
      expect(linhas(t)).not.toContain("TOTAL");
      expect(t).not.toMatch(/CONTATOS RECEBIDOS|3\.338|3\.492/);
    });
    it("Imovelweb sem 180 dias cai para os 30 dias com o rótulo atual", async () => {
      const t = await textoPdf(
        real({ views_180d: null, impressions_180d: null, contacts_180d: null }),
      );
      expect(t).toContain("Período: últimos 30 dias (13/11/2026 a 12/12/2026)");
      expect(t).toMatch(/154/);
      expect(t).not.toMatch(/180 dias|716|contatos: últimos 30 dias/);
      // Erro só na janela de 180 dias também cai para os 30.
      const e = await textoPdf(real({ error_180d: "HTTP 500" }));
      expect(e).toContain("últimos 30 dias (13/11/2026 a 12/12/2026)");
      expect(e).not.toMatch(/716/);
    });
    it("reportLines respeita IMOVELWEB_CONTATOS_JANELAS: ligada usa os contatos de 180 dias", () => {
      expect(IMOVELWEB_CONTATOS_JANELAS).toBe(false);
      const iwDe = (contatos?: boolean) =>
        reportLines(real(), { hoje: "2026-12-13", contatos }).find(
          (l) => l.portal === "imovelweb",
        )!;
      const iwDesl = iwDe();
      expect([iwDesl.views, iwDesl.contacts, iwDesl.contactsNote]).toEqual([
        716,
        5,
        "contatos: últimos 30 dias",
      ]);
      const iwLig = iwDe(true);
      expect([iwLig.views, iwLig.contacts, iwLig.contactsNote]).toEqual([716, 17, null]);
      expect(reportLines(real(), { hoje: "2026-12-13" }).map((l) => l.portal)).toEqual([
        "zap",
        "imovelweb",
        "cliqueimudei",
        "chavesnamao",
      ]);
    });
    it("'Anunciado em' lista os 4 portais completos (sem corte)", async () => {
      const t = await textoPdf(real());
      const i = t.indexOf("ANUNCIADO EM");
      expect(i).toBeGreaterThan(-1);
      const bloco = t.slice(i, t.indexOf("DESEMPENHO NOS PORTAIS")).replace(/\s+/g, " ");
      expect(bloco).toContain("ZAP, OLX e VivaReal, Imovelweb, Cliquei Mudei, Chaves na Mão");
    });
  });
  it("com plano de marketing grande, quebra em várias páginas", async () => {
    const listing = groupByListing([snap({})])[0];
    const acts: FeedbackAction[] = Array.from({ length: 80 }, (_, i) => ({
      id: `a${i}`,
      list: i < 50 ? "marketing" : "checklist",
      category: `Categoria ${Math.floor(i / 8)}`,
      label: `Ação número ${i} com um texto um pouco mais longo para testar a quebra de linha no PDF`,
      weight: i < 50 ? (i % 3 === 0 ? "vital" : "importante") : null,
      sort: i,
    }));
    const done = Object.fromEntries(
      acts.filter((_, i) => i % 2 === 0).map((a) => [a.id, "2026-10-06"]),
    );
    const bytes = await buildOwnerFeedbackPdf({
      listing,
      brokerName: "Ana",
      ownerName: "João",
      recommendation: "Seguimos.",
      marketing: summarizeActions(acts, done, "marketing"),
      checklist: summarizeActions(acts, done, "checklist"),
      issuedAt: new Date("2026-10-06T12:00:00Z"),
    });
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});
