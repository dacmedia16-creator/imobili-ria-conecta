// PR2b (SPEC t_9394be96, item 5 / D8), cartão t_c20f3723: regra única captacao_ativa.
// As fixtures (captacao-ativa.fixtures.json) são as MESMAS que a suíte SQL (supabase/tests/run-captacao-ativa.sh)
// roda contra public.captacao_ativa. O resultado do SQL fica gravado em supabase/tests/captacao_ativa_paridade_sql.out
// (gerado pelo runner na homologação) e aqui é comparado, caso a caso, com o espelho TS.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  captacaoAtiva,
  captacaoVencida,
  idsVendidas,
  TOOLTIP_CAPTACAO_ATIVA,
  type CaptacaoAtivaInput,
} from "./captacao-ativa";
import fixtures from "./captacao-ativa.fixtures.json";

const HOJE = "2026-12-06";
const somaDias = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Caso = (typeof fixtures.casos)[number] & {
  arquivada?: boolean;
  descartada?: boolean;
  finalizada?: boolean;
};

/** Mesmo caminho da tela: linhas de exclusive_situacao_venda_lista (sem arquivada/cancelada) → idsVendidas. */
function situacaoDaVenda(status: string): string {
  if (status === "rascunho") return "rascunho";
  return fixtures.status_vendida.includes(status) ? "vendida" : "em_negociacao";
}
function montar(caso: Caso, hoje = HOJE): CaptacaoAtivaInput {
  const linhas = caso.vendas
    .filter((s) => s !== "arquivada" && s !== "cancelada")
    .map((s) => ({ capture_id: caso.nome, situacao: situacaoDaVenda(s) }));
  return {
    status: caso.status,
    archived_at: caso.arquivada ? "2026-11-01T12:00:00Z" : null,
    discarded_at: caso.descartada ? "2026-11-01T12:00:00Z" : null,
    finalizada_at: caso.finalizada ? "2026-11-01T12:00:00Z" : null,
    signed_on: caso.signed === null ? null : somaDias(hoje, caso.signed),
    form_data: { condicoes: { prazo_dias_numero: caso.prazo } },
    vendida: idsVendidas(linhas).has(caso.nome),
  };
}
const caso = (nome: string) => (fixtures.casos as Caso[]).find((c) => c.nome === nome)!;

describe("captacao-ativa (regra única D8)", () => {
  it("vendida não conta", () => {
    expect(captacaoAtiva(montar(caso("F11_vendida_contrato_assinado")), HOJE)).toBe(false);
    expect(captacaoAtiva(montar(caso("F12_vendida_ocorrencia_concluida")), HOJE)).toBe(false);
    // a mesma captação sem a venda é ativa: quem tira é a venda
    expect(
      captacaoAtiva({ ...montar(caso("F11_vendida_contrato_assinado")), vendida: false }, HOJE),
    ).toBe(true);
  });

  it("vencida não conta (signed_on + prazo < hoje em São Paulo; o último dia ainda vale)", () => {
    expect(captacaoAtiva(montar(caso("F07_vencida")), HOJE)).toBe(false);
    expect(captacaoAtiva(montar(caso("F09_venceu_ontem")), HOJE)).toBe(false);
    expect(captacaoAtiva(montar(caso("F08_vence_hoje_ainda_ativa")), HOJE)).toBe(true);
    expect(
      captacaoVencida(
        { signed_on: "2026-09-06", form_data: { condicoes: { prazo_dias_numero: "90" } } },
        HOJE,
      ),
    ).toBe(true);
    expect(
      captacaoVencida(
        { signed_on: "2026-09-06", form_data: { condicoes: { prazo_dias_numero: "90" } } },
        "2026-12-05",
      ),
    ).toBe(false);
  });

  it("venda cancelada devolve a captação à lista de ativas", () => {
    expect(captacaoAtiva(montar(caso("F13_venda_cancelada_volta")), HOJE)).toBe(true);
    expect(captacaoAtiva(montar(caso("F14_venda_arquivada_volta")), HOJE)).toBe(true);
    // cancelada + outra venda assinada continua vendida
    expect(captacaoAtiva(montar(caso("F17_cancelada_e_outra_assinada")), HOJE)).toBe(false);
  });

  it("sem prazo é ativa (pergunta 6: sem prazo numérico ou sem signed_on = não vencida)", () => {
    for (const n of [
      "F02_sem_prazo",
      "F03_prazo_vazio",
      "F04_sem_signed_on",
      "F05_prazo_texto",
      "F06_prazo_5_digitos",
    ])
      expect(captacaoAtiva(montar(caso(n)), HOJE), n).toBe(true);
  });

  it("arquivada, descartada, finalizada e status diferente de aprovada não contam", () => {
    for (const n of [
      "F19_arquivada",
      "F20_descartada",
      "F21_finalizada",
      "F22_enviada",
      "F23_em_assinatura",
      "F24_rascunho_assinatura_antiga",
    ])
      expect(captacaoAtiva(montar(caso(n)), HOJE), n).toBe(false);
  });

  it("todas as fixtures dão o resultado esperado no espelho TS (em qualquer dia)", () => {
    for (const hoje of [HOJE, "2027-02-28", "2028-02-29"])
      for (const c of fixtures.casos as Caso[])
        expect(captacaoAtiva(montar(c, hoje), hoje), `${c.nome} @ ${hoje}`).toBe(c.ativa);
    expect(fixtures.casos.length).toBe(24);
  });

  it("paridade com fixtures do SQL: o resultado de public.captacao_ativa (suíte SQL) = espelho TS, caso a caso", () => {
    const arq = resolve(process.cwd(), "supabase/tests/captacao_ativa_paridade_sql.out");
    expect(existsSync(arq)).toBe(true);
    const sql = new Map(
      readFileSync(arq, "utf8")
        .split("\n")
        .filter((l) => l.startsWith("PARIDADE "))
        .map((l) => {
          const [, nome, valor] = l.trim().split(/\s+/);
          return [nome, valor === "true"] as const;
        }),
    );
    expect(sql.size).toBe(fixtures.casos.length);
    for (const c of fixtures.casos as Caso[]) {
      expect(sql.get(c.nome), `SQL ${c.nome}`).toBe(c.ativa);
      expect(captacaoAtiva(montar(c), HOJE), `TS ${c.nome}`).toBe(sql.get(c.nome));
    }
  });

  it("tooltip do cartão Ativas tem o texto aprovado", () => {
    expect(TOOLTIP_CAPTACAO_ATIVA).toBe("aprovada, não vendida, não vencida");
  });
});

// ------------------------------------------------------------------------------------------------
// Migration, rollback e runner (contrato técnico do ADR 3 + regras do APRENDIZADOS).
const RAIZ = process.cwd();
const V = "20270221120000_captacao_ativa_regra_unica";
const MIG = readFileSync(resolve(RAIZ, `supabase/migrations/${V}.sql`), "utf8");
const RB = readFileSync(resolve(RAIZ, `docs/sql/rollback/${V}.rollback.sql`), "utf8");
const RUNNER = readFileSync(resolve(RAIZ, "supabase/tests/run-captacao-ativa.sh"), "utf8");

describe("migration captacao_ativa", () => {
  it("cria captacao_ativa STABLE, SECURITY INVOKER, search_path '', sem anon nem authenticated", () => {
    expect(MIG).toContain(
      "CREATE FUNCTION public.captacao_ativa(_c public.exclusive_captures, _hoje date DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo'::text))::date)",
    );
    expect(MIG).toMatch(
      /RETURNS boolean\n LANGUAGE sql\n STABLE SECURITY INVOKER\n SET search_path TO ''/,
    );
    expect(MIG).toContain(
      "REVOKE ALL ON FUNCTION public.captacao_ativa(public.exclusive_captures, date) FROM PUBLIC, anon, authenticated;",
    );
    expect(MIG).not.toMatch(/GRANT[^;]*captacao_ativa[^;]*\b(anon|authenticated)\b/);
  });

  it("regra: aprovada, não arquivada/descartada/finalizada, não vendida, não vencida", () => {
    expect(MIG).toContain("_c.status = 'aprovada'");
    expect(MIG).toContain("_c.archived_at IS NULL");
    expect(MIG).toContain("_c.discarded_at IS NULL");
    expect(MIG).toContain("_c.finalizada_at IS NULL");
    expect(MIG).toContain("AND NOT public.exclusive_captacao_vendida(_c.id) -- REGRA_NAO_VENDIDA");
    expect(MIG).toMatch(/-- REGRA_NAO_VENCIDA/);
    expect(MIG).toContain("'^[0-9]{1,4}$'");
  });

  it("só redefine as 3 funções do escopo, com os atributos de produção", () => {
    const criadas = [...MIG.matchAll(/CREATE (?:OR REPLACE )?FUNCTION public\.(\w+)/g)]
      .map((m) => m[1])
      .sort();
    expect(criadas).toEqual([
      "captacao_ativa",
      "mapa_captacoes_v2",
      "metas_imobiliaria_estoque",
      "visita_captacao_ativa",
    ]);
    expect(MIG).toMatch(
      /FUNCTION public\.metas_imobiliaria_estoque\(\)\n RETURNS jsonb\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO ''/,
    );
    expect(MIG).toMatch(
      /FUNCTION public\.visita_captacao_ativa\(_c exclusive_captures\)\n RETURNS boolean\n LANGUAGE sql\n STABLE\n SET search_path TO ''/,
    );
    expect(MIG).toMatch(
      /LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO ''\nAS \$function\$\nDECLARE\n {2}_org uuid := public.current_org_id\(\);\n {2}_amplo boolean;/,
    );
    expect(MIG).not.toMatch(
      /ALTER FUNCTION|OWNER TO|ALTER TABLE|CREATE POLICY|ALTER POLICY|INSERT INTO|UPDATE public\.|DELETE FROM/,
    );
  });

  it("as 3 funções usam a regra única (e o estoque continua só para admin)", () => {
    expect(MIG).toContain("WHERE c.organization_id = _org AND public.captacao_ativa(c, _hoje))");
    expect(MIG).toContain("SELECT public.captacao_ativa(_c)\n");
    expect(MIG).toContain("WHERE x.organization_id = _org\n");
    expect(MIG).toContain("AND public.captacao_ativa(x)\n");
    expect(MIG).toContain("Só o administrador da imobiliária vê o estoque da imobiliária");
    expect(MIG).not.toContain(
      "AND (v.id IS NULL OR public.venda_situacao_captacao(v.status) <> 'vendida')",
    );
  });

  it("rollback = 3 corpos de produção (md5) + REVOKE + DROP FUNCTION captacao_ativa", () => {
    for (const md5 of [
      "11f91c5d5edc5eba81b3eb0dcbd1d034",
      "a011cd9a8c30b2dd1c05f88b1e13d5ae",
      "2010e7efca5a4fa6a056e3e4a5369ced",
    ])
      expect(RB).toContain(md5);
    expect(RB).not.toContain("captacao_ativa(c");
    expect(RB).not.toContain("captacao_ativa(x)");
    expect(RB).toContain(
      "c.status = 'aprovada' AND c.discarded_at IS NULL AND c.archived_at IS NULL)",
    );
    expect(RB).toContain(
      "SELECT _c.status = 'aprovada' AND _c.finalizada_at IS NULL AND _c.archived_at IS NULL AND _c.discarded_at IS NULL",
    );
    expect(RB).toContain(
      "REVOKE EXECUTE ON FUNCTION public.exclusive_captacao_vendida(uuid) FROM mt_1b_definer;",
    );
    expect(RB).toContain(
      "DROP FUNCTION IF EXISTS public.captacao_ativa(public.exclusive_captures, date);",
    );
  });

  it("invariante-vendas: o PR não toca vendas_comerciais_canonicas/validas (só lê no snapshot)", () => {
    for (const txt of [MIG, RB]) {
      const codigo = txt.replace(/--[^\n]*/g, ""); // comentários podem citar as funções; o código não
      expect(codigo).not.toMatch(/FUNCTION public\.vendas_comerciais_(canonicas|validas)/);
      expect(codigo).not.toMatch(/vendas_comerciais_/);
    }
  });

  it("runner SQL: set -euo pipefail, sem '|| true', conta testes e prova de mutação", () => {
    expect(RUNNER).toMatch(/^set -euo pipefail$/m);
    expect(RUNNER).not.toMatch(/\|\|\s*true/);
    expect(RUNNER).toMatch(/ESPERADOS=\d+/);
    expect(RUNNER).toContain("REGRA_NAO_VENDIDA");
    expect(RUNNER).toContain("REGRA_NAO_VENCIDA");
  });
});
