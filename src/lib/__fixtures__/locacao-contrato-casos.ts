// Casos FICTÍCIOS de contrato de locação para os testes do texto editável e do PDF (t_adc476cc).
// Nenhum dado real: pessoas, documentos, endereços e números inventados.
import { CHAVES_TODAS, chaveBaseModelo, modeloPadrao, type ChaveModelo } from "../locacao-modelos";
import {
  camposIniciais,
  dadosContrato,
  textoContrato,
  type LocacaoBase,
  type Montagem,
} from "../locacao-montagem";

export const DADOS_FICTICIOS: Record<string, string> = {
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
  loc_nacionalidade: "brasileira",
  loc_estado_civil: "solteiro",
  loc_profissao: "professor",
  loc_endereco: "Rua Fictícia, 2",
  fia_nome: "Fiador Teste",
  fia_cpf: "CPF fictício",
  fia_rg: "RG fictício",
  fia_nacionalidade: "brasileira",
  fia_estado_civil: "solteiro",
  fia_profissao: "professor",
  fia_endereco: "Rua Fictícia, 3",
  fia_matricula: "MATRÍCULA-FICTÍCIA",
  fia_cartorio: "Cartório Fictício",
  imv_vagas: "uma",
  imv_inscricao: "IM-FICTÍCIO",
  imv_energia: "EN-FICTÍCIO",
  imv_agua: "AG-FICTÍCIO",
  imv_gas: "cobrado no condomínio",
  prazo_meses: "30",
  inicio: "2027-01-01",
  dia_vencimento: "10",
  moradores: "Morador Fictício",
  cau_valor: "3000.00",
  cau_meses: "1",
  cau_forma: "depósito identificado",
  cau_favorecido: "Imobiliária Teste",
  cauc_nome: "Caucionante Teste",
  cauc_cpf: "CPF fictício",
  cauc_rg: "RG fictício",
  cauc_nacionalidade: "brasileira",
  cauc_estado_civil: "solteira",
  cauc_profissao: "professora",
  cauc_endereco: "Rua Fictícia, 4",
  cauc_imovel_descricao: "Imóvel fictício na Rua Fictícia, 5",
  cauc_imovel_matricula: "MATRÍCULA-FICTÍCIA-2",
  cauc_imovel_cartorio: "Cartório Fictício",
  loft_numero: "REF-FICTÍCIA",
};

export const ORG_FICTICIA = {
  nome: "Imobiliária Teste",
  cnpj: "CNPJ fictício",
  creci: "CRECI fictício",
  cidade: "Cidade Fictícia",
  uf: "XX",
};

const garantiaDe = (chave: string) => {
  const b = chave.replace(/_intermediacao$/, "");
  if (b === "loft") return "loft";
  if (b.startsWith("seguro_")) return "seguro_fianca";
  if (b === "fiador") return "fiador";
  return "caucao";
};

/** Locação fictícia pronta para gerar o contrato do modelo padrão `chave`. */
export function casoContrato(
  chave: ChaveModelo,
  tipo: "residencial" | "comercial" = "residencial",
) {
  const b = chaveBaseModelo(chave);
  const semAdministracao = chave.endsWith("_intermediacao");
  const base: LocacaoBase = {
    codigo: `TESTE-${chave}`,
    endereco: "Rua Fictícia, 99",
    aluguel: 3000,
    taxaAdm: semAdministracao ? 0 : 10,
    semAdministracao,
    tipo,
    garantia: garantiaDe(chave),
    ficha: { imovelId: "IM-FICTÍCIO", proprietario: { nome: DADOS_FICTICIOS.prop_nome } },
  };
  const m: Montagem = {
    campos: {
      prop_sexo: "feminino",
      loc_sexo: "masculino",
      fia_sexo: "masculino",
      fia_imovel_endereco: "Rua Fictícia, 3",
      clausulas_adicionais: "Cláusula combinada fictícia.",
    },
    contrato: {
      ...DADOS_FICTICIOS,
      cau_tipo: b === "caucao_imovel" ? "imovel" : "dinheiro",
      seg_seguradora: b.startsWith("seguro_") ? b.slice(7) : "",
    },
    administradora: ORG_FICTICIA,
    modelos: { [chave]: modeloPadrao(chave) },
  };
  const c = { ...camposIniciais(base, m), data: "2027-01-01" };
  const paragrafos = textoContrato(base, m, c);
  const dados: Record<string, string> = { ...dadosContrato(m, c), ...c };
  return { base, m, c, paragrafos, dados };
}

/** Todos os modelos padrão (com e sem administração), residencial, + dois comerciais adaptados. */
export function todosOsCasos() {
  return [
    ...CHAVES_TODAS.map((k) => ({ nome: k, ...casoContrato(k) })),
    { nome: "caucao_imovel-comercial", ...casoContrato("caucao_imovel", "comercial") },
    { nome: "seguro_porto-comercial", ...casoContrato("seguro_porto", "comercial") },
  ];
}
