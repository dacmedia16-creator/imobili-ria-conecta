/** Recarrega o navegador na URL (página inteira). Ponto único para os testes espiarem a recarga sem simular a rota. */
export function irParaUrl(url: string) {
  window.location.assign(url);
}
