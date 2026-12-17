import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  dataBR,
  lerCandidatas,
  lerVisitasPendentes,
  rotuloCandidata,
  textoAlertaVisitas,
  type VisitaPendente,
} from "./visitas-sem-captacao";

const ID = "11111111-1111-4111-8111-111111111111";
const v = (minha: boolean): VisitaPendente => ({
  fichaId: ID,
  data: "2026-12-16",
  endereco: "Rua A, 10",
  corretorId: null,
  corretorNome: null,
  minha,
});

describe("visitas sem captação (t_ed5bc39b)", () => {
  it("lê só linhas válidas e ignora lixo", () => {
    expect(lerVisitasPendentes(null)).toEqual([]);
    const r = lerVisitasPendentes([
      { ficha_id: ID, data_visita: "2026-12-16", endereco: " Rua A, 10 ", minha: true },
      { ficha_id: "nao-e-uuid" },
      "x",
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ fichaId: ID, endereco: "Rua A, 10", minha: true });
  });

  it("lê candidatas e monta o rótulo sem pedir ID", () => {
    const c = lerCandidatas([
      { captacao_id: ID, endereco: "Rua A, 10", bairro: "Centro", codigo: "123", sugerida: true },
      { captacao_id: "ruim" },
    ]);
    expect(c).toHaveLength(1);
    expect(rotuloCandidata(c[0])).toBe("Rua A, 10 · Centro · 123");
    expect(rotuloCandidata({ ...c[0], endereco: null, bairro: null, codigo: null })).toBe(
      "Endereço não informado",
    );
  });

  it("texto do alerta no singular, plural e do time", () => {
    expect(textoAlertaVisitas([v(true)])).toBe("1 visita do Visita MAX sem captação ligada");
    expect(textoAlertaVisitas([v(true), v(false)])).toBe(
      "2 visitas do Visita MAX sem captação ligada",
    );
    expect(textoAlertaVisitas([v(false)])).toContain("(do seu time)");
  });

  it("formata a data", () => {
    expect(dataBR("2026-12-16")).toBe("16/12/2026");
    expect(dataBR("")).toBe("");
  });
});

describe("migration 20270510120000_visita_sem_captacao", () => {
  const sql = readFileSync("supabase/migrations/20270510120000_visita_sem_captacao.sql", "utf8");
  it("guarda pendente em vez de descartar e não desfaz ligação manual", () => {
    expect(sql).toContain("sem_captacao_estado");
    expect(sql).toMatch(/v_old_lig = 'manual_corretor'/);
  });
  it("RPCs só para logados, checam corretor da visita ou líder e não vão para anon", () => {
    for (const f of [
      "visitas_pendentes_ligacao(text)",
      "visita_captacoes_buscar(uuid, text)",
      "visita_sem_captacao_decidir(uuid, text, uuid)",
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${f} TO authenticated;`);
    }
    expect(sql.match(/is_lead_of\(_me, _v\.broker_id\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(sql).not.toMatch(/has_role\([^)]*admin/);
  });
  it("tem rollback", () => {
    const rb = readFileSync(
      "supabase/rollback/20270510120000_visita_sem_captacao.rollback.sql",
      "utf8",
    );
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.visita_sem_captacao_decidir");
  });
});
