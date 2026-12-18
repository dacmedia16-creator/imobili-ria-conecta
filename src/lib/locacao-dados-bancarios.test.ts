import { describe, expect, it } from "vitest";
import { DADOS_VAZIOS, type DadosBancarios } from "@/lib/dados-pagamento";
import {
  ehItemDadosBancarios,
  ITEM_DADOS_BANCARIOS,
  validarDadosLocacao,
} from "@/lib/locacao-dados-bancarios";
import { validarDados } from "@/lib/dados-pagamento";
import { itemLidoPorIa, tipoDoItem } from "@/lib/locacao-ia";

// Total esperado: 12 = 3 (item) + 8 (validação) + 1 (Vendas intacta).
const base: DadosBancarios = {
  ...DADOS_VAZIOS,
  titular: "Titular Fictício",
  documento: "123.456.789-09",
  pix_tipo: "cpf",
  pix_chave: "12345678909",
};

describe("locação · dados bancários do proprietário (validação)", () => {
  it("o nome do item é exatamente o do checklist", () => {
    expect(ITEM_DADOS_BANCARIOS).toBe("Formulário do proprietário (dados bancários p/ repasse)");
    expect(ehItemDadosBancarios(ITEM_DADOS_BANCARIOS)).toBe(true);
  });
  it("outro item (mesmo parecido) não vira formulário", () => {
    expect(ehItemDadosBancarios("Último IPTU / conta de consumo")).toBe(false);
    expect(ehItemDadosBancarios("formulário do proprietário")).toBe(false);
  });
  it("a IA não procura esse item", () => {
    expect(tipoDoItem(ITEM_DADOS_BANCARIOS)).toBe("outro");
    expect(itemLidoPorIa(ITEM_DADOS_BANCARIOS)).toBe(false);
  });
  it("PIX completo com CPF é válido", () => {
    expect(validarDadosLocacao(base)).toBeNull();
  });
  it("banco + agência + conta com CNPJ é válido", () => {
    expect(
      validarDadosLocacao({
        ...DADOS_VAZIOS,
        titular: "Empresa Fictícia",
        documento: "12.345.678/0001-95",
        tipo_conta: "poupanca",
        banco: "341 - Itaú",
        agencia: "1234",
        conta: "56789-0",
      }),
    ).toBeNull();
  });
  it("sem titular: pede o nome", () => {
    expect(validarDadosLocacao({ ...base, titular: "  " })).toBe(
      "Informe o nome do titular da conta.",
    );
  });
  it("sem CPF/CNPJ: obrigatório na Locação", () => {
    expect(validarDadosLocacao({ ...base, documento: "" })).toBe(
      "Informe o CPF ou CNPJ do titular.",
    );
  });
  it("CPF/CNPJ com tamanho errado é recusado", () => {
    expect(validarDadosLocacao({ ...base, documento: "123.456.789-0" })).toBe(
      "CPF/CNPJ do titular inválido.",
    );
  });
  it("sem PIX nem conta completa é recusado", () => {
    expect(
      validarDadosLocacao({ ...base, pix_tipo: "", pix_chave: "", banco: "341", agencia: "1" }),
    ).toBe("Informe a chave PIX ou banco, agência e conta.");
  });
  it("chave PIX sem tipo é recusada", () => {
    expect(validarDadosLocacao({ ...base, pix_tipo: "" })).toBe("Escolha o tipo da chave PIX.");
  });
  it("e-mail PIX inválido é recusado", () => {
    expect(validarDadosLocacao({ ...base, pix_tipo: "email", pix_chave: "sem-arroba" })).toBe(
      "Chave PIX de e-mail inválida.",
    );
  });
  it("Vendas não mudou: lá o CPF/CNPJ continua opcional", () => {
    expect(validarDados({ ...base, documento: "" })).toBeNull();
  });
});
