// t_23222cf1 — "Comprovante de estado civil" (certidão de nascimento OU de casamento): um item por parte PESSOA FÍSICA
// (locatário, proprietário, fiador), obrigatório em todo estado civil. Substitui "Certidão de casamento do fiador (se casado)".
// Espelho de public.locacao_comprovante_item / locacao_item_equiv (migration 20270530120000).

export const COMPROVANTE_EC = {
  locatario: "Comprovante de estado civil do locatário",
  proprietario: "Comprovante de estado civil do proprietário",
  fiador: "Comprovante de estado civil do fiador",
} as const;

/** Nome antigo (sem a regra "(se casado)"): anexos feitos nele continuam valendo como o comprovante do fiador. */
export const CERTIDAO_FIADOR_ANTIGA = "Certidão de casamento do fiador (se casado)";

export const AJUDA_COMPROVANTE_EC =
  "Solteiro: certidão de nascimento. Casado, divorciado ou viúvo: certidão de casamento (com averbação, se houver).";

export function ehComprovanteEC(item: string): boolean {
  return (Object.values(COMPROVANTE_EC) as string[]).includes(item);
}

/** Nomes que contam como o mesmo documento (o novo do fiador aceita o anexo antigo). */
export function itensEquivalentes(item: string): string[] {
  return item === COMPROVANTE_EC.fiador ? [item, CERTIDAO_FIADOR_ANTIGA] : [item];
}

/** O item tem anexo (em qualquer nome equivalente)? */
export function temAnexoEquivalente(item: string, itensComAnexo: Iterable<string>): boolean {
  const tem = new Set(itensComAnexo);
  return itensEquivalentes(item).some((i) => tem.has(i));
}

/**
 * Lista da Documentação/link por grupo: o comprovante é obrigatório para PF (entra se faltar na lista salva) e não existe para PJ;
 * o nome antigo "(se casado)" sai. Espelho de public.locacao_docs_grupo.
 */
export function listaComComprovante(grupo: string, lista: string[]): string[] {
  const sem = lista.filter((i) => i !== CERTIDAO_FIADOR_ANTIGA);
  if (grupo.endsWith("_pj")) return sem.filter((i) => !ehComprovanteEC(i));
  const item = (COMPROVANTE_EC as Record<string, string>)[grupo];
  return item && !sem.includes(item) ? [...sem, item] : sem;
}
