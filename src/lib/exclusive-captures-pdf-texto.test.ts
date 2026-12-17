import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { textoSeguroParaPdf } from "./exclusive-captures";

// Captação e6e84dab: telefone colado do WhatsApp/Word com hífen "não quebrável" (U+2011) e marca
// invisível (U+202C). A fonte padrão do PDF (WinAnsi) não codifica esses caracteres e a geração
// do PDF para assinatura caía em "erro desconhecido".
const TELEFONE_COLADO = " 15 99113\u20110379\u202C";

describe("textoSeguroParaPdf", () => {
  it("troca hífen especial por hífen comum e tira marcas invisíveis", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(() => font.encodeText(TELEFONE_COLADO)).toThrow(); // o defeito original
    const limpo = textoSeguroParaPdf(TELEFONE_COLADO, font, "Telefone");
    expect(limpo).toBe("15 99113-0379");
    expect(() => font.encodeText(limpo)).not.toThrow();
  });

  it("mantém acentos e texto normal intactos", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(textoSeguroParaPdf("1º Registro de imóveis de Votorantim ", font, "x")).toBe(
      "1º Registro de imóveis de Votorantim ",
    );
  });

  it("caractere sem equivalente: erro em português dizendo o campo e o caractere", async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    expect(() => textoSeguroParaPdf("Casa \u{1F600}", font, "Observações")).toThrow(
      /Observações.*caractere/,
    );
  });
});
