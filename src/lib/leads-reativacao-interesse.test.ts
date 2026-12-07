import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// t_467ba5ff (Denis 07/12/2026): na Reativação, "Boa tarde" + "Já encontrei um" e "Obrigada não mais" iam parar em
// "Responderam com interesse". O comportamento no banco (frases reais, falha antes / passa depois / rollback) é provado
// na homologação: supabase/tests/run-leads-reativacao-interesse.sh. Aqui: a migration existe e traz as 3 regras.
const MIG_PATH = "supabase/migrations/20270227120000_leads_reativacao_interesse_so_sim.sql";
const RB_PATH = "docs/sql/rollback/20270227120000_leads_reativacao_interesse_so_sim.rollback.sql";
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(MIG_PATH);
const RB = ler(RB_PATH);
const COD = MIG.split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n");
const retorno = COD.slice(COD.indexOf("FUNCTION public.lead_aquecer_retorno_receber"));

describe("Reativação — só entra em interesse quem ainda quer comprar", () => {
  it("migration e rollback existem", () => {
    expect(MIG).not.toBe("");
    expect(RB).not.toBe("");
  });

  it("'Obrigada não mais' (agradecimento + não, em qualquer ordem) é reconhecido como recusa", () => {
    expect(COD).toMatch(/FUNCTION public\.lead_aquecer_recusa\(/);
    expect(COD).toMatch(/WHEN public\.lead_aquecer_recusa\(n\) THEN 'nao'/);
    expect(COD).toContain(
      "(obrigad[oa]s?|obg|valeu|vlw|agradeco)[\\s,.!]*(mas |porem )?nao( mais)?",
    );
  });

  it("cumprimento ('Boa tarde') na reativação não vira interesse: pergunta de novo e segue aguardando", () => {
    expect(retorno).toMatch(
      /_c\.aquecer_reativacao AND _tipo = 'texto' AND _cls = 'outro'\s+AND public\.lead_aquecer_neutra\(_texto\)/,
    );
    expect(retorno).toContain("'aquecer_repergunta'");
    // o ramo do cumprimento termina antes de marcar 'retomado'
    const iNeutra = retorno.indexOf("public.lead_aquecer_neutra(_texto)");
    const iRetomado = retorno.indexOf("SET estado = 'retomado'");
    expect(iNeutra).toBeGreaterThan(0);
    expect(iRetomado).toBeGreaterThan(iNeutra);
  });

  it("já em interesse e ainda no Reativo, 'Já encontrei um' reclassifica para 'nao'", () => {
    expect(retorno).toMatch(
      /ELSIF _c\.aquecer_reativacao AND _tipo = 'texto' AND public\.lead_aquecer_desistencia\(_texto\)/,
    );
    expect(retorno).toMatch(
      /_l\.reativo_distribuido_em IS NULL AND _l\.etapa NOT IN \('perdido', 'ganho'\)/,
    );
    // não reclassifica quem já tinha dito "sim" claro nesta retomada
    expect(retorno).toContain("public.lead_aquecer_resposta_tipo(m.texto) = 'sim'");
  });

  it("funções novas só para service_role; rollback devolve as 3 funções e apaga as novas", () => {
    expect(COD).toMatch(
      /REVOKE ALL ON FUNCTION public\.lead_aquecer_recusa\(text\)[^;]*FROM PUBLIC, anon, authenticated/,
    );
    for (const f of [
      "lead_aquecer_resposta_tipo",
      "lead_aquecer_motivo_nao",
      "lead_aquecer_retorno_receber",
    ])
      expect(RB).toContain(`CREATE OR REPLACE FUNCTION public.${f}(`);
    for (const f of ["lead_aquecer_recusa", "lead_aquecer_desistencia", "lead_aquecer_neutra"])
      expect(RB).toContain(`DROP FUNCTION IF EXISTS public.${f}(text);`);
  });
});
