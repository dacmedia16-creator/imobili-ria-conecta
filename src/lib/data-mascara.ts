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
