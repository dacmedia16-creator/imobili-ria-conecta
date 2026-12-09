// Metas 2027 — Corretor × Imobiliária (F1, t_9c25788e): a fórmula de recálculo gravada no banco
// (metas_quadro_ajustar, migration 20270407120000) tem de bater com a do Meu Plano (regras.ts metaOficialDoPlano).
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

  it("ticket zero: regras.ts não tem VGV (null); o banco grava R$ 0 (a conta), nunca o VGV antigo", () => {
    // No Meu Plano, ticket 0 = "sem VGV" (null, mostra "—"). No quadro, NULL significa "volta ao original", o que
    // reapresentaria o VGV antigo. Por isso o banco grava a própria conta: (30 ÷ 2) × 0 = 0 (revisão 1, item 2a).
    expect(comAjuste(casos.transacoes, casos.ticket_zero)!.vgv).toBeNull();
    expect((casos.transacoes / 2) * casos.ticket_zero).toBe(casos.vgv_zero);
    expect(casos.vgv_zero).not.toBe(casos.vgv_k2);
    // VGC não depende do ticket: igual ao ajuste só de transações.
    expect(comAjuste(casos.transacoes, casos.ticket_zero)!.comissao).toBe(casos.vgc_t);
  });

  it("plano parcial (sem meta oficial gravada) não é base: o banco ignora o ticket das respostas", () => {
    // O fixture do plano parcial (c_a4) usa as MESMAS respostas do c_a3; só falta a meta oficial gravada.
    const parcial = fixture.split("\n").filter((l) => l.includes("::jsonb, NULL, NULL);"));
    expect(parcial).toHaveLength(1);
    const m = parcial[0].match(/'(\{.*\})'::jsonb, NULL, NULL\);/);
    expect(JSON.parse(m![1])).toEqual(respostas);
    // regras.ts calcularia um VGV com aquelas respostas; o quadro NÃO usa (R7: original "—" sem meta oficial).
    expect(comAjuste(casos.transacoes, calc(respostas).ticket)!.vgv).toBe(casos.vgv_t);
    expect(suite).toContain("v_a4_1 IS NULL");
  });
});
