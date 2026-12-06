import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Lote B2 (t_2566b491, dono t_89181a4f; diagnóstico t_5164ad97 itens 3, 4a e 4b).
// A1-02: academia.user_role(_user), academia.is_platform_admin(_user), public.is_platform_super_admin(_user)
// e public.photo_modulo_ligado(_org) respondiam sobre QUALQUER usuário/imobiliária (oráculo de metadados).
// A1-01: public.is_sale_corretor/is_sale_responsavel só tinham a trava herdada (dono mt_1b_definer + org_isolation).
// A4-02: as 2 RPCs públicas antigas da página de especialistas ficam sem EXECUTE para anon/authenticated (sem DROP).
// A prova de comportamento (org A × org B, super admin, sem usuário) está em
// supabase/tests/run-b2-oraculos-org.sh; aqui travamos o texto das migrations e dos rollbacks.
const ler = (p: string) => {
  const url = new URL(`../../${p}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8") : "";
};
const semComentarios = (s: string) => s.replace(/--[^\n]*/g, "");

const MIG_A = ler("supabase/migrations/20261206120000_oraculos_admin_por_org.sql");
const RB_A = ler("supabase/rollback/20261206120000_oraculos_admin_por_org.sql");
const MIG_B = ler("supabase/migrations/20261206120100_revoke_rpcs_publicas_antigas.sql");
const RB_B = ler("supabase/rollback/20261206120100_revoke_rpcs_publicas_antigas.sql");
const A = semComentarios(MIG_A);
const B = semComentarios(MIG_B);

/** Corpo de uma função dentro do SQL (do CREATE até o $function$ que fecha). */
function corpo(sql: string, assinatura: string): string {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION ${assinatura}`);
  if (i < 0) return "";
  const ini = sql.indexOf("$function$", i);
  const fim = sql.indexOf("$function$", ini + 10);
  return sql.slice(i, fim + 10);
}

const FUNCOES = [
  "academia.user_role(_user uuid)",
  "academia.is_platform_admin(_user uuid)",
  "public.is_platform_super_admin(_user uuid DEFAULT auth.uid())",
  "public.photo_modulo_ligado(_org uuid)",
  "public.is_sale_corretor(_user uuid, _sale_id uuid)",
  "public.is_sale_responsavel(_user uuid, _sale_id uuid)",
];

describe("B2 parte A — oráculos de papel/admin por organização (migration 20261206120000)", () => {
  it("existe e recria exatamente as 6 funções, com a mesma assinatura", () => {
    expect(MIG_A, "migration 20261206120000 ausente").not.toBe("");
    for (const f of FUNCOES) expect(A, f).toContain(`CREATE OR REPLACE FUNCTION ${f}`);
    expect(A.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(6);
  });

  it("não mexe em política, não revoga EXECUTE, não troca dono e não apaga função", () => {
    expect(A).not.toMatch(/\b(CREATE|ALTER|DROP)\s+POLICY\b/i);
    expect(A).not.toMatch(/\bREVOKE\b/i);
    expect(A).not.toMatch(/\bOWNER\s+TO\b/i);
    expect(A).not.toMatch(/\bDROP\s+FUNCTION\b/i);
    expect(A).not.toMatch(/\bGRANT\b/i);
  });

  it("toda função fica com search_path vazio e continua STABLE SECURITY DEFINER", () => {
    for (const f of FUNCOES) {
      const c = corpo(A, f);
      expect(c, f).toContain("SET search_path TO ''");
      expect(c, f).toMatch(/STABLE SECURITY DEFINER/);
    }
  });

  it("is_platform_admin/is_platform_super_admin: outro usuário só para admin da plataforma (auth.uid())", () => {
    for (const f of [FUNCOES[1], FUNCOES[2]]) {
      const c = corpo(A, f);
      expect(c, f).toMatch(/_user IS (NOT )?DISTINCT FROM auth\.uid\(\)/);
      expect(c, f).toMatch(/auth\.uid\(\) IS (NOT )?NULL/);
      expect(c, f).toMatch(/platform_admins[\s\S]*auth\.uid\(\)/);
    }
  });

  it("user_role: outro usuário só se for da MESMA organização (filtro explícito) ou se quem chama for da plataforma", () => {
    const c = corpo(A, FUNCOES[0]);
    expect(c).toContain("auth.uid() IS NULL OR _user IS NOT DISTINCT FROM auth.uid()");
    expect(c).toMatch(/platform_admins pa WHERE pa\.user_id = auth\.uid\(\)/);
    expect(c).toContain("r.organization_id = public.current_org_id()");
    expect(c).toContain("m.organization_id = public.current_org_id()");
    expect(c).toContain("m.user_id = _user AND m.ativo");
    expect(c).toMatch(/THEN NULL/);
  });

  it("photo_modulo_ligado: outra imobiliária responde false (salvo admin da plataforma)", () => {
    const c = corpo(A, FUNCOES[3]);
    expect(c).toContain("_org IS DISTINCT FROM public.current_org_id()");
    expect(c).toMatch(/THEN false/);
    expect(c).toContain("module = 'vouchers_fotos'");
  });

  it("is_sale_*: filtro explícito da venda pela organização atual quando há usuário", () => {
    for (const f of [FUNCOES[4], FUNCOES[5]]) {
      const c = corpo(A, f);
      expect(c, f).toContain("auth.uid() IS NULL");
      expect(c, f).toContain("s.organization_id = public.current_org_id()");
    }
    expect(corpo(A, FUNCOES[4])).toContain("public.sale_corretores(_sale_id)");
    expect(corpo(A, FUNCOES[5])).toContain("public.sale_responsaveis(_sale_id)");
  });

  it("confere no fim que dono e permissões não mudaram", () => {
    expect(A).toContain("_b2_antes");
    expect(A).toMatch(/proowner[\s\S]*proacl/);
    expect(A).toMatch(/RAISE EXCEPTION/);
  });
});

describe("B2 parte A — rollback devolve os corpos de produção (06/12/2026)", () => {
  it("existe e recria as 6 funções com o search_path de produção", () => {
    expect(RB_A, "rollback 20261206120000 ausente").not.toBe("");
    expect(RB_A.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(6);
    expect(corpo(RB_A, FUNCOES[2])).toContain("SET search_path TO 'public'");
    expect(corpo(RB_A, FUNCOES[4])).toContain("SET search_path TO 'public'");
    expect(corpo(RB_A, FUNCOES[0])).toContain("SET search_path TO ''");
  });

  it("os corpos antigos não têm a trava nova", () => {
    for (const f of FUNCOES) expect(corpo(RB_A, f), f).not.toContain("current_org_id");
    expect(semComentarios(RB_A)).not.toMatch(/\b(REVOKE|OWNER\s+TO|DROP)\b/i);
  });
});

describe("B2 parte B — REVOKE das 2 RPCs públicas antigas (migration 20261206120100)", () => {
  const RPCS = [
    "public.list_public_specialists(text, bigint)",
    "public.list_public_positioning_regions()",
  ];

  it("só revoga EXECUTE de PUBLIC, anon e authenticated nas 2 (sem DROP)", () => {
    expect(MIG_B, "migration 20261206120100 ausente").not.toBe("");
    for (const r of RPCS)
      expect(B).toContain(`REVOKE EXECUTE ON FUNCTION ${r} FROM PUBLIC, anon, authenticated;`);
    expect(B).not.toMatch(/\bDROP\b/i);
    expect(B).not.toMatch(/\bCREATE\s+(OR\s+REPLACE\s+)?FUNCTION\b/i);
    expect(B).not.toMatch(/\bGRANT\b/i);
  });

  it("confere no banco: anon/authenticated sem EXECUTE e a página /especialistas segue com anon", () => {
    expect(B).toContain("has_function_privilege('anon'");
    expect(B).toContain("has_function_privilege('authenticated'");
    expect(B).toContain("public.list_public_org_specialists(text,text,bigint)");
  });

  it("rollback devolve os grants de produção na mesma ordem (anon, authenticated, service_role)", () => {
    expect(RB_B, "rollback 20261206120100 ausente").not.toBe("");
    for (const r of RPCS) {
      const sig = r.replace(/[()[\].]/g, "\\$&");
      const re = new RegExp(
        `REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon, authenticated, service_role;\\s*` +
          `GRANT EXECUTE ON FUNCTION ${sig} TO anon;\\s*` +
          `GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;\\s*` +
          `GRANT EXECUTE ON FUNCTION ${sig} TO service_role;`,
      );
      expect(RB_B, r).toMatch(re);
    }
  });
});
