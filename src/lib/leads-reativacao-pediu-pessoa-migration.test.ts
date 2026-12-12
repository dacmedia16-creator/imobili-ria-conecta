import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_7ee27bc3 (regra 5 do Denis, 11/12/2026): na Reativação, o pedido de corretor ('pediu_pessoa') gera WhatsApp real
// ao responsável (lead_avisos_corretor, evento 'reativacao') e o texto ganha a linha 🙋. Falha antes (a migration não
// existe) e passa depois. A prova no banco (26 casos + controle sem a migration + rollback 5) está em
// supabase/tests/run-leads-reativacao-pediu-pessoa.sh (runner do kit).
const nome = "20270415140000_leads_reativacao_pediu_pessoa_whats";
const urlMig = new URL(`../../supabase/migrations/${nome}.sql`, import.meta.url);
const urlRb = new URL(`../../docs/sql/rollback/${nome}.rollback.sql`, import.meta.url);
const ler = (u: URL) => (existsSync(u) ? readFileSync(u, "utf8") : "");

// Cabeçalho do pg_get_functiondef de produção (11/12/2026): mesma assinatura, retorno, linguagem e atributos.
const CAB_PASSAR =
  "CREATE OR REPLACE FUNCTION public.lead_ia_passar(_conversa uuid, _motivo text, _resumo text)\n" +
  " RETURNS void\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO ''\nAS $function$\n";
const CAB_TEXTO =
  "CREATE OR REPLACE FUNCTION public.lead_reativo_aviso_texto(_lead uuid)\n" +
  " RETURNS text\n LANGUAGE plpgsql\n STABLE SECURITY DEFINER\n SET search_path TO ''\nAS $function$\n";
const PERMISSOES = [
  "REVOKE ALL ON FUNCTION public.lead_ia_passar(uuid, text, text) FROM PUBLIC, anon, authenticated;",
  "GRANT EXECUTE ON FUNCTION public.lead_ia_passar(uuid, text, text) TO service_role;",
  "REVOKE ALL ON FUNCTION public.lead_reativo_aviso_texto(uuid) FROM PUBLIC, anon, authenticated;",
  "GRANT EXECUTE ON FUNCTION public.lead_reativo_aviso_texto(uuid) TO service_role;",
];

// Corpo de uma função: do cabeçalho até o "END $function$;" seguinte.
function corpo(sql: string, cab: string): string {
  const i = sql.indexOf(cab);
  if (i < 0) return "";
  const f = sql.indexOf("END $function$;", i);
  return f < 0 ? "" : sql.slice(i, f + "END $function$;".length);
}
const linhas = (s: string) => s.split("\n");

describe("Reativação: pediu_pessoa gera WhatsApp ao responsável — migration (t_7ee27bc3)", () => {
  it("as 2 funções: mesma assinatura e atributos do corpo vigente, CREATE OR REPLACE, sem DROP/tabela/RLS", () => {
    const sql = ler(urlMig);
    expect(sql).not.toBe("");
    const rb = ler(urlRb);
    expect(rb).not.toBe("");
    for (const cab of [CAB_PASSAR, CAB_TEXTO]) {
      expect(corpo(rb, cab)).not.toBe(""); // vigente (produção) no rollback
      expect(corpo(sql, cab)).not.toBe(""); // novo com o MESMO cabeçalho
    }
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)?.length).toBe(2);
    expect(sql).not.toMatch(/\bDROP\b|CREATE TABLE|ALTER TABLE|POLICY|ADD CONSTRAINT|CHECK \(/i);
    expect(sql).not.toMatch(
      /lead_avisos_corretor_reservar\(|lead_config SET|UPDATE public\.lead_config/,
    );
  });

  it("permissões iguais às vigentes, na migration e no rollback", () => {
    for (const s of [ler(urlMig), ler(urlRb)]) {
      for (const p of PERMISSOES) expect(s).toContain(p);
      expect(s.match(/^GRANT /gm)?.length).toBe(2);
    }
  });

  it("lead_ia_passar: só ACRESCENTA o bloco do aviso 'reativacao' (o resto do corpo vigente fica igual)", () => {
    const vigente = linhas(corpo(ler(urlRb), CAB_PASSAR));
    const novo = linhas(corpo(ler(urlMig), CAB_PASSAR));
    expect(vigente.length).toBeGreaterThan(50);
    // Remover do novo as linhas acrescentadas tem de devolver exatamente o vigente, na mesma ordem.
    const ini = novo.findIndex((l) => l.includes("-- t_7ee27bc3 (regra 5"));
    const fim = novo.findIndex((l, i) => i > ini && l.trim() === "END IF;");
    expect(ini).toBeGreaterThan(0);
    const bloco = novo.slice(ini, fim + 1).join("\n");
    expect([...novo.slice(0, ini), ...novo.slice(fim + 1)]).toEqual(vigente);
    // Condição exata da decisão 1 e o mesmo ON CONFLICT do lead_reativo_distribuir.
    expect(bloco).toContain(
      "IF _l.reativacao AND _l.reativo_distribuido_em IS NULL AND _l.responsavel_id IS NOT NULL AND NOT _l.simulado\n" +
        "     AND _motivo = 'pediu_pessoa' AND coalesce(_c.c2s_aviso_whats, false) THEN",
    );
    expect(bloco).toContain("VALUES (_cv.organization_id, _l.id, _l.responsavel_id, 'reativacao',");
    expect(bloco).toContain(
      "ON CONFLICT (lead_id, evento) DO UPDATE\n" +
        "      SET user_id = EXCLUDED.user_id, texto = EXCLUDED.texto, status = 'pendente', created_at = now(), enviado_em = NULL\n" +
        "      WHERE public.lead_avisos_corretor.status <> 'enviando';",
    );
    expect(bloco).not.toMatch(/'qualificado'|lead_notificar/);
  });

  it("lead_reativo_aviso_texto: só a linha 🙋 logo abaixo do título quando a conversa terminou em pediu_pessoa", () => {
    const vigente = corpo(ler(urlRb), CAB_TEXTO);
    const novo = corpo(ler(urlMig), CAB_TEXTO);
    const etiquetaVigente =
      "  _t := split_part(_t, E'\\n', 1) || E'\\n🔁 *Reativação*' || substr(_t, strpos(_t, E'\\n'));\n";
    expect(vigente).toContain(etiquetaVigente);
    const nova =
      "  -- t_7ee27bc3: conversa terminou com o cliente pedindo corretor => essa linha vem logo abaixo do título.\n" +
      "  _t := split_part(_t, E'\\n', 1)\n" +
      "        || CASE WHEN EXISTS (SELECT 1 FROM public.lead_conversas cv WHERE cv.lead_id = _lead AND cv.motivo_fim = 'pediu_pessoa')\n" +
      "                THEN E'\\n🙋 *Cliente pediu para falar com um corretor*' ELSE '' END\n" +
      "        || E'\\n🔁 *Reativação*' || substr(_t, strpos(_t, E'\\n'));\n";
    expect(novo).toContain(nova);
    expect(novo.replace(nova, etiquetaVigente)).toBe(vigente);
  });

  it("rollback: corpos vigentes com trava de md5 da produção (11/12/2026)", () => {
    const rb = ler(urlRb);
    expect(rb).toContain("'debad7fa06851bd12a3deb5295383f86'");
    expect(rb).toContain("'3df908dcb1b7fab28f2ffd397edb6fae'");
    expect(rb).not.toContain("🙋");
    expect(corpo(rb, CAB_PASSAR)).not.toBe("");
    expect(corpo(rb, CAB_PASSAR)).not.toMatch(/'reativacao'|t_7ee27bc3/);
    expect(rb).not.toMatch(/\bDELETE\b|\bDROP\b/i);
  });
});
