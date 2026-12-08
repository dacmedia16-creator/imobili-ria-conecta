/**
 * Quem vê "Minha imobiliária" e quem vê "Minha carreira" (cartão t_f7f1b3e4, Denis 20/11/2026;
 * ajuste D1 de Denis em 07/12/2026, cartão t_3fb22707).
 * Arquivo leve, sem imports: o menu e as guardas de rota usam sem carregar a tela.
 * - Dono (Administrador principal, super_admin) e administrador (admin): veem "Minha imobiliária".
 * - Corretor, gestor e team leader veem "Minha carreira" (com a Gestão Diária), MESMO que também sejam
 *   admin/super_admin: quem acumula os dois papéis vê os dois itens e lança os próprios números.
 * - Admin/super_admin PURO (sem papel de carreira) não vê "Minha carreira" e vai para /minha-imobiliaria.
 * Mesma regra da trava D2 no banco (carreira_diario_validar, opção 2). Nada amplia dados: as RPCs e a RLS
 * continuam devolvendo só os números da própria pessoa; a visão de equipe segue as regras de TL/gestor.
 * O banco é a proteção real: minha_imobiliaria_resumo/atividades recusam quem não é dono/admin desta imobiliária.
 */
export const PAPEIS_MINHA_IMOBILIARIA = ["admin", "super_admin"] as const;
export const PAPEIS_MINHA_CARREIRA = ["corretor", "gestor", "team_leader"] as const;

const tem = (roles: readonly string[], lista: readonly string[]) =>
  roles.some((r) => lista.includes(r));

export function podeVerMinhaImobiliaria(roles: readonly string[]): boolean {
  return tem(roles, PAPEIS_MINHA_IMOBILIARIA);
}

/** Minha carreira: tem corretor, gestor ou TL (com ou sem admin/super_admin junto). */
export function podeVerMinhaCarreira(roles: readonly string[]): boolean {
  return tem(roles, PAPEIS_MINHA_CARREIRA);
}

/**
 * Papéis que valem DENTRO de /minha-carreira (devolução 2 da revisão, t_3fb22707): admin/super_admin não
 * herdam ali a visão de equipe/imobiliária (Diário da equipe, 1:1 da equipe, planos da equipe, faixas do clube).
 * Quem acumula admin com corretor vê só o próprio; a visão de equipe vem só de gestor/TL, com o escopo deles.
 * Minha imobiliária não muda: lá os papéis de admin continuam valendo inteiros.
 */
export function papeisNaCarreira<T extends string>(roles: readonly T[]): T[] {
  return roles.filter((r) => !(PAPEIS_MINHA_IMOBILIARIA as readonly string[]).includes(r));
}

/**
 * Guarda de /minha-carreira: admin/super_admin PURO vai para /minha-imobiliaria. Quem tem papel de carreira
 * fica (mesmo acumulando admin). Os demais papéis seguem como antes (a rota não os mandava para lá).
 */
export function destinoForaDaCarreira(roles: readonly string[]): "/minha-imobiliaria" | null {
  return !podeVerMinhaCarreira(roles) && podeVerMinhaImobiliaria(roles)
    ? "/minha-imobiliaria"
    : null;
}
