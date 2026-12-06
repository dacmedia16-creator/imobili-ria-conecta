// t_737ad55e (PR3 da SPEC t_f6d0fcc3, aprovada por Denis em 06/12/2026): painel "Distribuição" com 4 modos.
// Regras puras da tela (sem banco). O banco repete tudo (lead_distribuicao_salvar, lead_fila_ordenar,
// lead_fila_pausar; migration 20270224120000_leads_distribuicao_modos) e só o administrador chega aqui.

/** Os 4 modos que se escolhem na tela. */
export type ModoDistribuicao = "captador" | "captador_equipe" | "rodizio" | "manual";
/** O que pode estar gravado: os 4 + o antigo, que continua valendo até o admin escolher um dos 4. */
export type DistribuicaoGravada = ModoDistribuicao | "captador_depois_rodizio";

export const MODOS: ModoDistribuicao[] = ["captador", "captador_equipe", "rodizio", "manual"];

export const MODO_TITULO: Record<ModoDistribuicao, string> = {
  captador: "Dono da captação",
  captador_equipe: "Captador + rodízio na equipe",
  rodizio: "Rodízio normal",
  manual: "Manual",
};

export const MODO_DESCRICAO: Record<ModoDistribuicao, string> = {
  captador: "O lead vai sempre para o corretor que captou o imóvel. Sem repasse automático.",
  captador_equipe:
    "Vai para o captador. Se ele não aceitar no prazo, passa para o próximo da equipe dele.",
  rodizio: "Cada lead vai para o próximo da fila, independente do imóvel.",
  manual: "O lead fica sem dono até o gestor escolher o corretor.",
};

export const ANTIGO_TITULO = "Captador, depois rodízio geral (antigo)";

export type ConfigDistribuicao = {
  distribuicao: DistribuicaoGravada;
  prazo_aceite_min: number;
  prazo_aceite_equipe_min: number;
  dist_sem_imovel: "rodizio" | "gestor";
  dist_fim_equipe: "rodizio" | "gestor";
  dist_rodizio_sem_aceite: "proximo" | "gestor";
  dist_captador_sem_aceite: "gestor" | "continua";
  dist_fora_horario: boolean;
};

export type MembroFila = {
  user_id: string;
  nome: string;
  posicao: number;
  pausado: boolean;
  proximo?: boolean;
};
export type EquipeFila = { team_id: string; nome: string; membros: MembroFila[] };
export type FilaDistribuicao = {
  config: ConfigDistribuicao;
  geral: MembroFila[];
  equipes: EquipeFila[];
};

export const CONFIG_DIST_PADRAO: ConfigDistribuicao = {
  distribuicao: "captador_depois_rodizio",
  prazo_aceite_min: 30,
  prazo_aceite_equipe_min: 30,
  dist_sem_imovel: "rodizio",
  dist_fim_equipe: "rodizio",
  dist_rodizio_sem_aceite: "proximo",
  dist_captador_sem_aceite: "gestor",
  dist_fora_horario: false,
};

const umDe = <T extends string>(v: unknown, ok: readonly T[], padrao: T): T =>
  ok.includes(v as T) ? (v as T) : padrao;

const membros = (v: unknown): MembroFila[] =>
  (Array.isArray(v) ? v : []).map((m) => ({
    user_id: String(m?.user_id ?? ""),
    nome: String(m?.nome ?? "Corretor"),
    posicao: Number(m?.posicao ?? 0),
    pausado: m?.pausado === true,
    proximo: m?.proximo === true,
  }));

/** Resposta de lead_fila_ler() -> tipos da tela (valores fora do esperado viram o padrão). */
export function normalizarFila(d: unknown): FilaDistribuicao {
  const o = (d ?? {}) as Record<string, unknown>;
  const c = (o.config ?? {}) as Record<string, unknown>;
  const P = CONFIG_DIST_PADRAO;
  return {
    config: {
      distribuicao: umDe(
        c.distribuicao,
        [...MODOS, "captador_depois_rodizio"] as const,
        P.distribuicao,
      ),
      prazo_aceite_min: Number(c.prazo_aceite_min ?? P.prazo_aceite_min),
      prazo_aceite_equipe_min: Number(c.prazo_aceite_equipe_min ?? P.prazo_aceite_equipe_min),
      dist_sem_imovel: umDe(c.dist_sem_imovel, ["rodizio", "gestor"] as const, P.dist_sem_imovel),
      dist_fim_equipe: umDe(c.dist_fim_equipe, ["rodizio", "gestor"] as const, P.dist_fim_equipe),
      dist_rodizio_sem_aceite: umDe(
        c.dist_rodizio_sem_aceite,
        ["proximo", "gestor"] as const,
        P.dist_rodizio_sem_aceite,
      ),
      dist_captador_sem_aceite: umDe(
        c.dist_captador_sem_aceite,
        ["gestor", "continua"] as const,
        P.dist_captador_sem_aceite,
      ),
      dist_fora_horario: c.dist_fora_horario === true,
    },
    geral: membros(o.geral),
    equipes: (Array.isArray(o.equipes) ? o.equipes : []).map((e) => ({
      team_id: String(e?.team_id ?? ""),
      nome: String(e?.nome ?? "Equipe"),
      membros: membros(e?.membros),
    })),
  };
}

/** O modo gravado é o antigo: a tela avisa e só deixa salvar depois de escolher um dos 4. */
export const ehModoAntigo = (d: DistribuicaoGravada) => d === "captador_depois_rodizio";

/** Que regras aparecem em cada modo (igual à maquete aprovada). */
export function camposDoModo(m: ModoDistribuicao) {
  return {
    prazoCaptador: m === "captador" || m === "captador_equipe",
    prazoRodizio: m === "rodizio",
    prazoEquipe: m === "captador_equipe",
    fimEquipe: m === "captador_equipe",
    rodizioSemAceite: m === "rodizio",
    captadorSemAceite: m === "captador",
    semImovel: m !== "manual" && m !== "rodizio",
    foraHorario: m !== "manual",
    fila:
      m === "rodizio"
        ? "geral"
        : m === "captador_equipe"
          ? "equipes"
          : m === "captador"
            ? "geral"
            : null,
  } as const;
}

/** Opções de prazo (minutos) do select; o valor gravado entra na lista se for outro. */
export function opcoesPrazo(base: number[], atual: number): number[] {
  return [...new Set([...base, atual])]
    .filter((n) => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b);
}
export const PRAZOS_CAPTADOR = [15, 30, 60, 120, 240, 1440];
export const PRAZOS_EQUIPE = [15, 30, 60];

export function prazoRotulo(min: number): string {
  if (min % 1440 === 0) return min === 1440 ? "24 horas" : `${min / 1440} dias`;
  if (min % 60 === 0) return min === 60 ? "1 hora" : `${min / 60} horas`;
  return `${min} min`;
}

export function validarDistribuicao(
  modo: ModoDistribuicao | null,
  c: ConfigDistribuicao,
): string | null {
  if (!modo) return "Escolha um dos 4 modos de distribuição.";
  if (!Number.isInteger(c.prazo_aceite_min) || c.prazo_aceite_min < 1 || c.prazo_aceite_min > 1440)
    return "Prazo de aceite entre 1 minuto e 24 horas.";
  if (
    !Number.isInteger(c.prazo_aceite_equipe_min) ||
    c.prazo_aceite_equipe_min < 5 ||
    c.prazo_aceite_equipe_min > 1440
  )
    return "Prazo da equipe entre 5 minutos e 24 horas.";
  return null;
}

/** Parâmetros de lead_distribuicao_salvar (a assinatura recebe tudo; o modo decide o que vale). */
export function payloadDistribuicao(modo: ModoDistribuicao, c: ConfigDistribuicao) {
  return {
    _modo: modo,
    _prazo_captador_min: c.prazo_aceite_min,
    _prazo_equipe_min: c.prazo_aceite_equipe_min,
    _sem_imovel: c.dist_sem_imovel,
    _fim_equipe: c.dist_fim_equipe,
    _rodizio_sem_aceite: c.dist_rodizio_sem_aceite,
    _captador_sem_aceite: c.dist_captador_sem_aceite,
    _fora_horario: c.dist_fora_horario,
  };
}

/** Move um item da lista (arrastar ou botões ↑/↓) e devolve a nova ordem dos ids. */
export function moverNaFila(ids: string[], de: number, para: number): string[] {
  if (de === para || de < 0 || para < 0 || de >= ids.length || para >= ids.length) return ids;
  const r = [...ids];
  const [x] = r.splice(de, 1);
  r.splice(para, 0, x);
  return r;
}

export type SelosMembro = "pausado" | "proximo" | "recebendo";
export const seloDoMembro = (m: MembroFila): SelosMembro =>
  m.pausado ? "pausado" : m.proximo ? "proximo" : "recebendo";
export const SELO_TEXTO: Record<SelosMembro, string> = {
  pausado: "pausado",
  proximo: "próximo",
  recebendo: "recebendo",
};

/** Avisos da fila (sem nomes): todos pausados, ou equipe sem colegas para receber. */
export function avisoFilaGeral(geral: MembroFila[]): string | null {
  if (geral.length === 0) return "Nenhum corretor ativo: o lead vai ao Banco.";
  if (geral.every((m) => m.pausado)) return "Ninguém recebe (todos pausados): o lead vai ao Banco.";
  return null;
}
export function avisoEquipe(
  e: EquipeFila,
  fim: ConfigDistribuicao["dist_fim_equipe"],
): string | null {
  // O captador recebe primeiro; os colegas são os outros. 0 ou 1 corretor disponível = sem colegas.
  const disponiveis = e.membros.filter((m) => !m.pausado).length;
  if (disponiveis > 1) return null;
  return fim === "rodizio"
    ? "Sem colegas para receber: vai para o rodízio geral."
    : "Sem colegas para receber: volta para o gestor distribuir.";
}

/** "Como fica na prática" (texto do passo a passo da maquete). */
export function fluxoDoModo(m: ModoDistribuicao, c: ConfigDistribuicao): string[] {
  const p = prazoRotulo(c.prazo_aceite_min);
  switch (m) {
    case "captador":
      return [
        "Lead do imóvel chega e vai para o captador.",
        c.dist_captador_sem_aceite === "gestor"
          ? `Não aceitou em ${p}: vai para o Banco e o gestor decide.`
          : `Não aceitou em ${p}: continua com o captador.`,
        c.dist_sem_imovel === "rodizio"
          ? "Sem imóvel identificado (ou captador pausado): rodízio geral."
          : "Sem imóvel identificado (ou captador pausado): o gestor distribui.",
      ];
    case "captador_equipe":
      return [
        `O captador tem ${p} para aceitar.`,
        `Não aceitou: vai para o próximo da equipe dele, com ${prazoRotulo(c.prazo_aceite_equipe_min)} cada (pausados são pulados).`,
        c.dist_fim_equipe === "rodizio"
          ? "Ninguém da equipe aceitou: vai para o rodízio geral."
          : "Ninguém da equipe aceitou: volta para o gestor distribuir.",
      ];
    case "rodizio":
      return [
        "Vai para o próximo da fila (destacado).",
        c.dist_rodizio_sem_aceite === "proximo"
          ? `Não aceitou em ${p}: vai para o seguinte.`
          : `Não aceitou em ${p}: volta para o gestor.`,
        "Quem recebeu vai para o fim da fila.",
      ];
    default:
      return ["Lead chega sem dono.", "O gestor é avisado pelo sino e escolhe o corretor."];
  }
}

/** Erro de coluna inexistente da distribuição: o site saiu antes da migration 20270224120000 (lista igual à de antes). */
export function semColunaDistribuicao(error: { code?: string; message?: string }): boolean {
  const m = error.message ?? "";
  const colunaFalta =
    error.code === "42703" || error.code === "PGRST204" || /does not exist|could not find/i.test(m);
  return colunaFalta && /prazo_aceite_ate|distribuir_apos/i.test(m);
}
