import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DESCRICAO_TELA_LOCACAO } from "@/lib/locacao-textos";

// F2B-03 (t_ab377ea8): a descrição da tela de Locação não pode negar o envio automático dos
// documentos finais (registrarFinalLocacao → enviarFinalInterno "auto", trava LOCACAO_DOCS_FINAIS_WHATSAPP).
describe("DESCRICAO_TELA_LOCACAO", () => {
  const t = DESCRICAO_TELA_LOCACAO.toLowerCase();

  it("não nega o envio automático", () => {
    expect(t).not.toContain("não manda nada");
    expect(t).not.toContain("por conta própria");
    expect(t).not.toMatch(/só saem quando a equipe envia/);
  });

  it("informa o envio automático dos documentos finais condicionado à trava", () => {
    expect(t).toContain("documentos finais");
    expect(t).toContain("automaticamente");
    expect(t).toMatch(/locatário/);
    expect(t).toMatch(/proprietário/);
    expect(t).toMatch(/quando[^.]*ligado/);
  });

  it("mantém que os links saem pela equipe, pelo botão do WhatsApp", () => {
    expect(t).toContain("links");
    expect(t).toContain("equipe");
    expect(t).toContain("abrir whatsapp");
  });

  it("a tela de Locação usa a constante (sem texto duplicado)", () => {
    const tela = readFileSync(
      resolve(__dirname, "../routes/_authenticated/locacoes.index.tsx"),
      "utf8",
    );
    expect(tela).toContain("description={DESCRICAO_TELA_LOCACAO}");
    expect(tela).not.toContain("não manda nada ao cliente");
  });
});
