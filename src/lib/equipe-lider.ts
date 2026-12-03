// Equipe sem líder: criar a equipe e definir o líder depois (t_182cb2f2, decisão de Denis 02/12/2026).
// Regra (espelha a política teams_write da migration 20270127120000): só admin/super_admin cria ou deixa uma
// equipe sem líder. Gestor/TL continua tendo de escolher um líder (ele mesmo, na equipe própria).

/** Valor da opção "Definir depois" no seletor (o Select não aceita valor vazio). */
export const SEM_LIDER = "__sem_lider__";
export const ROTULO_SEM_LIDER = "Sem líder definido";

/** O seletor oferece "Definir depois"? Só para admin/super_admin. */
export const podeDeixarSemLider = (isAdminLike: boolean) => isAdminLike;

/** Valor inicial do seletor: o líder atual, "Definir depois" se a equipe já está sem líder (admin), ou o único
 * candidato. Vazio obriga a escolher. */
export function liderInicial(
  initial: { lider_id: string | null } | undefined,
  candidatos: { id: string }[],
  isAdminLike: boolean,
): string {
  if (initial) {
    if (initial.lider_id) return initial.lider_id;
    return podeDeixarSemLider(isAdminLike) ? SEM_LIDER : "";
  }
  return candidatos.length === 1 ? candidatos[0].id : "";
}

/** Converte o valor do seletor no lider_id gravado (null = sem líder). Vazio = nada escolhido ainda. */
export function liderParaGravar(valor: string, isAdminLike: boolean): string | null | undefined {
  if (!valor) return undefined;
  if (valor === SEM_LIDER) return podeDeixarSemLider(isAdminLike) ? null : undefined;
  return valor;
}

export function podeSalvarEquipe(nome: string, valor: string, isAdminLike: boolean): boolean {
  return nome.trim().length > 0 && liderParaGravar(valor, isAdminLike) !== undefined;
}

/** Linha gravada em teams. Retorna null se o formulário ainda não pode salvar. */
export function dadosEquipe(
  modo: "create" | "create-sub" | "edit",
  f: { nome: string; cor: string; lider: string; parentId?: string | null },
  isAdminLike: boolean,
): { nome: string; cor: string; lider_id: string | null; parent_team_id?: string | null } | null {
  const lider_id = liderParaGravar(f.lider, isAdminLike);
  if (!f.nome.trim() || lider_id === undefined) return null;
  const base = { nome: f.nome.trim(), cor: f.cor, lider_id };
  if (modo === "edit") return base;
  return { ...base, parent_team_id: modo === "create-sub" ? (f.parentId ?? null) : null };
}

/** Nome do líder para exibir; sem líder vira o aviso "Sem líder definido". */
export function nomeLider(
  liderId: string | null | undefined,
  profiles: Record<string, { nome?: string | null; email?: string | null } | undefined>,
): string {
  if (!liderId) return ROTULO_SEM_LIDER;
  const p = profiles[liderId];
  return p?.nome || p?.email || "—";
}

/** Tira líderes nulos (equipe sem líder) antes de buscar perfis: um null no `.in("id", …)` derruba a consulta. */
export const idsValidos = (ids: (string | null | undefined)[]): string[] =>
  Array.from(new Set(ids.filter((id): id is string => !!id)));
