import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cartaoEmDestaque } from "./porta-sistemas";

// t_4d48d7b6 (Denis 29/11): o logo da UniHub para em "Meus sistemas"; a pessoa escolhe o sistema.
// O destino=... só destaca o cartão, nunca redireciona sozinho.
describe("Meus sistemas sem redirecionamento automático", () => {
  const fonte = readFileSync(
    new URL("../routes/_authenticated/meus-sistemas.tsx", import.meta.url),
    "utf8",
  );
  it("a página não troca de endereço sozinha", () => {
    expect(fonte).not.toMatch(/location\.(replace|assign)\s*\(/);
    expect(fonte).not.toMatch(/location\.href\s*=/);
  });
  it("destino=... só destaca o cartão pedido, e valor estranho não destaca nada", () => {
    expect(cartaoEmDestaque("estudo", "estudo")).toBe(true);
    expect(cartaoEmDestaque("visita", "estudo")).toBe(false);
    expect(cartaoEmDestaque("adm", "https://malicioso.invalid")).toBe(false);
    expect(cartaoEmDestaque("salas", null)).toBe(false);
  });
});
