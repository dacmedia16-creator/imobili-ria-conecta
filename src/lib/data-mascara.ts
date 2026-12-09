/**
 * Máscara de data dd/mm/aaaa para campos digitados no celular: aceita só dígitos (o teclado numérico
 * do celular nem sempre tem "/") e insere as barras sozinha. Independe do idioma do navegador.
 */
export function mascararData(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

const digitos = (s: string) => s.replace(/\D/g, "");

/**
 * Aplica a máscara a uma edição feita pelo navegador e devolve onde o cursor deve ficar.
 *
 * - `anterior`: valor já mascarado antes da edição;
 * - `bruto`/`cursorBruto`: valor e posição do cursor logo depois da edição do navegador.
 *
 * O cursor fica depois do mesmo número de dígitos que havia antes dele (não pula para o fim). Apagar
 * só uma barra (Backspace/Delete encostado nela) não muda os números: o campo fica igual e o cursor
 * fica junto da barra. Assim, corrigir o dia ou o mês nunca mexe no ano.
 */
export function editarData(
  anterior: string,
  bruto: string,
  cursorBruto: number | null,
): { valor: string; cursor: number } {
  const valor = mascararData(bruto);
  const pos = Math.min(cursorBruto ?? bruto.length, bruto.length);
  if (
    bruto.length === anterior.length - 1 &&
    digitos(bruto) === digitos(anterior) &&
    anterior[pos] === "/"
  ) {
    return { valor: anterior, cursor: pos };
  }
  const antesDoCursor = digitos(bruto.slice(0, pos)).length;
  if (antesDoCursor === 0) return { valor, cursor: 0 };
  let vistos = 0;
  for (let i = 0; i < valor.length; i++) {
    if (/\d/.test(valor[i]) && ++vistos === antesDoCursor) {
      // Digitou e caiu antes de uma barra recolocada: pula a barra para seguir digitando.
      const digitou = bruto.length > anterior.length;
      return { valor, cursor: digitou && valor[i + 1] === "/" ? i + 2 : i + 1 };
    }
  }
  return { valor, cursor: valor.length };
}
