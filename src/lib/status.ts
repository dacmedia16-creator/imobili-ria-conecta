import type { DocumentRow, PartyRow, PaymentRow, SaleRow } from "@/lib/database.types";
import { fichaFaltando, mensagemFichaFaltando, type FichaVenda } from "@/lib/ficha-imovel";

export type SaleStatus =
  | "rascunho"
  | "enviada_revisao"
  | "devolvida_ajuste"
  | "aprovada_gestor"
  | "enviada_juridico"
  | "em_elaboracao_contrato"
  | "contrato_conferencia_gestor"
  | "contrato_conferencia_corretor"
  | "contrato_ok_corretor"
  | "aguardando_assinatura"
  | "contrato_assinado"
  | "ocorrencia_pendente"
  | "ocorrencia_analise_financeiro"
  | "ocorrencia_devolvida_gestor"
  | "ocorrencia_concluida"
  | "arquivada"
  | "cancelada";

export const STATUS_LABEL: Record<SaleStatus, string> = {
  rascunho: "Rascunho",
  enviada_revisao: "Enviada para revisão",
  devolvida_ajuste: "Devolvida para ajuste",
  aprovada_gestor: "Aprovada pelo gestor",
  enviada_juridico: "Enviada ao jurídico",
  em_elaboracao_contrato: "Em elaboração de contrato",
  contrato_conferencia_gestor: "Contrato — conferência do gestor",
  contrato_conferencia_corretor: "Contrato — conferência do corretor",
  contrato_ok_corretor: "Contrato aprovado pelo corretor",
  aguardando_assinatura: "Aguardando assinatura",
  contrato_assinado: "Contrato assinado",
  ocorrencia_pendente: "Ocorrência pendente",
  ocorrencia_analise_financeiro: "Ocorrência em análise (Financeiro)",
  ocorrencia_devolvida_gestor: "Ocorrência devolvida ao gestor",
  ocorrencia_concluida: "Ocorrência concluída",
  arquivada: "Arquivada",
  cancelada: "Cancelada",
};

export const STATUS_TONE: Record<SaleStatus, string> = {
  rascunho: "bg-muted text-muted-foreground",
  enviada_revisao: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  devolvida_ajuste: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  aprovada_gestor: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  enviada_juridico: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  em_elaboracao_contrato: "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
  contrato_conferencia_gestor: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  contrato_conferencia_corretor: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  contrato_ok_corretor: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  aguardando_assinatura: "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200",
  contrato_assinado: "bg-emerald-200 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100",
  // A cor acompanha quem precisa agir: pendente e devolvida ficam com o Gestor.
  ocorrencia_pendente: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  ocorrencia_analise_financeiro:
    "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
  ocorrencia_devolvida_gestor: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  ocorrencia_concluida: "bg-green-200 text-green-900 dark:bg-green-900 dark:text-green-100",
  arquivada: "bg-muted text-muted-foreground",
  cancelada: "bg-destructive/15 text-destructive",
};

/**
 * Classificação de negócio em 4 grupos (Etapa 1 do PLANO_SIMPLES_DASHBOARDS_RELATORIOS_ADM_MAX.md)
 * — "quantas vendas estão em andamento vs. confirmadas", a pergunta que motivou o plano. Não usada
 * em nenhum dashboard/RPC ainda (isso é etapa futura, decidida depois desta entrega); existe aqui
 * só como fonte única, pura e testável.
 *
 * `Record<SaleStatus, GrupoVenda>` em vez de switch/if: se o enum `SaleStatus` ganhar um valor novo
 * sem entrar neste objeto, o TypeScript recusa compilar (erro "Property '...' is missing"). Isso é
 * o que garante a exaustividade em tempo de compilação — nenhum status pode ficar de fora
 * silenciosamente. `classificarGrupoVenda` ainda lança erro em runtime se, mesmo assim, chegar um
 * valor fora do enum (ex.: um cast indevido de string solta em outro lugar do código) — sem esse
 * guard, `objeto[chaveInexistente]` retornaria `undefined` sem avisar ninguém.
 */
export type GrupoVenda = "preparacao" | "futura" | "confirmada" | "encerrada";

export const GRUPO_VENDA_LABEL: Record<GrupoVenda, string> = {
  preparacao: "Em preparação",
  futura: "Venda futura",
  confirmada: "Venda confirmada",
  encerrada: "Encerrada sem venda",
};

/**
 * Regras de negócio confirmadas (não são suposição minha):
 * - `ocorrencia_devolvida_gestor` fica CONFIRMADA — a venda já tem contrato assinado; a devolução
 *   da ocorrência é pendência operacional, não cancelamento. Corrige o mesmo erro que hoje existe
 *   no funil operacional. Indicadores comerciais históricos usam a fonte canônica separada.
 * - `devolvida_ajuste` fica FUTURA, não preparação — a venda já saiu das mãos do corretor pelo
 *   menos uma vez (foi enviada ao gestor); `rascunho` é o único status que nunca foi enviado.
 */
const GRUPO_VENDA_POR_STATUS: Record<SaleStatus, GrupoVenda> = {
  rascunho: "preparacao",

  enviada_revisao: "futura",
  devolvida_ajuste: "futura",
  aprovada_gestor: "futura",
  enviada_juridico: "futura",
  em_elaboracao_contrato: "futura",
  contrato_conferencia_gestor: "futura",
  contrato_conferencia_corretor: "futura",
  contrato_ok_corretor: "futura",
  aguardando_assinatura: "futura",

  contrato_assinado: "confirmada",
  ocorrencia_pendente: "confirmada",
  ocorrencia_analise_financeiro: "confirmada",
  ocorrencia_devolvida_gestor: "confirmada",
  ocorrencia_concluida: "confirmada",

  cancelada: "encerrada",
  arquivada: "encerrada",
};

/** Único ponto de acesso à classificação — nunca ler `GRUPO_VENDA_POR_STATUS` direto, pra manter o
 * guard de runtime como parte do contrato da função. */
export function classificarGrupoVenda(status: SaleStatus): GrupoVenda {
  const grupo = GRUPO_VENDA_POR_STATUS[status];
  if (!grupo) {
    // Nunca deveria acontecer com um SaleStatus de verdade (o Record acima é exaustivo) — só
    // dispara se alguém passar um valor fora do enum via cast (`as SaleStatus`) em outro lugar.
    throw new Error(`classificarGrupoVenda: status de venda sem grupo definido: "${status}"`);
  }
  return grupo;
}

/**
 * Reagrupa uma contagem por status bruto (ex.: o campo `funil` de `dashboard_stats()`, que é
 * `jsonb_object_agg(status, count(*))` agrupado por `sales.status` no banco) nos 4 grupos de
 * negócio. Usada pelo funil geral do dashboard (Etapa 2A do plano de dashboards) — não lê nem
 * agrega nada sozinha, só redistribui contagens que a RPC já trouxe.
 *
 * Soma-preservante por construção: cada status de `contagemPorStatus` cai em exatamente um dos 4
 * acumuladores (`classificarGrupoVenda` é exaustivo e nunca falha silenciosamente), então
 * `Object.values(resultado).reduce(soma) === Object.values(contagemPorStatus).reduce(soma)`.
 */
export function agruparContagemPorGrupoVenda(
  contagemPorStatus: Record<string, number>,
): Record<GrupoVenda, number> {
  const totais: Record<GrupoVenda, number> = {
    preparacao: 0,
    futura: 0,
    confirmada: 0,
    encerrada: 0,
  };
  for (const [status, quantidade] of Object.entries(contagemPorStatus)) {
    const grupo = classificarGrupoVenda(status as SaleStatus);
    totais[grupo] += quantidade;
  }
  return totais;
}

/** Agrupa os status granulares nas 6 macro-etapas do fluxo, para exibir um stepper visual. */
export type FlowStageKey =
  "corretor" | "gestor" | "juridico" | "contrato" | "financeiro" | "concluida";
export const FLOW_STAGES: { key: FlowStageKey; label: string; statuses: SaleStatus[] }[] = [
  { key: "corretor", label: "Corretor", statuses: ["rascunho", "devolvida_ajuste"] },
  { key: "gestor", label: "Gestor", statuses: ["enviada_revisao"] },
  {
    key: "juridico",
    label: "Jurídico",
    statuses: ["aprovada_gestor", "enviada_juridico", "em_elaboracao_contrato"],
  },
  {
    key: "contrato",
    label: "Contrato / assinatura",
    statuses: [
      "contrato_conferencia_gestor",
      "contrato_conferencia_corretor",
      "contrato_ok_corretor",
      "aguardando_assinatura",
      "contrato_assinado",
    ],
  },
  {
    key: "financeiro",
    label: "Financeiro",
    statuses: [
      "ocorrencia_pendente",
      "ocorrencia_analise_financeiro",
      "ocorrencia_devolvida_gestor",
    ],
  },
  { key: "concluida", label: "Concluída", statuses: ["ocorrencia_concluida"] },
];

/** true quando o status atual representa uma devolução (algo precisa ser corrigido antes de seguir) */
export function isReturnStatus(status: SaleStatus): boolean {
  return status === "devolvida_ajuste" || status === "ocorrencia_devolvida_gestor";
}

export function flowStageIndex(status: SaleStatus): number {
  return FLOW_STAGES.findIndex((s) => s.statuses.includes(status));
}

/** Quantos dias faz desde `sinceIso`, e um rótulo/tom prontos para exibir como indicador de "tempo parado". */
export type AgingLimites = { atencao: number; cobrar: number };

export function agingInfo(
  sinceIso: string,
  limites: AgingLimites = { atencao: 3, cobrar: 6 },
): {
  dias: number;
  label: string;
  tone: "muted" | "amber" | "destructive";
} {
  const dias = Math.max(
    0,
    Math.floor((Date.now() - new Date(sinceIso).getTime()) / (1000 * 60 * 60 * 24)),
  );
  const label = dias === 0 ? "hoje" : dias === 1 ? "há 1 dia" : `há ${dias} dias`;
  const tone = dias >= limites.cobrar ? "destructive" : dias >= limites.atencao ? "amber" : "muted";
  return { dias, label, tone };
}

/** Filtro "Na esteira": vendas abertas que ainda não chegaram ao contrato assinado. */
export const ESTEIRA_FILTER = "esteira";
export const ESTEIRA_STATUSES: SaleStatus[] = [
  "rascunho",
  "enviada_revisao",
  "devolvida_ajuste",
  "aprovada_gestor",
  "enviada_juridico",
  "em_elaboracao_contrato",
  "contrato_conferencia_gestor",
  "contrato_conferencia_corretor",
  "contrato_ok_corretor",
  "aguardando_assinatura",
];
/** Filtro "Vendidos": contrato assinado, em qualquer etapa depois da assinatura. */
export const VENDIDOS_FILTER = "vendidos";
export const VENDIDOS_STATUSES: SaleStatus[] = [
  "contrato_assinado",
  "ocorrencia_pendente",
  "ocorrencia_analise_financeiro",
  "ocorrencia_devolvida_gestor",
  "ocorrencia_concluida",
];
/** Na esteira, as cores contam dias parados na etapa: até 7 em dia, 8 a 20 atenção, 21+ cobrar. */
export const ESTEIRA_AGING_LIMITES: AgingLimites = { atencao: 8, cobrar: 21 };

export type DocGrupo = "pessoal" | "imovel" | "outros";
export const DOC_GRUPO_LABEL: Record<DocGrupo, string> = {
  pessoal: "Documentos pessoais",
  imovel: "Documentos do imóvel",
  outros: "Outros documentos",
};

// Compradores e vendedores são em número livre (comprador_1, comprador_2, comprador_3, ...) —
// o corretor pode adicionar quantos precisar, não só os 2 de cada lado que existiam antes.
export type DocParte =
  `comprador_${number}` | `vendedor_${number}` | "imovel" | "outros" | "juridico";

const PARTE_FIXA_LABEL: Record<"imovel" | "outros" | "juridico", string> = {
  imovel: "Documentos do Imóvel",
  outros: "Outros",
  juridico: "Certidões (Jurídico)",
};

/** Rótulo de exibição para qualquer "parte"/"papel" — comprador_N/vendedor_N num formato livre, mais os 3 fixos. */
export function parteLabel(parte: string): string {
  const m = parte.match(/^(comprador|vendedor)_(\d+)$/);
  if (m) {
    const tipo = m[1] === "comprador" ? "Cliente Comprador" : "Cliente Vendedor/Proprietário";
    return `${tipo} ${m[2]}`;
  }
  return (PARTE_FIXA_LABEL as Record<string, string>)[parte] ?? parte;
}

/** Pra qual "parte" base (sempre o nº 1 do mesmo tipo) um comprador_N/vendedor_N reaproveitaria documento — null se não se aplica (já é o 1º, ou não é comprador/vendedor). */
export function parteBase(parte: string): string | null {
  const m = parte.match(/^(comprador|vendedor)_(\d+)$/);
  if (!m || m[2] === "1") return null;
  return `${m[1]}_1`;
}

/** Ordena comprador_N/vendedor_N em ordem natural (vendedor antes de comprador, depois por número). */
export function parteSortKey(parte: string): [number, number] {
  const m = parte.match(/^(vendedor|comprador)_(\d+)$/);
  if (!m) return [99, 0];
  return [m[1] === "vendedor" ? 0 : 1, Number(m[2])];
}

/** Status a partir do qual a venda já passou pelo gestor e está (ou já esteve) nas mãos do jurídico.
 * Venda de Lançamento (modalidade) nunca passa pelo jurídico — sempre false pra ela, independente do
 * status (vai direto de rascunho pro financeiro). */
export function chegouAoJuridico(status: SaleStatus, modalidade?: string): boolean {
  if (modalidade === "lancamento") return false;
  return !["rascunho", "devolvida_ajuste", "enviada_revisao"].includes(status);
}

export type TipoPessoa = "fisica" | "juridica";

// `pessoa` restringe o documento a um tipo de parte (comprador_N/vendedor_N marcado como física ou
// jurídica na aba Partes) — sem o campo, o documento vale para os dois. Ver `docTypesPessoalPara`.
export const DOC_TYPES: {
  key: string;
  label: string;
  grupo: DocGrupo;
  obrigatorio?: boolean;
  pessoa?: TipoPessoa;
}[] = [
  { key: "rg", label: "RG", grupo: "pessoal", obrigatorio: true, pessoa: "fisica" },
  { key: "cpf", label: "CPF", grupo: "pessoal", obrigatorio: true, pessoa: "fisica" },
  { key: "cnh", label: "CNH (dispensa RG e CPF)", grupo: "pessoal", pessoa: "fisica" },
  {
    key: "certidao",
    label: "Certidão de nascimento ou casamento",
    grupo: "pessoal",
    obrigatorio: true,
    pessoa: "fisica",
  },
  {
    key: "comprovante_endereco",
    label: "Comprovante de endereço",
    grupo: "pessoal",
    obrigatorio: true,
  },
  {
    key: "cartao_cnpj",
    label: "Cartão CNPJ",
    grupo: "pessoal",
    obrigatorio: true,
    pessoa: "juridica",
  },
  {
    key: "ultima_alteracao_contratual",
    label: "Última Alteração Contratual",
    grupo: "pessoal",
    obrigatorio: true,
    pessoa: "juridica",
  },
  { key: "matricula", label: "Matrícula do imóvel", grupo: "imovel", obrigatorio: true },
  { key: "iptu", label: "IPTU", grupo: "imovel", obrigatorio: true },
  { key: "cnd_condominio", label: "CND do condomínio (se aplicável)", grupo: "imovel" },
  { key: "outros", label: "Outros documentos", grupo: "outros" },
];

/** Documentos do grupo "pessoal" que valem pra uma parte com esse tipo_pessoa — ponto único da
 * regra "PJ pede os mesmos documentos de física (RG/CPF/Certidão, do representante legal que
 * assina) MAIS Cartão CNPJ/Última Alteração Contratual (da empresa)". Física continua só com os
 * documentos sem `pessoa` marcado ou marcados como "fisica"; jurídica soma os dois grupos. */
export function docTypesPessoalPara(tipoPessoa: TipoPessoa): typeof DOC_TYPES {
  return DOC_TYPES.filter(
    (d) =>
      d.grupo === "pessoal" && (!d.pessoa || d.pessoa === tipoPessoa || tipoPessoa === "juridica"),
  );
}

/** Retorna o rótulo do responsável pela próxima ação de acordo com o status. */
export function proximoResponsavel(status: SaleStatus): { titulo: string; papel: string } {
  switch (status) {
    case "rascunho":
      return { titulo: "Aguardando envio do corretor", papel: "Corretor" };
    case "devolvida_ajuste":
      return { titulo: "Aguardando correção do corretor", papel: "Corretor" };
    case "enviada_revisao":
      return { titulo: "Aguardando revisão do gestor", papel: "Gestor" };
    case "aprovada_gestor":
    case "enviada_juridico":
      return { titulo: "Aguardando elaboração do jurídico", papel: "Jurídico" };
    case "em_elaboracao_contrato":
      return { titulo: "Contrato em elaboração", papel: "Jurídico" };
    case "contrato_conferencia_gestor":
      return { titulo: "Gestor conferindo o contrato", papel: "Gestor" };
    case "contrato_conferencia_corretor":
      return { titulo: "Corretor conferindo o contrato", papel: "Corretor" };
    case "contrato_ok_corretor":
      return { titulo: "Aguardando gestor liberar assinatura", papel: "Gestor" };
    case "aguardando_assinatura":
      return {
        titulo: "Aguardando assinatura e upload do contrato assinado",
        papel: "Gestor / Partes",
      };
    case "contrato_assinado":
      return { titulo: "Contrato assinado — gestor deve preencher a ocorrência", papel: "Gestor" };
    case "ocorrencia_pendente":
      return { titulo: "Ocorrência pendente de envio ao financeiro", papel: "Gestor" };
    case "ocorrencia_analise_financeiro":
      return { titulo: "Ocorrência em análise do financeiro", papel: "Financeiro" };
    case "ocorrencia_devolvida_gestor":
      return { titulo: "Ocorrência devolvida — ajustar e reenviar", papel: "Gestor" };
    case "ocorrencia_concluida":
      return { titulo: "Ocorrência concluída", papel: "—" };
    case "arquivada":
      return { titulo: "Venda arquivada", papel: "—" };
    case "cancelada":
      return { titulo: "Venda cancelada", papel: "—" };
  }
}

/** Papel(is) responsável(is) pela próxima ação em cada status — usado para destacar, na lista de
 * vendas, quais vendas estão esperando uma ação do usuário logado ("é a vez dele"). */
export type ResponsavelRole = "corretor" | "gestor" | "juridico" | "financeiro";
export type VezDeAgir = ResponsavelRole | "concluido";

export const VEZ_DE_AGIR_LABEL: Record<VezDeAgir, string> = {
  corretor: "Corretor",
  gestor: "Gestor",
  juridico: "Jurídico",
  financeiro: "Financeiro",
  concluido: "Processo concluído",
};

export function proximoResponsavelRoles(status: SaleStatus): ResponsavelRole[] {
  switch (status) {
    case "rascunho":
    case "devolvida_ajuste":
    case "contrato_conferencia_corretor":
      return ["corretor"];
    case "enviada_revisao":
    case "contrato_conferencia_gestor":
    case "contrato_ok_corretor":
    case "aguardando_assinatura":
    case "contrato_assinado":
    case "ocorrencia_pendente":
    case "ocorrencia_devolvida_gestor":
      return ["gestor"];
    case "aprovada_gestor":
    case "enviada_juridico":
    case "em_elaboracao_contrato":
      return ["juridico"];
    case "ocorrencia_analise_financeiro":
      return ["financeiro"];
    default:
      return [];
  }
}

/** Etiqueta resumida usada na lista para deixar explícito com quem está a próxima ação. */
export function vezDeAgir(status: SaleStatus): VezDeAgir {
  return proximoResponsavelRoles(status)[0] ?? "concluido";
}

/** Status pertencentes a uma fila, usado pelo filtro sem depender da página já carregada. */
export function statusDaVezDeAgir(responsavel: VezDeAgir): SaleStatus[] {
  return (Object.keys(STATUS_LABEL) as SaleStatus[]).filter(
    (status) => vezDeAgir(status) === responsavel,
  );
}

export const COMISSAO_PAPEIS: { key: string; label: string }[] = [
  { key: "corretor_captador", label: "Corretor captador" },
  { key: "indicador_captador", label: "Indicador do captador" },
  { key: "lider_captador", label: "Gestor/Team Leader do captador" },
  { key: "corretor_vendedor", label: "Corretor vendedor" },
  { key: "indicador_vendedor", label: "Indicador do vendedor" },
  { key: "lider_vendedor", label: "Gestor/Team Leader do vendedor" },
  { key: "gestor", label: "Gestor" },
  { key: "team_leader", label: "Team Leader" },
  { key: "coordenador_lancamento", label: "Coordenador (Lançamento)" },
  { key: "outro", label: "Outro" },
];

/** Subconjunto de COMISSAO_PAPEIS relevante pra divisão de comissão de uma venda de Lançamento —
 * não existe captador/vendedor/indicador ali, só corretor + Team Leader(s) + Coordenador. */
export const LANCAMENTO_COMISSAO_PAPEIS = COMISSAO_PAPEIS.filter((p) =>
  ["corretor_vendedor", "team_leader", "coordenador_lancamento", "outro"].includes(p.key),
);

/** Tipos de parceria externa que a Resumo pode sinalizar antes de a venda chegar à Ocorrência. */
export const PARCERIA_TIPOS: { key: string; label: string }[] = [
  { key: "imobiliaria_externa", label: "Imobiliária externa" },
  { key: "remax_externa", label: "Outra unidade RE/MAX" },
];

/** Canal que gerou a venda. Lista fixa (trava por CHECK em sales.midia/occurrences.midia) pra
 * "Instagram", "instagram", "Insta" não virarem categorias diferentes no relatório.
 * "C2S" saiu daqui mas continua válida no CHECK do banco — uma venda antiga já usa esse valor
 * e a decisão foi manter o dado como está em vez de apagar ou o formulário quebrar nela. */
export const MIDIA_OPTIONS: { key: string; label: string }[] = [
  { key: "Instagram", label: "Instagram" },
  { key: "Facebook", label: "Facebook" },
  { key: "Portal", label: "Portal (ZAP, Viva Real, OLX...)" },
  { key: "Site Remax", label: "Site RE/MAX" },
  { key: "Tráfego Pago", label: "Tráfego pago" },
  { key: "Indicação", label: "Indicação" },
  { key: "Placa", label: "Placa" },
  { key: "Imovelweb", label: "Imovelweb" },
  { key: "Chaves na Mão", label: "Chaves na Mão" },
  { key: "Outro", label: "Outro" },
];

/** Mídia é obrigatória para a venda sair do rascunho e para a ocorrência ir ao financeiro (o banco
 * também trava: gatilho trg_bloquear_avanco_a_midia). O rascunho continua salvando sem ela. */
export const MIDIA_OBRIGATORIA_MSG =
  "Informe a Mídia da venda (de onde veio o cliente) antes de enviar. Sem ela a venda não sai do rascunho.";
export const MIDIA_OCORRENCIA_OBRIGATORIA_MSG =
  "Informe a Mídia na Ocorrência (de onde veio o cliente) antes de enviar ao financeiro.";
export function midiaPreenchida(midia: string | null | undefined): boolean {
  return typeof midia === "string" && midia.trim() !== "";
}

/** Mídia "Outro" exige dizer de onde veio o cliente (sales.midia_outro_detalhe, pedido de Denis
 * 04/12, t_c15327e2). Mesma regra da trava do banco (bloquear_avanco_sem_midia): pelo menos 3
 * caracteres sem contar espaços. Só vale ao sair do rascunho; o rascunho salva sem ele. */
export const MIDIA_OUTRO = "Outro";
export const MIDIA_OUTRO_DETALHE_MIN = 3;
export const MIDIA_OUTRO_DETALHE_MAX = 120;
export const MIDIA_OUTRO_DETALHE_MSG =
  'Mídia "Outro": diga de onde veio o cliente no campo "Qual?" (pelo menos 3 letras) antes de enviar.';
export function midiaOutroDetalheValido(detalhe: string | null | undefined): boolean {
  return (
    typeof detalhe === "string" && detalhe.replace(/\s/g, "").length >= MIDIA_OUTRO_DETALHE_MIN
  );
}
/** true quando a Mídia é "Outro" e falta (ou é curto demais) o "Qual?". */
export function midiaOutroDetalheFalta(
  midia: string | null | undefined,
  detalhe: string | null | undefined,
): boolean {
  return midia === MIDIA_OUTRO && !midiaOutroDetalheValido(detalhe);
}
/** Texto da Mídia para exibir: "Outro — Feirão" quando há detalhe; o detalhe é ignorado nas outras. */
export function midiaComDetalhe(
  midia: string | null | undefined,
  detalhe: string | null | undefined,
): string | null {
  if (!midiaPreenchida(midia)) return null;
  const d = typeof detalhe === "string" ? detalhe.trim() : "";
  return midia === MIDIA_OUTRO && d ? `${MIDIA_OUTRO} — ${d}` : (midia as string);
}

export type Pendencia = { campo: string; mensagem: string };

const numeroFinanceiro = (valor: unknown): number => {
  const numero = Number(valor ?? 0);
  return Number.isFinite(numero) ? numero : 0;
};

// Digitar um valor de FGTS (> 0) liga a chave "FGTS Sim" no mesmo update; sem isso o valor era
// ignorado na composição e a venda ficava travada em "Ainda falta R$ ...". Valor 0/vazio não mexe
// na chave.
export function aplicarValorFgts(
  payment: Partial<PaymentRow>,
  valor: PaymentRow["fgts_valor"],
): Partial<PaymentRow> {
  const next: Partial<PaymentRow> = { ...payment, fgts_valor: valor };
  if (numeroFinanceiro(valor) > 0) next.fgts = true;
  return next;
}

/** Confere se os meios de pagamento detalhados fecham o valor negociado. */
export function calcularComposicaoPagamento(
  sale: Pick<SaleRow, "valor_negociado">,
  payment: Partial<PaymentRow> | null,
) {
  const valorVenda = numeroFinanceiro(sale?.valor_negociado);
  const tipo = payment?.tipo_pagamento ?? "vista";
  const total = Number(
    (
      numeroFinanceiro(payment?.entrada_valor) +
      numeroFinanceiro(payment?.parcela1_valor) +
      numeroFinanceiro(payment?.parcela2_valor) +
      numeroFinanceiro(payment?.pagamento_final_valor) +
      (payment?.fgts ? numeroFinanceiro(payment?.fgts_valor) : 0) +
      (tipo === "financiamento" ? numeroFinanceiro(payment?.financiamento_valor) : 0) +
      (tipo === "consorcio" ? numeroFinanceiro(payment?.consorcio_valor) : 0)
    ).toFixed(2),
  );
  return { tipo, valorVenda, total, diferenca: Number((valorVenda - total).toFixed(2)) };
}

export function validarComposicaoPagamento(
  sale: Pick<SaleRow, "valor_negociado">,
  payment: Partial<PaymentRow> | null,
): Pendencia[] {
  const { valorVenda, tipo, diferenca } = calcularComposicaoPagamento(sale, payment);
  if (valorVenda <= 0) return [];
  if (!payment) return [{ campo: "pagamento", mensagem: "Falta detalhar a forma de pagamento" }];

  const camposMonetarios: (keyof PaymentRow)[] = [
    "entrada_valor",
    "parcela1_valor",
    "parcela2_valor",
    "pagamento_final_valor",
    "fgts_valor",
    "financiamento_valor",
    "consorcio_valor",
  ];
  if (camposMonetarios.some((campo) => numeroFinanceiro(payment[campo]) < 0)) {
    return [{ campo: "pagamento", mensagem: "Os valores da composição não podem ser negativos" }];
  }

  if (tipo === "financiamento" && numeroFinanceiro(payment.financiamento_valor) <= 0) {
    return [{ campo: "pagamento", mensagem: "Informe o valor financiado" }];
  }
  if (tipo === "consorcio" && numeroFinanceiro(payment.consorcio_valor) <= 0) {
    return [{ campo: "pagamento", mensagem: "Informe o valor da carta de consórcio" }];
  }

  if (Math.abs(diferenca) <= 0.01) return [];

  const moeda = (valor: number) =>
    valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return [
    {
      campo: "pagamento",
      mensagem:
        diferenca > 0
          ? `A composição do pagamento está ${moeda(diferenca)} abaixo do valor da venda`
          : `A composição do pagamento está ${moeda(Math.abs(diferenca))} acima do valor da venda`,
    },
  ];
}

/** Toda checagem não-documental feita por validarProntaParaRevisao — mantém o total de checks em sincronia com a função. */
export const CHECKS_NAO_DOCUMENTAIS = [
  "imovel",
  "matricula",
  "endereco",
  "ficha",
  "midia",
  "vendedor",
  "comprador",
  "valor_negociado",
  "comissao",
  "pagamento",
] as const;

/** Partes do endereço exigidas antes de a venda seguir ao gestor/jurídico (CEP e complemento opcionais). */
export const ENDERECO_OBRIGATORIO = [
  { coluna: "imovel_logradouro", label: "Rua" },
  { coluna: "imovel_numero", label: "Número" },
  { coluna: "imovel_bairro", label: "Bairro" },
  { coluna: "imovel_cidade", label: "Cidade" },
  { coluna: "imovel_uf", label: "UF" },
] as const;

/** Colunas do endereço que faltam (vazias). Número aceita "S/N". */
export function enderecoFaltando(sale: Record<string, unknown> | null | undefined): string[] {
  return ENDERECO_OBRIGATORIO.filter(({ coluna }) => {
    const v = sale?.[coluna];
    return typeof v !== "string" || !v.trim();
  }).map(({ coluna }) => coluna);
}

export function mensagemEnderecoFaltando(colunas: string[]): string {
  const labels = ENDERECO_OBRIGATORIO.filter((c) => colunas.includes(c.coluna)).map((c) => c.label);
  return `Complete o endereço do imóvel (falta: ${labels.join(", ")}). Sem ele a venda não segue para o gestor e o jurídico.`;
}

// ---- E-mail obrigatório (opção B de Denis, 18/10/2026) ----
// Sem NOT NULL no banco: o e-mail é cobrado (1) no formulário, (2) aqui, como pendência ao enviar
// para revisão, e (3) no envio pela Clicksign. Vendas antigas sem e-mail continuam abrindo e sendo
// editadas; Lançamento fica fora (fluxo próprio, sem Clicksign nesta fase).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function emailValido(v: string | null | undefined): boolean {
  return EMAIL_RE.test((v ?? "").trim());
}

/** Vendedores/compradores que precisam de e-mail: os 2 papéis-base e quem já tem nome. */
export function partesQueExigemEmail(
  sale: Pick<SaleRow, "modalidade"> | null | undefined,
  parties: Record<string, Pick<PartyRow, "nome">>,
): string[] {
  if ((sale as { modalidade?: string | null })?.modalidade === "lancamento") return [];
  const set = new Set(["vendedor_1", "comprador_1"]);
  for (const p of Object.keys(parties))
    if (/^(vendedor|comprador)_\d+$/.test(p) && parties[p]?.nome) set.add(p);
  return [...set].sort();
}

/** Parceria externa precisa de e-mail (signatário possível na Clicksign). */
export function parceriaExigeEmail(sale: Partial<SaleRow> | null | undefined): boolean {
  return (
    (sale as { modalidade?: string | null })?.modalidade !== "lancamento" && !!sale?.parceria_tipo
  );
}

/** Quantos checks de e-mail a venda tem (entra no total do checklist). */
export function totalChecksEmail(
  sale: Partial<SaleRow> | null | undefined,
  parties: Record<string, Pick<PartyRow, "nome">>,
): number {
  return partesQueExigemEmail(sale as SaleRow, parties).length + (parceriaExigeEmail(sale) ? 1 : 0);
}

export function pendenciasEmail(
  sale: Partial<SaleRow> | null | undefined,
  parties: Record<string, Pick<PartyRow, "nome" | "email">>,
): Pendencia[] {
  const pend: Pendencia[] = [];
  for (const p of partesQueExigemEmail(sale as SaleRow, parties)) {
    const email = parties[p]?.email;
    if (!emailValido(email))
      pend.push({
        campo: `email_${p}`,
        mensagem: email?.trim()
          ? `E-mail inválido de ${parteLabel(p)}`
          : `Falta o e-mail de ${parteLabel(p)}`,
      });
  }
  if (parceriaExigeEmail(sale) && !emailValido(sale?.parceria_email))
    pend.push({
      campo: "parceria_email",
      mensagem: sale?.parceria_email?.trim()
        ? "E-mail inválido do parceiro"
        : "Falta o e-mail do corretor/imobiliária parceira",
    });
  return pend;
}

/**
 * Valida se a venda está pronta para ser enviada para revisão do gestor.
 * Retorna lista de pendências em português simples para o corretor.
 */
export function validarProntaParaRevisao(
  sale: SaleRow,
  parties: Record<string, PartyRow>,
  payment: PaymentRow | null,
  docs: DocumentRow[],
): Pendencia[] {
  const pend: Pendencia[] = [];

  // Imóvel
  if (!sale?.imovel_id && !sale?.codigo_interno)
    pend.push({ campo: "imovel", mensagem: "Falta identificar o imóvel (ID ou código interno)" });
  if (!sale?.matricula)
    pend.push({ campo: "matricula", mensagem: "Falta informar a matrícula do imóvel" });
  const faltaEndereco = enderecoFaltando(sale as unknown as Record<string, unknown>);
  if (faltaEndereco.length)
    pend.push({ campo: "endereco", mensagem: mensagemEnderecoFaltando(faltaEndereco) });
  // Ficha do imóvel (mesma regra da trava bloquear_avanco_sem_ficha_imovel; Lançamento não passa).
  if ((sale as { modalidade?: string | null })?.modalidade !== "lancamento") {
    const faltaFicha = fichaFaltando(sale as unknown as FichaVenda);
    if (faltaFicha.length)
      pend.push({ campo: "ficha", mensagem: mensagemFichaFaltando(faltaFicha) });
  }
  if (!midiaPreenchida(sale?.midia))
    pend.push({ campo: "midia", mensagem: "Falta informar a Mídia (de onde veio o cliente)" });
  else if (
    midiaOutroDetalheFalta(
      sale?.midia,
      (sale as { midia_outro_detalhe?: string | null } | null)?.midia_outro_detalhe,
    )
  )
    pend.push({
      campo: "midia_outro",
      mensagem: 'Mídia "Outro": falta dizer de onde veio o cliente (campo "Qual?")',
    });

  // Partes
  const vendedor = parties?.vendedor_1;
  if (!vendedor?.nome || !vendedor?.cpf_cnpj)
    pend.push({
      campo: "vendedor",
      mensagem: "Falta preencher pelo menos um vendedor/proprietário (nome + CPF)",
    });
  const comprador = parties?.comprador_1;
  if (!comprador?.nome || !comprador?.cpf_cnpj)
    pend.push({
      campo: "comprador",
      mensagem: "Falta preencher pelo menos um comprador (nome + CPF)",
    });
  pend.push(...pendenciasEmail(sale, parties));

  // Valores
  if (!sale?.valor_negociado || Number(sale.valor_negociado) <= 0)
    pend.push({ campo: "valor_negociado", mensagem: "Falta informar o valor negociado" });
  if (!sale?.percentual_comissao && !sale?.valor_total_comissao)
    pend.push({
      campo: "comissao",
      mensagem: "Falta informar o percentual ou o valor total da comissão",
    });
  if (
    !payment ||
    (!payment.entrada_valor &&
      !payment.parcela1_valor &&
      !payment.financiamento &&
      !payment.fgts &&
      !sale?.forma_pagamento)
  ) {
    pend.push({ campo: "pagamento", mensagem: "Falta informar a forma de pagamento" });
  } else {
    pend.push(...validarComposicaoPagamento(sale, payment));
  }

  // Docs obrigatórios — a CNH dispensa RG e CPF, já que contém as duas informações.
  // Os do grupo "pessoal" são exigidos de cada comprador/vendedor (pode haver quantos o corretor
  // adicionar), não só do 1º de cada — cada um precisa dos seus próprios documentos, e quais
  // documentos dependem do tipo_pessoa dessa parte (física pede RG/CPF/Certidão, jurídica pede
  // Cartão CNPJ/Última Alteração Contratual).
  const obrigatoriosImovel = DOC_TYPES.filter((d) => d.obrigatorio && d.grupo !== "pessoal");
  const partesPessoais = partesComExigenciaPessoal(parties, docs);
  for (const parte of partesPessoais) {
    const tipoPessoa: TipoPessoa =
      parties[parte]?.tipo_pessoa === "juridica" ? "juridica" : "fisica";
    for (const t of docTypesPessoalPara(tipoPessoa).filter((d) => d.obrigatorio)) {
      const substituiPorCnh = t.key === "rg" || t.key === "cpf";
      if (!temDocDoTipo(docs, t.key, parte)) {
        pend.push({
          campo: `doc_${t.key}_${parte}`,
          mensagem: `Falta enviar ${t.label} de ${parteLabel(parte)}${substituiPorCnh ? " (ou a CNH)" : ""}`,
        });
      }
    }
  }
  for (const t of obrigatoriosImovel) {
    if (!docs.some((d) => docSatisfazObrigatorio(d, t.key))) {
      pend.push({ campo: `doc_${t.key}`, mensagem: `Falta enviar ${t.label}` });
    }
  }

  return pend;
}

/**
 * Valida se todos os documentos obrigatórios já foram aprovados (não só enviados) — usado antes de
 * "Aprovar p/ jurídico": o gestor precisa ter revisado e aprovado cada um, não só recebido.
 *
 * `proprioGestor` (Denis 22/10/2026, t_83e2ee96): gestor/team leader mandando ao jurídico a venda que
 * ele mesmo criou ou da qual é o corretor não aprova os próprios documentos — basta estarem
 * enviados (recusado continua barrando). Venda de OUTRO corretor segue exigindo "aprovado".
 */
export function validarDocsAprovadosParaJuridico(
  parties: Record<string, PartyRow>,
  docs: DocumentRow[],
  proprioGestor = false,
): Pendencia[] {
  const pend: Pendencia[] = [];
  const obrigatoriosImovel = DOC_TYPES.filter((d) => d.obrigatorio && d.grupo !== "pessoal");
  const partesPessoais = partesComExigenciaPessoal(parties, docs);
  const aprovado = proprioGestor
    ? (s: string) => s !== "recusado"
    : (s: string) => s === "aprovado";
  const verbo = proprioGestor ? "enviar" : "aprovar";
  for (const parte of partesPessoais) {
    const tipoPessoa: TipoPessoa =
      parties[parte]?.tipo_pessoa === "juridica" ? "juridica" : "fisica";
    for (const t of docTypesPessoalPara(tipoPessoa).filter((d) => d.obrigatorio)) {
      const substituiPorCnh = t.key === "rg" || t.key === "cpf";
      if (!temDocDoTipo(docs, t.key, parte, aprovado)) {
        pend.push({
          campo: `doc_${t.key}_${parte}`,
          mensagem: `Falta ${verbo} ${t.label} de ${parteLabel(parte)}${substituiPorCnh ? " (ou a CNH)" : ""}`,
        });
      }
    }
  }
  for (const t of obrigatoriosImovel) {
    const substituiPorCnh = t.key === "rg" || t.key === "cpf";
    if (
      !docs.some(
        (d) => (d.tipo === t.key || (substituiPorCnh && d.tipo === "cnh")) && aprovado(d.status),
      )
    ) {
      pend.push({ campo: `doc_${t.key}`, mensagem: `Falta ${verbo} ${t.label}` });
    }
  }
  return pend;
}

/**
 * Comprador_N/vendedor_N que precisam ter seus próprios documentos pessoais obrigatórios (RG, CPF,
 * Certidão, Comprovante de endereço): os dois papéis-base (sempre) mais qualquer parte extra que já
 * tenha nome preenchido na aba Partes ou já tenha ao menos um documento enviado na aba Documentos —
 * o corretor pode adicionar tantos compradores/vendedores quanto precisar, e cada um conta.
 */
export function partesComExigenciaPessoal(
  parties: Record<string, Pick<PartyRow, "nome" | "tipo_pessoa">>,
  docs: { parte?: string | null }[],
): string[] {
  const base = ["vendedor_1", "comprador_1"];
  const extrasDeParties = Object.keys(parties).filter(
    // Parte vazia (sem nome, ou só espaços) não é cobrada: uma linha criada só com endereço/regime
    // pelo "Mesmo do 1º" não pode exigir documentos sozinha.
    (p) => /^(vendedor|comprador)_\d+$/.test(p) && !!parties[p]?.nome?.trim(),
  );
  const extrasDeDocs = docs
    .map((d) => d.parte)
    .filter((p): p is string => !!p && /^(vendedor|comprador)_\d+$/.test(p));
  return Array.from(new Set([...base, ...extrasDeParties, ...extrasDeDocs]));
}

/**
 * Um documento obrigatório conta como resolvido assim que enviado (não pode estar recusado).
 * A aprovação em si acontece depois, já com o gestor/jurídico revisando — exigir aprovação
 * aqui travaria o envio, já que só quem aprova é quem só entra na venda depois do envio.
 */
export function docSatisfazObrigatorio(
  doc: { tipo: string; status: string },
  tipoObrigatorio: string,
): boolean {
  const substituiPorCnh = tipoObrigatorio === "rg" || tipoObrigatorio === "cpf";
  return (
    (doc.tipo === tipoObrigatorio || (substituiPorCnh && doc.tipo === "cnh")) &&
    doc.status !== "recusado"
  );
}

/**
 * Existe um documento do tipo `tipoAlvo` (ou uma CNH, quando `tipoAlvo` for "rg"/"cpf" — a CNH
 * dispensa os dois) para a `parte` informada, cujo status passe em `aceitaStatus`.
 * Ponto único da regra "CNH substitui RG/CPF", reaproveitado tanto pelo indicador de bloco
 * completo quanto pelo badge "Dispensado" da tela de Documentos.
 */
export function temDocDoTipo(
  docs: { tipo: string; parte?: string | null; status: string }[],
  tipoAlvo: string,
  parte: string,
  aceitaStatus: (status: string) => boolean = (s) => s !== "recusado",
): boolean {
  const substituiPorCnh = tipoAlvo === "rg" || tipoAlvo === "cpf";
  return docs.some(
    (d) =>
      (d.tipo === tipoAlvo || (substituiPorCnh && d.tipo === "cnh")) &&
      (d.parte ?? "outros") === parte &&
      aceitaStatus(d.status),
  );
}

/** Mapeia cada parcela (1/2/3) de recebimento de comissão pro par de colunas de recebimento
 * efetivo correspondente em "occurrences" — mesmo padrão de nomenclatura das colunas de previsão. */
export const RECEBIDO_COLS: Record<number, { em: string; valor: string }> = {
  1: { em: "prev_recebimento_recebido_em", valor: "prev_recebimento_recebido_valor" },
  2: { em: "prev_recebimento2_recebido_em", valor: "prev_recebimento2_recebido_valor" },
  3: { em: "prev_recebimento3_recebido_em", valor: "prev_recebimento3_recebido_valor" },
};
