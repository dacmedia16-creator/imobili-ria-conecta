import { useEffect, useRef } from "react";

/** Intervalo mínimo entre recargas automáticas (evita rajada ao alternar abas rapidamente). */
export const INTERVALO_MIN_RECARGA_MS = 15_000;

/**
 * Tempo máximo em que um seletor de arquivo aberto segura a recarga. Se o `change`/`cancel` nunca
 * vier (navegadores sem evento `cancel`), a recarga volta sozinha depois disso.
 */
export const SEGURANCA_SELETOR_ARQUIVO_MS = 5 * 60_000;

/** Decide se a volta à aba deve recarregar (aba visível e já passou o intervalo mínimo). */
export function deveRecarregar(visivel: boolean, agora: number, ultima: number): boolean {
  return visivel && agora - ultima >= INTERVALO_MIN_RECARGA_MS;
}

const ehInputArquivo = (alvo: EventTarget | null): boolean =>
  typeof HTMLInputElement !== "undefined" &&
  alvo instanceof HTMLInputElement &&
  alvo.type === "file";

/**
 * Recarrega os dados quando a aba volta a ficar visível (página aberta há tempo mostra estado
 * antigo, ex.: captação já aprovada). Só leitura; não mexe em nada no banco.
 *
 * Não recarrega (1) com o seletor de arquivo/câmera aberto: ao fechar, o navegador dispara o foco
 * ANTES do `change`, e a recarga desmontaria o `<input type=file>`, perdendo o arquivo escolhido;
 * (2) enquanto a recarga anterior ainda não terminou.
 */
export function useRecarregarAoFocar(recarregar: () => unknown): void {
  const fn = useRef(recarregar);
  fn.current = recarregar;
  useEffect(() => {
    let ultima = Date.now();
    let seletorAbertoEm: number | null = null;
    let carregando = false;
    const aoAbrirSeletor = (e: Event) => {
      if (ehInputArquivo(e.target)) seletorAbertoEm = Date.now();
    };
    const aoFecharSeletor = (e: Event) => {
      if (ehInputArquivo(e.target)) seletorAbertoEm = null;
    };
    const aoMudar = () => {
      const agora = Date.now();
      if (carregando) return;
      if (seletorAbertoEm !== null && agora - seletorAbertoEm < SEGURANCA_SELETOR_ARQUIVO_MS)
        return;
      if (!deveRecarregar(document.visibilityState === "visible", agora, ultima)) return;
      ultima = agora;
      carregando = true;
      const fim = () => {
        carregando = false;
      };
      try {
        void Promise.resolve(fn.current()).then(fim, fim);
      } catch {
        fim();
      }
    };
    document.addEventListener("visibilitychange", aoMudar);
    window.addEventListener("focus", aoMudar);
    // Captura: pega o clique no input antes de qualquer stopPropagation da tela.
    document.addEventListener("click", aoAbrirSeletor, true);
    document.addEventListener("change", aoFecharSeletor, true);
    document.addEventListener("cancel", aoFecharSeletor, true);
    return () => {
      document.removeEventListener("visibilitychange", aoMudar);
      window.removeEventListener("focus", aoMudar);
      document.removeEventListener("click", aoAbrirSeletor, true);
      document.removeEventListener("change", aoFecharSeletor, true);
      document.removeEventListener("cancel", aoFecharSeletor, true);
    };
  }, []);
}
