import { fichaCaptacaoVazia, type FichaCaptacao } from "@/lib/ficha-imovel";

/** PDF usado na geração: os 2 modelos antigos da Única Escolha ou o contrato-base RE/MAX. */
export type Template = "campolim" | "barao-de-tatui" | "remax-padrao";
export type LegacyTemplate = Exclude<Template, "remax-padrao">;
/** Unidade cadastrada pela imobiliária (exclusive_units). */
export type ExclusiveUnit = {
  id: string;
  nome: string;
  creci: string;
  razao_social: string;
  endereco: string;
  cidade: string;
  estado: string;
  cnpj: string;
  nome_comercial: string;
  legacy_template: LegacyTemplate | null;
  contrato_antigo: boolean;
  ativo: boolean;
};
export type UnitField = Exclude<
  keyof ExclusiveUnit,
  "id" | "legacy_template" | "contrato_antigo" | "ativo"
>;
export const UNIT_FIELDS: { key: UnitField; label: string; placeholder: string }[] = [
  { key: "nome", label: "Nome da unidade", placeholder: "Ex.: Única Escolha I" },
  { key: "creci", label: "CRECI da unidade", placeholder: "Ex.: 38086-J" },
  {
    key: "razao_social",
    label: "Razão social",
    placeholder: "Ex.: XYZ NEGÓCIOS IMOBILIÁRIOS LTDA",
  },
  { key: "cnpj", label: "CNPJ", placeholder: "00.000.000/0000-00" },
  { key: "endereco", label: "Endereço da sede", placeholder: "Rua, número - complemento - bairro" },
  { key: "cidade", label: "Cidade", placeholder: "Ex.: Sorocaba" },
  { key: "estado", label: "Estado", placeholder: "Ex.: São Paulo" },
  {
    key: "nome_comercial",
    label: "Nome comercial (assinatura e cláusula)",
    placeholder: "Ex.: RE/MAX ÚNICA ESCOLHA",
  },
];
/** Valor em reais no padrão do contrato: "R$ 1.200.000,00". */
export function formatReais(n: number): string {
  return n.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
  });
}
/** Converte texto salvo ("1200000", "730.000", "R$ 870.000,00") para "R$ ..."; vazio se ilegível. */
export function normalizeReais(raw: string | null | undefined): string {
  const s = (raw ?? "").replace(/[^\d.,]/g, "");
  if (!s) return "";
  const n = s.includes(",")
    ? Number(s.replace(/\./g, "").replace(",", "."))
    : Number(s.replace(/\./g, ""));
  return Number.isFinite(n) && n > 0 ? formatReais(n) : (raw ?? "");
}
/** Máscara enquanto digita: os números entram como centavos (igual às Vendas). */
export function typeReais(typed: string): string {
  const digits = typed.replace(/\D/g, "").replace(/^0+/, "");
  return digits ? formatReais(Number(digits) / 100) : "";
}
/** Regras do banco (exclusive_units) em linguagem simples, campo por campo. */
const UNIT_LIMITS: Record<Exclude<UnitField, "cnpj">, [number, number]> = {
  nome: [2, 80],
  creci: [3, 30],
  razao_social: [2, 120],
  endereco: [3, 160],
  cidade: [2, 80],
  estado: [2, 40],
  nome_comercial: [2, 80],
};
function unitCnpjProblem(value: string): string | null {
  const d = value.replace(/\D/g, "");
  if (/[^0-9./\-\s]/.test(value))
    return "CNPJ: use só números (pontos, barra e traço são opcionais).";
  if (d.length !== 14)
    return `CNPJ: tem ${d.length} ${d.length === 1 ? "número" : "números"}, mas precisa ter 14 (ex.: 13.662.631/0001-18).`;
  if (/^(\d)\1{13}$/.test(d)) return "CNPJ: números repetidos não são um CNPJ válido.";
  const calc = (len: number) => {
    let sum = 0;
    let w = len - 7;
    for (let i = 0; i < len; i++) {
      sum += Number(d[i]) * w--;
      if (w < 2) w = 9;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  if (calc(12) !== Number(d[12]) || calc(13) !== Number(d[13]))
    return "CNPJ: os 2 últimos números (dígitos verificadores) não conferem. Confira se foi digitado certo.";
  return null;
}
/** Lista os problemas do cadastro da unidade; vazio = pode salvar. */
export function unitProblems(draft: Record<UnitField, string>): string[] {
  const out: string[] = [];
  for (const f of UNIT_FIELDS) {
    const v = (draft[f.key] ?? "").trim();
    if (!v) {
      out.push(`${f.label}: campo obrigatório.`);
      continue;
    }
    if (f.key === "cnpj") {
      const p = unitCnpjProblem(v);
      if (p) out.push(p);
      continue;
    }
    const [min, max] = UNIT_LIMITS[f.key];
    if (v.length < min) out.push(`${f.label}: muito curto (mínimo ${min} caracteres).`);
    if (v.length > max)
      out.push(`${f.label}: muito longo (máximo ${max} caracteres, hoje tem ${v.length}).`);
  }
  return out;
}
/** Traduz erro do banco ao salvar unidade (caso escape da validação da tela). */
export function unitSaveErrorMessage(raw: string): string {
  const m = raw.match(/exclusive_units_(\w+?)_check/);
  if (m) {
    const f = UNIT_FIELDS.find((x) => x.key === m[1]);
    if (f?.key === "cnpj")
      return "CNPJ inválido: precisa ter 14 números (ex.: 13.662.631/0001-18).";
    if (f) return `${f.label}: valor fora do formato permitido. Confira o campo.`;
  }
  if (/duplicate key|unique/i.test(raw) && /nome/i.test(raw))
    return "Já existe uma unidade com esse nome nesta imobiliária. Use outro nome.";
  if (/duplicate key|unique/i.test(raw)) return "Já existe uma unidade com esses dados.";
  if (/permission|row-level security|42501/i.test(raw))
    return "Você não tem permissão para cadastrar unidades nesta imobiliária.";
  return raw;
}
export type CaptureStatus = "rascunho" | "devolvida" | "enviada" | "em_assinatura" | "aprovada";
export type DocumentKind =
  | "rg"
  | "cpf"
  | "cnh"
  | "residencia"
  | "iptu"
  | "matricula"
  | "gerado"
  | "assinado"
  /** Outros documentos (t_33900b4d): vários arquivos, vaga owner_index -1..-10, com descrição. */
  | "outros";
export type OwnerField =
  | "nome_completo"
  | "rg"
  | "cpf"
  | "endereco_completo"
  | "nacionalidade"
  | "estado_civil"
  | "email"
  | "telefone_1"
  | "telefone_2";
export type PropertyField =
  | "tipo_imovel"
  | "endereco"
  | "complemento"
  | "bairro"
  | "municipio"
  | "estado"
  | "classificacao_fiscal_iptu"
  | "numero_matricula"
  | "cartorio_registro"
  | "valor_imovel"
  | "observacoes";
export type TermsField =
  | "prazo_dias_numero"
  | "prazo_dias_extenso"
  | "prazo_dias_uteis_numero"
  | "prazo_dias_uteis_extenso"
  | "comissao_percentual_numero"
  | "comissao_percentual_extenso"
  | "foro_comarca"
  | "foro_estado";
export type WitnessField = "nome" | "rg" | "cpf";
export type Owner = Record<OwnerField, string>;
export type Property = Record<PropertyField, string>;
export type Terms = Record<TermsField, string>;
/** E-mail é opcional (não trava o envio ao gestor) e não vai ao PDF: só preenche o envio à Clicksign. */
export type Witness = Record<WitnessField, string> & { email?: string };
export type CaptureForm = {
  proprietario_1: Owner;
  proprietario_2?: Owner;
  /** 3º proprietário em diante (t_58effd65). Posição k = documentos com owner_index k + 3.
   * Só existe junto com proprietario_2; captações antigas não têm a chave e não mudam. */
  proprietarios_extras?: Owner[];
  imovel: Property;
  condicoes: Terms;
  testemunha_1: Witness;
  testemunha_2: Witness;
  /** Plano de Marketing (campo técnico "dossie"): ids das ações do plano de marketing escolhidas (ausente = ainda não definido). */
  dossie?: string[];
  /** Semanas escolhidas por ação do Plano ({ id: [1, 2] }); ausente = plano antigo (prazo por peso). */
  plano_semanas?: Record<string, number[]>;
  /** Cadastro manual: data de assinatura escrita no contrato (AAAA-MM-DD). Na aprovação vira signed_on. */
  data_assinatura?: string;
  /** Ficha do imóvel (mesmos campos do Estudo de Mercado); o tipo fica em imovel.tipo_imovel.
   * "Virou venda" leva tudo para a venda como sugestão (exclusive_virar_venda). */
  ficha?: FichaCaptacao;
};
export type Capture = {
  id: string;
  captor_id: string;
  /** Quem captou, gravado na 1ª transferência entre corretores (t_997545e5); null = nunca transferida. */
  captador_original_id?: string | null;
  template: Template;
  /** Unidade escolhida na criação; nulo nas captações anteriores ao cadastro de unidades. */
  unit_id?: string | null;
  status: CaptureStatus;
  form_data: CaptureForm;
  broker_name: string;
  broker_cpf: string;
  broker_creci: string;
  created_on_sp: string;
  created_at: string;
  updated_at?: string | null;
  archived_at?: string | null;
  /** Finalizada com motivo (t_bea96dd2): também fica com archived_at. Reabrir limpa os dois. */
  finalizada_at?: string | null;
  finalizada_motivo?: string | null;
  finalizada_descricao?: string | null;
  signed_on?: string | null;
  /** Cadastro manual de contrato já assinado no papel (sem PDF gerado pelo sistema). */
  manual?: boolean;
  geo_lat?: number | null;
  geo_lon?: number | null;
  geo_key?: string | null;
};
export type CaptureDocument = {
  id: string;
  capture_id: string;
  kind: DocumentKind;
  owner_index: number;
  storage_path: string;
  file_name: string;
  created_at?: string;
  /** Só nos "outros" (t_33900b4d): descrição curta digitada pelo corretor. */
  descricao?: string | null;
};
export type CaptureEvent = {
  id: number;
  actor_id: string;
  /** Nome de quem agiu (RPC exclusive_history_view); nunca exibir o UUID. */
  actor_nome?: string | null;
  action: string;
  detail: string | null;
  created_at: string;
};

/** Rótulo das captações antigas (sem unit_id), anteriores ao cadastro de unidades. */
export const TEMPLATES: Record<Template, string> = {
  campolim: "RE/MAX Única Escolha I — Campolim",
  "barao-de-tatui": "RE/MAX Única Escolha II — Barão de Tatuí",
  "remax-padrao": "Contrato-base RE/MAX",
};
/** Unidade da captação: a gravada nela ou, nas antigas, a unidade ligada ao mesmo PDF antigo. */
export function captureUnit(
  c: Pick<Capture, "unit_id" | "template">,
  units: ExclusiveUnit[],
): ExclusiveUnit | null {
  if (c.unit_id) return units.find((u) => u.id === c.unit_id) ?? null;
  return units.find((u) => u.legacy_template === c.template) ?? null;
}
/** Chave estável da unidade para filtro/ranking (antigas sem unidade cadastrada: o modelo). */
export function captureUnitKey(
  c: Pick<Capture, "unit_id" | "template">,
  units: ExclusiveUnit[],
): string {
  return captureUnit(c, units)?.id ?? c.unit_id ?? `modelo:${c.template}`;
}
export function captureUnitLabel(
  c: Pick<Capture, "unit_id" | "template">,
  units: ExclusiveUnit[],
): string {
  return captureUnit(c, units)?.nome ?? (c.unit_id ? "Unidade" : (TEMPLATES[c.template] ?? ""));
}
/**
 * Qual PDF gerar. Decidido na hora da geração pela unidade: a chave contrato_antigo da unidade
 * permite voltar/sair dos PDFs antigos sem mexer nas captações. Captação antiga sem unidade
 * cadastrada continua no PDF gravado nela.
 */
export function contractSource(
  c: Pick<Capture, "unit_id" | "template">,
  units: ExclusiveUnit[],
): { file: Template; unit: ExclusiveUnit | null } {
  const unit = captureUnit(c, units);
  if (unit?.contrato_antigo && unit.legacy_template)
    return { file: unit.legacy_template, unit: null };
  if (unit) return { file: "remax-padrao", unit };
  if (c.template === "remax-padrao") throw new Error("Unidade da captação não encontrada");
  return { file: c.template, unit: null };
}
/** Próxima ação da captação, independente do fluxo de vendas. */
export function captureNextAction(status: CaptureStatus, manager: boolean, manual = false): string {
  // Cadastro manual: contrato já assinado no papel. PR3b: com o assinado e a data, vira aprovada no envio.
  if (manual && status === "rascunho") return "Anexar contrato assinado, informar a data e enviar";
  if (manual && status === "enviada") return "Informar a data de assinatura para concluir";
  switch (status) {
    case "rascunho":
      return "Conferir documentos e completar dados";
    case "devolvida":
      return "Corrigir pendências e reenviar ao gestor";
    case "enviada":
      return manager ? "Revisar e encaminhar para assinatura" : "Aguardar revisão do gestor";
    case "em_assinatura":
      return manager ? "Aguardar a assinatura (ou anexar o assinado)" : "Aguardar assinatura";
    case "aprovada":
      return "Captação concluída";
  }
}

/**
 * Documentos do imóvel obrigatórios para enviar nos dois fluxos. Residência é opcional.
 */
export const PROPERTY_REQUIRED_DOCS = [
  ["matricula", "Matrícula do imóvel"],
  ["iptu", "IPTU do imóvel"],
] as const satisfies readonly (readonly [DocumentKind, string])[];
function faltantesImovel(docs: CaptureDocument[]) {
  return PROPERTY_REQUIRED_DOCS.filter(
    ([kind]) => !docs.some((d) => d.kind === kind && d.owner_index === 0),
  );
}
export function propertyDocumentsMissing(docs: CaptureDocument[]): string[] {
  return faltantesImovel(docs).map(([, label]) => label);
}
export function ownerDocumentsComplete(docs: CaptureDocument[], owner: number): boolean {
  const types = new Set(docs.filter((d) => d.owner_index === owner).map((d) => d.kind));
  return types.has("cnh") || (types.has("rg") && types.has("cpf"));
}
/** Tipos de documento por proprietário (owner_index ≥ 1), lidos uma vez só (30+ proprietários). */
export function ownerDocKinds(docs: CaptureDocument[]): Map<number, Set<DocumentKind>> {
  const out = new Map<number, Set<DocumentKind>>();
  for (const d of docs) {
    if (d.owner_index < 1) continue;
    const s = out.get(d.owner_index) ?? new Set<DocumentKind>();
    s.add(d.kind);
    out.set(d.owner_index, s);
  }
  return out;
}
const kindsComplete = (s: Set<DocumentKind> | undefined) =>
  !!s && (s.has("cnh") || (s.has("rg") && s.has("cpf")));

/** Limite de segurança de proprietários por captação (mesmo CHECK do banco: owner_index 1..60). */
export const MAX_OWNERS = 60;
export type OwnerScope = `proprietario_${number}`;
export const ownerScope = (n: number): OwnerScope => `proprietario_${n}`;
export const ownerNumber = (scope: string): number | null => {
  const m = /^proprietario_(\d+)$/.exec(scope);
  return m ? Number(m[1]) : null;
};
/**
 * Proprietários na ordem do contrato: 1º, 2º (se houver) e os extras. A posição + 1 é o owner_index
 * dos documentos (normalizeForm garante o 2º sempre que houver extras).
 */
export function captureOwners(form: Partial<CaptureForm> | null | undefined): Owner[] {
  if (!form) return [];
  const out: Owner[] = [form.proprietario_1 ?? emptyOwner()];
  if (form.proprietario_2) out.push(form.proprietario_2);
  if (form.proprietario_2 && Array.isArray(form.proprietarios_extras))
    out.push(...form.proprietarios_extras);
  return out;
}
/** Grava a lista de volta no formato salvo (proprietario_1, proprietario_2, proprietarios_extras). */
export function withOwners(form: CaptureForm, owners: Owner[]): CaptureForm {
  const { proprietario_2: _p2, proprietarios_extras: _extras, ...rest } = form;
  const list = owners.length ? owners.slice(0, MAX_OWNERS) : [emptyOwner()];
  return {
    ...rest,
    proprietario_1: list[0],
    ...(list[1] ? { proprietario_2: list[1] } : {}),
    ...(list.length > 2 ? { proprietarios_extras: list.slice(2) } : {}),
  };
}
export function ownerAt(form: CaptureForm, n: number): Owner | undefined {
  return captureOwners(form)[n - 1];
}
/**
 * Listagem: o que vem depois do nome do 1º. Até 2 = " · João" (igual a antes); 3+ = " · João +2"
 * (contagem dos demais, sem estourar a linha).
 */
export function ownerListSuffix(form: Partial<CaptureForm> | null | undefined): string {
  const owners = captureOwners(form);
  const second = owners[1]?.nome_completo?.trim();
  const rest = owners.length - 2;
  if (rest > 0) return `${second ? ` · ${second}` : ""} +${rest}`;
  return second ? ` · ${second}` : "";
}
/** Nomes preenchidos de todos os proprietários, na ordem do contrato (vazios ficam de fora). */
export function ownerNames(form: Partial<CaptureForm> | null | undefined): string[] {
  return captureOwners(form)
    .map((o) => o?.nome_completo?.trim() ?? "")
    .filter(Boolean);
}
/** Nomes preenchidos: "Maria", "Maria e João", "Maria, João e mais 3". */
export function ownerNamesSummary(form: Partial<CaptureForm> | null | undefined): string {
  const names = ownerNames(form);
  if (names.length <= 2) return names.join(" e ");
  return `${names[0]}, ${names[1]} e mais ${names.length - 2}`;
}
/**
 * Pode remover o proprietário N? O 1º nunca (mínimo 1). Documentos não bloqueiam mais
 * (t_b3a9ed4f): o banco (exclusive_remove_owner) apaga os do N e renumera os seguintes na mesma
 * transação, igual a ownerRemovalDocs. Status/arquivamento continuam decididos por `editable`.
 */
export function canRemoveOwner(
  form: CaptureForm,
  _docs: CaptureDocument[],
  n: number,
): { ok: boolean; reason?: string } {
  const total = captureOwners(form).length;
  if (n <= 1 || n > total) return { ok: false, reason: "O 1º proprietário é obrigatório." };
  return { ok: true };
}
/**
 * Documentos depois de remover o proprietário N (espelho de exclusive_remove_owner): os do N saem;
 * os de N+1, N+2… descem um número e continuam com o mesmo arquivo (mesma pessoa). Imóvel (0) e
 * os anteriores ficam iguais.
 */
export function ownerRemovalDocs(
  docs: CaptureDocument[],
  n: number,
): { removed: CaptureDocument[]; kept: CaptureDocument[] } {
  const removed = docs.filter((d) => d.owner_index === n);
  const kept = docs
    .filter((d) => d.owner_index !== n)
    .map((d) => (d.owner_index > n ? { ...d, owner_index: d.owner_index - 1 } : d));
  return { removed, kept };
}
/** Texto da confirmação da lixeira do proprietário N. */
export function ownerRemovalMessage(docs: CaptureDocument[], n: number): string {
  return docs.some((d) => d.owner_index === n)
    ? `Remover o proprietário ${n}? Os documentos anexados dele também serão excluídos.`
    : `Remover o proprietário ${n}?`;
}
export function removeOwner(form: CaptureForm, n: number): CaptureForm {
  const owners = captureOwners(form);
  if (n <= 1 || n > owners.length) return form;
  return withOwners(
    form,
    owners.filter((_, i) => i !== n - 1),
  );
}
export function addOwner(form: CaptureForm): CaptureForm {
  const owners = captureOwners(form);
  if (owners.length >= MAX_OWNERS) return form;
  return withOwners(form, [...owners, emptyOwner()]);
}
/** Pendências de um proprietário (campos obrigatórios vazios + documento), para o selo do bloco. */
export function ownerPendencies(
  owner: Owner,
  kinds: Set<DocumentKind> | undefined,
): { fields: number; docs: boolean } {
  const fields = OWNER_FIELDS.filter((f) => f.required && !owner[f.key]?.trim()).length;
  return { fields, docs: !kindsComplete(kinds) };
}
export const OWNER_FIELDS: { key: OwnerField; label: string; required?: boolean }[] = [
  { key: "nome_completo", label: "Nome completo", required: true },
  { key: "rg", label: "RG", required: true },
  { key: "cpf", label: "CPF", required: true },
  { key: "endereco_completo", label: "Endereço completo", required: true },
  { key: "nacionalidade", label: "Nacionalidade", required: true },
  { key: "estado_civil", label: "Estado civil", required: true },
  { key: "email", label: "E-mail", required: true },
  { key: "telefone_1", label: "Telefone", required: true },
  { key: "telefone_2", label: "Telefone adicional" },
];
export const PROPERTY_FIELDS: { key: PropertyField; label: string; required?: boolean }[] = [
  { key: "tipo_imovel", label: "Tipo de imóvel", required: true },
  { key: "endereco", label: "Endereço do imóvel", required: true },
  { key: "complemento", label: "Complemento" },
  { key: "bairro", label: "Bairro", required: true },
  { key: "municipio", label: "Município", required: true },
  { key: "estado", label: "Estado", required: true },
  { key: "classificacao_fiscal_iptu", label: "Inscrição / classificação IPTU", required: true },
  { key: "numero_matricula", label: "Número da matrícula", required: true },
  { key: "cartorio_registro", label: "Cartório de registro", required: true },
  { key: "valor_imovel", label: "Valor do imóvel", required: true },
  { key: "observacoes", label: "Observações" },
];
export const TERMS_FIELDS: { key: TermsField; label: string }[] = [
  { key: "prazo_dias_numero", label: "Prazo em dias (número)" },
  { key: "prazo_dias_extenso", label: "Prazo em dias (por extenso)" },
  { key: "prazo_dias_uteis_numero", label: "Dias úteis (número)" },
  { key: "prazo_dias_uteis_extenso", label: "Dias úteis (por extenso)" },
  { key: "comissao_percentual_numero", label: "Comissão % (número)" },
  { key: "comissao_percentual_extenso", label: "Comissão % (por extenso)" },
  { key: "foro_comarca", label: "Foro — comarca" },
  { key: "foro_estado", label: "Foro — estado" },
];
export const emptyOwner = (): Owner =>
  Object.fromEntries(OWNER_FIELDS.map(({ key }) => [key, ""])) as Owner;
export const emptyProperty = (): Property =>
  Object.fromEntries(PROPERTY_FIELDS.map(({ key }) => [key, ""])) as Property;
export const emptyWitness = (): Witness => ({ nome: "", rg: "", cpf: "" });
export const defaultTerms = (): Terms => ({
  prazo_dias_numero: "180",
  prazo_dias_extenso: "cento e oitenta",
  prazo_dias_uteis_numero: "60",
  prazo_dias_uteis_extenso: "sessenta",
  comissao_percentual_numero: "6",
  comissao_percentual_extenso: "seis",
  foro_comarca: "Sorocaba",
  foro_estado: "São Paulo",
});
export function emptyForm(): CaptureForm {
  return {
    proprietario_1: emptyOwner(),
    imovel: emptyProperty(),
    condicoes: defaultTerms(),
    testemunha_1: emptyWitness(),
    testemunha_2: emptyWitness(),
  };
}
/** Foro padrão da captação nova: cidade/estado da unidade escolhida (Sorocaba/SP sem unidade). */
export function unitForoDefaults(
  unit: Pick<ExclusiveUnit, "cidade" | "estado"> | null | undefined,
): Pick<Terms, "foro_comarca" | "foro_estado"> {
  const d = defaultTerms();
  return {
    foro_comarca: unit?.cidade?.trim() || d.foro_comarca,
    foro_estado: unit?.estado?.trim() || d.foro_estado,
  };
}
/** `unit`: só preenche o foro que ainda não foi gravado na captação; foro já salvo (inclusive
 * editado pelo corretor) nunca é sobrescrito. */
export function normalizeForm(
  value: Partial<CaptureForm> | null | undefined,
  unit?: Pick<ExclusiveUnit, "cidade" | "estado"> | null,
): CaptureForm {
  return {
    proprietario_1: { ...emptyOwner(), ...value?.proprietario_1 },
    ...(value?.proprietario_2
      ? { proprietario_2: { ...emptyOwner(), ...value.proprietario_2 } }
      : {}),
    // 3º em diante só existe com o 2º (as posições são o owner_index dos documentos).
    ...(value?.proprietario_2 &&
    Array.isArray(value.proprietarios_extras) &&
    value.proprietarios_extras.length
      ? {
          proprietarios_extras: value.proprietarios_extras.slice(0, MAX_OWNERS - 2).map((o) => ({
            ...emptyOwner(),
            ...(o && typeof o === "object" && !Array.isArray(o) ? o : {}),
          })),
        }
      : {}),
    imovel: { ...emptyProperty(), ...value?.imovel },
    condicoes: { ...defaultTerms(), ...(unit ? unitForoDefaults(unit) : {}), ...value?.condicoes },
    testemunha_1: { ...emptyWitness(), ...value?.testemunha_1 },
    testemunha_2: { ...emptyWitness(), ...value?.testemunha_2 },
    ...(Array.isArray(value?.dossie)
      ? { dossie: value.dossie.filter((v): v is string => typeof v === "string") }
      : {}),
    ...(value?.plano_semanas &&
    typeof value.plano_semanas === "object" &&
    !Array.isArray(value.plano_semanas)
      ? {
          plano_semanas: Object.fromEntries(
            Object.entries(value.plano_semanas).map(([k, v]) => [
              k,
              Array.isArray(v)
                ? v.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 104)
                : [],
            ]),
          ),
        }
      : {}),
    ...(typeof value?.data_assinatura === "string" && value.data_assinatura
      ? { data_assinatura: value.data_assinatura }
      : {}),
    ...(value?.ficha && typeof value.ficha === "object"
      ? { ficha: normalizeFichaCaptacao(value.ficha) }
      : {}),
  };
}

/** Só as chaves conhecidas da ficha, sempre como texto (o banco converte na hora do "Virou venda"). */
export function normalizeFichaCaptacao(v: Partial<Record<string, unknown>>): FichaCaptacao {
  const out = fichaCaptacaoVazia();
  for (const k of Object.keys(out) as Extract<keyof FichaCaptacao, string>[]) {
    const x = v[k];
    out[k] =
      typeof x === "string" ? x : typeof x === "number" && Number.isFinite(x) ? String(x) : "";
  }
  return out;
}

/** Cor do pino e do selo "Cadastro manual" (maquete aprovada em 08/10). */
export const MANUAL_COLOR = "#7c3aed";

const TERMS_LABEL = Object.fromEntries(TERMS_FIELDS.map((f) => [f.key, f.label])) as Record<
  TermsField,
  string
>;
/**
 * Cadastro manual: aplica a leitura do contrato assinado só nos campos VAZIOS (nunca sobrescreve o
 * que o corretor já digitou). Devolve o formulário novo e os rótulos dos campos preenchidos.
 */
export function applySignedContract(
  form: CaptureForm,
  values: {
    proprietario_1?: Record<string, string>;
    proprietario_2?: Record<string, string>;
    proprietarios_extras?: Record<string, string>[];
    imovel?: Record<string, string>;
    condicoes?: Record<string, string>;
    data_assinatura?: string;
  },
): { form: CaptureForm; filled: string[] } {
  const filled: string[] = [];
  let next = form;
  const label = (scope: string, key: string) => {
    if (scope === "imovel") return PROPERTY_FIELDS.find((f) => f.key === key)?.label ?? key;
    const num = ownerNumber(scope) ?? 1;
    const n = num > 1 ? ` (proprietário ${num})` : "";
    return (OWNER_FIELDS.find((f) => f.key === key)?.label ?? key) + n;
  };
  // 3º em diante (t_58effd65): entram depois do 2º, na ordem do contrato.
  const extraScopes: Array<[OwnerScope, Record<string, string>]> = (
    values.proprietarios_extras ?? []
  ).map((v, i) => [ownerScope(i + 3), v]);
  const scopes: Array<[OwnerScope | "imovel", Record<string, string> | undefined]> = [
    ["proprietario_1", values.proprietario_1],
    ["proprietario_2", values.proprietario_2],
    ...extraScopes,
    ["imovel", values.imovel],
  ];
  for (const [scope, v] of scopes) {
    if (!v || !Object.keys(v).length) continue;
    const num = scope === "imovel" ? null : ownerNumber(scope);
    const base = num && num >= 2 && captureOwners(next).length === num - 1 ? addOwner(next) : next;
    const pick = (f: CaptureForm) =>
      (scope === "imovel" ? f.imovel : (captureOwners(f)[(num as number) - 1] ?? {})) as Record<
        string,
        string
      >;
    const before = pick(base);
    const after = applySuggestedFields(base, scope, v);
    const got = Object.keys(v).filter((k) => !before[k]?.trim() && pick(after)[k]?.trim());
    if (!got.length) continue;
    next = after;
    filled.push(...got.map((k) => label(scope, k)));
  }
  const terms = { ...next.condicoes };
  for (const [k, val] of Object.entries(values.condicoes ?? {})) {
    const key = k as TermsField;
    if (key in terms && !terms[key]?.trim() && val.trim()) {
      terms[key] = val.trim();
      filled.push(TERMS_LABEL[key]);
    }
  }
  next = { ...next, condicoes: terms };
  if (values.data_assinatura && !next.data_assinatura) {
    next = { ...next, data_assinatura: values.data_assinatura };
    filled.push("Data de assinatura");
  }
  return { form: next, filled };
}

/** Mesma matriz no envio manual e pelo sistema. Índices a partir de 1, sem dados pessoais. */
export function documentosObrigatoriosFaltantes(form: CaptureForm, docs: CaptureDocument[]) {
  const kinds = ownerDocKinds(docs);
  const dono = captureOwners(form).flatMap((_, i) =>
    kindsComplete(kinds.get(i + 1)) ? [] : [i + 1],
  );
  const faltantes = faltantesImovel(docs);
  return {
    dono,
    imovel: faltantes.map(([kind]) => kind),
    rotulos: [
      ...dono.map((n) => `Proprietário ${n}: RG e CPF ou CNH`),
      ...faltantes.map(([, label]) => label),
    ],
  };
}

/** Na manual o contrato anexado substitui gerar e assinar. A tela soma o Plano de Marketing. */
export function manualPendencies(
  form: CaptureForm,
  docs: CaptureDocument[],
): { required: string[]; optional: string[] } {
  const required = docs.some((d) => d.kind === "assinado") ? [] : ["Contrato assinado"];
  const optional: string[] = [];
  const t = (v?: string) => !!v?.trim();
  if (!t(form.proprietario_1.nome_completo)) optional.push("Nome do proprietário");
  if (!t(form.imovel.endereco) || !t(form.imovel.municipio))
    optional.push("Endereço do imóvel (sem ele a captação não aparece no mapa)");
  // PR3b (pergunta 3): a data é obrigatória; a captação conta no mês dela e vira aprovada no envio.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.data_assinatura ?? ""))
    required.push("Data de assinatura do contrato");
  if (!(Number.parseInt(form.condicoes.prazo_dias_numero ?? "", 10) > 0))
    optional.push("Prazo da exclusividade em dias");
  required.push(...documentosObrigatoriosFaltantes(form, docs).rotulos);
  if (!docs.some((d) => d.kind === "residencia" && d.owner_index === 0))
    optional.push("Comprovante de residência");
  return { required, optional };
}
export function missingRequirements(
  form: CaptureForm,
  docs: CaptureDocument[],
  cpf: string,
  creci: string,
): string[] {
  const missing: string[] = [];
  if (!cpf.trim()) missing.push("CPF do captador");
  // CRECI do captador é opcional (t_e75b58c5): sem ele, o contrato sai com um gestor/TL com CRECI
  // (bloqueioContratoSemCreci trava a geração do PDF se não houver). `creci` fica na assinatura
  // para os chamadores não mudarem.
  void creci;
  const documentos = documentosObrigatoriosFaltantes(form, docs);
  // Mantém cada aviso logo após os campos do respectivo proprietário.
  let proximo = 0;
  captureOwners(form).forEach((owner, index) => {
    for (const { key, label, required } of OWNER_FIELDS) {
      if (required && !owner[key]?.trim()) missing.push(`Proprietário ${index + 1}: ${label}`);
    }
    if (documentos.dono[proximo] === index + 1) missing.push(documentos.rotulos[proximo++]);
  });
  missing.push(...documentos.rotulos.slice(proximo));
  for (const { key, label, required } of PROPERTY_FIELDS) {
    if (required && !form.imovel[key]?.trim()) missing.push(label);
  }
  for (const { key, label } of TERMS_FIELDS) {
    if (!form.condicoes[key]?.trim()) missing.push(label);
  }
  return missing;
}

// Mapeamento AcroForm conferido visualmente nos dois modelos originais (mesmos nomes).
const ownerFields: Record<OwnerField, [string, string]> = {
  nome_completo: ["07fggfAd", "g"],
  rg: ["07ggAGfw0990v", "gfg"],
  cpf: ["sff", "fe"],
  endereco_completo: ["07ggfAfw0", "ebv"],
  nacionalidade: ["vv0", "kmgkf"],
  estado_civil: ["07grgfAf10gf", "ekkf"],
  email: ["07ggAf0", "svsf"],
  telefone_1: ["egf0", "vfv"],
  telefone_2: ["07grgA0", "grrg"],
};
const propertyFields: Record<PropertyField, string> = {
  tipo_imovel: "kf",
  endereco: "gm",
  complemento: ",v",
  bairro: "kmkg",
  municipio: "gkm fk",
  estado: "kmg",
  classificacao_fiscal_iptu: "vkmefk",
  numero_matricula: "kvoef",
  cartorio_registro: "ekfm",
  valor_imovel: "kvmekf",
  observacoes: "mke",
};
const termsFields: Record<TermsField, string> = {
  prazo_dias_numero: "fge",
  prazo_dias_extenso: "regegr",
  prazo_dias_uteis_numero: "uma remuneração correspondente a",
  prazo_dias_uteis_extenso: "undefined_4",
  comissao_percentual_numero: "de",
  comissao_percentual_extenso: "undefined_6",
  foro_comarca: "B",
  foro_estado: "vdf",
};
const witnessFields: Record<WitnessField, [string, string]> = {
  nome: ["NamGFe", "NamDe"],
  rg: ["ID", "IDFG"],
  cpf: ["Individual TaxpaGFByer Registry", "Individual Taxpayer Registry"],
};

/** Campos AcroForm da unidade no contrato-base (vazios no PDF; vêm de exclusive_units). */
const UNIT_PDF_FIELDS: Record<string, (u: ExclusiveUnit) => string> = {
  Franquia: (u) => u.nome, // nome sob o logo, págs. 1-5
  REMAX: (u) => u.razao_social,
  undefined: (u) => u.nome.toLocaleUpperCase("pt-BR"),
  with: (u) => u.endereco,
  "registered with the CNPJME under number": (u) => u.cidade,
  "registered with the CNPJME undger number": (u) => u.estado,
  undefined_2: (u) => u.cnpj,
  // A assinatura já imprime "RE/MAX" antes do campo.
  REMAX_2: (u) => u.nome_comercial.replace(/^\s*RE\/?MAX\s*/i, ""),
};
/** Texto fixo da unidade removido do contrato-base: reescrito na mesma posição do original
 * (coordenadas pdf-lib, origem embaixo; medidas nos PDFs da Única Escolha). */
const UNIT_CRECI_POS: [page: number, x: number, y: number][] = [
  [0, 97.49, 25.77],
  [1, 95.53, 40.8],
  [2, 466.33, 718.26],
  [3, 96.51, 40.15],
  [4, 96.51, 40.8],
];
export const UNIT_TEXT_LIMITS = { clausulaB: 225, logo: 108 };
const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e"]);
/** Nome sob o logo da pág. 6: só o nome comercial, sem o prefixo "RE/MAX" e sem o número da
 * unidade (ex.: "RE/MAX ÚNICA ESCOLHA" → "Única Escolha"; "RE/MAX Horizonte" → "Horizonte").
 * Texto todo em maiúsculas vira "Título", como o logo atual. */
export function logoCommercialName(unit: Pick<ExclusiveUnit, "nome" | "nome_comercial">): string {
  const name = (unit.nome_comercial || unit.nome).replace(/^\s*RE\/?\s?MAX\b\s*/i, "").trim();
  if (name !== name.toLocaleUpperCase("pt-BR")) return name;
  return name
    .toLocaleLowerCase("pt-BR")
    .split(/\s+/)
    .map((w, i) =>
      i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toLocaleUpperCase("pt-BR") + w.slice(1),
    )
    .join(" ");
}
/** Tamanho máximo por campo da unidade, igual ao que os PDFs antigos exibiam. */
const UNIT_FIELD_SIZE: Record<string, number> = { Franquia: 15.49, REMAX_2: 8.54 };
/** Pág. 6: faixa branca sob o "RE/MAX" do logo (cobre as bordas da área apagada da imagem). */
const LOGO6 = { x0: 427, x1: 539, y0: 760.4, y1: 784.6, centerX: 482.4, baseline: 766.58 };

/** Os três modelos (campolim, barao-de-tatui, remax-padrao) trazem "202" impresso antes do campo
 * "Name" da data; o campo recebe só o último dígito do ano ("2026" → "6").
 * shortcut: vale de 2020 a 2029; a partir de 2030 os modelos PDF precisam ser ajustados. */
export function contractYearSuffix(year: number): string {
  if (!Number.isInteger(year) || year < 2020 || year > 2029)
    throw new Error("Ano do contrato fora do modelo (202_): ajuste o PDF");
  return String(year - 2020);
}

/** Recebe os bytes do modelo ORIGINAL, nunca dados de exemplo do protótipo. Com `unit`, o PDF é
 * o contrato-base e os dados da unidade são preenchidos aqui. */
/**
 * Texto que a fonte padrão do PDF (WinAnsi) consegue desenhar. Texto colado do WhatsApp/Word traz
 * hífen "não quebrável" (U+2011), aspas/travessões especiais e marcas invisíveis (U+202C etc.) que
 * derrubavam a geração do PDF para assinatura. Troca pelos equivalentes e tira o invisível; o que
 * não tem equivalente vira erro em português dizendo o campo.
 */
export function textoSeguroParaPdf(
  valor: string,
  font: { encodeText(text: string): unknown },
  campo: string,
): string {
  const limpo = (valor ?? "")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD]/g, "")
    .replace(/[\u2010\u2011\u2012\u2212]/g, "-")
    .replace(/[\u2015]/g, "\u2014")
    .replace(/[\u00A0\u2007\u2009\u202F\u2002\u2003]/g, " ")
    .replace(/\u2024/g, ".")
    .trim();
  // Preserva espaços de borda originais quando o texto já era codificável (comportamento anterior).
  try {
    font.encodeText(valor ?? "");
    return valor ?? "";
  } catch {
    /* segue com o texto limpo */
  }
  for (const ch of limpo) {
    try {
      font.encodeText(ch);
    } catch {
      throw new Error(
        `O campo "${campo}" tem um caractere que o PDF não aceita ("${ch}"). Apague e digite de novo esse campo.`,
      );
    }
  }
  return limpo;
}

export async function fillExclusiveTemplate(
  bytes: Uint8Array,
  capture: Capture,
  flatten = true,
  contractDate?: string,
  unit?: ExclusiveUnit | null,
): Promise<Uint8Array> {
  // Carregar PDF apenas no clique: importar no SSR quebra o Worker inteiro.
  const { PDFDocument, StandardFonts, TextAlignment, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.load(bytes);
  const form = pdf.getForm();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const fields = new Map(form.getFields().map((field) => [field.getName(), field]));
  // Nome legível de cada campo do modelo, para o aviso dizer ONDE está o caractere problemático.
  const rotulos = new Map<string, string>();
  for (const { key, label } of OWNER_FIELDS) {
    rotulos.set(ownerFields[key][0], `Proprietário 1: ${label}`);
    rotulos.set(ownerFields[key][1], `Proprietário 2: ${label}`);
  }
  for (const { key, label } of PROPERTY_FIELDS) rotulos.set(propertyFields[key], label);
  for (const { key, label } of TERMS_FIELDS) rotulos.set(termsFields[key], label);
  const rotuloCampo = (name: string) => rotulos.get(name) ?? "do contrato";
  const set = (name: string, value: string, appearanceFont = font) => {
    if (!fields.has(name)) throw new Error(`Campo não encontrado no modelo: ${name}`);
    const field = form.getTextField(name);
    field.setText(textoSeguroParaPdf(value || "", appearanceFont, rotuloCampo(name)));
    field.updateAppearances(appearanceFont);
  };
  if (unit) {
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    for (const [name, value] of Object.entries(UNIT_PDF_FIELDS)) {
      // Contrato-base tem tamanho fixo (14pt); os PDFs antigos usavam tamanho automático
      // (~11,8pt; 15,5 no logo; 8,5 na assinatura). Reduz até caber na largura do campo.
      const f = name === "Franquia" ? bold : font;
      const text = value(unit).trim();
      if (!fields.has(name)) throw new Error(`Campo não encontrado no modelo: ${name}`);
      const field = form.getTextField(name);
      // Menor widget do campo (o nome sob o logo se repete nas págs. 1-5).
      const widths = field.acroField.getWidgets().map((w) => w.getRectangle().width);
      const width = Math.min(...widths) - 4;
      const cap = UNIT_FIELD_SIZE[name] ?? 11.84;
      const size = Math.min(cap, (cap * width) / Math.max(1, f.widthOfTextAtSize(text, cap)));
      const fixed = Math.floor(size * 100) / 100;
      field.setFontSize(fixed);
      // O DA do widget (21pt no logo, 14pt no quadro) tem prioridade sobre o do campo.
      for (const w of field.acroField.getWidgets()) {
        const da = w.getDefaultAppearance();
        if (da) w.setDefaultAppearance(da.replace(/[\d.]+(\s+Tf)/, `${fixed}$1`));
      }
      // Nome sob o logo: centralizado, como nos PDFs antigos.
      if (name === "Franquia") field.setAlignment(TextAlignment.Center);
      set(name, text, f);
    }
    const pages = pdf.getPages();
    if (pages.length !== 6) throw new Error("Contrato-base inesperado");
    const fit = (text: string, f: typeof font, size: number, max: number) =>
      Math.min(size, (size * max) / Math.max(1, f.widthOfTextAtSize(text, size)));
    const creci = `CRECI ${unit.creci.trim()}`;
    for (const [p, x, y] of UNIT_CRECI_POS)
      pages[p].drawText(creci, { x, y, size: 8, font, color: rgb(0.047, 0.11, 0.224) });
    // Pág. 6: cláusula B. e nome da unidade sob o logo.
    const clause = ` A IMOBILIÁRIA ${unit.nome_comercial.trim().toLocaleUpperCase("pt-BR")}, acima mencionada,`;
    pages[5].drawText(clause, {
      x: 323.65,
      y: 645.12,
      size: fit(clause, font, 8.5, UNIT_TEXT_LIMITS.clausulaB),
      font,
      color: rgb(0.137, 0.122, 0.125),
    });
    pages[5].drawRectangle({
      x: LOGO6.x0,
      y: LOGO6.y0,
      width: LOGO6.x1 - LOGO6.x0,
      height: LOGO6.y1 - LOGO6.y0,
      color: rgb(1, 1, 1),
    });
    // Págs. 1-5 mostram o nome da unidade; a pág. 6, só o nome comercial (como no contrato atual).
    const logoName = logoCommercialName(unit);
    const logoSize = fit(logoName, bold, 15, UNIT_TEXT_LIMITS.logo);
    pages[5].drawText(logoName, {
      x: LOGO6.centerX - bold.widthOfTextAtSize(logoName, logoSize) / 2,
      y: LOGO6.baseline,
      size: logoSize,
      font: bold,
      color: rgb(0.005, 0.112, 0.234),
    });
  }
  const data = normalizeForm(capture.form_data);
  for (const [key, names] of Object.entries(ownerFields) as [OwnerField, [string, string]][]) {
    set(names[0], data.proprietario_1[key]);
    set(names[1], data.proprietario_2?.[key] ?? "");
  }
  for (const [key, name] of Object.entries(propertyFields) as [PropertyField, string][])
    set(name, key === "valor_imovel" ? normalizeReais(data.imovel[key]) : data.imovel[key]);
  for (const [key, name] of Object.entries(termsFields) as [TermsField, string][])
    set(name, data.condicoes[key]);
  for (const [key, names] of Object.entries(witnessFields) as [WitnessField, [string, string]][]) {
    set(names[0], data.testemunha_1[key]);
    set(names[1], data.testemunha_2[key]);
  }
  // Data do contrato: dia em que ele é gerado (SP); sem ela, a data de criação.
  const [year, month, day] = (contractDate ?? capture.created_on_sp).split("-").map(Number);
  if (!year || !month || !day) throw new Error("Data civil do contrato inválida");
  const monthName = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
  set("NaEme", data.imovel.municipio);
  set("NamBe", String(day));
  set("NamEe", monthName);
  set("Name", contractYearSuffix(year));
  set("NaGme", capture.broker_name);
  set("kgmf", capture.broker_creci);
  set("NameGF", capture.broker_cpf);
  if (flatten) form.flatten({ updateFieldAppearances: false });
  // 3º proprietário em diante: páginas "Proprietários adicionais" no fim do contrato (o modelo só
  // tem campos para 2). Com 1 ou 2 proprietários o PDF sai igual ao de antes.
  const extras = data.proprietario_2 ? (data.proprietarios_extras ?? []) : [];
  if (extras.length) {
    const { appendExtraOwnersPages } = await import("@/lib/exclusive-owners-pdf");
    await appendExtraOwnersPages(pdf, extras, 3, {
      imovel: [data.imovel.endereco, data.imovel.complemento, data.imovel.municipio]
        .filter((s) => s?.trim())
        .join(", "),
      totalOwners: extras.length + 2,
    });
  }
  return pdf.save();
}

export function applySuggestedFields(
  form: CaptureForm,
  scope: OwnerScope | "imovel",
  suggestions: Record<string, unknown>,
): CaptureForm {
  const n = scope === "imovel" ? null : ownerNumber(scope);
  if (scope !== "imovel" && !n) return form;
  const owners = captureOwners(form);
  // Proprietário que ainda não existe na lista: só o 2º é criado (compatível com a leitura antiga).
  if (n && n > owners.length && !(n === 2 && owners.length === 1)) return form;
  const target =
    scope === "imovel" ? { ...form.imovel } : { ...(owners[(n as number) - 1] ?? emptyOwner()) };
  for (const [key, value] of Object.entries(suggestions)) {
    if (
      Object.hasOwn(target, key) &&
      !(target as Record<string, string>)[key]?.trim() &&
      typeof value === "string"
    ) {
      (target as Record<string, string>)[key] = value.trim();
    }
  }
  if (scope === "imovel") return { ...form, imovel: target as Property };
  const next = [...owners];
  next[(n as number) - 1] = target as Owner;
  return withOwners(form, next);
}

export type ValidityLevel = "ok" | "atencao" | "urgente" | "vencida";
export type Validity = {
  start: string;
  end: string;
  days: number;
  daysLeft: number;
  level: ValidityLevel;
};
const dayMs = 86400000;
const utcDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
/** Vigência da exclusividade: conta da DATA DE ASSINATURA (cláusula 1.2) pelo prazo em dias.
 * Sem data de assinatura registrada ainda não há vigência. `today` = data civil em SP.
 * Só captação APROVADA tem vigência (t_77132312): rascunho, enviada, em assinatura etc. com
 * signed_on gravado antes da assinatura de verdade não mostram barra, "Vence em" nem alerta. */
export function captureValidity(
  c: Pick<Capture, "status" | "signed_on" | "form_data">,
  today: string,
): Validity | null {
  if (c.status !== "aprovada") return null;
  const days = Number.parseInt(c.form_data?.condicoes?.prazo_dias_numero ?? "", 10);
  if (!c.signed_on || !/^\d{4}-\d{2}-\d{2}$/.test(c.signed_on) || !(days > 0)) return null;
  const endMs = utcDay(c.signed_on) + days * dayMs;
  const end = new Date(endMs).toISOString().slice(0, 10);
  const daysLeft = Math.round((endMs - utcDay(today)) / dayMs);
  const level: ValidityLevel =
    daysLeft < 0 ? "vencida" : daysLeft <= 7 ? "urgente" : daysLeft <= 30 ? "atencao" : "ok";
  return { start: c.signed_on, end, days, daysLeft, level };
}
export const formatDateBR = (iso: string) => iso.split("-").reverse().join("/");
/** % do prazo já decorrido (0–100), usado na barra de Vigência. */
export function validityElapsedPct(v: Validity): number {
  return Math.min(100, Math.max(0, Math.round(((v.days - v.daysLeft) / v.days) * 100)));
}
export function validityText(v: Validity): string {
  if (v.daysLeft < 0) return `Vencida em ${formatDateBR(v.end)}`;
  if (v.daysLeft === 0) return "Vence hoje";
  return `Vence em ${v.daysLeft} dia${v.daysLeft === 1 ? "" : "s"} (${formatDateBR(v.end)})`;
}
export const VALIDITY_STYLE: Record<ValidityLevel, string> = {
  ok: "bg-emerald-100 text-emerald-800",
  atencao: "bg-amber-100 text-amber-900",
  urgente: "bg-amber-100 text-amber-900",
  vencida: "bg-red-100 text-red-800",
};
