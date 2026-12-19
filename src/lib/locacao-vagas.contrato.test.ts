// t_c88381bb — a vaga grava e SAI no texto do contrato pela montagem real (textoContrato/montarTextoModelo).
import { describe, expect, it } from "vitest";
import { CHAVES_MODELO, modeloPadrao } from "./locacao-modelos";
import {
  camposIniciais,
  montarTextoModelo,
  textoContrato,
  type LocacaoBase,
  type Montagem,
} from "./locacao-montagem";

const org = {
  nome: "Imobiliária Teste",
  cnpj: "CNPJ fictício",
  creci: "CRECI fictício",
  cidade: "Cidade Fictícia",
  uf: "XX",
};
const dados: Record<string, string> = {
  prop_nome: "Locadora Teste",
  prop_cpf: "CPF fictício",
  prop_rg: "RG fictício",
  prop_nacionalidade: "brasileira",
  prop_estado_civil: "solteira",
  prop_profissao: "professora",
  prop_endereco: "Rua Fictícia, 1",
  loc_nome: "Locatário Teste",
  loc_cpf: "CPF fictício",
  loc_rg: "RG fictício",
  loc_nacionalidade: "brasileiro",
  loc_estado_civil: "solteiro",
  loc_profissao: "professor",
  loc_endereco: "Rua Fictícia, 2",
  imv_inscricao: "IM-FICTÍCIO",
  imv_energia: "EN-FICTÍCIO",
  imv_agua: "AG-FICTÍCIO",
  imv_gas: "cobrado no condomínio",
  prazo_meses: "30",
  inicio: "2027-01-01",
  dia_vencimento: "10",
  cau_tipo: "dinheiro",
  cau_valor: "3000.00",
  cau_meses: "1",
  cau_forma: "depósito identificado",
  cau_favorecido: "Imobiliária Teste",
};
function monta(extra: Record<string, string>) {
  const chave = "caucao_dinheiro" as (typeof CHAVES_MODELO)[number];
  const base: LocacaoBase = {
    codigo: "TESTE",
    endereco: "Rua Fictícia, 99",
    aluguel: 3000,
    taxaAdm: 10,
    tipo: "residencial",
    garantia: "caucao",
    ficha: { imovelId: "IM-FICTÍCIO", proprietario: { nome: "Locadora Teste" } },
  };
  const m: Montagem = {
    campos: { prop_sexo: "feminino", loc_sexo: "masculino" },
    contrato: { ...dados, ...extra },
    administradora: org,
    modelos: { [chave]: modeloPadrao(chave) },
  };
  const c = { ...camposIniciais(base, m), data: "2027-01-01" };
  return { base, m, c, chave };
}
const linha = (ps: string[]) => ps.find((p) => p.includes("Vagas:")) ?? "";

describe("vaga no texto do contrato (rota real da montagem)", () => {
  it("coberta, fixa e número saem em textoContrato e montarTextoModelo", () => {
    const { base, m, c, chave } = monta({
      imv_vagas: "uma",
      imv_vaga_cobertura: "coberta",
      imv_vaga_uso: "fixa",
      imv_vaga_numero: "12",
    });
    expect(linha(textoContrato(base, m, c))).toContain("Vagas: uma (Coberta, Fixa, nº 12)");
    expect(linha(montarTextoModelo(base, m, c, m.modelos![chave]))).toContain(
      "Vagas: uma (Coberta, Fixa, nº 12)",
    );
  });
  it("rotativa sem número sai sem o número", () => {
    const { base, m, c } = monta({
      imv_vagas: "uma",
      imv_vaga_cobertura: "descoberta",
      imv_vaga_uso: "rotativa",
    });
    const l = linha(textoContrato(base, m, c));
    expect(l).toContain("Vagas: uma (Descoberta, Rotativa)");
    expect(l).not.toContain("nº");
  });
  it("dado antigo, só texto livre, continua valendo", () => {
    const { base, m, c } = monta({ imv_vagas: "duas vagas na garagem" });
    expect(linha(textoContrato(base, m, c))).toContain("Vagas: duas vagas na garagem");
  });
});
