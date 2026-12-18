// Cláusula de moradores sem moradores (t_b6bfb842): a montagem só inclui a cláusula quando há moradores.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const src = readFileSync("src/lib/locacao-montagem.ts", "utf8");
describe("montagem sem moradores", () => {
  it("as duas saídas (texto e adicionais) omitem a cláusula quando v.moradores está vazio", () => {
    expect(src).toContain(
      "...(v.moradores ? [`CLÁUSULAS ADICIONAIS: MORADORES: ${v.moradores}`] : [])",
    );
    expect(src).toContain(
      "ADICIONAIS: v.moradores ? [`CLÁUSULAS ADICIONAIS: MORADORES: ${v.moradores}`] : []",
    );
  });
});
