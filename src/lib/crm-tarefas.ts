// Tarefas do lead no CRM — 1ª entrega (t_e2f9a8f3, Denis 29/11). Lógica pura (sem tela/banco).
// O banco (migration 20270109120000_crm_lead_tarefas) é a proteção real: RLS = visibilidade do lead e
// escrita só pelas RPCs lead_tarefa_*.
import { FUNIL, funilDe, nomeEtapa, type Etapa } from "@/lib/crm";
import type { Lead } from "@/lib/leads";

export type LeadTarefa = {
  id: string;
  lead_id: string;
  titulo: string;
  prazo: string | null; // AAAA-MM-DD
  responsavel_id: string | null;
  concluida: boolean;
  concluida_em: string | null;
  criado_por: string | null;
  created_at: string;
};

/** Uma linha por lead, vinda de lead_tarefas_resumo (uma consulta para o quadro inteiro). */
export type ResumoTarefas = {
  lead_id: string;
  total: number;
  concluidas: number;
  proximo_prazo: string | null; // prazo pendente mais próximo
};

export type ProgressoCartao = {
  /** "tarefas": x de y; "etapa": sem tarefas, volta para a etapa do funil. */
  tipo: "tarefas" | "etapa";
  texto: string;
  pct: number;
  /** Cor da barra (classe Tailwind de fundo). */
  cor: string;
  aviso: string | null;
};

const COR_ETAPA: Record<Etapa, string> = {
  novo: "bg-red-500",
  em_atendimento: "bg-orange-500",
  visita_agendada: "bg-yellow-500",
  avaliacao: "bg-yellow-500",
  proposta: "bg-lime-500",
  acompanhamento: "bg-green-500",
  ganho: "bg-green-600",
  perdido: "bg-gray-400",
};

/**
 * Barra do cartão: "x de y" tarefas concluídas. Sem tarefas, mostra a etapa do funil ("Etapa 2 de 5",
 * Perdido fica cinza e cheio) com o aviso "sem tarefas" — como na maquete t_2928808c.
 */
export function progressoCartao(
  // etapa como texto: no CRM o lead pode estar em etapas só do funil de captação (acompanhamento/avaliacao).
  lead: { etapa: string; funil?: Lead["funil"] },
  r: Pick<ResumoTarefas, "total" | "concluidas"> | undefined,
): ProgressoCartao {
  if (r && r.total > 0) {
    const feitas = Math.min(r.concluidas, r.total);
    const pct = Math.round((feitas / r.total) * 100);
    return {
      tipo: "tarefas",
      texto: `${feitas} de ${r.total} ${r.total === 1 ? "tarefa" : "tarefas"}`,
      pct,
      cor: pct === 100 ? "bg-green-600" : "bg-primary",
      aviso: null,
    };
  }
  const f = funilDe(lead);
  const etapa = lead.etapa as Etapa;
  if (etapa === "perdido") {
    return {
      tipo: "etapa",
      texto: "Encerrado — perdido",
      pct: 100,
      cor: COR_ETAPA.perdido,
      aviso: "sem tarefas",
    };
  }
  const ativas = FUNIL[f].etapas.filter((e) => e !== "perdido");
  const i = Math.max(0, ativas.indexOf(etapa));
  return {
    tipo: "etapa",
    texto: `Etapa ${i + 1} de ${ativas.length} · ${nomeEtapa(f, etapa)}`,
    pct: Math.round(((i + 1) / ativas.length) * 100),
    cor: COR_ETAPA[etapa] ?? "bg-primary",
    aviso: "sem tarefas",
  };
}

export type EstadoPrazoTarefa = "vencida" | "hoje" | "amanha" | "ok";

/** Situação de um prazo (AAAA-MM-DD) em relação a hoje em São Paulo. */
export function estadoPrazoTarefa(prazo: string, hoje: string): EstadoPrazoTarefa {
  if (prazo < hoje) return "vencida";
  if (prazo === hoje) return "hoje";
  const [a, m, d] = hoje.split("-").map(Number);
  const amanha = new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
  return prazo === amanha ? "amanha" : "ok";
}

/** Há tarefa pendente vencida? (card em vermelho) */
export const temTarefaVencida = (r: ResumoTarefas | undefined, hoje: string) =>
  !!r?.proximo_prazo && r.proximo_prazo < hoje;

/** Texto curto do próximo prazo de tarefa no cartão. */
export function textoPrazoTarefa(prazo: string, hoje: string): string {
  const e = estadoPrazoTarefa(prazo, hoje);
  if (e === "vencida") {
    const dias = Math.round((Date.parse(hoje) - Date.parse(prazo)) / 86_400_000);
    return `Tarefa vencida há ${dias}d`;
  }
  if (e === "hoje") return "Tarefa para hoje";
  if (e === "amanha") return "Tarefa para amanhã";
  return `Tarefa até ${prazo.slice(8, 10)}/${prazo.slice(5, 7)}`;
}

/** Ordem da lista no detalhe: pendentes (prazo mais próximo primeiro, sem prazo no fim) e depois concluídas. */
export function ordenarTarefas(ts: LeadTarefa[]): LeadTarefa[] {
  return [...ts].sort((a, b) => {
    if (a.concluida !== b.concluida) return a.concluida ? 1 : -1;
    const pa = a.prazo ?? "9999-12-31";
    const pb = b.prazo ?? "9999-12-31";
    if (pa !== pb) return pa < pb ? -1 : 1;
    return a.created_at < b.created_at ? -1 : 1;
  });
}

/** Mexe na tarefa (concluir/excluir)? Só quem criou ou o responsável — o banco repete a regra. */
export const podeMexerTarefa = (
  t: Pick<LeadTarefa, "criado_por" | "responsavel_id">,
  userId?: string | null,
) => !!userId && (t.criado_por === userId || t.responsavel_id === userId);

/** Iniciais para o avatar sem foto ("Ana Ribeiro" -> "AR"). */
export function iniciais(nome: string | null | undefined): string {
  const partes = (nome ?? "").trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  return partes
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
}

/** Mapa lead_id -> resumo (para o quadro). */
export const mapaResumo = (rs: ResumoTarefas[]) => new Map(rs.map((r) => [r.lead_id, r]));
