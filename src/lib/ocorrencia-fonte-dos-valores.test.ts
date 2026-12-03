/**
 * t_25ae4815 (auditoria t_75233d5a, C2/C7) — decisão de Denis 03/12 ("1a"): depois que a Ocorrência existe,
 * ela é a fonte dos valores; a sincronização vinda da venda só preenche campo vazio. A suíte de banco é
 * supabase/tests/run-ocorrencia-fonte-dos-valores.sh (homologação); aqui travamos o texto da migration.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ler = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const migration = ler("supabase/migrations/20270205120000_ocorrencia_fonte_dos_valores.sql");
const rollback = ler("supabase/rollback/20270205120000_ocorrencia_fonte_dos_valores.rollback.sql");

const VALORES = ["valor_anunciado", "valor_negociado", "percentual_comissao"];
const FIN = ["financiamento_valor", "financiamento_previsao"];
const FIN_TEXTO = ["financiamento_banco", "financiamento_correspondente"];

describe("sincronizar_ocorrencia_antes_financeiro: a Ocorrência é a fonte", () => {
  it("valores e % só são preenchidos quando vazios na Ocorrência", () => {
    for (const c of VALORES) {
      expect(migration).toContain(`${c} = coalesce(${c}, v_sale.${c}),`);
      expect(migration).not.toMatch(new RegExp(`\\b${c} = v_sale\\.`));
    }
    expect(migration).toMatch(
      /valor_comissao = coalesce\(\s*valor_comissao,\s*v_sale\.valor_total_comissao/,
    );
  });

  it("financiamento: bloco vazio herda; marcado só completa o que falta; sim/não nunca são trocados", () => {
    expect(migration).toContain(
      "financiamento = case when v_fin_vazio then coalesce(v_payment.financiamento, false) else financiamento end",
    );
    expect(migration).toContain(
      "oba_credito = case when v_fin_vazio then coalesce(v_payment.oba_credito, false) else oba_credito end",
    );
    for (const c of FIN) expect(migration).toContain(`coalesce(${c}, v_payment.${c})`);
    for (const c of FIN_TEXTO)
      expect(migration).toContain(`coalesce(nullif(btrim(${c}), ''), v_payment.${c})`);
    expect(migration).not.toMatch(/\bfinanciamento(_\w+)? = v_payment\./);
  });

  it("previsão continua com a regra do PR #481", () => {
    for (const n of ["", "2", "3"])
      for (const c of ["valor", "data", "forma"]) {
        const campo = `prev_recebimento${n}_${c}`;
        const venda = `previsao_recebimento${n}_${c}`;
        expect(migration).toContain(
          `${campo} = case when v_prev_vazia then v_sale.${venda} else ${campo} end`,
        );
      }
  });

  it("parceria vinda da venda só preenche campos vazios da linha existente", () => {
    for (const [c, v] of [
      ["tipo", "parceria_tipo"],
      ["nome", "parceria_nome"],
      ["cpf_cnpj", "parceria_cpf_cnpj"],
    ])
      expect(migration).toContain(`${c} = coalesce(nullif(btrim(${c}), ''), v_sale.${v})`);
    expect(migration).toContain("percentual = coalesce(percentual, v_sale.parceria_percentual)");
    expect(migration).toContain("valor = coalesce(valor, v_sale.parceria_valor)");
  });

  it("C7: cópia roda antes da validação (gatilho renomeado com trg_a_)", () => {
    expect(migration).toMatch(
      /ALTER TRIGGER trg_sales_sync_antes_financeiro_status ON public\.sales\s+RENAME TO trg_a_sales_sync_antes_financeiro_status/,
    );
    expect(
      "trg_a_sales_sync_antes_financeiro_status" < "trg_bloquear_avanco_com_previsao_incompleta",
    ).toBe(true);
  });

  it("remove as 3 funções sem chamador, sem CASCADE", () => {
    for (const f of [
      "trg_sincronizar_previsao_ocorrencia_pendente()",
      "sincronizar_previsao_ocorrencia_pendente(uuid)",
      "sincronizar_base_financeira_ocorrencia(uuid)",
    ])
      expect(migration).toContain(`DROP FUNCTION public.${f};`);
    expect(migration).not.toMatch(/^DROP[^;]*CASCADE/im);
  });

  it("rollback volta à definição do PR #481, ao nome antigo do gatilho e recria as 3 funções", () => {
    expect(rollback).toContain("valor_negociado = v_sale.valor_negociado,");
    expect(rollback).toContain("financiamento_banco = v_payment.financiamento_banco,");
    expect(rollback).toContain(
      "then v_sale.previsao_recebimento_valor else prev_recebimento_valor end",
    );
    expect(rollback).not.toContain("v_fin_vazio");
    expect(rollback).toMatch(/RENAME TO trg_sales_sync_antes_financeiro_status/);
    for (const f of [
      "public.sincronizar_previsao_ocorrencia_pendente(p_sale_id uuid)",
      "public.sincronizar_base_financeira_ocorrencia(p_sale_id uuid)",
      "public.trg_sincronizar_previsao_ocorrencia_pendente()",
    ])
      expect(rollback).toContain(`CREATE OR REPLACE FUNCTION ${f}`);
  });
});
