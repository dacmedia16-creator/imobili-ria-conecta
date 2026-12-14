import { execFileSync } from "node:child_process";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  groupByListing,
  IMOVELWEB_CONTATOS_JANELAS,
  ownerMessage,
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
  describe("F3 — relatório ao proprietário", () => {
    let executados = 0;
    afterAll(() => expect(executados).toBe(3));
    const acoes: FeedbackAction[] = [
      {
        id: "m",
        list: "marketing",
        category: "Divulgação",
        label: "Fotos do imóvel",
        sort: 1,
        weight: "vital",
      },
      {
        id: "c",
        list: "checklist",
        category: "Antes da captação",
        label: "Roteiro interno",
        sort: 2,
        weight: null,
      },
    ];
    const feitas = { m: "2026-10-05", c: "2026-10-05" };
    // Simula um chamador antigo que ainda envia o campo, mesmo fora do contrato atual.
    const legado = {
      listing: groupByListing([snap({})])[0],
      brokerName: "Corretor de teste",
      ownerName: "",
      recommendation: "Manter a divulgação.",
      marketing: summarizeActions(acoes, feitas, "marketing"),
      checklist: summarizeActions(acoes, feitas, "checklist"),
      issuedAt: new Date("2026-10-06T12:00:00Z"),
      hoje: "2026-10-06",
    };
    async function texto() {
      executados++;
      return execFileSync("pdftotext", ["-raw", "-", "-"], {
        input: await buildOwnerFeedbackPdf(legado),
        encoding: "utf8",
      });
    }
    it("F3.2 não imprime KPI Checklist mesmo com marcações antigas", async () => {
      const pdf = await texto();
      expect(pdf).toContain("PLANO EXECUTADO");
      expect(pdf).not.toMatch(/^Checklist$|^1\/1$/im);
    });
    it("F3.3 não imprime a lista, categoria nem item interno", async () => {
      const pdf = await texto();
      expect(pdf).toContain("Fotos do imóvel");
      expect(pdf).not.toMatch(/Checklist do corretor|Antes da captação|Roteiro interno/i);
    });
    it("F3.4 preserva números, Plano de Marketing e recomendação", async () => {
      const linhas = (await texto())
        .split("\n")
        .filter((l) =>
          /PLANO EXECUTADO|Imovelweb|120|PLANO DE MARKETING|Fotos do imóvel|PALAVRA DO SEU CORRETOR|Manter a divulgação/.test(
            l,
          ),
        );
      expect(linhas).toMatchInlineSnapshot(`
        [
          "Imovelweb",
          "PLANO EXECUTADO",
          "Imovelweb",
          "120 3 900",
          "PLANO DE MARKETING 1 de 1 ações concluídas · 100%",
          "Fotos do imóvel",
          "PALAVRA DO SEU CORRETOR",
          "Manter a divulgação.",
        ]
      `);
    });
  });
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
    // t_c67a68bf (Denis 13/12): Imovelweb com contatos de 180 dias e linha própria do total; outros portais com aviso.
    it("Imovelweb: 180 dias (716 vis. / 17 contatos, 16/06 a 13/12) e total (1.529 / 33), cada um com o seu rótulo", async () => {
      const t = await textoPdf(real());
      const ls = linhas(t);
      expect(t).toContain("Período: últimos 180 dias (16/06 a 13/12)");
      expect(t).toContain("Imovelweb - total"); // pdfSafe troca o travessão por hífen
      expect(t).toContain("tudo o que o portal guarda deste anúncio");
      // Linha dos 180 dias: 716 e 17; linha do total: 1.529 e 33 (pdftotext -raw junta a linha da tabela).
      expect(ls.some((l) => /716 17\b/.test(l))).toBe(true);
      expect(ls.some((l) => /1\.529 33\b/.test(l))).toBe(true);
      // Nada dos 30 dias (154 vis. / 5 contatos) nem nota de contatos de 30 dias.
      expect(t).not.toMatch(/contatos: últimos 30 dias|\b154\b/);
      // Sem linha TOTAL somada entre portais e sem cartões somados.
      expect(ls).not.toContain("TOTAL");
      expect(t).not.toMatch(/CONTATOS RECEBIDOS|3\.338|3\.492/);
    });
    it("nota: os outros portais só informam número acumulado, sem promessa", async () => {
      const t = (await textoPdf(real())).replace(/\s+/g, " ");
      expect(t).toContain(
        "ZAP, OLX e VivaReal, Cliquei Mudei e Chaves na Mão só informam um número acumulado, sem separar por período (180 dias / 30 dias).",
      );
      expect(t).not.toMatch(/em breve|assim que|futuramente|vai entrar/i);
      // Só o Imovelweb: sem nota.
      const [so] = groupByListing([snap({ collected_on: "2026-12-13", views_180d: 716 })]);
      const t2 = (await textoPdf(so)).replace(/\s+/g, " ");
      expect(t2).not.toMatch(/número acumulado/);
    });
    it("Imovelweb sem 180 dias cai para os 30 dias com o rótulo deles; total segue em linha própria", async () => {
      const t = await textoPdf(
        real({ views_180d: null, impressions_180d: null, contacts_180d: null }),
      );
      expect(t).toContain("Período: últimos 30 dias (13/11/2026 a 12/12/2026)");
      expect(t).toMatch(/154/);
      expect(t).not.toMatch(/últimos 180 dias|716|contatos: últimos 30 dias/);
      expect(t).toContain("Imovelweb - total"); // pdfSafe troca o travessão por hífen
      // Erro só na janela de 180 dias também cai para os 30.
      const e = await textoPdf(real({ error_180d: "HTTP 500" }));
      expect(e).toContain("últimos 30 dias (13/11/2026 a 12/12/2026)");
      expect(e).not.toMatch(/716/);
      // Sem 180 dias e sem total: só a linha de 30 dias.
      const s30 = await textoPdf(
        real({ views_180d: null, contacts_180d: null, views_total: null, contacts_total: null }),
      );
      expect(s30).not.toMatch(/Imovelweb - total|1\.529/);
    });
    it('reportLines: 180d e total com os contatos de cada janela; contato nulo é null ("—"), nunca o de 30 dias', () => {
      expect(IMOVELWEB_CONTATOS_JANELAS).toBe(true);
      const ls = reportLines(real(), { hoje: "2026-12-13" });
      expect(ls.map((l) => l.label)).toEqual([
        "ZAP, OLX e VivaReal",
        "Imovelweb",
        "Imovelweb — total",
        "Cliquei Mudei",
        "Chaves na Mão",
      ]);
      const iw = ls.filter((l) => l.portal === "imovelweb");
      expect(iw.map((l) => [l.views, l.contacts, l.contactsNote])).toEqual([
        [716, 17, null],
        [1529, 33, null],
      ]);
      const nulos = reportLines(real({ contacts_180d: null, contacts_total: null }), {
        hoje: "2026-12-13",
      }).filter((l) => l.portal === "imovelweb");
      expect(nulos.map((l) => l.contacts)).toEqual([null, null]);
      const msg = ownerMessage({
        listing: real({ contacts_180d: null }),
        recommendation: "x",
        hoje: "2026-12-13",
      });
      expect(msg).toContain(
        "• Imovelweb (últimos 180 dias (16/06 a 13/12)): 716 visualizações e — contatos",
      );
      expect(msg).not.toMatch(/716 visualizações e 0 contatos|716 visualizações e 5 contatos/);
      // Flag desligada (compatibilidade): volta aos contatos de 30 dias com a nota.
      const desl = reportLines(real(), { hoje: "2026-12-13", contatos: false }).find(
        (l) => l.portal === "imovelweb",
      )!;
      expect([desl.views, desl.contacts, desl.contactsNote]).toEqual([
        716,
        5,
        "contatos: últimos 30 dias",
      ]);
    });
    it("mensagem ao proprietário: 180 dias e total do Imovelweb em linhas separadas", () => {
      const msg = ownerMessage({ listing: real(), recommendation: "x", hoje: "2026-12-13" });
      expect(msg).toContain(
        "• Imovelweb (últimos 180 dias (16/06 a 13/12)): 716 visualizações e 17 contatos",
      );
      expect(msg).toContain(
        "• Imovelweb — total (tudo o que o portal guarda deste anúncio): 1.529 visualizações e 33 contatos",
      );
      expect(msg).not.toMatch(/contatos: últimos 30 dias/);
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
      issuedAt: new Date("2026-10-06T12:00:00Z"),
    });
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});
