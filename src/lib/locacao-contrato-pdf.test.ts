// t_adc476cc — regressão do PDF do contrato (spec §8.1, item 22). Escrito ANTES de mexer em gerarPdfContrato:
// o arquivo __fixtures__/locacao-contrato-pdf-referencia.json guarda a "impressão digital" do layout do gerador de
// antes (cada texto/linha desenhado: página, posição, tamanho e fonte + nº de páginas) para o texto de cada modelo.
// Depois da mudança, o texto NÃO editado tem de sair exatamente igual.
// Regerar a referência (só com o gerador antigo!): PDF_REFERENCIA_GRAVAR=1 npx vitest run src/lib/locacao-contrato-pdf
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PDFPage } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gerarPdfContrato } from "./locacao-contrato-pdf";
import { todosOsCasos } from "./__fixtures__/locacao-contrato-casos";
import { docParaEditor, docParaPdf, editorParaDoc, paragrafosParaDoc } from "./locacao-texto";

const REF = "src/lib/__fixtures__/locacao-contrato-pdf-referencia.json";
const fonte = readFileSync("src/assets/fonts/DejaVuSans.ttf");
const negrito = readFileSync("src/assets/fonts/DejaVuSans-Bold.ttf");
const logo = readFileSync("public/remax-logo-transparent.png");

type Opcoes = Parameters<typeof gerarPdfContrato>[2];
type Entrada = Parameters<typeof gerarPdfContrato>[0];

/** Grava cada desenho (texto e traço) feito pelo gerador, com a página, e devolve o resumo. */
export async function rastrear(paragrafos: Entrada, opcoes: Opcoes) {
  const desenhos: string[] = [];
  const paginas = new Map<unknown, number>();
  const pg = (p: unknown) => {
    if (!paginas.has(p)) paginas.set(p, paginas.size + 1);
    return paginas.get(p);
  };
  const r = (n: number | undefined) => (n ?? 0).toFixed(3);
  const txt = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (
    this: PDFPage,
    t,
    o,
  ) {
    desenhos.push(`T|${pg(this)}|${r(o?.x)}|${r(o?.y)}|${o?.size}|${o?.font?.name}|${t}`);
  });
  const lin = vi.spyOn(PDFPage.prototype, "drawLine").mockImplementation(function (
    this: PDFPage,
    o,
  ) {
    desenhos.push(`L|${pg(this)}|${r(o.start.x)}|${r(o.start.y)}|${r(o.end.x)}|${r(o.end.y)}`);
  });
  try {
    await gerarPdfContrato(paragrafos, fonte, opcoes);
  } finally {
    txt.mockRestore();
    lin.mockRestore();
  }
  return {
    paginas: paginas.size,
    desenhos: desenhos.length,
    hash: createHash("sha256").update(desenhos.join("\n")).digest("hex"),
    lista: desenhos,
  };
}

const variantes: [string, Opcoes][] = [
  ["completo", { negrito, logo }],
  ["sem-negrito-sem-logo", {}],
];

afterEach(() => vi.restoreAllMocks());

describe("PDF do contrato: texto não editado sai igual ao gerador de antes (item 22)", () => {
  it("mesmas páginas, linhas, posições e fontes para o texto de cada modelo", async () => {
    const atual: Record<string, { paginas: number; desenhos: number; hash: string }> = {};
    for (const caso of todosOsCasos())
      for (const [nome, opcoes] of variantes) {
        const { lista: _l, ...resumo } = await rastrear(caso.paragrafos, opcoes);
        atual[`${caso.nome}|${nome}`] = resumo;
      }
    if (process.env.PDF_REFERENCIA_GRAVAR === "1")
      writeFileSync(REF, `${JSON.stringify(atual, null, 1)}\n`);
    expect(existsSync(REF), "referência gravada com o gerador de antes").toBe(true);
    const ref = JSON.parse(readFileSync(REF, "utf8"));
    expect(Object.keys(ref).length).toBe(Object.keys(atual).length);
    for (const k of Object.keys(ref)) expect(atual[k], k).toEqual(ref[k]);
  }, 240000);

  it("texto que passa pelo editor sem edição (documento → PDF) sai igual ao texto gerado", async () => {
    for (const caso of todosOsCasos().filter((c) =>
      /^(fiador|seguro_porto|loft_intermediacao)$/.test(c.nome),
    )) {
      const doc = paragrafosParaDoc(
        caso.paragrafos,
        caso.m.modelos?.[Object.keys(caso.m.modelos)[0]] as never,
      );
      const volta = editorParaDoc(docParaEditor(doc));
      const a = await rastrear(caso.paragrafos, { negrito, logo });
      const b = await rastrear(docParaPdf(volta), { negrito, logo });
      expect(b.hash, caso.nome).toBe(a.hash);
      expect(b.paginas, caso.nome).toBe(a.paginas);
    }
  }, 120000);
});

describe("PDF do contrato: negrito em linha e formatação do editor (itens 23 e 24)", () => {
  const cab = ["CONTRATO DE LOCAÇÃO - RESIDENCIAL", "Contrato de Garantia: FIADOR", "Nº TESTE-1"];
  const textos = (l: string[]) => l.filter((x) => x.startsWith("T|"));
  const daFonte = (l: string[], fonteNome: string, trecho: string) =>
    textos(l).some((x) => x.split("|")[5] === fonteNome && x.endsWith(`|${trecho}`));

  it("trecho em negrito sai com a fonte negrito; o resto com a regular", async () => {
    const { lista } = await rastrear(
      [
        ...cab,
        { trechos: [{ t: "O aluguel é " }, { t: "IMPORTANTE", n: true }, { t: " para todos." }] },
      ],
      { negrito },
    );
    const fontes = new Set(textos(lista).map((x) => x.split("|")[5]));
    expect(fontes.size).toBe(2);
    const [reg, neg] = [...fontes].sort((a, b) => a.length - b.length);
    expect(neg).toMatch(/Bold/);
    expect(daFonte(lista, neg, "IMPORTANTE")).toBe(true);
    expect(daFonte(lista, reg, "aluguel")).toBe(true);
    expect(daFonte(lista, neg, "aluguel")).toBe(false);
  });

  it("sem negrito e sem alinhamento escolhido = exatamente igual ao texto simples de hoje", async () => {
    const p = "Cláusula 3º - O LOCATÁRIO pagará as contas de consumo em dia, conforme combinado.";
    const a = await rastrear([...cab, p], { negrito });
    const b = await rastrear(
      [
        ...cab,
        {
          trechos: [
            { t: "Cláusula 3º - O LOCATÁRIO " },
            { t: "pagará as contas de consumo em dia, conforme combinado." },
          ],
        },
      ],
      { negrito },
    );
    expect(b.hash).toBe(a.hash);
  });

  it("rótulo (Cláusula Nº -) continua em negrito e sublinhado num parágrafo com negrito do editor", async () => {
    const { lista } = await rastrear(
      [
        ...cab,
        {
          trechos: [
            { t: "Cláusula 4º - Texto com " },
            { t: "destaque", n: true },
            { t: " no meio." },
          ],
        },
      ],
      { negrito },
    );
    const neg = textos(lista)
      .find((x) => x.endsWith("|destaque"))!
      .split("|")[5];
    expect(daFonte(lista, neg, "Cláusula")).toBe(true);
    expect(daFonte(lista, neg, "4º")).toBe(true);
    expect(lista.some((x) => x.startsWith("L|"))).toBe(true);
  });

  it("título escolhido no editor sai em negrito sublinhado; CAIXA ALTA continua título pela regra de sempre", async () => {
    const { lista } = await rastrear(
      [...cab, { trechos: [{ t: "Disposições finais" }], titulo: true }, "DAS GARANTIAS"],
      { negrito },
    );
    const neg = textos(lista)
      .find((x) => x.endsWith("|DAS GARANTIAS"))!
      .split("|")[5];
    expect(daFonte(lista, neg, "Disposições finais")).toBe(true);
    expect(lista.filter((x) => x.startsWith("L|")).length).toBe(2);
  });

  it("centralizado fica no meio da página; esquerda sem justificar", async () => {
    const { lista } = await rastrear(
      [
        ...cab,
        { trechos: [{ t: "Centro", n: true }], al: "centro" },
        { trechos: [{ t: "Esquerda" }], al: "esquerda" },
      ],
      { negrito },
    );
    const x = (t: string) =>
      Number(
        textos(lista)
          .find((l) => l.endsWith(`|${t}`))!
          .split("|")[2],
      );
    expect(x("Centro")).toBeGreaterThan(250);
    expect(x("Esquerda")).toBeCloseTo(22.4, 1);
  });

  it("sem fonte negrito e sem logo: não quebra (negrito cai na fonte regular, como hoje)", async () => {
    const r = await rastrear(
      [...cab, { trechos: [{ t: "Texto " }, { t: "forte", n: true }] }, "LOCADOR:"],
      {},
    );
    expect(r.paginas).toBe(1);
    expect(new Set(textos(r.lista).map((x) => x.split("|")[5])).size).toBe(1);
  });

  it("quebra de linha dentro do parágrafo e palavra metade negrito ficam juntas", async () => {
    const { lista } = await rastrear(
      [...cab, { trechos: [{ t: "linha um\nmeia" }, { t: "palavra", n: true }] }],
      { negrito },
    );
    const y = (t: string) =>
      Number(
        textos(lista)
          .find((l) => l.endsWith(`|${t}`))!
          .split("|")[3],
      );
    // A 1ª linha não tem formatação: segue o caminho de sempre (linha inteira de uma vez).
    expect(y("linha um")).toBeGreaterThan(y("meia"));
    expect(y("meia")).toBe(y("palavra"));
    const xm = Number(
      textos(lista)
        .find((l) => l.endsWith("|meia"))!
        .split("|")[2],
    );
    expect(
      Number(
        textos(lista)
          .find((l) => l.endsWith("|palavra"))!
          .split("|")[2],
      ),
    ).toBeGreaterThan(xm);
  });
});
