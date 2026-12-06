/**
 * Cadastro de imobiliárias pela plataforma (multiempresa, Fase 2b) — regras puras usadas pela tela e
 * pelo servidor. Autorização definitiva: RPCs `platform_*` no banco (só o super-admin da plataforma).
 */
import { z } from "zod";
import { emailPt, objetoPt, textoPt, uuidPt } from "./zod-pt";

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const COLOR_RE = /^#[0-9a-f]{6}$/;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const LOGO_MAX_BYTES = 1024 * 1024;

/** "Imobiliária São João Ltda." → "imobiliaria-sao-joao-ltda". */
export function slugify(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

export const onlyDigits = (v: string) => v.replace(/\D/g, "");

/** CNPJ com dígitos verificadores (aceita com ou sem pontuação). */
export function isValidCnpj(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (len: number) => {
    const weights =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(d[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function formatCnpj(value: string | null | undefined): string {
  const d = onlyDigits(value ?? "");
  if (d.length !== 14) return value ?? "";
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

// Mensagens em português em todo campo (Lote B4): a tela Plataforma → Imobiliárias mostra
// issues[0].message direto, e o texto padrão do zod 4 vem em inglês.
const COR_INVALIDA = "Cor inválida (use o formato #RRGGBB).";
const CNPJ_INVALIDO = "CNPJ inválido.";
const NOME_IMOBILIARIA = "Informe o nome da imobiliária.";
const SLUG_INVALIDO = "Identificador: letras minúsculas, números e hífen (2 a 63).";
const NOME_COMPLETO = "Digite o nome completo.";
const NOME_ADMIN_LONGO = "Nome: até 120 caracteres.";

const optionalColor = textoPt(COR_INVALIDA)
  .trim()
  .toLowerCase()
  .refine((v) => v === "" || COLOR_RE.test(v), COR_INVALIDA)
  .optional()
  .nullable();

const optionalCnpj = textoPt(CNPJ_INVALIDO)
  .trim()
  .refine((v) => v === "" || isValidCnpj(v), CNPJ_INVALIDO)
  .optional()
  .nullable();

export const organizationFormSchema = objetoPt({
  nome: textoPt(NOME_IMOBILIARIA)
    .trim()
    .min(2, NOME_IMOBILIARIA)
    .max(120, "Nome da imobiliária: até 120 caracteres."),
  slug: textoPt(SLUG_INVALIDO).trim().toLowerCase().regex(SLUG_RE, SLUG_INVALIDO),
  cnpj: optionalCnpj,
  corPrimaria: optionalColor,
  corSecundaria: optionalColor,
});
export type OrganizationForm = z.infer<typeof organizationFormSchema>;

export const firstAdminSchema = objetoPt({
  organizationId: uuidPt(),
  nome: textoPt(NOME_COMPLETO)
    .trim()
    .min(2, NOME_COMPLETO)
    .max(120, NOME_ADMIN_LONGO)
    .refine((v) => v.split(/\s+/).filter(Boolean).length >= 2, NOME_COMPLETO),
  email: emailPt(),
});
export type FirstAdminInput = z.infer<typeof firstAdminSchema>;

export type StepKey = "organizacao" | "dados" | "logo" | "administrador" | "convite" | "remax";
export type StepStatus = "ok" | "erro" | "pulado";
export type Step = { key: StepKey; status: StepStatus; message: string };

export const STEP_LABEL: Record<StepKey, string> = {
  organizacao: "Imobiliária",
  dados: "CNPJ e cores",
  logo: "Logo",
  administrador: "Primeiro administrador",
  convite: "Link de convite",
  remax: "Código do escritório RE/MAX",
};

/** Resultado de uma sequência de etapas: para na primeira falha, as seguintes ficam "pulado". */
export function summarizeSteps(steps: Step[]): { ok: boolean; failed: Step | null } {
  const failed = steps.find((s) => s.status === "erro") ?? null;
  return { ok: failed === null, failed };
}

export type OrganizationRow = {
  id: string;
  slug: string;
  nome: string;
  status: "ativa" | "suspensa";
  legacy_default: boolean;
  cnpj: string | null;
  cor_primaria: string | null;
  cor_secundaria: string | null;
  logo_path: string | null;
  created_at: string;
  /** Imobiliária de teste (t_222ac343): fora dos totais do Painel da Plataforma. Só contagem/etiqueta. */
  eh_teste: boolean;
};

export const ORGANIZATION_MODULES = [
  "captacao_exclusiva",
  "reserva_salas",
  "feedback_proprietario",
  "oportunidades",
  "mural_conquistas",
  "ranking_valores",
  "leads",
  "crm",
  "especialistas_publico",
  "academia",
  "vouchers_fotos",
  // Passo 3, etapa 0 (t_1969ae17): chave por imobiliária de cada sistema. Só a plataforma liga e desliga.
  // Nesta etapa a chave só é copiada aos satélites (adm_sync_orgs.acesso_ligado); ninguém é bloqueado ainda.
  "visita",
  "estudo",
  "sessenta",
  // Minha carreira → Meu Plano 2027 (t_1ac2e95d). Nasce desligado; Denis liga só na Única Escolha.
  "meu_plano_2027",
  // Avisos de exclusividade + reunião de 45 dias (t_c337fc12). Nasce desligado; teste só na Conferência MAX.
  "avisos_exclusividade",
  // Inteligência de gestão: farol, gargalo, previsão do trimestre e 1:1 (t_1d3c07b3). Nasce desligado.
  "inteligencia_gestao",
  // Link de acompanhamento do negócio para comprador e vendedor (t_54c79bdc). Nasce desligado.
  "link_acompanhamento",
  // Proposta de compra com assinatura por link + código no WhatsApp (t_4cff61a6). Nasce desligado.
  "proposta_compra",
  // Módulo de Locação Fase 1: esteira + comissão (t_74426f94). Nasce desligado; liga só na Única Escolha/Conferência.
  "locacao",
  // Ajuda MAX na Locação (t_b037935e). Desde t_8fd40b23 acompanha a Locação: sem linha = ligado junto com a
  // Locação; a linha com enabled=false é só o desligador por imobiliária.
  "ajuda_max_locacao",
] as const;
export type OrganizationModule = (typeof ORGANIZATION_MODULES)[number];
export const ORGANIZATION_MODULE_LABELS: Record<OrganizationModule, string> = {
  captacao_exclusiva: "Captação exclusiva",
  reserva_salas: "Reserva de salas",
  feedback_proprietario: "Feedback ao proprietário",
  oportunidades: "Oportunidades (grupo de WhatsApp)",
  mural_conquistas: "Mural de Conquistas",
  ranking_valores: "Ranking: mostrar valores dos colegas (Minha carreira)",
  leads: "Leads (piloto: funil e distribuição)",
  crm: "CRM (dois funis: venda e captação; precisa do Leads ligado)",
  especialistas_publico: 'Página pública "Ache um especialista" (/especialistas)',
  academia: "Academia Única MAX",
  vouchers_fotos: "Agendar fotos (vouchers e agenda do fotógrafo)",
  visita: "Visita MAX (sistema; ainda sem bloqueio)",
  estudo: "Estudo de Mercado MAX (sistema; ainda sem bloqueio)",
  sessenta: "60 Dias MAX (sistema)",
  meu_plano_2027: "Meu Plano 2027 (book Agent Summit, Minha carreira)",
  avisos_exclusividade: "Avisos de exclusividade e reunião de 45 dias (sino, push, WhatsApp)",
  inteligencia_gestao:
    "Inteligência de gestão (farol da equipe, previsão do trimestre e conversa 1:1)",
  link_acompanhamento: "Link de acompanhamento da venda (comprador e vendedor, sem login)",
  proposta_compra: "Proposta de compra (assinatura por link e código no WhatsApp)",
  locacao: "Locação (esteira do corretor, gestora, contratos, pós-assinatura e comissão)",
  ajuda_max_locacao:
    "Ajuda MAX na Locação (acompanha a Locação; desligue só para tirar o balão desta imobiliária)",
};

/**
 * Módulos ligados por padrão (t_8fd40b23): sem linha em organization_modules = ligado; só a linha com
 * enabled=false desliga. O banco repete a regra em ajuda_max_locacao_enabled() (que ainda exige a Locação).
 */
export const MODULOS_LIGADOS_POR_PADRAO: readonly OrganizationModule[] = ["ajuda_max_locacao"];

/** Estado do interruptor na tela Módulos a partir das linhas de organization_modules. */
export function moduloLigado(
  rows: readonly { organization_id: string; module: string; enabled: boolean }[],
  organizationId: string,
  module: OrganizationModule,
): boolean {
  const linha = rows.find((r) => r.organization_id === organizationId && r.module === module);
  if (!linha) return MODULOS_LIGADOS_POR_PADRAO.includes(module);
  return linha.enabled === true;
}

export type OrganizationSummary = OrganizationRow & {
  logoUrl: string | null;
  membros: number;
  administradores: number;
  modulos: Record<OrganizationModule, boolean>;
};

export type TotaisPlataforma = {
  ativas: number;
  suspensas: number;
  /** Pessoas distintas com vínculo ativo em imobiliária real (quem está em duas conta uma vez). */
  usuarios: number;
  semAdmin: number;
  /** Quantas imobiliárias de teste ficaram de fora dos números. */
  teste: number;
};

/**
 * Totais do Painel da Plataforma (t_222ac343). Regra única: imobiliária de teste (`eh_teste`) não entra
 * em nenhum card; pessoa que só tem vínculo em imobiliária de teste não conta; pessoa com vínculo em
 * imobiliária real conta uma vez. Sem `vinculos`, soma `membros` das imobiliárias reais (aproximação usada
 * só na exibição filtrada da homologação).
 */
export function totaisPlataforma(
  orgs: readonly Pick<
    OrganizationSummary,
    "id" | "status" | "eh_teste" | "administradores" | "membros"
  >[],
  vinculos?: readonly { organization_id: string; user_id: string }[],
): TotaisPlataforma {
  const reais = orgs.filter((o) => !o.eh_teste);
  const idsReais = new Set(reais.map((o) => o.id));
  const usuarios = vinculos
    ? new Set(vinculos.filter((v) => idsReais.has(v.organization_id)).map((v) => v.user_id)).size
    : reais.reduce((s, o) => s + o.membros, 0);
  return {
    ativas: reais.filter((o) => o.status === "ativa").length,
    suspensas: reais.filter((o) => o.status !== "ativa").length,
    usuarios,
    semAdmin: reais.filter((o) => o.administradores === 0).length,
    teste: orgs.length - reais.length,
  };
}

export type PainelOrganizacoes = { organizacoes: OrganizationSummary[]; totais: TotaisPlataforma };

/** Mensagem clara para erros comuns do banco (sem expor detalhes internos). */
export function friendlyOrgError(message: string): string {
  if (/organizations_slug_key|duplicate key.*slug/i.test(message))
    return "Já existe uma imobiliária com esse identificador.";
  if (/organizations_cnpj_unique/i.test(message)) return "Já existe uma imobiliária com esse CNPJ.";
  // Motivo específico antes do código genérico: a recusa da agência legada também usa 42501.
  if (/agencia legada/i.test(message)) return "A agência original não pode ser suspensa por aqui.";
  if (/super-admin da plataforma|42501/i.test(message))
    return "Somente o super-admin da plataforma pode fazer isso.";
  if (/nao encontrada|P0002/i.test(message)) return "Imobiliária não encontrada.";
  if (/check constraint|23514/i.test(message))
    return "Dados inválidos (confira CNPJ, cores e identificador).";
  return message;
}
