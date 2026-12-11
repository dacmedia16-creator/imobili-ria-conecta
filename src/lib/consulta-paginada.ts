// Mantém as consultas com RLS do cliente; nunca publica um agregado com linhas truncadas.

/** SQLSTATE 57014 = "canceling statement due to statement timeout" (limite de 8 s do papel
 * authenticated). Em pico, uma página isolada pode passar do limite (t_205ec8f5, 24/11). */
export function ehStatementTimeout(erro: unknown): boolean {
  if (!erro || typeof erro !== "object") return false;
  const e = erro as { code?: unknown; message?: unknown };
  return (
    e.code === "57014" ||
    (typeof e.message === "string" &&
      /canceling statement due to statement timeout/i.test(e.message))
  );
}

export async function consultarTodasLinhas<T>(
  origem: string,
  pagina: (
    inicio: number,
    fim: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
    count: number | null;
  }>,
  tamanho = 500,
): Promise<T[]> {
  const linhas: T[] = [];
  let total: number | null = null;
  for (let inicio = 0; ; inicio += tamanho) {
    let resultado = await pagina(inicio, inicio + tamanho - 1);
    // Repete UMA vez só a página que estourou o tempo; um 2º timeout (ou qualquer outro erro)
    // segue para o erro abaixo — a tela mostra "Tentar de novo", nunca um total incompleto.
    if (resultado.error && ehStatementTimeout(resultado.error)) {
      resultado = await pagina(inicio, inicio + tamanho - 1);
    }
    if (resultado.error || resultado.data == null || resultado.count == null) {
      throw new Error(
        `Dados financeiros incompletos (${origem}): ${resultado.error?.message ?? "resposta sem linhas/contagem"}`,
      );
    }
    if (total != null && resultado.count !== total) {
      throw new Error(
        `Dados financeiros incompletos (${origem}): contagem alterada durante a paginação.`,
      );
    }
    total = resultado.count;
    linhas.push(...resultado.data);
    if (linhas.length >= total) {
      if (linhas.length !== total)
        throw new Error(`Dados financeiros incompletos (${origem}): contagem divergente.`);
      return linhas;
    }
    if (resultado.data.length !== tamanho) {
      throw new Error(`Dados financeiros incompletos (${origem}): página truncada.`);
    }
  }
}

/**
 * Lê TODAS as linhas por chave (keyset): cada página pede `chave > última chave lida`, em ordem
 * crescente da chave única. Diferente do offset, uma linha que sai ou entra ANTES do corte não desloca
 * as páginas seguintes, então um registro que não mudou nunca some da leitura (t_c5e5da08, devolução 1).
 * Termina só numa página vazia (não depende do teto de linhas do servidor). Qualquer erro, linha sem
 * chave ou chave fora de ordem = exceção (a tela mostra "Tentar de novo", nunca lista parcial).
 */
export async function consultarTodasPorChave<T>(
  origem: string,
  chave: (linha: T) => unknown,
  pagina: (
    depoisDe: string | null,
    tamanho: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  tamanho = 500,
): Promise<T[]> {
  const linhas: T[] = [];
  let ultima: string | null = null;
  for (;;) {
    let resultado = await pagina(ultima, tamanho);
    if (resultado.error && ehStatementTimeout(resultado.error)) {
      resultado = await pagina(ultima, tamanho);
    }
    if (resultado.error || !Array.isArray(resultado.data)) {
      throw new Error(
        `Dados incompletos (${origem}): ${resultado.error?.message ?? "resposta sem linhas"}`,
      );
    }
    if (resultado.data.length === 0) return linhas;
    if (resultado.data.length > tamanho)
      throw new Error(`Dados incompletos (${origem}): página maior que o pedido.`);
    for (const linha of resultado.data) {
      const k = chave(linha);
      if (typeof k !== "string" || k === "" || (ultima !== null && !(k > ultima)))
        throw new Error(`Dados incompletos (${origem}): chave ausente ou fora de ordem.`);
      ultima = k;
      linhas.push(linha);
    }
  }
}
