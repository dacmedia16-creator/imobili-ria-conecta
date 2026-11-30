// t_1223bf29: aviso na edição da venda quando um participante salvo não está mais na lista de pessoas ativas
// (inativo, conta de teste ou de outra imobiliária). Os mesmos campos da trava do banco
// (validar_participantes_internos_venda), que barra o envio ao Financeiro e a finalização da ocorrência quando a
// pessoa está inativa.

export type VendaParticipantes = {
  corretor_id?: string | null;
  corretor_captador?: string | null;
  corretor_captador_id?: string | null;
  corretor_vendedor?: string | null;
  corretor_vendedor_id?: string | null;
  indicador_captador?: string | null;
  indicador_captador_id?: string | null;
  indicador_vendedor?: string | null;
  indicador_vendedor_id?: string | null;
  lider_captador_nome?: string | null;
  lider_captador_id?: string | null;
  lider_vendedor_nome?: string | null;
  lider_vendedor_id?: string | null;
};

export type ExtraParticipante = {
  nome?: string | null;
  papel?: string | null;
  user_id?: string | null;
  sem_cadastro_confirmado?: boolean | null;
};

const CAMPOS: { papel: string; id: keyof VendaParticipantes; nome?: keyof VendaParticipantes }[] = [
  { papel: "Corretor responsável", id: "corretor_id" },
  { papel: "Captador", id: "corretor_captador_id", nome: "corretor_captador" },
  { papel: "Vendedor", id: "corretor_vendedor_id", nome: "corretor_vendedor" },
  { papel: "Indicador do captador", id: "indicador_captador_id", nome: "indicador_captador" },
  { papel: "Indicador do vendedor", id: "indicador_vendedor_id", nome: "indicador_vendedor" },
  { papel: "Líder do captador", id: "lider_captador_id", nome: "lider_captador_nome" },
  { papel: "Líder do vendedor", id: "lider_vendedor_id", nome: "lider_vendedor_nome" },
];

const PAPEL_EXTRA: Record<string, string> = {
  corretor_captador: "Captador",
  corretor_vendedor: "Vendedor",
  gestor: "Gestor",
  team_leader: "Team Leader",
};

/**
 * Participantes salvos que não aparecem entre os ativos. `ativosIds` vazio = lista ainda não carregada (ou falhou):
 * devolve [] para não acusar ninguém por engano. Extras marcados "sem cadastro" de propósito ficam de fora (o banco
 * também os aceita).
 */
export function participantesInativos(
  venda: VendaParticipantes | null | undefined,
  ativosIds: ReadonlySet<string>,
  extras: readonly ExtraParticipante[] = [],
): { papel: string; nome: string | null }[] {
  if (!venda || ativosIds.size === 0) return [];
  const fixos = CAMPOS.flatMap(({ papel, id, nome }) => {
    const uid = venda[id];
    if (!uid || ativosIds.has(uid)) return [];
    return [{ papel, nome: (nome ? (venda[nome] ?? "") : "").trim() || null }];
  });
  const outros = extras.flatMap((e) => {
    if (!e.user_id || e.sem_cadastro_confirmado || ativosIds.has(e.user_id)) return [];
    return [
      {
        papel: PAPEL_EXTRA[e.papel ?? ""] ?? "Participante",
        nome: (e.nome ?? "").trim() || null,
      },
    ];
  });
  return [...fixos, ...outros];
}

export function textoAvisoInativos(lista: { papel: string; nome: string | null }[]): string | null {
  if (lista.length === 0) return null;
  const itens = lista.map((p) => (p.nome ? `${p.papel} "${p.nome}"` : p.papel)).join("; ");
  const varios = lista.length > 1;
  return `${itens}: ${varios ? "não estão" : "não está"} mais na lista de pessoas ativas (inativo ou conta de teste). Troque na etapa Resumo, bloco Equipe, antes de enviar ao Financeiro: pessoa inativa na venda barra o envio e a finalização da ocorrência.`;
}
