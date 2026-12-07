import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// leads-db importa o cliente Supabase e o router; aqui só interessa a função com rpc injetado.
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@tanstack/react-router", () => ({ redirect: () => ({}) }));

import * as L from "@/lib/leads";
import { contarPainelLeads } from "@/lib/leads-db";
import type { Lead } from "@/lib/leads";

// t_2cffae73 (PR1 da SPEC t_9394be96, D5): cartões do Painel contados no banco + regra única de lead ativo.
type Extra = Partial<Lead> & { id: string };
const lead = (x: Extra): Lead =>
  ({
    etapa: "novo",
    responsavel_id: "r",
    no_banco_desde: null,
    arquivado_em: null,
    portal_transacao: null,
    ...x,
  }) as unknown as Lead;

/** 500 leads da lista (limite de listarLeads): 380 abertos, 20 ganhos, 100 perdidos. */
const lista500 = Array.from({ length: 500 }, (_, i) =>
  lead({ id: `l${i}`, etapa: i < 380 ? "novo" : i < 400 ? "ganho" : "perdido" }),
);

/** O que leads_painel_contagem devolve para a Única-fictícia com 882 leads na lista do banco. */
const rpc882 = {
  total: 870,
  abertos: 700,
  ganhos: 50,
  perdidos: 120,
  sem_responsavel: 3,
  no_banco: 12,
  taxa_ganho: 29,
  por_etapa: { novo: 600, em_atendimento: 100, ganho: 50, perdido: 120 },
  por_transacao: {
    venda: {
      total: 800,
      abertos: 650,
      ganhos: 40,
      perdidos: 110,
      sem_responsavel: 3,
      no_banco: 10,
      taxa_ganho: 27,
    },
    locacao: {
      total: 70,
      abertos: 50,
      ganhos: 10,
      perdidos: 10,
      sem_responsavel: 0,
      no_banco: 2,
      taxa_ganho: 50,
    },
  },
};

const rpcOk = (data: unknown) => vi.fn(async () => ({ data, error: null }));

describe("leads-painel-contagem", () => {
  it("cartões usam o total do banco, não a lista de 500", async () => {
    const rpc = rpcOk(rpc882);
    const cont = await contarPainelLeads({}, rpc);
    expect(rpc).toHaveBeenCalledWith("leads_painel_contagem", { _responsavel: null });
    const r = L.resumoDosCartoes(cont, lista500, "todos");
    expect(r.fonte).toBe("banco");
    expect(r.total).toBe(870);
    expect(r.abertos).toBe(700);
    expect(r.ganhos).toBe(50);
    expect(r.taxaGanho).toBe(29);
    expect(r.total).toBeGreaterThan(lista500.length);
    // Filtro Venda | Locação do Painel usa o mesmo número do banco, por grupo.
    expect(L.resumoDosCartoes(cont, lista500, "locacao").total).toBe(70);
    expect(L.resumoDosCartoes(cont, lista500, "venda").abertos).toBe(650);
    // "Meus leads" manda o próprio id ao banco.
    await contarPainelLeads({ responsavel: "u-1" }, rpc);
    expect(rpc).toHaveBeenLastCalledWith("leads_painel_contagem", { _responsavel: "u-1" });
  });

  it("lead ativo exclui banco e arquivado", () => {
    // Mesmas fixtures do SQL (supabase/tests/leads_painel_contagem.sql): A1 aberto, A2 no banco, A3 arquivado,
    // A4 ganho, A5 perdido.
    const fix = [
      lead({ id: "A1", etapa: "em_atendimento" }),
      lead({
        id: "A2",
        etapa: "novo",
        no_banco_desde: "2026-12-01T00:00:00Z",
        responsavel_id: null,
      }),
      lead({ id: "A3", etapa: "novo", arquivado_em: "2026-12-01T00:00:00Z" }),
      lead({ id: "A4", etapa: "ganho" }),
      lead({ id: "A5", etapa: "perdido" }),
    ];
    expect(fix.filter(L.leadAtivo).map((l) => l.id)).toEqual(["A1"]);
    const r = L.resumoPainel(fix);
    expect(r.abertos).toBe(1);
    expect(r.noBanco).toBe(1);
    // Lead no banco sem responsável não conta como "Sem responsável" (não é ativo).
    expect(r.semResponsavel).toBe(0);
  });

  it("total = abertos + ganhos + perdidos", async () => {
    const fix = [
      lead({ id: "1", etapa: "novo" }),
      lead({ id: "2", etapa: "proposta", responsavel_id: null }),
      lead({ id: "3", etapa: "ganho" }),
      lead({ id: "4", etapa: "perdido" }),
      lead({ id: "5", etapa: "perdido" }),
      lead({ id: "6", etapa: "novo", no_banco_desde: "2026-12-01T00:00:00Z" }),
    ];
    const r = L.resumoPainel(fix);
    expect(r).toEqual({
      total: 5,
      semResponsavel: 1,
      abertos: 2,
      ganhos: 1,
      perdidos: 2,
      noBanco: 1,
      taxaGanho: 33,
    });
    expect(r.total).toBe(r.abertos + r.ganhos + r.perdidos);
    // A resposta do banco também fecha a conta (o total é recalculado na leitura).
    const cont = await contarPainelLeads({}, rpcOk({ ...rpc882, total: 9999 }));
    expect(cont?.todos.total).toBe(700 + 50 + 120);
    expect(L.resumoPainel([]).taxaGanho).toBeNull();
  });

  it("sem a RPC, volta ao cálculo antigo sem quebrar", async () => {
    const semFuncao = vi.fn(async () => ({
      data: null,
      error: {
        code: "PGRST202",
        message: "Could not find the function public.leads_painel_contagem",
      },
    }));
    expect(await contarPainelLeads({}, semFuncao)).toBeNull();
    const explode = vi.fn(async () => {
      throw new Error("rede");
    });
    expect(await contarPainelLeads({}, explode)).toBeNull();
    expect(await contarPainelLeads({}, rpcOk({ algo: 1 }))).toBeNull();
    const r = L.resumoDosCartoes(null, lista500, "todos");
    expect(r.fonte).toBe("lista");
    expect(r.total).toBe(500);
    expect(r.abertos).toBe(380);
    expect(r.ganhos).toBe(20);
    expect(r.taxaGanho).toBe(17);
    // Sem a contagem não há aviso de limite (N desconhecido).
    expect(L.avisoLimiteLista(null)).toBeNull();
  });

  it('aviso "Mostrando N de M" só aparece quando M > teto da lista (2000 desde t_e203fd2f)', () => {
    expect(L.avisoLimiteLista(882)).toBeNull();
    expect(L.avisoLimiteLista(2000)).toBeNull();
    expect(L.avisoLimiteLista(2001)).toBe("Mostrando os 2000 mais recentes de 2.001.");
    expect(L.LIMITE_LISTA_LEADS).toBe(2000);
    // O limite da lista vale em listarLeads; o aviso usa a mesma constante.
    const db = readFileSync("src/lib/leads-db.ts", "utf8");
    expect(db).toContain("LIMITE_LISTA_LEADS");
    expect(db).not.toContain(".limit(500)");
  });

  it("a tela usa a contagem do banco nos cartões e mostra o aviso", () => {
    const tela = readFileSync("src/components/leads/LeadsPagina.tsx", "utf8");
    expect(tela).toContain("contarPainelLeads(");
    expect(tela).toContain("resumoDosCartoes(contagem, base ?? []");
    expect(tela).toContain("contagem.todos.total + contagem.todos.noBanco");
    expect(tela).toContain('data-testid="aviso-limite-lista"');
    expect(tela).not.toContain("resumoPainel(base ?? [])");
  });

  it("migration: SECURITY INVOKER, filtro de organização, sem anon e rollback com DROP", () => {
    const m = readFileSync("supabase/migrations/20270215120000_leads_painel_contagem.sql", "utf8");
    expect(m).toMatch(/STABLE SECURITY INVOKER/);
    expect(m).not.toMatch(/SECURITY DEFINER/);
    expect(m).toContain("l.organization_id = _org");
    expect(m).toContain("l.arquivado_em IS NULL");
    // Reativação: mesma regra da tela (RLS zz_reativo_so_dono + lista do dono via lead_reativo_pagina).
    expect(m).toContain("NOT (l.id = ANY (_reativo))");
    expect(m).toContain("public.lead_reativo_pagina()");
    expect(m).not.toMatch(/GRANT SELECT/);
    expect(m).toMatch(
      /REVOKE ALL ON FUNCTION public\.leads_painel_contagem\(uuid\) FROM PUBLIC, anon/,
    );
    expect(m).not.toMatch(/vendas_comerciais_(canonicas|validas)/);
    expect(m).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
    const rb = readFileSync(
      "docs/sql/rollback/20270215120000_leads_painel_contagem.rollback.sql",
      "utf8",
    );
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.leads_painel_contagem(uuid);");
  });
});
