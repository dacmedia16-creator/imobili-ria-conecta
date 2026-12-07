// t_75223afe (Denis 30/11/2026): reativação C2S; desde t_a740a3a1 é uma página própria ("Reativação").
// Quem vê é decidido no BANCO (lead_config.reativo_dono_id + policy zz_reativo_so_dono + RPCs
// lead_reativo_*). Aqui só formato de tela.

export type VendaReativacao = { corretor: string; data: string; valor: number | null };

export type PlacarReativo = {
  aptos_total: number | null;
  importados: number;
  enviados: number;
  lembretes: number;
  interesse: number;
  nao_ou_sair: number;
  sem_resposta: number;
  faltam_falar: number;
  falhas_envio: number;
  no_reativo: number;
  distribuidos: number;
  visita_agendada: number;
  proposta: number;
  ganho: number;
  perdido: number;
  vendas: number;
  vgv: number;
  vendidos: VendaReativacao[];
};

export function reais(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return v.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

/** Etiqueta mostrada ao corretor no lead distribuído (Denis 30/11: só "Reativação"). */
export const ETIQUETA_REATIVACAO = "Reativação";

// ---------------------------------------------------------------------------------------------
// t_a740a3a1 (Denis 30/11/2026, maquete aprovada): página própria "Reativação", fora do Painel.
// Os dados vêm de lead_reativo_pagina (só o dono); aqui só agrupamento e textos de tela.

/** Estado do aquecimento (lead_aquecer.estado); null = ainda na fila, sem mensagem. */
export type SituacaoAquecer =
  "enviando" | "enviado" | "lembrete" | "retomado" | "nao" | "optout" | "frio" | "falhou" | null;

export type ItemReativacao = {
  id: string;
  nome: string;
  anuncio_codigo: string | null;
  situacao: SituacaoAquecer;
  motivo: string | null;
  enviado_em: string | null;
  lembrete_em: string | null;
  respondeu_em: string | null;
  resumo: string | null;
  /** t_bc62f5dc: etapa do lead e nome do motivo de perda (descartado = "perdido"). Opcional: banco antigo não manda. */
  etapa?: string | null;
  motivo_perda?: string | null;
};

/** t_bc62f5dc: o dono descartou (etapa "perdido") — sai de "interesse" mesmo com o aquecimento em "retomado". */
export const descartado = (i: ItemReativacao) => i.etapa === "perdido";

export type GruposReativacao = {
  interesse: ItemReativacao[];
  aguardando: ItemReativacao[];
  semInteresse: ItemReativacao[];
  /** Dentro de "Aguardando": quantos já receberam a mensagem e quantos ainda estão na fila. */
  enviados: number;
  naFila: number;
};

/** 3 grupos da página: interesse no topo, aguardando, sem interesse / pediram para sair (só consulta). */
export function agruparReativacao(itens: ItemReativacao[]): GruposReativacao {
  const interesse = itens.filter((i) => i.situacao === "retomado" && !descartado(i));
  const semInteresse = itens.filter(
    (i) => descartado(i) || i.situacao === "nao" || i.situacao === "optout",
  );
  const aguardando = itens.filter(
    (i) =>
      !descartado(i) &&
      i.situacao !== "retomado" &&
      i.situacao !== "nao" &&
      i.situacao !== "optout",
  );
  return {
    interesse,
    aguardando,
    semInteresse,
    enviados: aguardando.filter((i) => i.situacao !== null && i.situacao !== "falhou").length,
    naFila: aguardando.filter((i) => i.situacao === null).length,
  };
}

const MOTIVO: Record<string, string> = {
  ja_comprou: "já comprou",
  desistiu: "desistiu",
  sem_interesse: "sem interesse",
  // t_7e41ecca: a pessoa se identificou como corretor/colega (não é comprador).
  corretor: "é corretor",
};

/** Etiqueta da situação de cada cliente (texto + cor do Pill). */
export function situacaoReativacao(i: ItemReativacao): {
  texto: string;
  tom: "amber" | "blue" | "slate" | "red" | "green";
} {
  if (descartado(i)) {
    return { texto: i.motivo_perda ? `Descartado · ${i.motivo_perda}` : "Descartado", tom: "red" };
  }
  switch (i.situacao) {
    case null:
      return { texto: "Ainda na fila", tom: "blue" };
    case "enviando":
    case "enviado":
      return { texto: "Mensagem enviada", tom: "amber" };
    case "lembrete":
      return { texto: "Lembrete enviado", tom: "amber" };
    case "frio":
      return { texto: "Sem resposta", tom: "slate" };
    case "falhou":
      return { texto: "Falha no envio", tom: "slate" };
    case "retomado":
      return { texto: "Respondeu com interesse", tom: "green" };
    case "nao":
      return {
        texto:
          i.motivo && MOTIVO[i.motivo] ? `Sem interesse · ${MOTIVO[i.motivo]}` : "Sem interesse",
        tom: "red",
      };
    case "optout":
      return { texto: "Pediu para sair", tom: "red" };
    default:
      return { texto: "—", tom: "slate" };
  }
}

/** Placar do alto da página (maquete aprovada): 5 números. */
export function placarPagina(
  p: PlacarReativo,
): { rotulo: string; valor: string; dica: string; tom: "blue" | "green" | "violet" }[] {
  const n = (v: number | null | undefined) => (v ?? 0).toLocaleString("pt-BR");
  return [
    {
      rotulo: "Mensagens enviadas",
      valor: n(p.enviados),
      dica: `de ${n(p.importados)} do lote`,
      tom: "blue",
    },
    { rotulo: "Interessados", valor: n(p.interesse), dica: "responderam que sim", tom: "green" },
    { rotulo: "Faltam falar", valor: n(p.faltam_falar), dica: "ainda na fila", tom: "blue" },
    { rotulo: "Vendas", valor: n(p.vendas), dica: "leads da reativação", tom: "violet" },
    { rotulo: "Valor vendido", valor: reais(p.vgv ?? 0), dica: "soma das vendas", tom: "violet" },
  ];
}

/** Painel/Meus leads/CRM: tira os leads que ainda estão no Reativo (ids vindos da página do dono). */
export function foraDoReativo<T extends { id: string }>(leads: T[], noReativo: Set<string>): T[] {
  return noReativo.size === 0 ? leads : leads.filter((l) => !noReativo.has(l.id));
}

// --- "Ver conversa" (t_a375b24e, Denis 30/11/2026) ------------------------------------------------

/** Quem falou, em português. A assistente aparece pelo nome configurado (padrão Victoria). */
export function autorConversa(autor: string, assistente: string): string {
  if (autor === "cliente") return "Cliente";
  if (autor === "ia") return assistente.trim() || "Victoria";
  return "Sistema";
}

/**
 * Áudio/arquivo vira marcador: o banco grava "[áudio ou arquivo recebido]" quando chega mídia sem texto
 * (lead_aquecer_resposta). Também reconhece marcadores parecidos entre colchetes.
 */
export function ehMarcadorMidia(texto: string | null | undefined): boolean {
  const t = (texto ?? "").trim().toLowerCase();
  return /^\[[^\]]*(áudio|audio|arquivo|imagem|foto|vídeo|video|documento|mídia|midia)[^\]]*\]$/.test(
    t,
  );
}

/** Mensagens em ordem cronológica (empate pelo id, para a ordem não pular entre recargas). */
export function ordenarConversa<T extends { id: string; created_at: string }>(msgs: T[]): T[] {
  return [...msgs].sort(
    (a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime() ||
      a.id.localeCompare(b.id),
  );
}
