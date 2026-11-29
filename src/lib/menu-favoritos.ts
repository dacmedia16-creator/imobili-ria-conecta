/**
 * Favoritos do menu lateral (card t_90da7ff0, maquete t_e42c08ff): a pessoa fixa até 4 telas no
 * topo do menu com a estrela. Só apresentação, guardado neste navegador (localStorage). Um favorito
 * só aparece se a tela continua visível para o papel e os módulos de agora (mesmo `show` do menu):
 * favoritar nunca libera uma tela.
 */
import { itensDaBarra, type NavGroup, type NavItem } from "@/lib/menu-lateral";

export const FAVORITOS_KEY = "adm-max:menu-favoritos";
export const MAX_FAVORITOS = 4;

/** Chave estável de um item (rota + query, ex.: Planos com ?v=equipe). */
export function chaveDoItem(item: Pick<NavItem, "to" | "search">): string {
  const q = item.search
    ? Object.entries(item.search)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join("&")
    : "";
  return q ? `${item.to}?${q}` : item.to;
}

/** Lê os favoritos guardados. Valor estragado = nenhum favorito. */
export function lerFavoritos(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const chaves = v.filter((x): x is string => typeof x === "string" && x.startsWith("/"));
    return [...new Set(chaves)].slice(0, MAX_FAVORITOS);
  } catch {
    return [];
  }
}

/** Liga/desliga a estrela. Com 4 favoritos, um 5º é recusado (`cheio: true`) e a lista não muda. */
export function alternarFavorito(
  atuais: readonly string[],
  chave: string,
): { lista: string[]; cheio: boolean } {
  if (atuais.includes(chave)) return { lista: atuais.filter((c) => c !== chave), cheio: false };
  if (atuais.length >= MAX_FAVORITOS) return { lista: [...atuais], cheio: true };
  return { lista: [...atuais, chave], cheio: false };
}

/**
 * Itens favoritos, na ordem em que foram fixados, só entre os que a barra lateral desenha agora
 * (grupos fora do rodapé, `show` verdadeiro). Favorito de tela que sumiu (papel ou módulo) é ignorado.
 */
export function itensFavoritos(
  groups: readonly NavGroup[],
  favoritos: readonly string[],
): NavItem[] {
  const porChave = new Map<string, NavItem>();
  for (const g of groups) {
    if (g.rodape) continue;
    for (const i of itensDaBarra(g)) porChave.set(chaveDoItem(i), i);
  }
  return favoritos.map((c) => porChave.get(c)).filter((i): i is NavItem => Boolean(i));
}
