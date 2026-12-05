/**
 * "Minha produção" (ranking por corretor do Desempenho) — D1 da SPEC t_9394be96, cartão t_19dc1a2c.
 *
 * A RPC desempenho_ranking_corretor_proprio_periodo (e o detalhe desempenho_detalhe_corretor_proprio_periodo)
 * soma TODOS os papéis da pessoa na venda (captador, vendedor, líder, indicador, gestor, team leader, coordenação),
 * igual ao Meu Realizado. Quem tem 2 papéis na mesma venda conta 1 venda e soma as 2 comissões.
 * O campo `comissao_como_corretor` (só captação/venda) continua alimentando a coluna "Como corretor".
 */

export const ROTULO_COMISSAO_MINHA_PRODUCAO = "Comissão (todos os papéis)";
export const NOTA_MINHA_PRODUCAO =
  "Soma tudo o que a pessoa recebeu nas vendas do período: captação, venda, líder, indicação, gestão e coordenação. Mesma regra do Meu Realizado. Quem tem dois papéis na mesma venda conta uma venda e soma as duas comissões.";

export const PAPEIS_DE_CORRETOR = ["corretor_captador", "corretor_vendedor"] as const;

export type LinhaRankingProprio = {
  corretor_id: string;
  vendas_fechadas?: number;
  comissao: number | string | null;
  /** Só captação/venda própria. Ausente no banco antigo (antes da migration 20270216120000). */
  comissao_como_corretor?: number | string | null;
};

/** Parte "como corretor" (captação/venda) de cada pessoa, para o quadro Comissão por corretor e o Total geral.
 * Banco antigo (sem `comissao_como_corretor`): o `comissao` ainda era só captação/venda, então serve de reserva. */
export function comissaoComoCorretorPorPessoa(
  linhas: readonly LinhaRankingProprio[] | null | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of linhas ?? []) {
    const v = r.comissao_como_corretor ?? r.comissao;
    out[r.corretor_id] = Number(v ?? 0);
  }
  return out;
}

/** Linha de occurrence_commissions já ligada à venda válida do período (espelho do SQL, para teste). */
export type ParticipacaoOc = {
  sale_id: string;
  user_id: string | null;
  papel: string;
  valor: number | null;
  sem_cadastro_confirmado?: boolean | null;
};

/** Espelho TS da regra SQL da Minha produção: por pessoa, vendas distintas e soma de todos os papéis.
 * Mantém só user_id preenchido e sem_cadastro_confirmado = false (mesmas travas do banco). */
export function minhaProducaoPorPessoa(
  linhas: readonly ParticipacaoOc[],
): Record<string, { vendas: number; comissao: number; comoCorretor: number }> {
  const porPessoa = new Map<
    string,
    { vendas: Set<string>; comissao: number; comoCorretor: number }
  >();
  for (const l of linhas) {
    if (!l.user_id || l.sem_cadastro_confirmado) continue;
    const p = porPessoa.get(l.user_id) ?? {
      vendas: new Set<string>(),
      comissao: 0,
      comoCorretor: 0,
    };
    p.vendas.add(l.sale_id);
    p.comissao += Number(l.valor ?? 0);
    if ((PAPEIS_DE_CORRETOR as readonly string[]).includes(l.papel))
      p.comoCorretor += Number(l.valor ?? 0);
    porPessoa.set(l.user_id, p);
  }
  return Object.fromEntries(
    [...porPessoa].map(([id, p]) => [
      id,
      { vendas: p.vendas.size, comissao: p.comissao, comoCorretor: p.comoCorretor },
    ]),
  );
}
