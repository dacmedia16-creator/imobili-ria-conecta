import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_f780fa98 / t_b7d81156: só o botão "Virou venda" muda (captador + líder + admin; colega fora).
// Proposta de compra e CRM seguem com exclusive_pode_virar_venda de hoje.
const ler = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const NOME = "20270508120000_virou_venda_admin_sem_colegas";
const sql = ler(`supabase/migrations/${NOME}.sql`).replace(/--.*$/gm, "");
const rb = ler(`docs/sql/rollback/${NOME}.rollback.sql`).replace(/--.*$/gm, "");

const corpo = (txt: string, nome: string) => {
  const i = txt.indexOf(`FUNCTION public.${nome}(`);
  const fim = txt.indexOf("$function$;", txt.indexOf("AS $function$", i) + 5);
  return txt.slice(i, fim);
};

describe("migration Virou venda: função nova só para o botão", () => {
  it("NÃO altera exclusive_pode_virar_venda (regra de hoje fica para proposta e CRM)", () => {
    expect(sql).not.toMatch(/FUNCTION public\.exclusive_pode_virar_venda/);
    expect(sql).not.toMatch(/ALTER FUNCTION public\.exclusive_pode_virar_venda/);
  });
  it("exclusive_pode_abrir_venda: captador, líder e admin/super_admin da mesma org", () => {
    const f = corpo(sql, "exclusive_pode_abrir_venda");
    expect(sql).toContain(
      "CREATE FUNCTION public.exclusive_pode_abrir_venda(_id uuid, _actor uuid)",
    );
    expect(f).toContain("c.captor_id = _actor");
    expect(f).toContain("public.is_lead_of(_actor, c.captor_id)");
    expect(f).toMatch(/OR public\.has_any_role\(_actor, ARRAY\['admin','super_admin'\]/);
    expect(f).toContain("c.organization_id = public.current_org_id()");
    expect(f).toContain(
      "c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL",
    );
    expect(f).toContain("public.is_active_user(_actor)");
    expect(f).toContain("SECURITY DEFINER SET search_path TO ''");
  });
  it("colega de equipe não passa no botão (sem team_members/teams)", () => {
    const f = corpo(sql, "exclusive_pode_abrir_venda");
    expect(f).not.toContain("team_members");
    expect(f).not.toContain("public.teams");
  });
  it("botão usa a regra nova e a mensagem não cita 'mesma equipe'", () => {
    const f = corpo(sql, "exclusive_virar_venda");
    expect(f).toContain("public.exclusive_pode_abrir_venda(_id, auth.uid())");
    expect(f).toContain("exclusive_virar_venda_interna(_id)");
    expect(f).not.toContain("exclusive_pode_virar_venda");
    expect(f).not.toContain("mesma equipe");
    expect(corpo(sql, "exclusive_pode_abrir_venda")).not.toContain("mesma equipe");
  });
  it("criação da venda existe uma vez só (interna), sem checagem de quem pode e fechada ao cliente", () => {
    const f = corpo(sql, "exclusive_virar_venda_interna");
    expect(f).not.toContain("exclusive_pode_");
    expect(f).toContain("INSERT INTO public.sales");
    // a criação da venda de captação não é copiada no botão nem na proposta
    expect(corpo(sql, "exclusive_virar_venda")).not.toContain("INSERT INTO public.sales");
    expect(corpo(sql, "proposta_criar_venda")).not.toContain("INSERT INTO public.sales");
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.exclusive_virar_venda_interna\(uuid\) FROM PUBLIC, anon, authenticated, service_role/,
    );
    expect(sql).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.exclusive_virar_venda_interna\(uuid\) TO[^;]*authenticated/,
    );
  });
  it("CRM e proposta mantêm a checagem de hoje e criam pela interna", () => {
    const crm = corpo(sql, "crm_converter_venda");
    expect(crm).toContain("public.exclusive_pode_virar_venda(_l.capture_id, _me)");
    expect(crm).toContain("exclusive_virar_venda_interna(_l.capture_id)");
    const prop = corpo(sql, "proposta_criar_venda");
    expect(prop).toContain("exclusive_virar_venda_interna(_p.capture_id)");
    // a checagem de hoje (pode_virar_venda, 42501) vem ANTES da interna
    const iChk = prop.indexOf("exclusive_pode_virar_venda(_p.capture_id, auth.uid())");
    const iInt = prop.indexOf("exclusive_virar_venda_interna(_p.capture_id)");
    expect(iChk).toBeGreaterThan(-1);
    expect(iChk).toBeLessThan(iInt);
    expect(prop).toContain("ERRCODE = '42501'");
  });
  it("tela e lista/mapa usam a regra do botão; tela mantém pode_virar da proposta", () => {
    const tela = corpo(sql, "exclusive_venda_da_captacao");
    expect(tela).toContain("exclusive_pode_virar_venda(_id, auth.uid())");
    expect(tela).toContain("'pode_abrir', _abrir");
    const mapa = corpo(sql, "mapa_captacoes_v2");
    expect(mapa).toContain("exclusive_pode_abrir_venda(d.id, auth.uid())");
    expect(mapa).not.toContain("exclusive_pode_virar_venda");
  });
  it("rollback restaura as funções antigas e remove as novas", () => {
    expect(rb).toContain("Só o captador, corretores e o gestor da mesma equipe");
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.exclusive_virar_venda_interna(uuid)");
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.exclusive_pode_abrir_venda(uuid, uuid)");
    expect(rb).toContain("exclusive_virar_venda(_p.capture_id)");
  });
  it("a regra de hoje (colega de equipe) continua existindo para a proposta", () => {
    const antiga = ler("supabase/migrations/20261008190000_captacao_virou_venda.sql");
    expect(antiga).toContain("JOIN public.team_members b ON b.team_id = a.team_id");
  });
});
