/**
 * t_c0e1c558 (diagnóstico t_49a02179) — a sincronização venda → Ocorrência apagava as parcelas previstas
 * digitadas na Ocorrência (Resumo vazio desde t_8f18d797) e o envio ao Financeiro era recusado com
 * "Previsão de recebimento não informada". A suíte de banco é
 * supabase/tests/run-ocorrencia-preserva-previsao.sh (homologação); aqui travamos o texto da migration.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ler = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const migration = ler("supabase/migrations/20270202120000_ocorrencia_preserva_previsao.sql");
const rollback = ler("supabase/rollback/20270202120000_ocorrencia_preserva_previsao.rollback.sql");

const CAMPOS = ["", "2", "3"].flatMap((n) =>
  ["valor", "data", "forma"].map((c) => `prev_recebimento${n}_${c}`),
);

describe("sincronizar_ocorrencia_antes_financeiro preserva a previsão da Ocorrência", () => {
  it("só copia a previsão da venda quando as 3 parcelas da Ocorrência estão vazias", () => {
    for (const campo of CAMPOS) {
      const venda = campo.replace("prev_recebimento", "previsao_recebimento");
      expect(migration).toContain(
        `${campo} = case when v_prev_vazia then v_sale.${venda} else ${campo} end`,
      );
      expect(migration).not.toMatch(new RegExp(`\\b${campo} = v_sale\\.`));
      // "vazia" olha os 3 campos de cada parcela da Ocorrência.
      expect(migration).toMatch(new RegExp(`o\\.${campo} is null|btrim\\(o\\.${campo}\\)`));
    }
  });

  // t_25ae4815: na 20270203120000 esses campos passaram a só preencher vazio (ocorrencia-fonte-dos-valores.test.ts).
  it("(histórico) na 20270202120000 os demais campos ainda eram copiados como antes", () => {
    for (const trecho of [
      "valor_negociado = v_sale.valor_negociado",
      "percentual_comissao = v_sale.percentual_comissao",
      "financiamento = coalesce(v_payment.financiamento, false)",
      "perform public.sync_occurrence_commissions(p_sale_id);",
      "parceria_tipo is null then",
    ]) {
      expect(migration).toContain(trecho);
      expect(rollback).toContain(trecho);
    }
  });

  it("rollback volta à cópia incondicional (definição de produção em 03/12/2026)", () => {
    for (const campo of CAMPOS) {
      const venda = campo.replace("prev_recebimento", "previsao_recebimento");
      expect(rollback).toContain(`${campo} = v_sale.${venda},`);
    }
    expect(rollback).not.toContain("v_prev_vazia");
  });
});
