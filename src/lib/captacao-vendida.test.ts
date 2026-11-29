import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PlanItem } from "@/lib/feedback-captacao";
import { encerradaPelaVenda, estadoItemPlano, resumoPlano } from "@/lib/captacao-vendida";

// t_b7ee343b: captação vendida para de cobrar plano/anúncio/vencimento; distrato volta a cobrar.
const HOJE = "2026-11-29";
const item = (over: Partial<PlanItem>): PlanItem => ({
  action_id: "a1",
  category: "Foto e vídeo",
  label: "Produzir fotos profissionais",
  weight: "vital",
  sort: 1,
  in_plan: true,
  prazo: "2026-11-10",
  done_on: null,
  done_by_nome: null,
  proof_path: null,
  proof_name: null,
  semana: 1,
  semana_inicio: "2026-11-04",
  ...over,
});
const itens = [
  item({ action_id: "feito", done_on: "2026-11-05" }),
  item({ action_id: "atrasado" }),
  item({ action_id: "futuro", prazo: "2026-12-20" }),
];

describe("regra da captação vendida (tela)", () => {
  it("vendida: encerra; o que faltava vira 'encerrada pela venda' e nada fica atrasado", () => {
    const enc = encerradaPelaVenda({ situacao: "vendida" });
    expect(enc).toBe(true);
    expect(itens.map((i) => estadoItemPlano(i, HOJE, enc))).toEqual([
      "feito",
      "encerrada_venda",
      "encerrada_venda",
    ]);
    expect(resumoPlano(itens, HOJE, enc)).toMatchObject({ feitas: 1, total: 3, atrasadas: 0 });
  });

  it("distrato: venda cancelada/arquivada não volta da RPC (null) ou volta para negociação → cobra de novo", () => {
    for (const venda of [null, { situacao: "em_negociacao" as const }]) {
      const enc = encerradaPelaVenda(venda);
      expect(enc).toBe(false);
      expect(itens.map((i) => estadoItemPlano(i, HOJE, enc))).toEqual([
        "feito",
        "atrasada",
        "no_prazo",
      ]);
      expect(resumoPlano(itens, HOJE, enc).atrasadas).toBe(1);
    }
  });

  it("sem venda ou venda em rascunho: continua ativa como hoje", () => {
    expect(encerradaPelaVenda(undefined)).toBe(false);
    expect(encerradaPelaVenda({ situacao: "rascunho" })).toBe(false);
  });
});

const V = "20270111120000_captacao_vendida_encerra_cobrancas";
const ler = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const migration = ler(`supabase/migrations/${V}.sql`);
const rollback = ler(`supabase/rollback/${V}.rollback.sql`);
const corpo = (sql: string, fn: string) => {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  return sql.slice(i, sql.indexOf("END $function$;", i));
};

describe("migration da captação vendida (banco)", () => {
  it("vendida = venda ativa com venda_situacao_captacao 'vendida' (distrato e sem venda não contam)", () => {
    const f = corpo(migration, "exclusive_captacao_vendida");
    expect(f).toContain("s.exclusive_capture_id = _capture");
    expect(f).toContain("public.venda_situacao_captacao(s.status) = 'vendida'");
    // arquivada/cancelada viram 'encerrada' em venda_situacao_captacao → não entram.
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.exclusive_captacao_vendida(uuid) FROM PUBLIC, anon, authenticated;",
    );
  });

  it("Minha carreira, 1:1 e painel do gestor deixam de cobrar a vendida", () => {
    expect(corpo(migration, "carreira_pendencias_de")).toContain(
      "AND NOT public.exclusive_captacao_vendida(caps.id)),",
    );
    expect(corpo(migration, "exclusive_feedback_pendencias")).toContain(
      "AND NOT public.exclusive_captacao_vendida(c.id)),",
    );
    const mc = corpo(migration, "minhas_captacoes");
    expect(mc).toContain(
      "public.exclusive_captacao_vendida(c.id) THEN 'vendida' ELSE c.status END",
    );
    expect(mc).toContain("CASE WHEN caps.status = 'vendida' OR tot.v IS NULL");
  });

  it("não apaga histórico nem marca itens como feitos; nenhuma policy muda", () => {
    expect(migration).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s+(INTO|FROM)?\s*public\./i);
    expect(migration).not.toMatch(/(CREATE|ALTER|DROP)\s+POLICY|ROW LEVEL SECURITY/i);
  });

  it("rollback volta os 3 corpos sem a regra e remove a função nova", () => {
    expect(rollback).not.toContain("exclusive_captacao_vendida(c");
    expect(rollback).toContain("DROP FUNCTION IF EXISTS public.exclusive_captacao_vendida(uuid);");
    for (const fn of [
      "carreira_pendencias_de",
      "minhas_captacoes",
      "exclusive_feedback_pendencias",
    ])
      expect(rollback).toContain(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  });
});
