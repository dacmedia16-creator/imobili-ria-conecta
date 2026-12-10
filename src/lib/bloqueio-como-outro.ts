/**
 * F6 — bloqueios na tela durante uma sessão "como outro" (SPEC t_00bd5f3c §6.2, §7 e maquete).
 *
 * A tela SÓ ORIENTA: quem protege de verdade é o banco (F2: gatilhos em auth.users, profiles e user_roles) e o
 * servidor (F3: guarda nas server functions com service_role). Aqui só se decide o que mostrar.
 *
 * "Sessão como outro" = a sessão do navegador é a do ALVO de uma entrada:
 *  - de LÍDER (gestor/TL): a entrada viva DESTA aba (memória), nunca o slot compartilhado do localStorage;
 *  - da PLATAFORMA: o slot de sempre (sem `modo`), como no AuthProvider.
 * Sem sessão "como outro", tudo continua igual.
 */
import type { Session } from "@supabase/supabase-js";
import { entradaDaAba } from "@/lib/sessao-lider-memoria";
import {
  impersonationMatchesSession,
  readOperationalImpersonation,
  type OperationalImpersonation,
} from "@/lib/user-impersonation";

/** Título do bloqueio (texto da SPEC §7). */
export const BLOQUEIO_TITULO = "Disponível só na sua conta.";
/** Linha de orientação (maquete, celular). */
export const BLOQUEIO_TEXTO = "Volte para a sua conta para trocar senha, e-mail ou telefone.";
export const BLOQUEIO_BOTAO = "Voltar para minha conta";

/**
 * Telas de usuários e permissões (papéis, ativar/desativar, convites): somem do menu (e da busca rápida e da
 * barra inferior, que usam o mesmo menu) durante a sessão "como outro". O servidor (F3) e o banco (F2) recusam
 * mesmo se alguém abrir o endereço direto.
 */
export const ROTAS_PERMISSOES_USUARIOS = ["/admin/usuarios", "/plataforma/usuarios"] as const;

/** Menu sem as telas de usuários/permissões quando há sessão "como outro"; sem sessão, o menu de sempre. */
export function ocultarPermissoesComoOutro<G extends { items: { to: string; show: boolean }[] }>(
  groups: G[],
  comoOutro: boolean,
): G[] {
  if (!comoOutro) return groups;
  const fora = new Set<string>(ROTAS_PERMISSOES_USUARIOS);
  return groups.map((g) => ({
    ...g,
    items: g.items.map((i) => (fora.has(i.to) ? { ...i, show: false } : i)),
  }));
}

/**
 * Entrada "como outro" em uso NESTA aba com esta sessão, ou null. Mesma regra do AuthProvider
 * (`lerEntradaAtual` + `impersonationMatchesSession`), para as páginas que ficam fora dele
 * (/trocar-senha e /redefinir-senha).
 */
export function entradaComoOutro(session: Session | null): OperationalImpersonation | null {
  if (typeof window === "undefined") return null;
  const daAba = entradaDaAba();
  if (daAba) return impersonationMatchesSession(daAba, session) ? daAba : null;
  const m = readOperationalImpersonation();
  if (!m || m.modo === "lider") return null;
  return impersonationMatchesSession(m, session) ? m : null;
}
