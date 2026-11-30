import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ETIQUETA_REATIVACAO,
  linhasFunil,
  linhasPlacar,
  type PlacarReativo,
} from "./leads-reativo";

// t_75223afe (Denis 30/11/2026): aba "Reativo" só do responsável da reativação. O comportamento (outro admin NÃO vê)
// é provado no Postgres da homologação: supabase/tests/run-leads-reativo.sh (falha antes / passa depois / rollback).
// Aqui: travas do arquivo da migration e do formato do placar.
const MIG = readFileSync("supabase/migrations/20270115120000_leads_reativo_denis.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270115120000_leads_reativo_denis.rollback.sql",
  "utf8",
);
// Código sem os comentários "-- …" (os comentários citam Denis e a coluna do freio de falha só para explicar).
const COD = MIG.split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n");
const TELA = readFileSync("src/components/leads/LeadsPagina.tsx", "utf8");

describe("Reativo — trava no banco", () => {
  it("policy RESTRICTIVE nos leads: só o dono enxerga lead da reativação não distribuído", () => {
    expect(MIG).toMatch(
      /CREATE POLICY zz_reativo_so_dono ON public\.leads AS RESTRICTIVE FOR ALL TO authenticated/,
    );
    expect(MIG).toMatch(
      /USING \(NOT reativacao OR reativo_distribuido_em IS NOT NULL OR \(SELECT public\.lead_reativo_e_dono/,
    );
  });
  it("dono vem da configuração da imobiliária, nunca de e-mail no código", () => {
    expect(MIG).toMatch(/c\.reativo_dono_id = auth\.uid\(\)/);
    expect(COD).not.toMatch(/denissouza@|eee7921b/);
  });
  it("funções que passam por fora da RLS também recusam", () => {
    for (const f of ["lead_pega", "lead_ia_pode_ver", "lead_contatos", "proposta_criar"]) {
      const i = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${f}(`);
      expect(i, f).toBeGreaterThan(0);
      expect(MIG.slice(i, MIG.indexOf("$function$;", i)), f).toMatch(/reativ/);
    }
  });
  it("RPCs novas exigem o dono e não abrem para anon", () => {
    for (const f of ["lead_reativo_listar", "lead_reativo_placar", "lead_reativo_distribuir"]) {
      const i = MIG.indexOf(`CREATE OR REPLACE FUNCTION public.${f}(`);
      expect(MIG.slice(i, MIG.indexOf("$function$;", i)), f).toMatch(
        /IF NOT public\.lead_reativo_e_dono\(_org\)/,
      );
      expect(MIG).toMatch(
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${f}\\([^)]*\\) FROM PUBLIC, anon`),
      );
    }
  });
  it("freio de SAIR até 60% e freio de falha intocado", () => {
    expect(MIG).toMatch(/aquecer_sair_taxa BETWEEN 0\.05 AND 0\.60/);
    expect(COD).not.toMatch(/aquecer_freio_taxa/);
  });
  it("nada liga sozinho: migration não liga IA, aquecimento nem reativação e não importa leads", () => {
    expect(MIG).not.toMatch(/SET[^;]*(ia_ativa|aquecer_ativo|aquecer_reativacao)\s*=\s*true/i);
    expect(MIG).not.toMatch(/INSERT INTO public\.leads\b/);
    expect(MIG).not.toMatch(/INSERT INTO public\.lead_aquecer_chips/);
  });
  it("etiqueta do aviso é só 'Reativação' (sem Victoria)", () => {
    expect(MIG).toMatch(/🔁 \*Reativação\*/);
    const i = MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_reativo_aviso_texto(");
    expect(MIG.slice(i, MIG.indexOf("$function$;", i))).not.toMatch(/victoria/i);
    expect(ETIQUETA_REATIVACAO).toBe("Reativação");
  });
  it("rollback desfaz tudo", () => {
    expect(RB).toMatch(/DROP POLICY IF EXISTS zz_reativo_so_dono/);
    expect(RB).toMatch(/DROP COLUMN IF EXISTS reativacao/);
    expect(RB).toMatch(/BETWEEN 0\.05 AND 0\.50/);
  });
});

describe("Reativo — tela", () => {
  it("aba só aparece quando o banco diz que é o dono", () => {
    expect(TELA).toMatch(/souDonoReativo\(\)/);
    expect(TELA).toMatch(/painel && donoReativo && \(/);
  });
  it("placar só com números, na ordem pedida", () => {
    const p: PlacarReativo = {
      aptos_total: 3998,
      importados: 50,
      enviados: 20,
      lembretes: 8,
      interesse: 3,
      nao_ou_sair: 5,
      sem_resposta: 12,
      faltam_falar: 30,
      falhas_envio: 0,
      no_reativo: 2,
      distribuidos: 1,
      visita_agendada: 1,
      proposta: 0,
      ganho: 0,
      perdido: 0,
      vendas: 0,
      vgv: 0,
      vendidos: [],
    };
    expect(linhasPlacar(p).map((x) => x.rotulo)).toEqual([
      "Aptos no total",
      "Importados",
      "Mensagem enviada",
      "Lembrete enviado",
      "Responderam com interesse",
      "Não ou pediram para sair",
      "Sem resposta",
      "Faltam falar",
    ]);
    expect(linhasPlacar(p)[0].valor).toBe("3.998");
    expect(linhasFunil(p).map((x) => x.rotulo)).toContain("VGV");
  });
});
