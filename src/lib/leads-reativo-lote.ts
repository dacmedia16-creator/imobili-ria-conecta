// t_fee4419c (F3b): tela do lote da Reativação (SPEC 6238, "Experiência do corretor").
// Só formato de tela: toda regra (elegibilidade, saldo, revisão, trava) é do banco
// (lead_reativo_lote_previa / _iniciar / _estado). Nada aqui decide quem pode receber mensagem.

export type OpcaoLote = { id: string; nome: string; data_arquivo: string | null };
export type SelecionadoLote = { id: string; nome: string; primeira: string; lembrete: string };
export type PreviaLote = {
  opcoes: OpcaoLote[];
  exclusoes: Record<string, number>;
  selecionados: SelecionadoLote[];
  saldo: number;
  impedimento: string | null;
  revisao: string | null;
};
export type ChipLote = {
  pausado: boolean;
  proximo_em: string | null;
  limite: number;
  usados: number;
};
export type EstadoLote = {
  lote: string | null;
  total: number;
  restantes: number;
  bloqueados: number;
  aceitos: number;
  falhas: number;
  inconclusivos: number;
  comprometidos: number;
  chips: ChipLote[];
  estado: string;
  proxima: string | null;
  motivos: Record<string, number>;
};
/** Resposta de previa/iniciar quando o banco recusa antes de dar números (só o motivo). */
export type RecusaLote = { impedimento: string };

/** Erro de chamada do lote. `semAcesso` = 42501 (outro titular, sessão trocada, outra imobiliária). */
export class ErroLote extends Error {
  code: string;
  semAcesso: boolean;
  constructor(mensagem: string, code = "") {
    super(mensagem);
    this.name = "ErroLote";
    this.code = code;
    this.semAcesso = code === "42501";
  }
}

const obj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new ErroLote("Resposta do lote incompleta.");
  return v;
};
const texto = (v: unknown): string => {
  if (typeof v !== "string") throw new ErroLote("Resposta do lote incompleta.");
  return v;
};
const contagens = (v: unknown): Record<string, number> => {
  if (v === undefined || v === null) return {};
  if (!obj(v)) throw new ErroLote("Resposta do lote incompleta.");
  const r: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) r[k] = num(n);
  return r;
};

/** Prévia ou recusa. Formato inesperado = erro de leitura (nunca "lista vazia"). */
export function normalizarPrevia(v: unknown): PreviaLote | RecusaLote {
  if (!obj(v)) throw new ErroLote("Resposta do lote incompleta.");
  if (!("opcoes" in v)) {
    if (typeof v.impedimento === "string") return { impedimento: v.impedimento };
    throw new ErroLote("Resposta do lote incompleta.");
  }
  if (!Array.isArray(v.opcoes) || !Array.isArray(v.selecionados))
    throw new ErroLote("Resposta do lote incompleta.");
  return {
    opcoes: v.opcoes.map((o) => {
      if (!obj(o)) throw new ErroLote("Resposta do lote incompleta.");
      return {
        id: texto(o.id),
        nome: texto(o.nome),
        data_arquivo: typeof o.data_arquivo === "string" ? o.data_arquivo : null,
      };
    }),
    exclusoes: contagens(v.exclusoes),
    selecionados: v.selecionados.map((s) => {
      if (!obj(s)) throw new ErroLote("Resposta do lote incompleta.");
      return {
        id: texto(s.id),
        nome: texto(s.nome),
        primeira: texto(s.primeira),
        lembrete: texto(s.lembrete),
      };
    }),
    saldo: num(v.saldo),
    impedimento: typeof v.impedimento === "string" ? v.impedimento : null,
    revisao: typeof v.revisao === "string" ? v.revisao : null,
  };
}

export const ehPrevia = (p: PreviaLote | RecusaLote): p is PreviaLote => "opcoes" in p;

/** Estado do lote, ou recusa (iniciar pode devolver só o impedimento). */
export function normalizarEstado(v: unknown): EstadoLote | RecusaLote {
  if (!obj(v)) throw new ErroLote("Resposta do lote incompleta.");
  if (!("estado" in v)) {
    if (typeof v.impedimento === "string") return { impedimento: v.impedimento };
    throw new ErroLote("Resposta do lote incompleta.");
  }
  const chips = v.chips === null || v.chips === undefined ? [] : v.chips;
  if (!Array.isArray(chips)) throw new ErroLote("Resposta do lote incompleta.");
  return {
    lote: typeof v.lote === "string" ? v.lote : null,
    total: num(v.total),
    restantes: num(v.restantes),
    bloqueados: num(v.bloqueados),
    aceitos: num(v.aceitos),
    falhas: num(v.falhas),
    inconclusivos: num(v.inconclusivos),
    comprometidos: num(v.comprometidos),
    chips: chips.map((c) => {
      if (!obj(c)) throw new ErroLote("Resposta do lote incompleta.");
      return {
        pausado: c.pausado === true,
        proximo_em: typeof c.proximo_em === "string" ? c.proximo_em : null,
        limite: num(c.limite),
        usados: num(c.usados),
      };
    }),
    estado: texto(v.estado),
    proxima: typeof v.proxima === "string" ? v.proxima : null,
    motivos: contagens(v.motivos),
  };
}
export const ehEstado = (e: EstadoLote | RecusaLote): e is EstadoLote => "estado" in e;

export const LIMITE_LOTE = 50;

// ---------------------------------------------------------------------------------------------
// Impedimentos: motivo claro + saída. "vazio" não é erro (nada marcado ainda).
export type Impedimento = { motivo: string; saida: string };
const IMPEDIMENTOS: Record<string, Impedimento> = {
  titular: {
    motivo:
      "Só o responsável pela reativação pode iniciar os envios. Confira se entrou com o seu usuário.",
    saida: "Conferir novamente",
  },
  preparo: {
    motivo: "O preparo dos envios ainda não está pronto. Nada foi enviado.",
    saida: "Conferir novamente",
  },
  fonte: {
    motivo: "Não foi possível comprovar agora a lista de arquivados da C2S. Nada foi enviado.",
    saida: "Conferir novamente",
  },
  conciliacao: {
    motivo: "A contagem dos 50 envios do lote não bate. Nada será enviado até conferir.",
    saida: "Conferir novamente",
  },
  configuracao: {
    motivo:
      "A configuração dos envios está fora das regras (intervalo, limite ou lembrete). Nada foi enviado.",
    saida: "Conferir novamente",
  },
  canal: {
    motivo:
      "O canal oficial da Victoria nesta imobiliária ainda não está liberado. Nada foi enviado.",
    saida: "Conferir novamente",
  },
  limite: {
    motivo: "Esta seleção passa do que ainda cabe no lote de 50 clientes.",
    saida: "Desmarque alguns clientes",
  },
  lote_fechado: {
    motivo: "O lote já foi iniciado e não pode ser ampliado.",
    saida: "Ver o lote atual",
  },
  revisao: {
    motivo: "A conferência ficou antiga ou algo mudou desde que você a viu. Nada foi enviado.",
    saida: "Conferir novamente",
  },
  exclusao: {
    motivo: "Um cliente marcado deixou de poder receber a mensagem.",
    saida: "Tirar da seleção",
  },
  desligado: {
    motivo: "Os envios da reativação estão desligados nesta imobiliária. Nada será enviado.",
    saida: "Conferir novamente",
  },
};
export function descreverImpedimento(codigo: string): Impedimento {
  return (
    IMPEDIMENTOS[codigo] ?? {
      motivo: "Não foi possível liberar os envios agora. Nada foi enviado.",
      saida: "Conferir novamente",
    }
  );
}
/** Impedimentos que não adiantam conferir de novo agora (nenhum botão ativo). */
export const DESLIGADO = "desligado";

export const MOTIVOS_EXCLUSAO: Record<string, string> = {
  arquivo: "não estão mais arquivados na C2S (ou arquivados há mais de 6 meses)",
  telefone: "sem WhatsApp válido",
  base: "sem base de contato vigente",
  historico: "já receberam a primeira abordagem",
  recusa: "pediram para não receber",
  conflito: "cadastro repetido ou em conflito",
  atendimento: "em atendimento ou fora das regras",
  modelo: "texto sem modelo aprovado",
};
export const rotuloExclusao = (m: string) => MOTIVOS_EXCLUSAO[m] ?? "fora das regras de envio";

// ---------------------------------------------------------------------------------------------
// Datas em São Paulo (a tela nunca promete horário de entrega: só a próxima oportunidade conhecida).
const SP = "America/Sao_Paulo";
const diaSP = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: SP });

export function dataCurta(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR", { timeZone: SP });
}

/** "hoje às 9h", "amanhã às 9h", "segunda às 9h". */
export function proximaOportunidade(iso: string | null, agora: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: SP,
    hour: "numeric",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const h = Number(partes.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const m = partes.find((p) => p.type === "minute")?.value ?? "00";
  const hora = m === "00" ? `${h}h` : `${h}h${m}`;
  const alvo = diaSP(d);
  const amanha = new Date(agora.getTime() + 24 * 3600 * 1000);
  let dia: string;
  if (alvo === diaSP(agora)) dia = "hoje";
  else if (alvo === diaSP(amanha)) dia = "amanhã";
  else dia = d.toLocaleDateString("pt-BR", { timeZone: SP, weekday: "long" }).replace("-feira", "");
  return `${dia} às ${hora}`;
}

export type SituacaoLote = {
  texto: string;
  dica: string;
  tom: "slate" | "amber" | "green" | "red";
};

/** O que o corretor lê no cartão "Lote atual". Espera por janela/cota/intervalo não é falha. */
export function situacaoLote(e: EstadoLote, agora: Date = new Date()): SituacaoLote {
  const prox = proximaOportunidade(e.proxima, agora);
  switch (e.estado) {
    case "horario":
      return {
        texto: `Aguardando horário${prox ? ` · ${prox}` : ""}`,
        dica: "Os envios saem de segunda a sábado, das 9h às 19h. Esperar não é falha.",
        tom: "amber",
      };
    case "intervalo":
      return {
        texto: "Aguardando intervalo",
        dica: `Entre uma mensagem e outra há uma pausa de poucos minutos${prox ? ` · próxima oportunidade ${prox}` : ""}.`,
        tom: "amber",
      };
    case "cota":
      return {
        texto: "Cota de hoje atingida",
        dica: `O limite do dia de cada chip foi usado${prox ? ` · volta ${prox}` : ""}.`,
        tom: "amber",
      };
    case "pausa":
      return {
        texto: "Chip pausado",
        dica: "Quando o chip voltar, os envios continuam de onde pararam.",
        tom: "amber",
      };
    case "andamento":
      return {
        texto: "Em andamento",
        dica: "Os envios saem aos poucos, sem pressa.",
        tom: "green",
      };
    case "encerrado":
      return {
        texto: "Encerrado",
        dica: "Todos os clientes do lote já foram tratados.",
        tom: "slate",
      };
    case "selecao":
      return {
        texto: "Nenhum lote iniciado",
        dica: "Escolha os clientes em “+ Selecionar arquivados”.",
        tom: "slate",
      };
    default:
      return {
        texto: "Envios parados",
        dica: descreverImpedimento(e.estado).motivo,
        // Preparo ainda não pronto é espera, não falha.
        tom: e.estado === "preparo" ? "amber" : "red",
      };
  }
}

/** Resumo de cota por chip, sem número de telefone: "Chip 1 · 3 de 15 hoje". */
export const linhaChip = (c: ChipLote, i: number) =>
  `Chip ${i + 1} · ${c.pausado ? "pausado" : `${c.usados} de ${c.limite} hoje`}`;

// ---------------------------------------------------------------------------------------------
/** Mesma seleção (como conjunto)? Usado para saber se a prévia ainda vale. */
export function mesmoConjunto(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

/** Seqüência para a prévia: resposta antiga que chega por último é descartada. */
export function criarSequencia() {
  let atual = 0;
  return {
    proximo: () => ++atual,
    vale: (n: number) => n === atual,
    invalidar: () => {
      atual++;
    },
  };
}

/**
 * Pode iniciar? Só com prévia válida (sem impedimento), não vazia, atual (mesmo conjunto marcado
 * agora, sem consulta em andamento) e sem início em curso. Devolve o motivo quando não pode.
 */
export function motivoParaIniciar(a: {
  marcados: readonly string[];
  previa: PreviaLote | null;
  idsDaPrevia: readonly string[];
  consultando: boolean;
  iniciando: boolean;
  desligado: boolean;
  loteIniciado: boolean;
}): string | null {
  if (a.desligado) return descreverImpedimento(DESLIGADO).motivo;
  if (a.loteIniciado) return "O lote já foi iniciado. Acompanhe em “Lote atual”.";
  if (a.iniciando) return "Iniciando… aguarde.";
  if (a.marcados.length === 0) return "Marque pelo menos um cliente para ver a prévia.";
  if (a.consultando || !a.previa || !mesmoConjunto(a.marcados, a.idsDaPrevia))
    return "Conferindo a seleção…";
  if (a.previa.impedimento && a.previa.impedimento !== "vazio")
    return descreverImpedimento(a.previa.impedimento).motivo;
  if (!a.previa.revisao || a.previa.selecionados.length === 0)
    return "A prévia não está pronta. Confira novamente.";
  return null;
}
