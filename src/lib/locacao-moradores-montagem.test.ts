// Cláusula de moradores sem moradores (t_b6bfb842): comportamento real das funções de montagem.
import { describe, expect, it } from "vitest";
import { modeloPadrao } from "./locacao-modelos";
import {
  camposIniciais,
  montarTextoModelo,
  textoContrato,
  type LocacaoBase,
  type Montagem,
} from "./locacao-montagem";

const base: LocacaoBase = {
  codigo: "TESTE-001",
  endereco: "Rua Inventada, 1 - Cidade Exemplo/XX",
  aluguel: 2400,
  taxaAdm: 10,
  tipo: "residencial",
  garantia: "fiador",
  ficha: {
    imovelId: "IM-EXEMPLO",
    locatarioEndereco: "Rua do Locatário (fictícia), 2",
    proprietario: { nome: "Locadora Exemplo" },
  },
};
const dados: Record<string, string> = {
  loc_nome: "Locatário Fictício",
  loc_cpf: "CPF fictício",
  loc_rg: "RG fictício",
  loc_nacionalidade: "brasileira",
  loc_estado_civil: "solteiro",
  loc_profissao: "analista",
  loc_endereco: "Rua do Locatário (fictícia), 2",
  prop_nome: "Locadora Exemplo",
  prop_cpf: "CPF fictício",
  prop_rg: "RG fictício",
  prop_nacionalidade: "brasileira",
  prop_estado_civil: "solteira",
  prop_profissao: "professora",
  prop_endereco: "Rua da Locadora (fictícia), 3",
  fia_nome: "Fiador Exemplo",
  fia_cpf: "CPF fictício",
  fia_rg: "RG fictício",
  fia_nacionalidade: "brasileira",
  fia_estado_civil: "solteiro",
  fia_profissao: "contador",
  fia_endereco: "Rua do Fiador (fictícia), 4",
  fia_matricula: "MATRÍCULA FICTÍCIA",
  fia_cartorio: "Cartório Exemplo",
  imv_vagas: "não possui",
  imv_inscricao: "INSCRIÇÃO FICTÍCIA",
  imv_energia: "CÓDIGO FICTÍCIO",
  imv_agua: "CÓDIGO FICTÍCIO",
  imv_gas: "cobrado no condomínio",
  inicio: "2027-01-01",
  prazo_meses: "30",
  dia_vencimento: "10",
  moradores: "Moradora Exemplo (fictícia)",
};
function montagem(contrato: Record<string, string>): Montagem {
  return {
    campos: {
      fia_imovel_endereco: "Rua do Bem Fictício, 5",
      prop_sexo: "feminino",
      loc_sexo: "masculino",
      fia_sexo: "masculino",
    },
    contrato,
    administradora: {
      nome: "Imobiliária Exemplo",
      cnpj: "CNPJ fictício",
      creci: "CRECI fictício",
      cidade: "Cidade Exemplo",
      uf: "XX",
    },
  };
}
const semChave = (() => {
  const { moradores: _m, ...resto } = dados;
  void _m;
  return resto;
})();

function textos(contrato: Record<string, string>) {
  const m = montagem(contrato);
  const c = { ...camposIniciais(base, m), data: "2027-01-01" };
  return {
    padrao: textoContrato(base, m, c).join("\n"),
    modelo: montarTextoModelo(base, m, c, modeloPadrao("fiador")).join("\n"),
  };
}

describe("montagem sem moradores", () => {
  it.each([
    ["moradores vazio", { ...dados, moradores: "" }],
    ["chave moradores ausente", semChave],
  ])("sem cláusula de moradores quando %s", (_n, contrato) => {
    const t = textos(contrato);
    for (const texto of [t.padrao, t.modelo]) {
      expect(texto).toContain(base.endereco);
      expect(texto).not.toContain("MORADORES");
      expect(texto).not.toContain("CLÁUSULAS ADICIONAIS: MORADORES");
    }
  });
  it("controle: com moradores preenchidos a cláusula aparece com o nome", () => {
    const t = textos(dados);
    for (const texto of [t.padrao, t.modelo])
      expect(texto).toContain("CLÁUSULAS ADICIONAIS: MORADORES: Moradora Exemplo (fictícia)");
  });
});
