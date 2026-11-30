// t_1223bf29: aviso na edição da venda quando um participante salvo não está mais na lista de pessoas ativas
// (inativo, conta de teste ou de outra imobiliária). Os mesmos campos e nomes da trava do banco
// (validar_participantes_internos_venda), que barra o envio ao Financeiro e a finalização da ocorrência.

export type VendaParticipantes = {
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

const CAMPOS: { papel: string; id: keyof VendaParticipantes; nome: keyof VendaParticipantes }[] = [
  { papel: "Captador", id: "corretor_captador_id", nome: "corretor_captador" },
  { papel: "Vendedor", id: "corretor_vendedor_id", nome: "corretor_vendedor" },
  { papel: "Indicador do captador", id: "indicador_captador_id", nome: "indicador_captador" },
  { papel: "Indicador do vendedor", id: "indicador_vendedor_id", nome: "indicador_vendedor" },
  { papel: "Líder do captador", id: "lider_captador_id", nome: "lider_captador_nome" },
  { papel: "Líder do vendedor", id: "lider_vendedor_id", nome: "lider_vendedor_nome" },
];

/**
 * Participantes salvos que não aparecem entre os ativos. `ativosIds` vazio = lista ainda não carregada (ou falhou):
 * devolve [] para não acusar ninguém por engano.
 */
export function participantesInativos(
  venda: VendaParticipantes | null | undefined,
  ativosIds: ReadonlySet<string>,
): { papel: string; nome: string }[] {
  if (!venda || ativosIds.size === 0) return [];
  return CAMPOS.flatMap(({ papel, id, nome }) => {
    const uid = venda[id];
    if (!uid || ativosIds.has(uid)) return [];
    return [{ papel, nome: (venda[nome] ?? "").trim() || "sem nome" }];
  });
}

export function textoAvisoInativos(lista: { papel: string; nome: string }[]): string | null {
  if (lista.length === 0) return null;
  const itens = lista.map((p) => `${p.papel} "${p.nome}"`).join("; ");
  return `${itens}: ${lista.length > 1 ? "estão inativos" : "está inativo"} ou não pode${
    lista.length > 1 ? "m" : ""
  } mais ser escolhido${lista.length > 1 ? "s" : ""}. Troque na etapa Resumo, bloco Equipe, antes de enviar ao Financeiro. Sem isso, o envio e a finalização da ocorrência serão barrados.`;
}
