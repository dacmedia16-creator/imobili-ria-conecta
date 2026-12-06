// Lote A (t_d4b69854, dono t_dc6eb6f0): aviso Clicksign de VENDA chega ao corretor/líder também sem usuário
// logado (webhook/service_role) + sincronizar_* da Ocorrência sem depender da RLS.
// Causa: clicksign_aviso_destinos chamava sale_responsaveis -> sale_corretores (dono mt_1b_definer, sem
// BYPASSRLS). Sem JWT, a org_isolation zera as linhas e só quem criou o envio recebia o aviso.
// Só leitura de arquivos (sem rede, sem banco). O teste de banco (sem usuário, outra org, inativo, _sem,
// captação, sincronizar_*) está em supabase/tests/clicksign_aviso_venda_sem_usuario.sql.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const MIG = "supabase/migrations/20270217120000_clicksign_aviso_venda_sem_usuario.sql";
const RB = "supabase/rollback/20270217120000_clicksign_aviso_venda_sem_usuario.rollback.sql";
const ler = (p: string) =>
  existsSync(resolve(root, p)) ? readFileSync(resolve(root, p), "utf8") : "";
const semComentario = (s: string) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
const sql = semComentario(ler(MIG));
const rb = semComentario(ler(RB));

/** Corpo de uma função no arquivo (do CREATE até o fim do $function$). */
function corpo(texto: string, nome: string): string {
  const i = texto.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  if (i < 0) return "";
  const ini = texto.indexOf("$function$", i);
  const fim = texto.indexOf("$function$", ini + 10);
  return texto.slice(i, fim + 10);
}

describe("migration 20270217120000: arquivos existem", () => {
  it("migration e rollback presentes", () => {
    expect(sql.length, MIG).toBeGreaterThan(0);
    expect(rb.length, RB).toBeGreaterThan(0);
  });
});

describe("clicksign_aviso_destinos lê os corretores da venda sem depender do usuário logado", () => {
  const f = corpo(sql, "clicksign_aviso_destinos");
  it("mesma assinatura, SECURITY DEFINER e search_path vazio", () => {
    expect(f).toMatch(
      /FUNCTION public\.clicksign_aviso_destinos\(_e public\.clicksign_envelopes, _sem uuid\)/,
    );
    expect(f).toMatch(/SECURITY DEFINER/);
    expect(f).toMatch(/SET search_path TO ''/);
  });
  it("não chama mais sale_responsaveis nem sale_corretores (donos mt_1b_definer)", () => {
    expect(f).not.toMatch(/sale_responsaveis\s*\(/);
    expect(f).not.toMatch(/[^_]sale_corretores\s*\(/);
  });
  it("venda e extras presos à organização do envelope", () => {
    expect(f).toMatch(/s\.organization_id = _e\.organization_id/);
    expect(f).toMatch(/x\.organization_id = _e\.organization_id/);
    expect(f).toMatch(/x\.papel IN \('corretor_captador', 'corretor_vendedor'\)/);
  });
  it("lançamento usa corretor_id; senão captador/vendedor/extras com fallback no corretor_id", () => {
    expect(f).toMatch(/modalidade::text = 'lancamento'/);
    expect(f).toMatch(/modalidade::text IS DISTINCT FROM 'lancamento'/);
    expect(f).toMatch(/corretor_captador_id/);
    expect(f).toMatch(/corretor_vendedor_id/);
    expect(f).toMatch(/NOT EXISTS \(SELECT 1 FROM p WHERE p\.uid IS NOT NULL\)/);
  });
  it("captação igual a antes (captor_id) e filtros finais mantidos (org, ativo, _sem)", () => {
    expect(f).toMatch(/SELECT c\.captor_id AS id FROM public\.exclusive_captures c/);
    expect(f).toMatch(/p\.organization_id = _e\.organization_id AND p\.ativo IS NOT FALSE/);
    expect(f).toMatch(/p\.id IS DISTINCT FROM _sem/);
  });
  it("dono postgres e só service_role executa", () => {
    expect(sql).toMatch(
      /ALTER FUNCTION public\.clicksign_aviso_destinos\(public\.clicksign_envelopes, uuid\) OWNER TO postgres;/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.clicksign_aviso_destinos\(public\.clicksign_envelopes, uuid\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.clicksign_aviso_destinos\(public\.clicksign_envelopes, uuid\) TO service_role;/,
    );
  });
});

describe("sincronizar_* sem depender da RLS, presas à organização da própria venda", () => {
  for (const nome of [
    "sincronizar_ocorrencia_antes_financeiro",
    "sincronizar_comissao_ocorrencia_em_analise",
  ]) {
    const f = corpo(sql, nome);
    it(`${nome}: trava mt_1b_gate(org da venda) e dono postgres`, () => {
      expect(f.length).toBeGreaterThan(0);
      expect(f).toMatch(/if not public\.mt_1b_gate\(v_sale\.organization_id\) then\s+return;/);
      expect(sql).toContain(`ALTER FUNCTION public.${nome}(uuid) OWNER TO postgres;`);
      expect(sql).toContain(
        `REVOKE ALL ON FUNCTION public.${nome}(uuid) FROM PUBLIC, anon, authenticated;`,
      );
      expect(sql).toContain(
        `GRANT EXECUTE ON FUNCTION public.${nome}(uuid) TO service_role, mt_1b_definer;`,
      );
    });
    it(`${nome}: toda leitura/escrita da Ocorrência filtra pela org da venda`, () => {
      expect(f).toMatch(/organization_id = v_sale\.organization_id/);
      expect(f).toMatch(/SET search_path TO ''/);
    });
  }
  it("antes_financeiro: Ocorrência, Pagamento e parceria com org explícita", () => {
    const f = corpo(sql, "sincronizar_ocorrencia_antes_financeiro");
    expect(f).toMatch(/o\.sale_id = p_sale_id\s+and o\.organization_id = v_sale\.organization_id/);
    expect(f).toMatch(
      /sp\.sale_id = p_sale_id\s+and sp\.organization_id = v_sale\.organization_id/,
    );
    // Ocorrência (select/update), Pagamento, parceria (delete/update) = 5; o insert grava a org da venda.
    expect(
      (f.match(/organization_id = v_sale\.organization_id/g) ?? []).length,
    ).toBeGreaterThanOrEqual(5);
    expect(f).toMatch(/occurrence_id, organization_id, from_sale,/);
    expect(f).toMatch(/v_occ\.id, v_sale\.organization_id, true,/);
  });
  it("em_analise: Ocorrência e linhas manuais de comissão com org explícita", () => {
    const f = corpo(sql, "sincronizar_comissao_ocorrencia_em_analise");
    expect(
      (f.match(/organization_id = v_sale\.organization_id/g) ?? []).length,
    ).toBeGreaterThanOrEqual(2);
  });
});

describe("escopo: não mexe em sale_corretores/sale_responsaveis, policies nem nas funções já removidas", () => {
  it("sem ALTER/DROP/REPLACE de sale_corretores, sale_responsaveis; sem policy", () => {
    expect(sql).not.toMatch(/(ALTER|DROP|REPLACE)[^;]*\bpublic\.sale_(corretores|responsaveis)\b/i);
    expect(sql).not.toMatch(/\b(CREATE|ALTER|DROP) POLICY\b/i);
    expect(sql).not.toMatch(/TO (anon|authenticated|PUBLIC)\b/);
  });
  it("não recria as sincronizar_* removidas em 20270205120000", () => {
    expect(sql).not.toMatch(
      /sincronizar_base_financeira_ocorrencia|sincronizar_previsao_ocorrencia_pendente/,
    );
  });
});

describe("rollback volta ao estado de produção", () => {
  it("devolve dono mt_1b_definer às duas sincronizar_* (com CREATE temporário no schema)", () => {
    expect(rb).toMatch(/GRANT CREATE ON SCHEMA public TO mt_1b_definer;/);
    expect(rb).toContain(
      "ALTER FUNCTION public.sincronizar_ocorrencia_antes_financeiro(uuid) OWNER TO mt_1b_definer;",
    );
    expect(rb).toContain(
      "ALTER FUNCTION public.sincronizar_comissao_ocorrencia_em_analise(uuid) OWNER TO mt_1b_definer;",
    );
    expect(rb).toMatch(/REVOKE CREATE ON SCHEMA public FROM mt_1b_definer;/);
  });
  it("clicksign_aviso_destinos volta a usar sale_responsaveis (corpo de produção)", () => {
    expect(corpo(rb, "clicksign_aviso_destinos")).toMatch(
      /public\.sale_responsaveis\(_e\.sale_id\)/,
    );
  });
});
