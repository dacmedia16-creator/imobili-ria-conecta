// t_75223afe (Denis 30/11/2026): aba "Reativo" da reativação C2S. Quem vê é decidido no BANCO
// (lead_config.reativo_dono_id + policy zz_reativo_so_dono + RPCs lead_reativo_*). Aqui só formato de tela.

export type LeadReativo = {
  id: string;
  nome: string;
  anuncio_codigo: string | null;
  imovel: string | null;
  enviado_em: string | null;
  respondeu_em: string | null;
  resumo: string | null;
};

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

/** Linhas do placar, na ordem pedida por Denis (só números, sem nome nem telefone). */
export function linhasPlacar(p: PlacarReativo): { rotulo: string; valor: string }[] {
  const n = (v: number | null | undefined) =>
    v === null || v === undefined ? "—" : v.toLocaleString("pt-BR");
  return [
    { rotulo: "Aptos no total", valor: n(p.aptos_total) },
    { rotulo: "Importados", valor: n(p.importados) },
    { rotulo: "Mensagem enviada", valor: n(p.enviados) },
    { rotulo: "Lembrete enviado", valor: n(p.lembretes) },
    { rotulo: "Responderam com interesse", valor: n(p.interesse) },
    { rotulo: "Não ou pediram para sair", valor: n(p.nao_ou_sair) },
    { rotulo: "Sem resposta", valor: n(p.sem_resposta) },
    { rotulo: "Faltam falar", valor: n(p.faltam_falar) },
  ];
}

/** Funil depois de distribuir (só leads da reativação). */
export function linhasFunil(p: PlacarReativo): { rotulo: string; valor: string }[] {
  const n = (v: number) => v.toLocaleString("pt-BR");
  return [
    { rotulo: "Distribuídos", valor: n(p.distribuidos) },
    { rotulo: "Visita agendada", valor: n(p.visita_agendada) },
    { rotulo: "Proposta", valor: n(p.proposta) },
    { rotulo: "Ganho", valor: n(p.ganho) },
    { rotulo: "Perdido", valor: n(p.perdido) },
    { rotulo: "Vendas", valor: n(p.vendas) },
    { rotulo: "VGV", valor: reais(p.vgv) },
  ];
}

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
