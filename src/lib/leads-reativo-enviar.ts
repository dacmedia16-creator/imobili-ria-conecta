// t_ce96f5bf (Fatia 2): textos e leitura das respostas de "Enviar" (RPC lead_reativo_enviar) e do resumo do
// "Importar lote". Nenhuma regra aqui: quem decide é o banco; a tela só traduz o motivo para português simples.
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

export type ResultadoEnviar =
  { ok: true; enviando: number } | { ok: false; motivo: string; codigo: string };

const MOTIVOS: Record<string, string> = {
  conciliacao: "A contagem do dia não bate. Nada foi enviado.",
  limite: "O limite de 50 mensagens do dia já foi usado. Nada foi enviado.",
  vazio: "Não há clientes prontos para receber agora. Importe um lote primeiro.",
  revisao: "Algo mudou na lista durante a conferência. Tente de novo.",
  titular: "Só o responsável pela reativação pode enviar.",
  preparo: "O preparo dos envios ainda não está pronto. Nada foi enviado.",
  canal: "O canal oficial da Victoria ainda não está liberado. Nada foi enviado.",
  configuracao: "A configuração dos envios está fora das regras. Nada foi enviado.",
  lote_fechado: "O lote já foi iniciado e não pode ser ampliado.",
};

/** "chip 4321 desconectado" / "todos os chips estão pausados": só os 4 últimos dígitos, nunca o número inteiro. */
export function motivoSaude(detalhe: unknown): string {
  const d = obj(detalhe);
  const chips = typeof d.chips === "number" ? d.chips : 0;
  const pausados = Array.isArray(d.pausados) ? d.pausados.filter((x) => typeof x === "string") : [];
  if (chips === 0) return "Nenhum chip cadastrado para enviar. Nada foi enviado.";
  const lista = pausados.map((p) => `chip ${String(p).slice(-4)}`).join(", ");
  return pausados.length === 1
    ? `${lista} desconectado. Sem chip ativo, nada foi enviado.`
    : `Todos os chips estão desconectados (${lista}). Nada foi enviado.`;
}

export function lerEnviar(data: unknown): ResultadoEnviar {
  const o = obj(data);
  if (typeof o.impedimento === "string") {
    const motivo =
      o.impedimento === "saude"
        ? motivoSaude(o.detalhe)
        : (MOTIVOS[o.impedimento] ?? "Não foi possível enviar agora. Nada foi enviado.");
    return { ok: false, motivo, codigo: o.impedimento };
  }
  const n = typeof o.enviando === "number" ? o.enviando : 0;
  // Lote já em andamento: a RPC só renovou a liberação (renovado=true) e não traz "enviando".
  if (n > 0 || o.renovado === true) return { ok: true, enviando: n };
  return {
    ok: false,
    motivo: "Resposta inesperada. Não foi possível confirmar o envio.",
    codigo: "resposta",
  };
}

const MOTIVOS_DESCARTE: Record<string, string> = {
  nao_arquivado: "ainda abertos na C2S",
  nao_venda: "não são de compra",
  sem_celular_valido: "sem celular válido",
  motivo_saida_ou_comprou: "pediram para sair ou já compraram",
  sem_id: "sem identificação",
  sem_data_arquivo: "sem data de arquivamento",
  arquivado_antes_6m: "arquivados há mais de 6 meses",
  arquivado_ha_menos_de_31d: "arquivados há menos de 31 dias",
  lotes_anteriores: "já importados antes",
  corretor_cuidando_na_c2s: "com corretor cuidando na C2S",
  telefone_repetido: "telefone repetido",
  sem_contato: "sem contato válido",
  optout: "pediram para não receber",
  ja_aquecido: "já contatados",
  tel_em_lead_c2s: "telefone em outro lead da C2S",
  aberto_unica: "com atendimento aberto",
  comprou_adm: "já compraram conosco",
};
export const rotuloDescarte = (m: string) => MOTIVOS_DESCARTE[m] ?? "fora das regras";

/** Linhas "N motivo" ordenadas do maior para o menor, sem zeros. */
export function linhasDescarte(
  d: Record<string, number>,
): Array<{ motivo: string; n: number; rotulo: string }> {
  return Object.entries(d)
    .filter(([k, n]) => k !== "total" && n > 0)
    .map(([motivo, n]) => ({ motivo, n, rotulo: rotuloDescarte(motivo) }))
    .sort((a, b) => b.n - a.n || a.motivo.localeCompare(b.motivo));
}
