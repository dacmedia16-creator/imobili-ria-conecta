// Mídia "Outro" exige o "Qual? (de onde veio o cliente)" — pedido de Denis 04/12 (t_c15327e2).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MIDIA_OUTRO_DETALHE_MSG,
  midiaComDetalhe,
  midiaOutroDetalheFalta,
  midiaOutroDetalheValido,
  validarProntaParaRevisao,
} from "./status";
import { campoDoErroBanco, destinoDaPendencia, destinoLancamento } from "./pendencia-navegacao";
import type { SaleRow } from "@/lib/database.types";

const ler = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8");
const MIG = "../../supabase/migrations/20270213120000_midia_outro_detalhe.sql";
const RB = "../../docs/sql/rollback/20270213120000_midia_outro_detalhe.rollback.sql";

const pendMidia = (midia: string | null, detalhe: string | null) =>
  validarProntaParaRevisao(
    { midia, midia_outro_detalhe: detalhe } as unknown as SaleRow,
    {},
    null,
    [],
  ).filter((p) => p.campo === "midia" || p.campo === "midia_outro");

describe('Mídia "Outro": campo "Qual?" obrigatório só com "Outro"', () => {
  it("exige pelo menos 3 caracteres sem contar espaços", () => {
    expect(midiaOutroDetalheValido(null)).toBe(false);
    expect(midiaOutroDetalheValido("")).toBe(false);
    expect(midiaOutroDetalheValido("   ")).toBe(false);
    expect(midiaOutroDetalheValido("a b")).toBe(false);
    expect(midiaOutroDetalheValido(" a  b ")).toBe(false);
    expect(midiaOutroDetalheValido("a b c")).toBe(true);
    expect(midiaOutroDetalheValido("Feirão")).toBe(true);
  });

  it('com "Outro" sem detalhe vira pendência de envio; com detalhe some', () => {
    expect(pendMidia("Outro", null).map((p) => p.campo)).toEqual(["midia_outro"]);
    expect(pendMidia("Outro", "ab").map((p) => p.campo)).toEqual(["midia_outro"]);
    expect(pendMidia("Outro", "Feirão")).toHaveLength(0);
  });

  it("nas outras mídias o detalhe não é exigido (e não conta mesmo se sobrar)", () => {
    for (const m of ["Instagram", "Placa", "Portal", "Indicação"]) {
      expect(midiaOutroDetalheFalta(m, null)).toBe(false);
      expect(pendMidia(m, null)).toHaveLength(0);
    }
  });

  it("sem mídia continua a pendência antiga (uma só, não duas)", () => {
    expect(pendMidia(null, null).map((p) => p.campo)).toEqual(["midia"]);
  });

  it('texto para exibir: "Outro — Feirão"; detalhe ignorado nas outras mídias', () => {
    expect(midiaComDetalhe("Outro", "  Feirão ")).toBe("Outro — Feirão");
    expect(midiaComDetalhe("Outro", null)).toBe("Outro");
    expect(midiaComDetalhe("Placa", "Feirão")).toBe("Placa");
    expect(midiaComDetalhe(null, "Feirão")).toBeNull();
  });

  it("pendência e erro do banco levam ao campo Qual? (venda e Lançamento)", () => {
    expect(destinoDaPendencia("midia_outro")?.alvoId).toBe("campo-venda-midia-outro");
    expect(destinoLancamento("midia_outro")?.alvoId).toBe("campo-lancamento-midia-outro");
    const sql = ler(MIG);
    const msgs = [...sql.matchAll(/raise exception '([^']+)'/g)].map((m) => m[1]);
    const msgOutro = msgs.find((m) => m.startsWith('Mídia "Outro"'));
    expect(msgOutro).toBe(MIDIA_OUTRO_DETALHE_MSG);
    expect(campoDoErroBanco({ code: "23514", message: msgOutro })).toBe("midia_outro");
    // as mensagens antigas continuam iguais e reconhecidas
    expect(msgs).toHaveLength(3);
    expect(campoDoErroBanco({ code: "23514", message: msgs[0] })).toBe("midia");
    expect(campoDoErroBanco({ code: "23514", message: msgs[2] })).toBe("occ_midia");
  });
});

describe("migration 20270213120000 e rollback", () => {
  const sql = ler(MIG);
  const rb = ler(RB);

  it("a trava só vale ao sair do rascunho (não é retroativa) e usa 3 caracteres sem espaços", () => {
    const bloco = sql.slice(
      sql.indexOf("t_c15327e2: Mídia"),
      sql.indexOf("Reabrir uma ocorrência"),
    );
    expect(bloco).toContain("old.status::text in ('rascunho', 'devolvida_ajuste')");
    expect(bloco).toContain("'arquivada', 'cancelada'");
    expect(bloco).toContain("new.midia = 'Outro'");
    expect(bloco).toMatch(
      /regexp_replace\(coalesce\(new\.midia_outro_detalhe, ''\), '\\s', '', 'g'\)\) < 3/,
    );
  });

  it("lista devolve midia e o detalhe só quando a mídia é Outro; filtro de Mídia igual", () => {
    expect(sql.match(/s\.midia,\n/g)).toHaveLength(2);
    expect(
      sql.match(
        /CASE WHEN s\.midia = 'Outro' THEN nullif\(btrim\(s\.midia_outro_detalhe\), ''\) END AS midia_outro_detalhe/g,
      ),
    ).toHaveLength(2);
    expect(sql.match(/_midia = '__sem_midia__'/gi)).toHaveLength(2);
  });

  it("rollback volta as 3 funções, tira a coluna e o registro da migration", () => {
    expect(rb.match(/CREATE OR REPLACE FUNCTION public\./g)).toHaveLength(3);
    expect(rb).not.toContain("midia_outro_detalhe,\n      sp.");
    expect(rb).toContain("COLUMN IF EXISTS midia_outro_detalhe");
    expect(rb).toContain("version = '20270213120000'");
  });
});
