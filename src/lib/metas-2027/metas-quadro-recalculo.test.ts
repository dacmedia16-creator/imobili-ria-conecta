// Metas 2027 — Corretor × Imobiliária (F1, t_9c25788e): a fórmula de recálculo gravada no banco
// (metas_quadro_ajustar, migration 20270401120000) tem de bater com a do Meu Plano (regras.ts metaOficialDoPlano).
// Fonte única dos números: a linha RECALC_CASOS da suíte SQL e as linhas RECALC_* do fixture. A suíte SQL prova que o
// banco produz esses números; este teste prova que regras.ts produz os MESMOS a partir do mesmo plano.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { calc, metaOficialDoPlano } from "@/lib/meu-plano-2027/regras";

const raiz = resolve(__dirname, "../../..");
const ler = (arq: string) => readFileSync(resolve(raiz, arq), "utf8");
function jsonDaLinha(texto: string, marca: string): Record<string, unknown> {
  const linhas = texto
    .split("\n")
    .filter((l) => l.includes("::jsonb") && l.trimEnd().endsWith(`-- ${marca}`));
  if (linhas.length > 1) throw new Error(`linha ${marca} repetida`);
  const linha = linhas[0];
  if (!linha) throw new Error(`linha ${marca} ausente`);
  const m = linha.match(/'(\{.*\})'::jsonb/);
  if (!m) throw new Error(`JSON da linha ${marca} ilegível`);
  return JSON.parse(m[1]);
}

const fixture = ler("supabase/tests/metas_quadro_fixture.sql");
const suite = ler("supabase/tests/metas_quadro.sql");
const respostas = jsonDaLinha(fixture, "RECALC_RESPOSTAS") as Record<string, string>;
const metaOficial = jsonDaLinha(fixture, "RECALC_META_OFICIAL") as Record<string, number | null>;
const casos = jsonDaLinha(suite, "RECALC_CASOS") as Record<string, number>;

/** Plano com transações e ticket trocados (como o ajuste da imobiliária), mantendo a comissão média do plano. */
function comAjuste(transacoes: number, ticket: number) {
  return metaOficialDoPlano(
    calc({
      ...respostas,
      "mt.tCapt": String(transacoes),
      "mt.tVenda": "0",
      "m.ticket": String(ticket),
    }),
  );
}

describe("metas_quadro recálculo = regras.ts (metaOficialDoPlano)", () => {
  it("meta oficial do fixture é a do Meu Plano para aquelas respostas", () => {
    const m = metaOficialDoPlano(calc(respostas));
    expect(m).not.toBeNull();
    expect(m!.comissao).toBe(metaOficial.meta_comissao);
    expect(m!.vgv).toBe(metaOficial.meta_vgv);
    expect(m!.vendas).toBe(metaOficial.meta_vendas);
  });

  it("ajustar transações: VGV e VGC do banco = regras.ts", () => {
    const ticketOrig = calc(respostas).ticket;
    const m = comAjuste(casos.transacoes, ticketOrig);
    expect(m!.vgv).toBe(casos.vgv_t);
    expect(m!.comissao).toBe(casos.vgc_t);
    // VGC = transações × (VGC original ÷ transações original), a conta que o banco faz:
    expect((casos.transacoes * metaOficial.meta_comissao!) / metaOficial.meta_vendas!).toBe(
      casos.vgc_t,
    );
  });

  it("ajustar ticket: VGV do banco = regras.ts (VGC não muda)", () => {
    expect(comAjuste(casos.transacoes, casos.ticket)!.vgv).toBe(casos.vgv_k);
    expect(comAjuste(casos.transacoes, casos.ticket2)!.vgv).toBe(casos.vgv_k2);
    expect(comAjuste(casos.transacoes, casos.ticket)!.comissao).toBe(casos.vgc_t);
  });
});
