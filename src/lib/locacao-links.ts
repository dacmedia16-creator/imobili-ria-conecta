import { CAMPOS_CONTRATO, casado } from "@/lib/locacao-contrato";
import { ITEM_BOLETO_CONDOMINIO, chaveDaFoto, contaPedeFoto } from "@/lib/locacao-vagas";

export type ParteLink = "proprietario" | "locatario" | "fiador";
export type EstadoLink = { parte: ParteLink; status: string };
export const TOKEN_LINK_RE = /^[0-9a-f]{64}$/;

export function partesParaLink(garantia: string): ParteLink[] {
  return garantia === "fiador"
    ? ["proprietario", "locatario", "fiador"]
    : ["proprietario", "locatario"];
}

export function podeEnviarLinks(modo: string, garantia: string, links: EstadoLink[]): boolean {
  return (
    modo !== "cliente" ||
    partesParaLink(garantia).every((p) =>
      links.some((l) => l.parte === p && l.status === "enviado"),
    )
  );
}

export type ItemLink = { item: string; enviado: boolean };

/**
 * Documentos do link: a lista vem pronta do banco (public.locacao_docs_grupo), só com os itens da própria parte.
 * t_23222cf1: a regra "(se casado)" deixou de existir; o Comprovante de estado civil é obrigatório para PF em todo estado civil.
 */
export function itensDoLink<T extends ItemLink>(itens: T[]): T[] {
  return itens;
}

/** Reutiliza os campos do contrato; nunca expõe imóvel, prazo ou outra parte. */
export function camposDaParte(parte: ParteLink, valores: Record<string, string>) {
  const secoes: Record<ParteLink, string[]> = {
    // t_c88381bb: só o locador informa o imóvel (o banco repete a regra); locatário e fiador nunca recebem essa seção.
    proprietario: ["proprietario", "proprietario_conj", "imovel"],
    locatario: ["locatario"],
    fiador: ["fiador", "fiador_conj", "fiador_imovel"],
  };
  return CAMPOS_CONTRATO.filter((c) => secoes[parte].includes(c.secao))
    .filter((c) => !c.oculto)
    .filter(
      (c) =>
        !c.secao.endsWith("_conj") ||
        casado(valores[c.secao === "proprietario_conj" ? "prop_estado_civil" : "fia_estado_civil"]),
    );
}

/**
 * Itens do link do proprietário (t_c88381bb): foto da conta só quando o código dela foi informado (vazio, "não possui"
 * e "incluída no condomínio" dispensam) e boleto do condomínio só em imóvel de condomínio. Outros itens passam direto.
 */
export function itensImovelDoLink<T extends { item: string }>(
  itens: T[],
  valores: Record<string, string | undefined>,
  imovelTipo?: string | null,
): T[] {
  return itens.filter((x) => {
    const k = chaveDaFoto(x.item);
    if (k) return contaPedeFoto(valores[k]);
    if (x.item === ITEM_BOLETO_CONDOMINIO) return imovelTipo === "condominio";
    return true;
  });
}
