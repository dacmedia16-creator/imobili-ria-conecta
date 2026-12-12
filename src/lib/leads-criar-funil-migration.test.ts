// t_d0b4389b (SPEC t_6845499e §9.2 + adendo de Denis 12/12): conferência estática da migration e do rollback.
// O comportamento é provado no banco pela suíte supabase/tests/lead_criar_funil.sql (37 rótulos); aqui só se vigia o
// texto, para pegar cedo quem mexer no arquivo. 1 teste.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const V = "20270422120000";
const MIG = readFileSync(
  resolve(__dirname, `../../supabase/migrations/${V}_lead_criar_funil.sql`),
  "utf8",
);
const RB = readFileSync(
  resolve(__dirname, `../../docs/sql/rollback/${V}_lead_criar_funil.rollback.sql`),
  "utf8",
);
const ORIGEM = readFileSync(
  resolve(__dirname, "../../supabase/migrations/20270304120000_crm_novo_lead_corretor.sql"),
  "utf8",
);
const sql = (s: string) => s.replace(/--[^\n]*/g, ""); // sem comentários (de linha inteira e de fim de linha)
const corpoLeadCriar = (s: string) => {
  // Do nome da função em diante (ignora "CREATE"/"CREATE OR REPLACE" e o DROP que vem antes no rollback).
  const i = s.search(/(?<=CREATE (OR REPLACE )?FUNCTION )public\.lead_criar\(/);
  expect(i).toBeGreaterThan(0);
  return s.slice(i, s.indexOf("END $function$;", i) + "END $function$;".length);
};

describe("migration lead_criar com funil (t_d0b4389b)", () => {
  it("DROP de 7 + CREATE de 8 (_funil por último, DEFAULT venda), atributos, ACL, 22023, funil antes de avisar, sem IA/rodízio no manual; rollback = corpo de 20270304", () => {
    const m = sql(MIG);
    // D1: DROP da assinatura antiga e CREATE (não OR REPLACE) da nova, sem sobrecarga.
    expect(m).toContain(
      "DROP FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid);",
    );
    expect(m).toMatch(
      /CREATE FUNCTION public\.lead_criar\([^)]*_responsavel_id uuid DEFAULT NULL::uuid, _funil text DEFAULT 'venda'::text\)/,
    );
    expect(m).toMatch(/SECURITY DEFINER\s+SET search_path TO ''/);
    expect(m).toContain(
      "REVOKE ALL ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text) FROM PUBLIC, anon;",
    );
    expect(m).toContain(
      "GRANT EXECUTE ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text) TO authenticated, service_role;",
    );
    // D5: validação nos 2 ramos, depois do portão de papel.
    const valida =
      /IF _funil IS NULL OR _funil NOT IN \('venda', 'captacao', 'locacao'\) THEN\s+RAISE EXCEPTION 'Funil invalido' USING ERRCODE = '22023';/g;
    expect(m.match(valida)).toHaveLength(2);
    expect(m.indexOf("Apenas gestor ou administrador cadastra lead")).toBeLessThan(
      m.indexOf("Funil invalido"),
    );
    // D2: funil gravado nos 2 ramos ANTES de qualquer aviso; adendo: nada de lead_distribuir; IA desligada nos 2 ramos.
    const ramoGestor = m.slice(m.lastIndexOf("Funil invalido"));
    expect(m).toContain(
      "tentativas_aceite = 1, funil = _funil, updated_at = now() WHERE id = _id;",
    );
    expect(
      ramoGestor.indexOf("UPDATE public.leads SET funil = _funil WHERE id = _id;"),
    ).toBeGreaterThan(0);
    expect(
      ramoGestor.indexOf("UPDATE public.leads SET funil = _funil WHERE id = _id;"),
    ).toBeLessThan(ramoGestor.indexOf("lead_notificar"));
    expect(m).not.toContain("lead_distribuir");
    expect(m.match(/set_config\('app\.lead_sem_ia', 'on', true\)/g)).toHaveLength(2);
    expect(m).toContain("'Escolha o corretor responsavel' USING ERRCODE = '22023'");
    expect(m).toContain("'Cadastrado manualmente — fica com quem cadastrou'");
    // Só lead_criar muda: lead_inserir, IA, distribuir, crm_definir_funil e RLS não são recriados.
    expect(m).not.toMatch(
      /FUNCTION public\.(lead_inserir|lead_ia_iniciar|lead_distribuir|crm_definir_funil)/,
    );
    expect(m).not.toMatch(/\b(CREATE|ALTER|DROP) POLICY\b/);
    expect((m.match(/CREATE (OR REPLACE )?FUNCTION/g) ?? []).length).toBe(1);
    // Rollback: DROP da de 8 + CREATE da de 7 com o corpo LITERAL de 20270304 + a mesma ACL.
    const r = sql(RB);
    expect(r).toContain(
      "DROP FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid, text);",
    );
    expect(corpoLeadCriar(RB)).toBe(corpoLeadCriar(ORIGEM)); // com os comentários internos, byte a byte
    expect(r).toContain("CREATE FUNCTION public.lead_criar(");
    expect(r).toContain(
      "REVOKE ALL ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid) FROM PUBLIC, anon;",
    );
    expect(r).toContain(
      "GRANT EXECUTE ON FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid) TO authenticated, service_role;",
    );
    expect(r).not.toMatch(/_funil/);
  });
});
