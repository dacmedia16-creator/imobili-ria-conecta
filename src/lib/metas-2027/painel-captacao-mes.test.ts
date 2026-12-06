// PR3a (SPEC t_9394be96, item 3 só a data / D6, ADR 2), cartão t_c9d3794a: a captação conta no mês da ASSINATURA.
// Um ponto só no banco (exclusive_aprovada_em = coalesce(signed_on, último 'aprovar')) e o espelho TS da lista
// "cumpridas" do painel do corretor (dataDaCaptacao). A prova com dados roda em
// supabase/tests/run-captacao-mes-assinatura.sh.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ordemDataDaCaptacao, ultimaDefinicao } from "./captacao-mes-migrations";
import { dataDaCaptacao, listaCumpridas, type CaptacaoCorretor } from "./painel-corretor";
import { mesNoAno, realizadoMensal } from "./realizado";

// Assinada 30/09 e aprovada 02/10 (12h em SP = 15h UTC).
const CAP: CaptacaoCorretor = {
  id: "c1",
  imovel: "Casa · Centro",
  signedOn: "2026-09-30",
  aprovacoes: ["2026-10-02T15:00:00Z"],
};

describe("captação conta pelo mês da assinatura (PR3a)", () => {
  it("assinada 30/09, aprovada 02/10 conta em setembro", () => {
    // banco: exclusive_aprovada_em devolve signed_on primeiro (ordem invertida pelo PR3a)
    expect(ordemDataDaCaptacao()).toBe("assinatura");
    // espelho TS (lista "cumpridas" do painel do corretor)
    expect(dataDaCaptacao(CAP)).toBe("2026-09-30");
    const [item] = listaCumpridas([], [CAP], 2026);
    expect(item).toMatchObject({ tipo: "captacao", data: "2026-09-30" });
    expect(mesNoAno(item.data, 2026)).toBe(9);
    // painéis de Metas: a data que vem do RPC (chave aprovada_em = assinatura) cai em setembro
    const meses = realizadoMensal(
      [],
      [{ captureId: "c1", userId: "u", aprovadaEm: dataDaCaptacao(CAP)! }],
      2026,
    );
    expect(meses[8].captacoes).toBe(1);
    expect(meses[9].captacoes).toBe(0);
  });

  it("aprovada sem signed_on continua na data da aprovação (reserva, dia de São Paulo)", () => {
    expect(dataDaCaptacao({ signedOn: null, aprovacoes: ["2026-10-01T01:00:00Z"] })).toBe(
      "2026-09-30",
    );
    expect(dataDaCaptacao({ signedOn: null, aprovacoes: [] })).toBeNull();
    // o banco mantém o 'aprovar' como segundo argumento do coalesce
    expect(ultimaDefinicao("exclusive_aprovada_em").corpo).toMatch(/h\.action = 'aprovar'/);
  });

  it("assinada e aprovada no mesmo dia: nada muda", () => {
    expect(dataDaCaptacao({ signedOn: "2026-10-02", aprovacoes: ["2026-10-02T15:00:00Z"] })).toBe(
      "2026-10-02",
    );
  });

  it("farol usa só signed_on no funil de 90 dias (sem coalesce com a aprovação)", () => {
    const { corpo } = ultimaDefinicao("gestao_farol_dados");
    const capt90 = corpo.slice(corpo.indexOf("capt90 AS ("), corpo.indexOf("funil_cap AS ("));
    expect(capt90).toMatch(/AND c\.signed_on BETWEEN _ini90 AND _hoje/);
    expect(capt90).not.toMatch(/exclusive_aprovada_em/);
    expect(capt90).not.toMatch(/signed_on IS NULL/);
  });

  it("invariante (SPEC 7.1): migration e rollback não tocam vendas_comerciais_* nem dados", () => {
    const raiz = process.cwd();
    for (const f of [
      "supabase/migrations/20270222120000_captacao_mes_assinatura.sql",
      "docs/sql/rollback/20270222120000_captacao_mes_assinatura.rollback.sql",
    ]) {
      const sql = readFileSync(join(raiz, f), "utf8").replace(/--[^\n]*/g, "");
      expect(sql, f).not.toMatch(/vendas_comerciais_(canonicas|validas)/);
      expect(sql, f).not.toMatch(
        /\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|ALTER\s+TABLE|DROP\s+)/i,
      );
      expect(sql, f).not.toMatch(/photo_captacoes_assinadas|GRANT|REVOKE/);
      // só as 2 funções do escopo
      const fns = [...sql.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/g)].map(
        (m) => m[1],
      );
      expect(fns, f).toEqual(["exclusive_aprovada_em", "gestao_farol_dados"]);
    }
  });

  it("migration do PR3a: atributos de produção e nada de vendas/dados", () => {
    const { arquivo, corpo } = ultimaDefinicao("exclusive_aprovada_em");
    expect(arquivo).toBe("20270222120000_captacao_mes_assinatura.sql");
    expect(corpo).toMatch(/STABLE SECURITY DEFINER\n SET search_path TO ''/);
    expect(ultimaDefinicao("gestao_farol_dados").corpo).toMatch(
      /STABLE SECURITY DEFINER\n SET search_path TO ''/,
    );
  });
});
