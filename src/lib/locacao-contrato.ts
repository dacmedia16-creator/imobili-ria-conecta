// Locação — dados do contrato preenchidos na etapa Documentação (t_127811ca; pedido de Denis 10/11/2026).
// Regras puras (sem banco). O banco (migration 20261112120000) repete a lista de campos, a validação e a trava
// de envio à Conferência; os testes conferem que as duas listas são iguais.
//
// Campos tirados dos marcadores do contrato-modelo residencial com fiador: qualificação completa do locatário,
// proprietário e cônjuge, fiador e cônjuge (com matrícula e cartório do imóvel dele), moradores, inscrição
// municipal e códigos de energia/água/gás, prazo, início e dia de vencimento.

import { faltasVaga } from "@/lib/locacao-vagas";

export type SecaoContrato =
  | "locatario"
  | "proprietario"
  | "proprietario_conj"
  | "fiador"
  | "fiador_conj"
  | "fiador_imovel"
  | "imovel"
  | "prazo"
  // Só guarda campo que existe nos dados do contrato mas não é pedido na Documentação (ex.: início, informado na montagem).
  | "montagem"
  | "moradores";

export type TipoCampo =
  "texto" | "data" | "numero" | "estado_civil" | "longo" | "isencao" | "vencimento" | "vaga";

export type CampoContrato = {
  k: string;
  label: string;
  secao: SecaoContrato;
  tipo: TipoCampo;
  /** Chave ainda aceita (dado antigo preservado), mas fora de todas as telas e links. */
  oculto?: boolean;
};

const PESSOA: { k: string; label: string; tipo: TipoCampo; oculto?: boolean }[] = [
  { k: "nome", label: "Nome completo", tipo: "texto" },
  { k: "cpf", label: "CPF", tipo: "texto" },
  { k: "rg", label: "RG", tipo: "texto" },
  { k: "nascimento", label: "Data de nascimento", tipo: "data" },
  { k: "nacionalidade", label: "Nacionalidade", tipo: "texto" },
  { k: "estado_civil", label: "Estado civil", tipo: "estado_civil" },
  // t_288ec972: campo retirado das telas e dos links; a chave continua aceita para não perder dado já salvo.
  { k: "regime", label: "Regime de bens (se casado)", tipo: "texto", oculto: true },
  { k: "profissao", label: "Profissão", tipo: "texto" },
  { k: "endereco", label: "Endereço atual", tipo: "texto" },
  { k: "email", label: "E-mail", tipo: "texto" },
  { k: "telefone", label: "Telefone", tipo: "texto" },
];

const CONJUGE: { k: string; label: string; tipo: TipoCampo }[] = [
  { k: "nome", label: "Nome completo", tipo: "texto" },
  { k: "cpf", label: "CPF", tipo: "texto" },
  { k: "rg", label: "RG", tipo: "texto" },
  { k: "nascimento", label: "Data de nascimento", tipo: "data" },
  { k: "nacionalidade", label: "Nacionalidade", tipo: "texto" },
  { k: "profissao", label: "Profissão", tipo: "texto" },
];

const pessoa = (pre: string, secao: SecaoContrato, lista = PESSOA): CampoContrato[] =>
  lista.map((c) => ({
    k: `${pre}_${c.k}`,
    label: c.label,
    secao,
    tipo: c.tipo,
    oculto: (c as { oculto?: boolean }).oculto,
  }));

export const CAMPOS_CONTRATO: CampoContrato[] = [
  ...pessoa("loc", "locatario"),
  ...pessoa("prop", "proprietario"),
  ...pessoa("prop_conj", "proprietario_conj", CONJUGE),
  ...pessoa("fia", "fiador"),
  ...pessoa("fia_conj", "fiador_conj", CONJUGE),
  {
    k: "fia_matricula",
    label: "Matrícula do imóvel do fiador",
    secao: "fiador_imovel",
    tipo: "texto",
  },
  { k: "fia_cartorio", label: "Cartório de registro", secao: "fiador_imovel", tipo: "texto" },
  { k: "imv_inscricao", label: "Inscrição municipal (IPTU)", secao: "imovel", tipo: "texto" },
  { k: "imv_energia", label: "Código de energia (instalação)", secao: "imovel", tipo: "texto" },
  { k: "imv_agua", label: "Código de água", secao: "imovel", tipo: "texto" },
  { k: "imv_gas", label: "Código de gás", secao: "imovel", tipo: "texto" },
  { k: "imv_vagas", label: "Vagas de garagem", secao: "imovel", tipo: "texto" },
  // t_c88381bb: detalhe da vaga (só quando há vaga). Telas próprias (botões); dado antigo só com imv_vagas segue valendo.
  { k: "imv_vaga_cobertura", label: "Vaga coberta ou descoberta", secao: "imovel", tipo: "vaga" },
  { k: "imv_vaga_uso", label: "Vaga fixa ou rotativa", secao: "imovel", tipo: "vaga" },
  { k: "imv_vaga_numero", label: "Número da vaga", secao: "imovel", tipo: "vaga" },
  { k: "prazo_meses", label: "Prazo (meses)", secao: "prazo", tipo: "numero" },
  // t_0ee44044: o início não é mais pedido na Documentação (vai na montagem do contrato); o dado já salvo é mantido.
  { k: "inicio", label: "Início do contrato", secao: "montagem", tipo: "data" },
  // Mesmo dado da montagem (passo 4): "12" gera a cláusula de isenção; vazio = sem cláusula. Ordem = a do banco.
  {
    k: "isencao_multa_meses",
    label: "Isenção da multa rescisória (meses)",
    secao: "prazo",
    tipo: "isencao",
  },
  { k: "dia_vencimento", label: "Dia de vencimento", secao: "prazo", tipo: "vencimento" },
  {
    k: "moradores",
    label: "Moradores (gerado da ficha)",
    secao: "moradores",
    tipo: "longo",
  },
];

export const CHAVES_CONTRATO = CAMPOS_CONTRATO.map((c) => c.k);

/** Valor gravado quando o imóvel não tem o item (pedido de Denis 10/11): é valor preenchido, o contrato escreve
 * "não possui" e a IA não sobrescreve (ela só preenche campo vazio). Gás é opcional; vagas é obrigatório. */
export const NAO_POSSUI = "não possui";
export const CAMPOS_NAO_POSSUI = new Set(["imv_gas", "imv_vagas"]);
export const naoPossui = (v: string | undefined) => (v ?? "").trim().toLowerCase() === NAO_POSSUI;

/** t_778e6bef (pedido de Denis 20/11): imóvel de condomínio com água/gás incluídos na taxa. O campo do código fica
 * preenchido com o motivo (não pede código, conta nem boleto) e a troca de titularidade daquela conta "não se aplica".
 * Mesma regra do banco (public.locacao_contas_condominio): qualquer texto com "condomínio" vale — inclusive o texto
 * livre "cobrado no condomínio" das locações antigas. */
export const INCLUIDO_CONDOMINIO: Record<"imv_agua" | "imv_gas", string> = {
  imv_agua: "incluída no condomínio",
  imv_gas: "incluído no condomínio",
};
export const ROTULO_INCLUIDO_CONDOMINIO: Record<"imv_agua" | "imv_gas", string> = {
  imv_agua: "Água incluída no condomínio",
  imv_gas: "Gás incluído no condomínio",
};
export const incluidoCondominio = (v: string | undefined) => /condom[ií]nio/i.test(v ?? "");
/** Campos que ganham a opção "incluída no condomínio": só imóvel de condomínio (casa de rua e comercial, nenhum). */
export function camposIncluidoCondominio(imovelTipo: string | null | undefined): string[] {
  return imovelTipo === "condominio" ? Object.keys(INCLUIDO_CONDOMINIO) : [];
}
const CHAVES = new Set(CHAVES_CONTRATO);

export const SECOES: { key: SecaoContrato; titulo: string; soFiador?: boolean }[] = [
  { key: "locatario", titulo: "Locatário" },
  { key: "proprietario", titulo: "Proprietário (locador)" },
  { key: "proprietario_conj", titulo: "Cônjuge do proprietário (se casado ou em união estável)" },
  { key: "fiador", titulo: "Fiador", soFiador: true },
  {
    key: "fiador_conj",
    titulo: "Cônjuge do fiador (se casado ou em união estável)",
    soFiador: true,
  },
  { key: "fiador_imovel", titulo: "Imóvel do fiador", soFiador: true },
  { key: "imovel", titulo: "Imóvel locado" },
  { key: "prazo", titulo: "Prazo e vencimento" },
  { key: "moradores", titulo: "Moradores" },
];

export const ESTADOS_CIVIS = [
  "solteiro(a)",
  "casado(a)",
  "união estável",
  "divorciado(a)",
  "separado(a)",
  "viúvo(a)",
];

/** Campos que vêm da pré-análise quando o corretor ainda não digitou nada no contrato. */
export const DA_PRE_ANALISE: Record<string, "nome" | "cpf" | "nascimento" | "email" | "telefone"> =
  {
    loc_nome: "nome",
    loc_cpf: "cpf",
    loc_nascimento: "nascimento",
    loc_email: "email",
    loc_telefone: "telefone",
  };

/** Os campos obrigatórios só valem para locação residencial com fiador (caução e seguro-fiança seguem como estão). */
export function exigeDadosContrato(tipo: string, garantia: string): boolean {
  return tipo === "residencial" && garantia === "fiador";
}

/** Casado ou união estável (pede cônjuge). Mesma regra de public.locacao_casado. */
export function casado(estadoCivil: string | null | undefined): boolean {
  return /(casad|uni[aã]o)/.test((estadoCivil ?? "").toLowerCase());
}

const digitos = (v: string | undefined) => (v ?? "").replace(/\D/g, "");
const vazio = (v: string | undefined) => (v ?? "").trim() === "";

/**
 * Item da lista de documentos que só vale para quem é casado ou vive em união estável ("(se casado)" no nome).
 * Espelho de public.locacao_doc_conjugal (t_2e01a599).
 */
export function docConjugal(item: string): boolean {
  return /\(\s*se\s+casad/i.test(item);
}

export const FALTA_MORADORES = "informe quem vai morar no imóvel";

/** O que falta para enviar à Conferência. Espelho de public.locacao_contrato_faltando (mesma ordem e texto). */
export function faltasContrato(
  tipo: string,
  garantia: string,
  v: Record<string, string | undefined>,
  opts: { fiadorPj?: boolean; naoMora?: boolean } = {},
): string[] {
  // t_8f09d406: nas demais garantias (e no comercial) só prazo e vencimento travam; moradores só se o locatário não mora (t_b6bfb842).
  if (!exigeDadosContrato(tipo, garantia)) {
    const f: string[] = [];
    // t_2e01a599: com fiador PF o estado civil dele é obrigatório em qualquer tipo (decide se pede a certidão).
    if (garantia === "fiador" && !opts.fiadorPj && vazio(v.fia_estado_civil))
      f.push("estado civil do fiador");
    if (vazio(v.prazo_meses)) f.push("prazo (meses)");
    if (vazio(v.dia_vencimento)) f.push("dia de vencimento");
    if (opts.naoMora && vazio(v.moradores)) f.push(FALTA_MORADORES);
    return f;
  }
  const f: string[] = [];
  const quem: [string, string][] = [
    ["loc", "do locatário"],
    ["prop", "do proprietário"],
    ["fia", "do fiador"],
  ];
  const itens: [string, string][] = [
    ["nome", "nome"],
    ["cpf", "CPF"],
    ["rg", "RG"],
    ["nacionalidade", "nacionalidade"],
    ["estado_civil", "estado civil"],
    ["profissao", "profissão"],
    ["endereco", "endereço"],
  ];
  for (const [pre, rot] of quem) {
    for (const [k, nome] of itens) {
      const val = v[`${pre}_${k}`];
      if (k === "cpf" ? digitos(val).length !== 11 : vazio(val)) f.push(`${nome} ${rot}`);
    }
    if (pre !== "loc" && casado(v[`${pre}_estado_civil`])) {
      if (vazio(v[`${pre}_conj_nome`])) f.push(`nome do cônjuge ${rot}`);
      if (digitos(v[`${pre}_conj_cpf`]).length !== 11) f.push(`CPF do cônjuge ${rot}`);
    }
  }
  const soltos: [string, string][] = [
    ["fia_matricula", "matrícula do imóvel do fiador"],
    ["fia_cartorio", "cartório do imóvel do fiador"],
    ["imv_inscricao", "inscrição municipal do imóvel"],
    ["imv_energia", "código de energia"],
    ["imv_agua", "código de água"],
    ["imv_vagas", 'vagas de garagem (ou "não possui")'],
    ["prazo_meses", "prazo (meses)"],
    ["dia_vencimento", "dia de vencimento"],
  ];
  for (const [k, nome] of soltos) if (vazio(v[k])) f.push(nome);
  // t_c88381bb: vaga detalhada (mesma regra de public.locacao_contrato_faltando).
  f.push(...faltasVaga(v));
  // t_b6bfb842: moradores só são obrigatórios quando o locatário não vai morar no imóvel (espelho do banco).
  if (opts.naoMora && vazio(v.moradores)) f.push(FALTA_MORADORES);
  return f;
}

/** Mesma validação de public.locacao_contrato_valor_ok (o banco recusa o que não passar). */
export function valorOk(k: string, t: string): boolean {
  if (t === "") return true;
  if (t.length > (k === "moradores" ? 2000 : 300)) return false;
  if (k === "inicio" || k.endsWith("nascimento")) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
    const d = new Date(`${t}T12:00:00Z`);
    return (
      !Number.isNaN(d.getTime()) &&
      d.toISOString().slice(0, 10) === t &&
      t >= "1900-01-01" &&
      t <= "2100-12-31"
    );
  }
  if (k === "prazo_meses") return /^\d{1,3}$/.test(t) && +t >= 1 && +t <= 240;
  if (k === "dia_vencimento") return /^\d{1,2}$/.test(t) && +t >= 1 && +t <= 28;
  if (k === "isencao_multa_meses") return /^\d{1,3}$/.test(t);
  // t_c88381bb: mesmas regras de public.locacao_contrato_valor_ok para a vaga.
  if (k === "imv_vaga_cobertura") return t === "coberta" || t === "descoberta";
  if (k === "imv_vaga_uso") return t === "fixa" || t === "rotativa";
  if (k === "imv_vaga_numero") return t.length <= 20;
  return true;
}

export type OrigemCampo =
  { o: "ia"; item: string } | { o: "manual" } | { o: "pre" } | { o: "vazio" };

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Valores (já com a pré-análise por baixo) e origem de cada campo, lidos de forma fechada. */
export function lerContrato(
  valoresRaw: unknown,
  origemRaw: unknown,
): { valores: Record<string, string>; origem: Record<string, OrigemCampo> } {
  const valores: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(valoresRaw)))
    if (CHAVES.has(k) && typeof v === "string" && v.trim()) valores[k] = v;
  const o = obj(origemRaw);
  const origem: Record<string, OrigemCampo> = {};
  for (const k of CHAVES_CONTRATO) {
    const x = obj(o[k]);
    if (!valores[k]) origem[k] = { o: "vazio" };
    else if (x.o === "ia") origem[k] = { o: "ia", item: typeof x.item === "string" ? x.item : "" };
    else if (x.o === "manual") origem[k] = { o: "manual" };
    else if (k in DA_PRE_ANALISE) origem[k] = { o: "pre" };
    else origem[k] = { o: "manual" };
  }
  return { valores, origem };
}

/** Só as chaves que o corretor mudou de fato (o resto continua com a origem que tinha). */
export function alteracoes(
  atuais: Record<string, string>,
  editados: Record<string, string>,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(editados)) {
    if (!CHAVES.has(k)) continue;
    const novo = v.trim();
    if (novo !== (atuais[k] ?? "").trim()) out[k] = novo === "" ? null : novo;
  }
  return out;
}
