import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_18e7051f (Denis 30/11/2026): aviso "novo lead do C2S" ao corretor limpo, no modelo aprovado.
// O comportamento do texto é provado no Postgres pela suíte supabase/tests/leads_c2s_aviso_limpo.sql
// (bash supabase/tests/run-leads-c2s-aviso-limpo.sh: função antiga FALHA, nova PASSA, rollback volta igual).
// Aqui: travas do arquivo da migration para ninguém desfazer o modelo ou mexer em canal/fila sem querer.
const MIG = readFileSync("supabase/migrations/20270114120000_leads_c2s_aviso_limpo.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270114120000_leads_c2s_aviso_limpo.rollback.sql",
  "utf8",
);
const BASE = readFileSync("supabase/migrations/20270102120000_leads_c2s.sql", "utf8");
const SUITE = readFileSync("supabase/tests/leads_c2s_aviso_limpo.sql", "utf8");
const bloco = (src: string, nome: string) => {
  const i = src.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  expect(i, nome).toBeGreaterThanOrEqual(0);
  return src.slice(i, src.indexOf("$function$;", i) + 11);
};

describe("aviso C2S limpo — modelo aprovado por Denis (30/11)", () => {
  const f = bloco(MIG, "lead_c2s_aviso_texto");
  it("mesma assinatura e mesmo uso pela fila (só o texto muda)", () => {
    expect(f).toMatch(/lead_c2s_aviso_texto\(_lead uuid, _transferido boolean\)\s+RETURNS text/);
    expect(f).toMatch(/SECURITY DEFINER\s+SET search_path TO ''/);
    expect(BASE).toMatch(
      /lead_c2s_aviso_texto\(_a\.lead_id, _a\.evento = 'transferencia'\), _a\.texto\)/,
    );
  });
  it("título, blocos e rodapé do modelo", () => {
    expect(f).toContain("'Lead transferido para você'");
    expect(f).toContain("'Novo lead para você'");
    expect(f).toContain("🏡 *Imóvel*");
    expect(f).toContain("💬 *Mensagem do cliente*");
    expect(f).toContain("✅ Já está em *Meus leads* no ADM.");
    expect(f).toContain(`'DD/MM "às" HH24:MI'`);
  });
  it("limite de 2000 cortando só a mensagem do cliente", () => {
    expect(f).toMatch(/_cabe := 2000 - char_length\(_txt\)/);
    expect(f).toMatch(/left\(_msg, _cabe - 1\)\) \|\| '…'/);
    expect(f).not.toMatch(/left\(concat_ws/);
  });
  it("só o corpo do cliente entra (fala do corretor fica fora)", () => {
    expect(f).toMatch(/Cliente: '/);
    expect(f).not.toMatch(/Corretor\/C2S: '\s*THEN/);
  });
  it("não mexe em canal, fila, chave nem Nicole", () => {
    const codigo = MIG.replace(/--[^\n]*/g, "");
    expect(codigo).not.toMatch(/lead_avisos_corretor_reservar|lead_c2s_receber|lead_atribuir/);
    expect(codigo).not.toMatch(/\b(UPDATE|INSERT INTO|DELETE FROM|ALTER TABLE)\b/i);
    expect(codigo).not.toMatch(/c2s_aviso_whats\s*=|ia_aviso_corretor_whats|aquecer_/);
  });
  it("helpers e função só para o servidor", () => {
    for (const n of [
      "lead_c2s_html_txt(text)",
      "lead_c2s_valor_txt(text)",
      "lead_c2s_uf(text)",
      "lead_c2s_msg_cliente(text)",
      "lead_c2s_aviso_texto(uuid, boolean)",
    ]) {
      expect(MIG).toContain(`REVOKE ALL ON FUNCTION public.${n} FROM PUBLIC, anon, authenticated;`);
      expect(MIG).toContain(`GRANT EXECUTE ON FUNCTION public.${n} TO service_role;`);
    }
  });
  it("rollback devolve o corpo antigo idêntico e apaga os helpers", () => {
    expect(bloco(RB, "lead_c2s_aviso_texto")).toBe(bloco(BASE, "lead_c2s_aviso_texto"));
    for (const n of [
      "lead_c2s_msg_cliente",
      "lead_c2s_uf",
      "lead_c2s_valor_txt",
      "lead_c2s_html_txt",
    ])
      expect(RB).toContain(`DROP FUNCTION IF EXISTS public.${n}(text);`);
  });
  it("suíte do banco cobre o print e os casos pedidos", () => {
    for (const c of [
      "print: modelo aprovado exato",
      "print: sem tag HTML",
      "print: sem R$ R$ nem 2100.0",
      "sem telefone: mostra e-mail",
      "sem imóvel/mensagem: blocos omitidos",
      "transferido: título próprio",
      "longo: até 2000 caracteres",
      "longo: rodapé inteiro",
    ])
      expect(SUITE).toContain(`'${c}'`);
    expect(SUITE).toContain("R$ R$ 2100.0");
    expect(SUITE).toContain("<b>Comentários:</b>");
  });
});
