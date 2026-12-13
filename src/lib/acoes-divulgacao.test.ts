/**
 * F2 "Ações de divulgação" (SPEC t_68259b16 §8, cartão t_a080a254) — regra e saídas ao proprietário.
 * Casos da spec cobertos aqui: 5, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18 (11 its, nomes "§8.N").
 * Os demais: 1–4, 6, 7 e 14 em src/components/feedback/TrafegoPagoCard.test.tsx; 19–20 em
 * src/lib/acoes-divulgacao.route.test.ts; 21–22 em src/routes/_authenticated/feedback-acoes.test.tsx.
 * Dados sintéticos (sem nome/telefone real). Sentinelas: investimento 98765,43 e observação "NOTA-INTERNA-XYZ".
 */
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import {
  PAID_SELECT,
  PAID_SELECT_OWNER,
  paidActionLine,
  paidActionLines,
  summarizePaid,
  validatePaid,
  type PaidAcao,
  type PaidDraft,
  type PaidTrafficEntry,
  type PaidTrafficSummary,
} from "./paid-traffic";
import { aiFacts, diagnosis, groupByListing, ownerMessage, type Snapshot } from "./owner-feedback";
import { buildOwnerFeedbackPdf } from "./owner-feedback-pdf";

const INV = 98765.43;
const OBS = "NOTA-INTERNA-XYZ";
const e = (p: Partial<PaidTrafficEntry>): PaidTrafficEntry => ({
  id: Math.random().toString(36).slice(2),
  listing_code: "630601001-12",
  code_key: "630601001-12",
  canal: "meta",
  canal_descricao: null,
  inicio: "2026-12-01",
  fim: "2026-12-07",
  visualizacoes: 0,
  contatos: 0,
  investimento: INV,
  observacao: OBS,
  created_by: "u1",
  updated_by: "u1",
  created_at: "2026-12-08T12:00:00Z",
  updated_at: "2026-12-08T12:00:00Z",
  ...p,
});
const P = { de: "2026-12-01", ate: "2026-12-31" };
const snap: Snapshot = {
  portal: "imovelweb",
  collected_on: "2026-12-31",
  listing_code: "630601001-12",
  broker_id: "b1",
  window_kind: "last30",
  window_from: "2026-12-01",
  window_to: "2026-12-30",
  impressions: 900,
  views: 120,
  contacts: 3,
  error: null,
};
const listing = groupByListing([snap])[0];
/** Uma ação de cada tipo, como na tabela §4. */
const todas = [
  e({ canal: "meta", visualizacoes: 1200, contatos: 3 }),
  e({ canal: "google", visualizacoes: 800, contatos: 2 }),
  e({ canal: "panfletagem", visualizacoes: 500, contatos: 3 }),
  e({ canal: "placa", inicio: "2026-12-01", fim: "2026-12-30", visualizacoes: 0, contatos: 4 }),
  e({ canal: "plantao", inicio: "2026-12-06", fim: "2026-12-06", visualizacoes: 12, contatos: 2 }),
  e({ canal: "rede", visualizacoes: 40, contatos: 1 }),
  e({
    canal: "outro",
    canal_descricao: "Anúncio no jornal do bairro",
    visualizacoes: 80,
    contatos: 2,
  }),
];
const resumo = summarizePaid(todas, P)!;
const LINHAS = [
  "Meta Ads (01/12 a 07/12): 1.200 visualizações, 3 contatos",
  "Google Ads (01/12 a 07/12): 800 visualizações, 2 contatos",
  "Panfletagem (01/12 a 07/12): 500 panfletos entregues, 3 contatos",
  "Placa no imóvel (01/12 a 30/12): 4 contatos",
  "Divulgação na rede RE/MAX (01/12 a 07/12): 40 corretores alcançados, 1 contato",
  "Anúncio no jornal do bairro (01/12 a 07/12): 80 pessoas alcançadas, 2 contatos",
  "Plantão/open house (em 06/12): 12 visitantes, 2 contatos",
];
const pdfTexto = async (paid: PaidTrafficSummary | null) =>
  execFileSync("pdftotext", ["-raw", "-", "-"], {
    input: await buildOwnerFeedbackPdf({
      listing,
      brokerName: "Corretor Teste",
      ownerName: "Proprietário Teste",
      recommendation: "Seguimos acompanhando.",
      logoPng: null,
      issuedAt: new Date("2026-12-31T12:00:00Z"),
      hoje: "2026-12-31",
      paid,
    }),
    encoding: "utf8",
  });
const zap = () =>
  ownerMessage({ listing, recommendation: "Rec.", brokerName: "Ana", paid: resumo });

let executados = 0;
afterAll(() => expect(executados).toBe(11));

describe("Ações de divulgação — regra e saídas ao proprietário (SPEC §8)", () => {
  it("§8.5 validação: fim<início, >366 dias, observação >200 e qual >60 são recusados", () => {
    executados++;
    const ok: PaidDraft = {
      canal: "panfletagem",
      canal_descricao: "",
      inicio: "2026-12-01",
      fim: "2026-12-07",
      visualizacoes: "500",
      contatos: "3",
      investimento: "",
      observacao: "",
    };
    expect(validatePaid(ok).ok).toBe(true);
    const erro = (d: Partial<PaidDraft>) => {
      const r = validatePaid({ ...ok, ...d });
      return r.ok ? "" : r.error;
    };
    expect(erro({ fim: "2026-11-30" })).toMatch(/fim não pode ser antes do início/);
    expect(erro({ inicio: "2025-11-30" })).toMatch(/no máximo 1 ano/);
    expect(erro({ observacao: "x".repeat(201) })).toMatch(/observação pode ter no máximo 200/);
    expect(validatePaid({ ...ok, observacao: "x".repeat(200) }).ok).toBe(true);
    expect(erro({ canal: "outro", canal_descricao: "q".repeat(61) })).toMatch(/no máximo 60/);
    expect(validatePaid({ ...ok, canal: "outro", canal_descricao: "q".repeat(60) }).ok).toBe(true);
    expect(erro({ canal: "tiktok" })).toMatch(/Escolha o tipo/);
  });

  it('§8.8 WhatsApp: uma linha por ação no formato §4, plural certo e nunca "0 panfletos"', () => {
    executados++;
    const msg = zap();
    for (const l of LINHAS) expect(msg).toContain(`• ${l}`);
    expect(msg).toContain("nos portais e nas ações de divulgação:");
    // 1 contato no singular; 0 panfletos some, mas 0 contatos aparece (P3); Placa com 0 contato some.
    const s = summarizePaid(
      [
        e({ canal: "panfletagem", visualizacoes: 0, contatos: 0 }),
        e({ canal: "placa", contatos: 0 }),
        e({ canal: "meta", visualizacoes: 0, contatos: 1 }),
        e({ canal: "rede", visualizacoes: 1, contatos: 1 }),
      ],
      P,
    )!;
    const m = ownerMessage({ listing, recommendation: "Rec.", paid: s });
    expect(m).toContain("• Panfletagem (01/12 a 07/12): 0 contatos");
    expect(m).toContain("• Placa no imóvel (01/12 a 07/12)\n");
    expect(m).toContain("• Meta Ads (01/12 a 07/12): 0 visualizações, 1 contato");
    expect(m).toContain(
      "• Divulgação na rede RE/MAX (01/12 a 07/12): 1 corretor alcançado, 1 contato",
    );
    expect(m).not.toMatch(/\b0 panfletos/);
    expect(m).not.toMatch(/Placa no imóvel \([^)]*\): 0 contatos/);
    // Ano só quando difere do fim do relatório (P2).
    const virada = summarizePaid([e({ inicio: "2025-12-28", fim: "2026-01-03", contatos: 2 })], {
      de: "2025-12-01",
      ate: "2026-01-31",
    })!;
    expect(paidActionLines(virada)).toEqual([
      "Meta Ads (28/12/2025 a 03/01): 0 visualizações, 2 contatos",
    ]);
  });

  it('§8.9 PDF: uma linha por ação e título da seção "ações de divulgação"', async () => {
    executados++;
    const t = (await pdfTexto(resumo)).replace(/\s+/g, " ");
    expect(t).toContain("DESEMPENHO NOS PORTAIS E AÇÕES DE DIVULGAÇÃO");
    expect(t).toContain("AÇÕES DE DIVULGAÇÃO");
    for (const l of LINHAS) expect(t).toContain(l);
    expect(t).toContain("ações de divulgação informadas pelo corretor");
    // Rótulo aceito de 60 caracteres largos, sem espaços: nenhuma letra pode sair da coluna.
    const comprido = "W".repeat(60);
    const muitas = Array.from({ length: 50 }, (_, i) =>
      e({
        id: `acao-${i}`,
        canal: i === 0 ? "outro" : "meta",
        canal_descricao: i === 0 ? comprido : null,
        contatos: 1,
      }),
    );
    const pdf = await buildOwnerFeedbackPdf({
      listing,
      brokerName: "Corretor Teste",
      ownerName: "Proprietário Teste",
      recommendation: "Seguimos acompanhando.",
      hoje: "2026-12-31",
      paid: summarizePaid(muitas, P),
    });
    const extraido = execFileSync("pdftotext", ["-raw", "-", "-"], {
      input: pdf,
      encoding: "utf8",
    });
    expect((extraido.match(/W/g) ?? []).length).toBe(60);
    expect(extraido).toContain("AÇÕES DE DIVULGAÇÃO");
    expect((extraido.match(/Meta Ads \(01\/12 a 07\/12\)/g) ?? []).length).toBe(49);
    expect(
      (await import("pdf-lib")).PDFDocument.load(pdf).then((d) => d.getPageCount()),
    ).resolves.toBeGreaterThan(1);
    // Sem ação: título antigo, sem bloco.
    expect(await pdfTexto(null)).not.toMatch(/AÇÕES DE DIVULGAÇÃO/);
  });

  it('§8.10 PDF não tem mais "Tráfego pago (Meta" (nem rótulo antigo)', async () => {
    executados++;
    const t = await pdfTexto(resumo);
    expect(t).not.toMatch(/Tráfego pago \(Meta/);
    expect(t).not.toMatch(/tráfego pago/i);
  });

  it("§8.11 investimento (sentinela 98765,43) ausente do PDF extraído, do WhatsApp e de aiFacts", async () => {
    executados++;
    const pdf = await pdfTexto(resumo);
    const saidas = [pdf, zap(), aiFacts(listing, undefined, resumo), JSON.stringify(resumo)];
    for (const t of saidas) expect(t).not.toMatch(/98765|98\.765|R\$|investid/i);
  });

  it("§8.12 observação (sentinela) ausente do PDF, do WhatsApp e de aiFacts", async () => {
    executados++;
    const pdf = await pdfTexto(resumo);
    const saidas = [pdf, zap(), aiFacts(listing, undefined, resumo), JSON.stringify(resumo)];
    for (const t of saidas) expect(t).not.toMatch(/NOTA-INTERNA|observa/i);
  });

  it("§8.13 PAID_SELECT_OWNER sem investimento/observação; resumo e ação sem esses campos", () => {
    executados++;
    const cols = PAID_SELECT_OWNER.split(",");
    expect(cols).not.toContain("investimento");
    expect(cols).not.toContain("observacao");
    expect(cols).toEqual(
      expect.arrayContaining(["canal", "canal_descricao", "visualizacoes", "contatos"]),
    );
    // A tela interna (quem lança) lê as duas colunas.
    expect(PAID_SELECT.split(",")).toEqual(expect.arrayContaining(["investimento", "observacao"]));
    expect(Object.keys(resumo).sort()).toEqual(
      ["acoes", "ate", "contacts", "de", "lancamentos", "relatorioAte", "views"].sort(),
    );
    for (const a of resumo.acoes)
      expect(Object.keys(a).sort()).toEqual(
        ["canal", "contatos", "fim", "inicio", "label", "quantidade", "quantidadeRotulo"].sort(),
      );
    // Por construção (tsc): o tipo não tem os campos.
    const a: PaidAcao = resumo.acoes[0];
    // @ts-expect-error PaidAcao não tem investimento
    expect(a.investimento).toBeUndefined();
    // @ts-expect-error PaidTrafficSummary não tem observacao
    expect(resumo.observacao).toBeUndefined();
  });

  it("§8.15 lançamentos antigos meta/google/outro (sem qual) continuam aparecendo com visualizações", () => {
    executados++;
    // Linhas antigas: sem as colunas novas (undefined) ou com null.
    const antigas = [
      e({
        canal: "meta",
        visualizacoes: 500,
        contatos: 10,
        canal_descricao: undefined,
        observacao: undefined,
      }),
      e({ canal: "google", visualizacoes: 200, contatos: 4, canal_descricao: undefined }),
      e({ canal: "outro", visualizacoes: 300, contatos: 1, canal_descricao: null }),
    ];
    const s = summarizePaid(antigas, P)!;
    expect(paidActionLines(s)).toEqual([
      "Meta Ads (01/12 a 07/12): 500 visualizações, 10 contatos",
      "Google Ads (01/12 a 07/12): 200 visualizações, 4 contatos",
      "Outro (01/12 a 07/12): 300 visualizações, 1 contato",
    ]);
    expect(s.views).toBe(1000);
    expect(s.contacts).toBe(15);
  });

  it("§8.16 totais: contatos de todas as ações; visualizações só de anúncio (panfleto não soma)", () => {
    executados++;
    // meta 1200 + google 800 (+ outro COM qual não soma, panfleto/plantão/rede também não).
    expect(resumo.views).toBe(2000);
    expect(resumo.contacts).toBe(3 + 2 + 3 + 4 + 2 + 1 + 2);
    const soPanfleto = summarizePaid(
      [e({ canal: "panfletagem", visualizacoes: 5000, contatos: 2 })],
      P,
    )!;
    expect(soPanfleto.views).toBe(0);
    expect(soPanfleto.contacts).toBe(2);
  });

  it("§8.17 diagnosis com só panfletagem fala em ações de divulgação e soma os contatos", () => {
    executados++;
    const semPortal = { code: "630601001-12", brokerId: null, lines: [], lastCollectedOn: "" };
    const soPanfleto = summarizePaid(
      [e({ canal: "panfletagem", visualizacoes: 500, contatos: 3 })],
      P,
    );
    expect(diagnosis(semPortal, soPanfleto)).toBe(
      "As ações de divulgação estão trazendo contatos. Seguimos acompanhando os interessados.",
    );
    const semContato = summarizePaid(
      [e({ canal: "panfletagem", visualizacoes: 500, contatos: 0 })],
      P,
    );
    expect(diagnosis(semPortal, semContato)).toMatch(/^As ações de divulgação estão em andamento/);
    expect(diagnosis(semPortal, semContato)).not.toMatch(/visualizações|tráfego/i);
    // Com portal fraco (400 vis., 0 contato), os contatos da panfletagem entram na razão.
    const fraco = groupByListing([{ ...snap, views: 400, contacts: 0 }])[0];
    expect(diagnosis(fraco, soPanfleto)).toContain("poucos estão pedindo informações"); // 3/400 < 1%
    const bons = summarizePaid([e({ canal: "panfletagem", visualizacoes: 500, contatos: 8 })], P);
    expect(diagnosis(fraco, bons)).toContain("atraindo visitas e contatos");
  });

  it("§8.18 aiFacts lista uma linha por ação, separada dos portais, sem investimento", () => {
    executados++;
    const f = aiFacts(listing, undefined, resumo);
    expect(f).toContain(
      "Ações de divulgação lançadas pelo corretor (não são portal; cite só as ações listadas):",
    );
    for (const l of LINHAS) expect(f).toContain(`- ${l}`);
    expect(f).not.toMatch(/98765|investid|NOTA-INTERNA/);
    // A linha de uma ação isolada é a mesma das outras saídas.
    expect(paidActionLine(resumo.acoes[0], "2026-12-31")).toBe(LINHAS[0]);
  });
});
