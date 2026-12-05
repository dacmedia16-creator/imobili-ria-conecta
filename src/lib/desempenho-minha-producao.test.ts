import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  comissaoComoCorretorPorPessoa,
  minhaProducaoPorPessoa,
  NOTA_MINHA_PRODUCAO,
  ROTULO_COMISSAO_MINHA_PRODUCAO,
  type ParticipacaoOc,
} from "./desempenho-minha-producao";

// PR2a da SPEC t_9394be96 (D1, D10), cartão t_19dc1a2c.
const V = "20270216120000_minha_producao_todos_papeis_listas_org";
// Leitura preguiçosa: arquivo ausente (ex.: main antes do PR) vira "" e o teste falha sozinho, não a suíte inteira.
const ler = (p: string) => {
  const caminho = path.resolve(process.cwd(), p);
  return existsSync(caminho) ? readFileSync(caminho, "utf8") : "";
};
const arq = {
  get mig() {
    return ler(`supabase/migrations/${V}.sql`);
  },
  get rb() {
    return ler(`docs/sql/rollback/${V}.rollback.sql`);
  },
  get tela() {
    return ler("src/routes/_authenticated/visao-executiva.tsx");
  },
};

/** Corpo de uma função (do CREATE até o próximo $function$;) no texto da migration/rollback. */
function corpo(sql: string, nome: string): string {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  expect(ini, `função ${nome} no arquivo`).toBeGreaterThanOrEqual(0);
  const fim = sql.indexOf("$function$;", sql.indexOf("$function$", ini) + 10);
  return sql.slice(ini, fim);
}

// Fixture espelhada da suíte SQL (supabase/tests/minha_producao_listas_org_base.sql).
const FIXTURE: ParticipacaoOc[] = [
  { sale_id: "V1", user_id: "C1", papel: "corretor_captador", valor: 5000 },
  { sale_id: "V1", user_id: "C1", papel: "corretor_vendedor", valor: 4000 },
  { sale_id: "V1", user_id: "L1", papel: "lider_captador", valor: 500 },
  { sale_id: "V1", user_id: "IN", papel: "indicador_vendedor", valor: 300 },
  { sale_id: "V2", user_id: "C1", papel: "corretor_vendedor", valor: 6000 },
  { sale_id: "V2", user_id: "CO", papel: "coordenador_lancamento", valor: 800 },
  { sale_id: "V3", user_id: "SE", papel: "corretor_captador", valor: 3000 },
  { sale_id: "V3", user_id: "SE", papel: "corretor_vendedor", valor: 2000 },
  { sale_id: "V3", user_id: "G1", papel: "gestor", valor: 200 },
  {
    sale_id: "V3",
    user_id: null,
    papel: "indicador_captador",
    valor: 999,
    sem_cadastro_confirmado: true,
  },
];

describe("desempenho-minha-producao (D1: todos os papéis, igual ao Meu Realizado)", () => {
  it("soma líder, indicador e coordenador além de captador e vendedor", () => {
    // Regra no banco: o filtro de papel saiu das 2 funções (ranking e detalhe).
    for (const fn of [
      "desempenho_ranking_corretor_proprio_periodo",
      "desempenho_detalhe_corretor_proprio_periodo",
    ]) {
      const c = corpo(arq.mig, fn);
      expect(c).not.toMatch(/and oc\.papel::text in \('corretor_captador','corretor_vendedor'\)/);
      expect(c).toContain("coalesce(oc.sem_cadastro_confirmado, false) = false");
    }
    expect(corpo(arq.mig, "desempenho_ranking_corretor_proprio_periodo")).toContain(
      "where oc.user_id is not null",
    );
    expect(corpo(arq.mig, "desempenho_detalhe_corretor_proprio_periodo")).toContain(
      "where oc.user_id = _corretor_id",
    );
    // Espelho TS com a fixture da suíte SQL: mesmos números.
    expect(minhaProducaoPorPessoa(FIXTURE)).toEqual({
      C1: { vendas: 2, comissao: 15000, comoCorretor: 15000 },
      L1: { vendas: 1, comissao: 500, comoCorretor: 0 },
      IN: { vendas: 1, comissao: 300, comoCorretor: 0 },
      CO: { vendas: 1, comissao: 800, comoCorretor: 0 },
      SE: { vendas: 1, comissao: 5000, comoCorretor: 5000 },
      G1: { vendas: 1, comissao: 200, comoCorretor: 0 },
    });
  });

  it("dois papéis na mesma venda contam 1 venda e somam as 2 comissões", () => {
    const r = minhaProducaoPorPessoa(FIXTURE.filter((l) => l.sale_id === "V1"));
    expect(r.C1).toEqual({ vendas: 1, comissao: 9000, comoCorretor: 9000 });
    expect(corpo(arq.mig, "desempenho_ranking_corretor_proprio_periodo")).toContain(
      "group by oc.user_id, vp.sale_id",
    );
  });

  it("número do ranking = número do detalhe = Meu Realizado (mesma regra de papel nos 3)", () => {
    const meuRealizado = ler("supabase/tests/minha_producao_listas_org.sql"); // a paridade de valores roda na suíte SQL (teste "ranking = detalhe = Meu Realizado")
    expect(meuRealizado).toContain("ranking = numero do detalhe = Meu Realizado");
    // Ranking e detalhe com o MESMO filtro (nenhum dos dois filtra papel) e a mesma base de vendas.
    const rk = corpo(arq.mig, "desempenho_ranking_corretor_proprio_periodo");
    const dt = corpo(arq.mig, "desempenho_detalhe_corretor_proprio_periodo");
    for (const c of [rk, dt]) {
      expect(c).toContain("from public.vendas_comerciais_validas() v");
      expect(c).not.toMatch(/oc\.papel::text in \([^)]*\)\s*\n\s*and coalesce/);
    }
    // Só a coluna "Como corretor" separa captação/venda (não muda o total).
    expect(rk).toContain("'comissao_como_corretor', comissao_como_corretor");
  });

  it("indicador sem cadastro (user_id nulo) fica fora, como hoje", () => {
    const r = minhaProducaoPorPessoa(FIXTURE);
    expect(Object.keys(r)).not.toContain("null");
    expect(Object.values(r).reduce((s, p) => s + p.comissao, 0)).toBe(21800);
  });

  it("coluna Como corretor usa comissao_como_corretor (e o total antigo como reserva no banco antigo)", () => {
    expect(
      comissaoComoCorretorPorPessoa([
        { corretor_id: "C1", comissao: 15500, comissao_como_corretor: 15000 },
        { corretor_id: "L1", comissao: "500", comissao_como_corretor: "0" },
        { corretor_id: "X", comissao: 700 }, // resposta do banco antigo: comissao já era só captação/venda
      ]),
    ).toEqual({ C1: 15000, L1: 0, X: 700 });
    expect(comissaoComoCorretorPorPessoa(null)).toEqual({});
    expect(arq.tela).toContain("comissaoComoCorretorPorPessoa(");
  });

  it("tela: sai a nota 'só captação/venda' e entra o texto de todos os papéis", () => {
    expect(arq.tela).not.toContain("Produção como corretor (captação e venda)");
    expect(arq.tela).not.toMatch(/Só captações e vendas próprias/);
    expect(arq.tela).not.toMatch(/ficam fora daqui/);
    expect(arq.tela).toContain("rotuloComissao={ROTULO_COMISSAO_MINHA_PRODUCAO}");
    expect(arq.tela).toContain("nota={NOTA_MINHA_PRODUCAO}");
    expect(ROTULO_COMISSAO_MINHA_PRODUCAO).toMatch(/todos os papéis/);
    expect(NOTA_MINHA_PRODUCAO).toMatch(/líder, indicação, gestão e coordenação/);
    expect(NOTA_MINHA_PRODUCAO).toMatch(/Mesma regra do Meu Realizado/);
  });
});

describe("migration 20270216120000 (contrato)", () => {
  it("só redefine as 6 funções (mesmas assinaturas), sem DDL de tabela, grant nem dado", () => {
    expect(arq.mig.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(6);
    for (const assinatura of [
      "public.desempenho_ranking_corretor_proprio_periodo(_de date, _ate date)",
      "public.desempenho_detalhe_corretor_proprio_periodo(_de date, _ate date, _corretor_id uuid)",
      "public.list_active_corretores()",
      "public.list_active_gestores()",
      "public.list_active_team_leaders()",
      "public.list_active_users()",
    ])
      expect(arq.mig).toContain(`CREATE OR REPLACE FUNCTION ${assinatura}`);
    expect(arq.mig).not.toMatch(
      /\b(ALTER|DROP|CREATE)\s+TABLE\b|\bGRANT\b|\bREVOKE\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\s+FUNCTION\b/i,
    );
  });

  it("D10: as 4 listas filtram a organização atual e mantêm a conta de teste fora", () => {
    for (const fn of [
      "list_active_corretores",
      "list_active_gestores",
      "list_active_team_leaders",
      "list_active_users",
    ]) {
      const c = corpo(arq.mig, fn);
      // filtro estrito da SPEC (D10): sem exceção de multiunidade
      expect(c).toContain("AND p.organization_id = public.current_org_id()");
      expect(c).not.toContain("mu_visitantes_ctx");
      expect(c).toContain("AND NOT public.eh_conta_teste(p.email)");
      expect(c).toContain("AND public.is_active_user(auth.uid())");
      expect(c).toContain("STABLE SECURITY DEFINER");
    }
  });

  it("SPEC 9.1: ranking e detalhe da Minha produção limitam o resultado a auth.uid(), liderados ou admin/financeiro", () => {
    const ranking = corpo(arq.mig, "desempenho_ranking_corretor_proprio_periodo");
    const detalhe = corpo(arq.mig, "desempenho_detalhe_corretor_proprio_periodo");
    expect(ranking).toMatch(
      /where \(corretor_id = auth\.uid\(\) or .*is_lead_of\(auth\.uid\(\), corretor_id\)\)\) -- AUTZ_9_1/,
    );
    expect(detalhe).toMatch(
      /and \(_corretor_id = auth\.uid\(\) or .*is_lead_of\(auth\.uid\(\), _corretor_id\)\)\) -- AUTZ_9_1/,
    );
    for (const c of [ranking, detalhe]) {
      expect(c).toContain("array['admin','super_admin','financeiro']::app_role[]");
      // sem ampliar a RLS: continuam INVOKER (a função não ganha SECURITY DEFINER)
      expect(c).not.toContain("SECURITY DEFINER");
    }
  });

  it("não toca vendas_comerciais_canonicas/validas (invariante financeira, SPEC 7.1)", () => {
    expect(arq.mig).not.toMatch(/FUNCTION public\.vendas_comerciais_(canonicas|validas)/);
    expect(arq.rb).not.toMatch(/FUNCTION public\.vendas_comerciais_(canonicas|validas)/);
  });

  it("rollback devolve os 6 corpos de produção de hoje (com filtro de papel e sem filtro de org)", () => {
    expect(arq.rb.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(6);
    expect(arq.rb.match(/md5\(pg_get_functiondef\) produção = [0-9a-f]{32}/g)).toHaveLength(6);
    expect(corpo(arq.rb, "desempenho_ranking_corretor_proprio_periodo")).toContain(
      "and oc.papel::text in ('corretor_captador','corretor_vendedor')",
    );
    expect(corpo(arq.rb, "desempenho_detalhe_corretor_proprio_periodo")).toContain(
      "and oc.papel::text in ('corretor_captador','corretor_vendedor')",
    );
    expect(arq.rb).not.toContain("current_org_id");
    expect(arq.rb).toContain("AND NOT public.eh_conta_teste(p.email)");
  });

  it("suíte SQL: runner sem '|| true', com set -euo pipefail e contagem fixa de testes", () => {
    const run = ler("supabase/tests/run-minha-producao-listas-org.sh");
    expect(run).toContain("set -euo pipefail");
    expect(run).not.toMatch(/\|\|\s*true/);
    expect(run).toMatch(/^ESPERADOS=\d+$/m);
    expect(run).toContain("MUTACAO");
  });
});
