import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_f780fa98: "Virou venda" = captador + líder + admin; colegas de equipe fora.
const ler = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const m = ler("supabase/migrations/20270508120000_virou_venda_admin_sem_colegas.sql");
const sql = m.replace(/--.*$/gm, "");

describe("migration Virou venda: admin sim, colegas não", () => {
  it("mantém assinatura, SECURITY DEFINER e search_path vazio", () => {
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION public.exclusive_pode_virar_venda(_id uuid, _actor uuid)",
    );
    expect(sql).toContain("SECURITY DEFINER SET search_path TO ''");
  });
  it("captador, líder e admin/super_admin passam", () => {
    expect(sql).toContain("c.captor_id = _actor");
    expect(sql).toContain("public.is_lead_of(_actor, c.captor_id)");
    expect(sql).toContain("ARRAY['corretor','gestor','team_leader','admin','super_admin']");
    expect(sql).toMatch(/OR public\.has_any_role\(_actor, ARRAY\['admin','super_admin'\]/);
  });
  it("colega de equipe não passa mais (sem team_members/teams)", () => {
    expect(sql).not.toContain("team_members");
    expect(sql).not.toContain("public.teams");
  });
  it("admin só da própria organização e demais condições mantidas", () => {
    expect(sql).toContain("c.organization_id = public.current_org_id()");
    expect(sql).toContain(
      "c.status = 'aprovada' AND c.archived_at IS NULL AND c.discarded_at IS NULL",
    );
    expect(sql).toContain("public.exclusive_capture_enabled()");
    expect(sql).toContain("public.is_active_user(_actor)");
  });
  it("antes tinha o colega de equipe (teste falha na regra antiga)", () => {
    const antiga = ler("supabase/migrations/20261008190000_captacao_virou_venda.sql");
    expect(antiga).toContain("JOIN public.team_members b ON b.team_id = a.team_id");
  });
});
