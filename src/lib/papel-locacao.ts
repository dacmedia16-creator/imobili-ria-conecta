// Papel geral "Locação" (card t_1fe07126, tópico 6238). Decisões de Denis (12/11/2026): 1, 2 e 3 = sim.
// Quem tem SÓ esse papel enxerga apenas Início, Locação (com Sugestões e erros e a Ajuda MAX da locação),
// Reserva de salas, Mural de Conquistas e a própria conta. O banco é a proteção real (is_active_user,
// RLS restritiva zz_locacao_fora e os *_enabled() — migration 20261122120100); aqui só se escolhe o menu e
// para onde a rota manda. NÃO confundir com os papéis internos da Locação (gestora, contratos, vistoria,
// financeiro), que continuam em locacao_papeis.

/**
 * Tem o papel locacao e nenhum outro papel de agência (mesma regra de public.eh_so_locacao).
 * O 'fotografo' junto não libera nada: Locação + Fotógrafo continua só-Locação (falha fechada, igual ao banco).
 */
export function ehSoLocacao(roles: readonly string[]): boolean {
  return roles.includes("locacao") && roles.every((r) => r === "locacao" || r === "fotografo");
}

// Menu sem "Vendas" e "Vendas por região" para quem é da Locação e não trabalha com venda
// (card t_7f6ba4f8, Denis 03/12/2026: "quem tem papel na locação (gestora, contratos, vistoria) e não
// trabalha com venda"). Só visibilidade no menu: a rota e o banco não mudam (a RLS de sales já limita
// quem é só staff às vendas em que é o próprio corretor).
export const PAPEIS_LOCACAO_OPERACAO = ["gestora", "contratos", "vistoria"] as const;
/** Papéis de agência que não são de venda: com só estes, a pessoa "não trabalha com venda". */
export const PAPEIS_SEM_VENDA = ["staff", "locacao", "fotografo"] as const;

/** Os papéis de agência não incluem nenhum papel de venda (corretor, TL, gestor, financeiro, admin...). */
export function semPapelDeVenda(roles: readonly string[]): boolean {
  return roles.every((r) => (PAPEIS_SEM_VENDA as readonly string[]).includes(r));
}

/**
 * Esconde "Vendas" e "Vendas por região" do menu: tem papel gestora, contratos ou vistoria na Locação
 * E só papéis de agência sem venda. Admin/Administrador principal nunca entram (não estão em PAPEIS_SEM_VENDA).
 */
export function escondeVendasDoMenu(
  roles: readonly string[],
  papeisLocacao: readonly string[] | null | undefined,
): boolean {
  if (!papeisLocacao || roles.length === 0 || !semPapelDeVenda(roles)) return false;
  return papeisLocacao.some((p) => (PAPEIS_LOCACAO_OPERACAO as readonly string[]).includes(p));
}

/** Telas que o só-Locação abre (com as subpáginas). Qualquer outra rota leva para o Início. */
export const ROTAS_LOCACAO = [
  "/dashboard",
  "/meus-sistemas",
  "/locacoes",
  "/reservas-salas",
  "/mural-conquistas",
  "/notificacoes",
  "/perfil",
  "/ajuda",
] as const;

export const ENTRADA_LOCACAO = "/dashboard";

/** A rota está liberada para o só-Locação? (/locacoes inclui /locacoes/$id e /locacoes/sugestoes). */
export function rotaPermitidaLocacao(pathname: string): boolean {
  const p = pathname.replace(/\/+$/, "") || "/";
  return ROTAS_LOCACAO.some((r) => p === r || p.startsWith(`${r}/`));
}

/** Para onde mandar o usuário nesta navegação (null = segue para onde ia). */
export function destinoLocacao(roles: readonly string[], pathname: string): string | null {
  if (!ehSoLocacao(roles)) return null;
  return rotaPermitidaLocacao(pathname) ? null : ENTRADA_LOCACAO;
}
