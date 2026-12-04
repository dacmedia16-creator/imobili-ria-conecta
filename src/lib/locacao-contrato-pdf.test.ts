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
});
