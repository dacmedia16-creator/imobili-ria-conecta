// Modelo do jurídico para "Copiar qualificação completa" (pedido de Denis 01/12). Todos os dados são fictícios.
import { describe, expect, it } from "vitest";
import { qualificacaoCompleta } from "./sale-qualification";
import type { PartyRow } from "./database.types";

const parte = (papel: string, fields: Partial<PartyRow>): PartyRow => ({
  id: papel,
  sale_id: "sale",
  organization_id: "org",
  created_at: "",
  papel,
  nome: null,
  tipo_pessoa: "fisica",
  cpf_cnpj: null,
  cnpj: null,
  razao_social: null,
  rg: null,
  profissao: null,
  email: null,
  telefone: null,
  endereco: null,
  regime_casamento: null,
  nacionalidade: null,
  estado_civil: null,
  conjuge_nome: null,
  conjuge_nacionalidade: null,
  conjuge_profissao: null,
  conjuge_rg: null,
  conjuge_cpf: null,
  conjuge_endereco: null,
  cliente_id: null,
  ...fields,
});

const END =
  "Rua das Acácias, 100 – Bloco 2 – Apto 31 – Condomínio Jardim Teste – Vila Exemplo - Cidade Modelo – SP, CEP 00000-000";

const joao = parte("vendedor_1", {
  nome: "João Exemplo da Silva",
  nacionalidade: "brasileiro",
  estado_civil: "casado",
  regime_casamento: "comunhão universal",
  profissao: "engenheiro",
  rg: "00.000.000-1 SSP/SP",
  cpf_cnpj: "000.000.000-01",
  email: "joao@exemplo.test",
  endereco: END,
});
const ana = parte("vendedor_2", {
  nome: "Ana Exemplo da Silva",
  nacionalidade: "brasileira",
  estado_civil: "casada",
  regime_casamento: "comunhão universal",
  profissao: "professora",
  rg: "00.000.000-2 SSP/SP",
  cpf_cnpj: "000.000.000-02",
  email: "ana@exemplo.test",
  endereco: END + ".",
});
const pedro = parte("comprador_1", {
  nome: "Pedro Fictício",
  nacionalidade: "brasileiro",
  estado_civil: "solteiro",
  profissao: "analista",
  rg: "00.000.000-3 SSP/SP",
  cpf_cnpj: "000.000.000-03",
  email: "pedro@exemplo.test",
  endereco: "Avenida Teste, 50 – Centro - Cidade Modelo – SP, CEP 11111-111",
});

describe("qualificação no modelo do jurídico", () => {
  it("casal no mesmo lado vira um parágrafo ligado por 'casado em regime de … com …'", () => {
    const text = qualificacaoCompleta({ vendedor_1: joao, vendedor_2: ana });
    expect(text).toBe(
      "VENDEDORES:\n" +
        "JOÃO EXEMPLO DA SILVA, brasileiro, engenheiro, portador do RG. n.º 00.000.000-1 SSP/SP e do CPF/MF n.º 000.000.000-01, " +
        "endereço eletrônico: joao@exemplo.test, casado em regime de comunhão universal de bens, com " +
        "ANA EXEMPLO DA SILVA, brasileira, professora, portadora do RG. n.º 00.000.000-2 SSP/SP e do CPF/MF n.º 000.000.000-02, " +
        `endereço eletrônico: ana@exemplo.test, ambos residentes e domiciliados na ${END},`,
    );
  });

  it("solteiro fica em parágrafo próprio, com estado civil e 'residente e domiciliado na'", () => {
    expect(qualificacaoCompleta({ comprador_1: pedro })).toBe(
      "COMPRADORES:\n" +
        "PEDRO FICTÍCIO, brasileiro, analista, portador do RG. n.º 00.000.000-3 SSP/SP e do CPF/MF n.º 000.000.000-03, " +
        "endereço eletrônico: pedro@exemplo.test, solteiro, residente e domiciliado na Avenida Teste, 50 – Centro - Cidade Modelo – SP, CEP 11111-111,",
    );
  });

  it("sem e-mail omite 'endereço eletrônico'", () => {
    const text = qualificacaoCompleta({ comprador_1: { ...pedro, email: null } });
    expect(text).not.toContain("endereço eletrônico");
    expect(text).toContain("CPF/MF n.º 000.000.000-03, solteiro,");
  });

  it("RG sem órgão expedidor sai só com o número, sem SSP inventado", () => {
    const text = qualificacaoCompleta({ comprador_1: { ...pedro, rg: "00.000.000-3" } });
    expect(text).toContain("portador do RG. n.º 00.000.000-3 e do CPF/MF");
    expect(text).not.toContain("SSP");
  });

  it("vendedor casal + comprador sozinho, com títulos e sem gênero conhecido usa '(a)'", () => {
    const text = qualificacaoCompleta({
      comprador_1: parte("comprador_1", {
        nome: "Alex Teste",
        estado_civil: "divorciado(a)",
        cpf_cnpj: "000.000.000-04",
        endereco: "Rua X, 1",
      }),
      vendedor_2: ana,
      vendedor_1: joao,
    });
    const [vend, comp] = text.split("\n\nCOMPRADORES:\n");
    expect(vend.startsWith("VENDEDORES:\nJOÃO")).toBe(true);
    expect(vend.split("\n")).toHaveLength(2);
    expect(comp).toBe(
      "ALEX TESTE, portador(a) do CPF/MF n.º 000.000.000-04, divorciado(a), residente e domiciliado(a) na Rua X, 1,",
    );
  });

  it("casados em endereços diferentes ficam em parágrafos separados", () => {
    const text = qualificacaoCompleta({
      vendedor_1: joao,
      vendedor_2: { ...ana, endereco: "Rua Outra, 9" },
    });
    expect(text).not.toContain("ambos");
    expect(text).toContain(
      "casado em regime de comunhão universal de bens, residente e domiciliado na",
    );
    expect(text).toContain(
      "casada em regime de comunhão universal de bens, residente e domiciliada na Rua Outra, 9,",
    );
  });

  it("'união estável' não define gênero: usa a nacionalidade e, sem ela, '(a)'", () => {
    const comNac = qualificacaoCompleta({
      vendedor_1: parte("vendedor_1", {
        nome: "Maria Teste",
        nacionalidade: "brasileira",
        estado_civil: "união estável",
        rg: "00.000.000-9",
        endereco: "Rua Teste, 1",
      }),
    });
    expect(comNac).toContain("MARIA TESTE, brasileira, portadora do RG.");
    expect(comNac).toContain("residente e domiciliada na Rua Teste, 1");
    const semNac = qualificacaoCompleta({
      vendedor_1: parte("vendedor_1", {
        nome: "Alex Teste",
        estado_civil: "união estável",
        rg: "00.000.000-8",
        endereco: "Rua Teste, 2",
      }),
    });
    expect(semNac).toContain("ALEX TESTE, portador(a) do RG.");
    expect(semNac).toContain("residente e domiciliado(a) na Rua Teste, 2");
  });

  it("cônjuge antigo (colunas conjuge_*) entra no mesmo parágrafo do titular", () => {
    const text = qualificacaoCompleta({
      vendedor_1: {
        ...joao,
        conjuge_nome: "Bia Teste",
        conjuge_nacionalidade: "brasileira",
        conjuge_cpf: "000.000.000-05",
      },
    });
    expect(text).toContain(
      "com BIA TESTE, brasileira, portadora do CPF/MF n.º 000.000.000-05, ambos residentes e domiciliados na",
    );
  });
});
