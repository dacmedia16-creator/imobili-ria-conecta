// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERVALO_MIN_RECARGA_MS, useRecarregarAoFocar } from "./use-recarregar-ao-focar";

// Reproduz a captação: ao voltar o foco a tela troca o input por um skeleton (desmonta o input)
// e o onChange nunca chega. Aqui o "reload" faz exatamente isso.
function Tela({ onUpload, onReload }: { onUpload: (f: File) => void; onReload: () => unknown }) {
  const [loading, setLoading] = useState(false);
  useRecarregarAoFocar(() => {
    onReload();
    setLoading(true);
    return new Promise<void>((r) =>
      setTimeout(() => {
        setLoading(false);
        r();
      }, 300),
    );
  });
  if (loading) return createElement("div", { "data-testid": "skeleton" });
  return createElement("input", {
    type: "file",
    "data-testid": "arq",
    onChange: (e: { target: EventTarget | null }) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) onUpload(f);
    },
  });
}

const foco = () =>
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
const avanca = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("recarregar ao focar x seletor de arquivo", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("foco após 15 s com o seletor aberto não recarrega e o upload é chamado", () => {
    const onUpload = vi.fn();
    const onReload = vi.fn();
    const { getByTestId } = render(createElement(Tela, { onUpload, onReload }));
    const input = getByTestId("arq") as HTMLInputElement;
    act(() => {
      input.click();
    });
    avanca(INTERVALO_MIN_RECARGA_MS + 5_000);
    foco();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onReload).not.toHaveBeenCalled();
    const arquivo = new File(["x"], "rg.pdf", { type: "application/pdf" });
    Object.defineProperty(input, "files", { value: [arquivo] });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onUpload).toHaveBeenCalledWith(arquivo);
  });

  it("depois do cancel a recarga volta a funcionar", () => {
    const onReload = vi.fn();
    const { getByTestId } = render(createElement(Tela, { onUpload: vi.fn(), onReload }));
    const input = getByTestId("arq") as HTMLInputElement;
    act(() => {
      input.click();
    });
    act(() => {
      input.dispatchEvent(new Event("cancel", { bubbles: true }));
    });
    avanca(INTERVALO_MIN_RECARGA_MS + 1);
    foco();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("depois do change a recarga volta a funcionar", () => {
    const onReload = vi.fn();
    const { getByTestId } = render(createElement(Tela, { onUpload: vi.fn(), onReload }));
    const input = getByTestId("arq") as HTMLInputElement;
    act(() => {
      input.click();
    });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    avanca(INTERVALO_MIN_RECARGA_MS + 1);
    foco();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("seletor esquecido aberto expira pelo tempo de segurança", () => {
    const onReload = vi.fn();
    const { getByTestId } = render(createElement(Tela, { onUpload: vi.fn(), onReload }));
    act(() => {
      (getByTestId("arq") as HTMLInputElement).click();
    });
    avanca(10 * 60_000);
    foco();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("sem seletor aberto, recarrega normalmente após 15 s", () => {
    const onReload = vi.fn();
    render(createElement(Tela, { onUpload: vi.fn(), onReload }));
    avanca(INTERVALO_MIN_RECARGA_MS + 1);
    foco();
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("não dispara nova recarga enquanto a anterior ainda carrega", () => {
    const onReload = vi.fn();
    render(createElement(Tela, { onUpload: vi.fn(), onReload }));
    avanca(INTERVALO_MIN_RECARGA_MS + 1);
    foco(); // inicia recarga (300 ms)
    avanca(INTERVALO_MIN_RECARGA_MS); // passa o intervalo mínimo, mas...
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});
