// F3 da SPEC t_1931a294 (cartão t_d4831387): lista /locacoes com Ativas, Arquivadas e Encerradas exclusivas.
// Só leitura: nenhuma ação de excluir/arquivar/reabrir é habilitada aqui (F4). A lista vem de locacao_lista,
// que já aplica locacao_pode_ver e acrescenta `ciclo` (migration F1 20270430120000). A tela não amplia leitura.
import { lerLocacao, type ContextoLocacao, type Locacao } from "@/lib/locacao";

export type GrupoLista = "ativas" | "arquivadas" | "encerradas";

/** Arquivada prevalece sobre encerrada (SPEC §48 e README F1); o resto ativo vai para Ativas. */
export function grupoLista(l: Pick<Locacao, "situacao" | "ciclo">): GrupoLista {
  if (l.ciclo?.arquivada) return "arquivadas";
  return l.situacao === "encerrada" ? "encerradas" : "ativas";
}

export class ListaIncompleta extends Error {
  constructor() {
    super("Não foi possível confirmar a lista de locações. Tente de novo.");
  }
}

/**
 * Leitura integral ou erro: resposta que não é lista, item sem id ou sem `ciclo.arquivada` booleano faz a
 * tela mostrar "Tentar de novo" (sem vazio falso e sem pôr uma arquivada nas ativas por falta do dado).
 */
export function lerListaCiclo(raw: unknown): Locacao[] {
  if (!Array.isArray(raw)) throw new ListaIncompleta();
  return raw.map((x) => {
    const o = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    const c = o?.ciclo && typeof o.ciclo === "object" ? (o.ciclo as Record<string, unknown>) : null;
    if (!o || typeof o.id !== "string" || !o.id || !c || typeof c.arquivada !== "boolean")
      throw new ListaIncompleta();
    return lerLocacao(o);
  });
}

const semAcento = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Busca da consulta (Arquivadas/Encerradas): código/ID do imóvel, LOC, candidato, imóvel e corretor. */
export function buscaConsulta(l: Locacao, termo: string): boolean {
  const t = semAcento(termo.trim());
  if (!t) return true;
  return [
    l.codigo,
    l.codigoInterno,
    l.candidato.nome,
    l.endereco,
    l.complemento ?? "",
    l.corretorNome,
  ].some((x) => semAcento(x ?? "").includes(t));
}

/** Itens mostrados por vez na consulta; a busca vale para a lista inteira, não só para o lote visível. */
export const LOTE_CONSULTA = 50;

/**
 * Quem só tem o papel Financeiro abre em Financeiro. Calculado sobre a lista inteira (inclusive arquivadas e
 * encerradas, sem filtro de equipe): o dono com papel financeiro reencontra a última ficha própria arquivada.
 */
export function soFinanceiroLocacao(
  lista: Pick<Locacao, "corretorId">[],
  ctx: Pick<ContextoLocacao, "papeis" | "gerencia" | "usuarioId">,
): boolean {
  return (
    ctx.papeis.includes("financeiro") &&
    ctx.papeis.length === 1 &&
    !ctx.gerencia &&
    !lista.some((l) => l.corretorId === ctx.usuarioId)
  );
}

/** Comissão por chave entregue: independe da lista ativa (arquivada continua, com selo). */
export function itensComissao(lista: Locacao[]): Locacao[] {
  return lista.filter((l) => l.situacao === "ativa" && l.etapa === "comissao" && !!l.chaveEm);
}
