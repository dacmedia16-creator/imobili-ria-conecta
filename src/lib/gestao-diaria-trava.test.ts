// Trava D2 (t_3fb22707, Denis 07/12, opção 2): a migration 20270309120000 = corpo de PRODUÇÃO literal de
// carreira_diario_validar() + SÓ o bloco do portão; o rollback = corpo de produção literal com os mesmos atributos.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

const MIG = readFileSync("supabase/migrations/20270309120000_diario_admin_nao_lanca.sql", "utf8");
const RB = readFileSync("supabase/rollback/20270309120000_diario_admin_nao_lanca.sql", "utf8");
const PROD_MD5 = "55d34e5d31fcc5473ff2a12f58f8b941"; // md5(prosrc) de produção, lido em 07/12/2026

const corpo = (sql: string) => sql.match(/AS \$function\$(\n[\s\S]*?)\$function\$;/)![1];
const cabecalho = (sql: string) =>
  sql.match(/CREATE OR REPLACE FUNCTION[\s\S]*?AS \$function\$/)![0];
// O portão: do comentário "-- t_3fb22707 (D2" até o primeiro END IF; inclusive.
const PORTAO = / {2}-- t_3fb22707 \(D2[\s\S]*?\n {2}END IF;\n/;

describe("migration 20270309120000 (trava D2)", () => {
  it("rollback = corpo de produção literal (md5 de produção)", () => {
    expect(createHash("md5").update(corpo(RB)).digest("hex")).toBe(PROD_MD5);
  });

  it("migration menos o portão = corpo de produção literal", () => {
    expect(PORTAO.test(corpo(MIG))).toBe(true);
    const semPortao = corpo(MIG).replace(PORTAO, "");
    expect(semPortao).toBe(corpo(RB));
    expect(createHash("md5").update(semPortao).digest("hex")).toBe(PROD_MD5);
  });

  it("atributos copiados: plpgsql, SECURITY DEFINER, search_path vazio, sem mudar volatilidade/ACL/trigger", () => {
    const esperado =
      "CREATE OR REPLACE FUNCTION public.carreira_diario_validar()\n RETURNS trigger\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$";
    expect(cabecalho(MIG)).toBe(esperado);
    expect(cabecalho(RB)).toBe(esperado);
    // o rollback só pode apagar a própria versão em schema_migrations; nenhum outro dado.
    const rbSemVersao = RB.replace(
      "DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270309120000';",
      "",
    );
    expect(rbSemVersao).not.toBe(RB);
    for (const s of [MIG, rbSemVersao]) {
      expect(s).not.toMatch(/\b(STABLE|IMMUTABLE)\b/);
      expect(s).not.toMatch(/\b(GRANT|REVOKE|DROP|CREATE TRIGGER|ALTER)\b/);
      expect(s).not.toMatch(/\b(DELETE|UPDATE|INSERT)\b\s+(FROM|INTO|public\.)/i);
    }
  });

  it("opção 2: recusa só admin/super_admin SEM corretor/gestor/TL na org do registro, com 42501", () => {
    const p = corpo(MIG).match(PORTAO)![0];
    expect(p).toContain("ur.role IN ('admin', 'super_admin')");
    expect(p).toMatch(/NOT EXISTS[\s\S]*ur\.role IN \('corretor', 'gestor', 'team_leader'\)/);
    expect(p.match(/ur\.organization_id = NEW\.organization_id/g)).toHaveLength(2);
    expect(p).toContain("auth.uid() IS NOT NULL");
    expect(p).toContain("ERRCODE = '42501'");
  });

  it("rollback aborta se corpo/atributos não voltarem aos de produção", () => {
    expect(RB).toContain(PROD_MD5);
    expect(RB).toMatch(/RAISE EXCEPTION 'rollback não restaurou/);
  });
});
