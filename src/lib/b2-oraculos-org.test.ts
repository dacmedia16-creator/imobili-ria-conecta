import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Lote B2 (t_2566b491, dono t_89181a4f; diagnóstico t_5164ad97 itens 3, 4a e 4b).
// A1-02: academia.user_role(_user), academia.is_platform_admin(_user), public.is_platform_super_admin(_user)
// e public.photo_modulo_ligado(_org) respondiam sobre QUALQUER usuário/imobiliária (oráculo de metadados).
// A1-01: public.is_sale_corretor/is_sale_responsavel só tinham a trava herdada (dono mt_1b_definer + org_isolation).
// A prova de comportamento (org A × org B, super admin, sem usuário) está em
// supabase/tests/run-b2-oraculos-org.sh; aqui travamos o texto das migrations e dos rollbacks.
const ler = (p: string) => {
  const url = new URL(`../../${p}`, import.meta.url);
  return existsSync(url) ? readFileSync(url, "utf8") : "";
};
const semComentarios = (s: string) => s.replace(/--[^\n]*/g, "");

const MIG_A = ler("supabase/migrations/20270218120000_oraculos_admin_por_org.sql");
const RB_A = ler("supabase/rollback/20270218120000_oraculos_admin_por_org.sql");
const A = semComentarios(MIG_A);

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

describe("B2 parte A — oráculos de papel/admin por organização (migration 20270218120000)", () => {
  it("existe e recria exatamente as 6 funções, com a mesma assinatura", () => {
    expect(MIG_A, "migration 20270218120000 ausente").not.toBe("");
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

  it("cada função mantém o search_path de produção (t_7ac44bd2) e continua STABLE SECURITY DEFINER", () => {
    // Produção em 06/12/2026: '' em academia.user_role/is_platform_admin e photo_modulo_ligado;
    // 'public' em is_platform_super_admin e is_sale_corretor/responsavel. A migration não pode trocá-lo.
    for (const f of FUNCOES) {
      const c = corpo(A, f);
      const sp = (c.match(/SET search_path TO [^\n]*/g) ?? []).map((s) => s.trim());
      const spRollback = (corpo(RB_A, f).match(/SET search_path TO [^\n]*/g) ?? []).map((s) =>
        s.trim(),
      );
      expect(sp, f).toHaveLength(1);
      expect(sp, f).toEqual(spRollback);
      expect(c, f).toMatch(/STABLE SECURITY DEFINER/);
    }
    for (const f of [FUNCOES[2], FUNCOES[4], FUNCOES[5]]) {
      expect(corpo(A, f), f).toContain("SET search_path TO 'public'");
    }
    for (const f of [FUNCOES[0], FUNCOES[1], FUNCOES[3]]) {
      expect(corpo(A, f), f).toContain("SET search_path TO ''");
    }
  });

  it("a conferência final da migration exige o search_path de antes (= produção) em cada função", () => {
    expect(A).toContain("p.proconfig IS DISTINCT FROM a.proconfig");
    expect(A).toContain("ARRAY['search_path=public']");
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
    expect(c).toContain("auth.uid() IS NOT NULL AND _user IS DISTINCT FROM auth.uid()");
    expect(c).toMatch(/platform_admins pa WHERE pa\.user_id = auth\.uid\(\)/);
    expect(c).toContain("m.organization_id = public.current_org_id()");
    expect(c).toContain("m.user_id = _user AND m.ativo");
    expect(c).toMatch(/THEN NULL/);
  });

  // t_871047b3: na mesma organização o resultado tem de ser o de produção, inclusive 'platform'.
  const normaliza = (s: string) => semComentarios(s).replace(/\s+/g, " ").trim();
  const ramosProducao = (sql: string) => {
    const c = normaliza(corpo(sql, FUNCOES[0]));
    const i = c.indexOf("WHEN academia.is_platform_admin(_user) THEN 'platform'");
    return i < 0 ? "" : c.slice(i, c.indexOf("$function$", i));
  };

  it("user_role: depois do portão, os ramos são os de produção, literais (mesma org mantém 'platform')", () => {
    const prod = ramosProducao(RB_A);
    expect(prod, "ramos de produção no rollback").not.toBe("");
    expect(ramosProducao(MIG_A)).toBe(prod);
    // O papel continua lido em qualquer organização, como em produção (sem filtro novo por r.organization_id).
    expect(corpo(A, FUNCOES[0])).not.toContain("r.organization_id");
    // O portão (único efeito novo) vem ANTES do ramo 'platform'.
    const c = normaliza(corpo(MIG_A, FUNCOES[0]));
    expect(c.indexOf("THEN NULL")).toBeLessThan(c.indexOf("THEN 'platform'"));
    expect(c.match(/THEN 'platform'/g)).toHaveLength(1);
  });

  it("is_platform_admin/is_platform_super_admin: alvo da mesma organização responde como em produção", () => {
    for (const f of [FUNCOES[1], FUNCOES[2]]) {
      const c = corpo(A, f);
      expect(c, f).toContain("m.organization_id = public.current_org_id()");
      expect(c, f).toMatch(/m\.user_id = _user AND m\.ativo/);
    }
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
    expect(RB_A, "rollback 20270218120000 ausente").not.toBe("");
    expect(RB_A.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(6);
    expect(corpo(RB_A, FUNCOES[2])).toContain("SET search_path TO 'public'");
    expect(corpo(RB_A, FUNCOES[4])).toContain("SET search_path TO 'public'");
    expect(corpo(RB_A, FUNCOES[0])).toContain("SET search_path TO ''");
  });

  it("confere no fim md5 e search_path de produção das 6 funções (t_7ac44bd2)", () => {
    expect(RB_A).toMatch(/md5\(pg_get_functiondef\(p\.oid\)\) <> x\.m/);
    expect(RB_A).toContain("p.proconfig IS DISTINCT FROM x.cfg");
    for (const m of [
      "ba58ddac01f7b39dd1ff8d8caa8a97ba",
      "dd94c14fbb0d9217ddf75dd2a8a5c5db",
      "e9bc84af9842db258529fbd12b2d183b",
      "4c6bc0268dbba0725d51b54a5c32c77a",
      "214748591cb5364f5cc2d0edc7dcd7fa",
      "6610d53263c7bbdf85e499053eebab64",
    ]) {
      expect(semComentarios(RB_A), m).toContain(m);
    }
  });

  it("os corpos antigos não têm a trava nova", () => {
    for (const f of FUNCOES) expect(corpo(RB_A, f), f).not.toContain("current_org_id");
    expect(semComentarios(RB_A)).not.toMatch(/\b(REVOKE|OWNER\s+TO|DROP)\b/i);
  });
});
