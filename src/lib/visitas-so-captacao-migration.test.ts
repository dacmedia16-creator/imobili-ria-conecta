import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_a86cb8b7 — visitas do Visita MAX ligadas SÓ pela captação. Confere o texto da migration e do rollback
// (o comportamento com dados reais foi ensaiado em transação desfeita; ver o cartão).
const V = "20270113120000";
const migration = readFileSync(
  new URL(`../../supabase/migrations/${V}_visitas_so_captacao.sql`, import.meta.url),
  "utf8",
);
const rollback = readFileSync(
  new URL(`../../supabase/rollback/${V}_visitas_so_captacao.rollback.sql`, import.meta.url),
  "utf8",
);
const anterior = readFileSync(
  new URL(`../../supabase/migrations/20270111130000_visitas_visita_feedback.sql`, import.meta.url),
  "utf8",
);

describe("visitas só pela captação (migration 20270113120000)", () => {
  it("anúncio não liga mais: o código que chegar é ignorado e a função por anúncio sai", () => {
    const gravar = migration.slice(migration.indexOf("FUNCTION public.visita_visitas_gravar"));
    expect(gravar).not.toMatch(/i->>'remax_codigo'/);
    expect(gravar).toContain("visita_captacao_por_endereco(_org");
    expect(migration).toMatch(
      /DROP FUNCTION IF EXISTS public\.visita_visitas_anuncio_por_endereco/,
    );
  });

  it("antiga (com código) nunca é apagada pelo sync, nem quando a ficha é removida no Visita", () => {
    expect(migration).toContain("IF v_old_code IS NOT NULL AND (v_remover OR v_data IS NULL) THEN");
    expect(migration).toContain("v_hist := v_cap IS NULL AND v_old_code IS NOT NULL;");
  });

  it("antiga removida/cancelada no Visita sai do Feedback (capture_id zerado) e fica só no histórico", () => {
    const gravar = migration.slice(migration.indexOf("FUNCTION public.visita_visitas_gravar"));
    const ini = gravar.indexOf("IF v_old_code IS NOT NULL AND (v_remover OR v_data IS NULL) THEN");
    expect(ini).toBeGreaterThan(-1);
    const ramo = gravar.slice(ini, gravar.indexOf("CONTINUE;", ini));
    expect(ramo).toMatch(/SET versao = v_ver, capture_id = NULL\b/);
    // nada é apagado e o código antigo fica
    expect(ramo).not.toMatch(/DELETE|code\s*=\s*NULL/);
  });

  it("visita já ligada não some quando a captação é finalizada depois; endereço editado religa", () => {
    expect(migration).toContain("AND (public.visita_captacao_ativa(c) OR c.id = v_old_cap)");
    expect(migration).toContain(
      "v_cap := v_old_cap; v_lig := coalesce(v_old_lig, 'captacao_endereco');",
    );
  });

  it("endereço que vai ao Visita é só rua + número (sem complemento)", () => {
    expect(migration).toContain(
      "'endereco', public.visita_endereco_curto(c.form_data->'imovel'->>'endereco')",
    );
  });

  it("captação da lista precisa ser da MESMA imobiliária; endereço só liga com UMA captação ativa", () => {
    expect(migration).toContain("c.organization_id = _org");
    expect(migration).toContain("CASE WHEN count(*) = 1 THEN");
    expect(migration).toMatch(
      /_c\.status = 'aprovada' AND _c\.finalizada_at IS NULL AND _c\.archived_at IS NULL AND _c\.discarded_at IS NULL/,
    );
  });

  it("visitas antigas: nada é apagado; religação idempotente só onde capture_id está vazio", () => {
    const passo6 = migration.slice(migration.indexOf("-- 6) visitas antigas"));
    expect(passo6).toContain("WHERE v.capture_id IS NULL AND v.code IS NOT NULL");
    expect(passo6).not.toMatch(/DELETE/);
    // o código antigo nunca é zerado
    expect(migration).not.toMatch(/code\s*=\s*NULL/);
  });

  it("Feedback mostra só as visitas da captação do imóvel", () => {
    const fb = migration.slice(migration.indexOf("FUNCTION public.owner_feedback_visitas"));
    expect(fb).toContain("_cap := public.owner_feedback_captura(_org, _code)");
    expect(fb).toContain("IF _cap IS NULL THEN RETURN; END IF;");
    expect(fb).toContain("AND v.capture_id = _cap");
  });

  it("lista para o Visita sai só com os campos permitidos e só para service_role", () => {
    const lista = migration.slice(
      migration.indexOf("FUNCTION public.visita_captacoes_lista"),
      migration.indexOf("-- 4) gravação"),
    );
    // chaves do jsonb_build_object: uma por linha, no começo da linha
    const chaves = [...lista.matchAll(/^\s+'([a-z_]+)', /gm)].map((m) => m[1]);
    expect(chaves).toEqual([
      "captacao_id",
      "adm_captor_id",
      "codigo",
      "tipo",
      "endereco",
      "bairro",
      "cidade",
    ]);
    expect(lista).not.toMatch(/proprietario|cpf|telefone|valor/i);
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.visita_captacoes_lista(uuid) FROM PUBLIC, anon, authenticated",
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.visita_captacoes_lista(uuid) TO service_role",
    );
  });

  it("rollback: versão certa no schema_migrations e funções da 20270111130000 copiadas sem mudança", () => {
    expect(rollback).toContain(
      `DELETE FROM supabase_migrations.schema_migrations WHERE version = '${V}';`,
    );
    expect(rollback.match(/schema_migrations WHERE version = '(\d+)'/g)).toHaveLength(1);
    const ini = anterior.indexOf("-- 3) ligação pelo endereço");
    const fim = anterior.indexOf("-- 6) disparo");
    expect(rollback).toContain(anterior.slice(ini, fim).trimEnd());
    // a trava nova sai antes de consertar os dados (lição t_ec2962bd)
    expect(rollback.indexOf("DROP CONSTRAINT IF EXISTS visita_visitas_ligada")).toBeLessThan(
      rollback.indexOf("DELETE FROM public.visita_visitas WHERE code IS NULL"),
    );
  });
});
