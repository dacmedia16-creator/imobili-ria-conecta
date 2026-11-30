import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Decisão de Denis (30/11, tópico 6238): o cartão/logo do ADM MAX na UniHub abre "Meus sistemas"
 * (return_to=/meus-sistemas via linkEntrada()), igual aos outros sistemas — e não o Painel.
 */
const fonte = readFileSync(resolve(__dirname, "index.tsx"), "utf8");

function blocoDoCartao(id: string): string {
  const inicio = fonte.indexOf(`id: "${id}"`);
  expect(inicio).toBeGreaterThan(-1);
  const fim = fonte.indexOf("delay:", inicio);
  return fonte.slice(inicio, fim);
}

describe("UniHub — cartão do ADM MAX", () => {
  it("abre a entrada com return_to=/meus-sistemas (linkEntrada), não o login sem destino", () => {
    const bloco = blocoDoCartao("adm");
    expect(bloco).toMatch(/href:\s*linkEntrada\(\)/);
    expect(bloco).not.toMatch(/contaMaxLoginUrl\(/);
  });

  it("nenhum link da UniHub usa contaMaxLoginUrl('adm-max') sem destino", () => {
    expect(fonte).not.toMatch(/contaMaxLoginUrl\(\s*["']adm-max["']\s*\)/);
  });
});
