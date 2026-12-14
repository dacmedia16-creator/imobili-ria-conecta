import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as arquivo from "./leads-arquivo";
import type { Lead } from "./leads";

// t_8be64394 (Denis 01/12/2026): botão "Arquivar" no lead, com motivo obrigatório, para alimentar a Reativação.
// O comportamento no banco (permissão, motivo, prazos, aquecimento, SAIR) é provado na homologação:
// supabase/tests/run-leads-arquivar.sh (falha antes / passa depois / rollback).
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler("supabase/migrations/20270121120000_leads_arquivar.sql");
const RB = ler("docs/sql/rollback/20270121120000_leads_arquivar.rollback.sql");
const PAGINA = ler("src/components/leads/LeadsPagina.tsx");
const DETALHE = ler("src/components/leads/LeadDetalhe.tsx");

const DB = ler("src/lib/leads-db.ts");
const CRMDB = ler("src/lib/crm-db.ts");
const COD = MIG.split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n");

const lead = (p: Partial<Lead>): Lead =>
  ({
    id: "x",
    nome: "Cliente",
    telefone: null,
    email: null,
    origem: "manual",
    mensagem: null,
    etapa: "em_atendimento",
    etapa_em: "2026-12-01T00:00:00Z",
    responsavel_id: "eu",
    atribuido_em: null,
    capture_id: null,
    captador_id: null,
    motivo_perda_id: null,
    motivo_perda_obs: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    aceito_em: "2026-12-01T00:00:00Z",
    ultima_interacao_em: null,
    no_banco_desde: null,
    simulado: false,
    contato_liberado: true,
    arquivado_em: null,
    ...p,
  }) as Lead;

describe("Arquivar lead — lista principal x Arquivados", () => {
  it("arquivado sai da lista principal e vai para Arquivados", () => {
    const r = arquivo.separarArquivados([
      lead({ id: "a" }),
      lead({ id: "b", arquivado_em: "2026-12-01T10:00:00Z" }),
      lead({ id: "c", etapa: "perdido" }),
    ]);
    expect(r.ativos.map((l) => l.id)).toEqual(["a", "c"]);
    expect(r.arquivados.map((l) => l.id)).toEqual(["b"]);
  });

  it("quem arquiva: o responsável com o lead aceito ou o gestor; nunca ganho, vendido ou no banco", () => {
    expect(arquivo.podeArquivar(lead({}), "eu", false)).toBe(true);
    expect(arquivo.podeArquivar(lead({ responsavel_id: "outro" }), "eu", false)).toBe(false);
    expect(arquivo.podeArquivar(lead({ responsavel_id: "outro" }), "eu", true)).toBe(true);
    expect(arquivo.podeArquivar(lead({ aceito_em: null }), "eu", false)).toBe(false);
    expect(arquivo.podeArquivar(lead({ etapa: "ganho" }), "eu", true)).toBe(false);
    expect(arquivo.podeArquivar(lead({ sale_id: "v1" }), "eu", true)).toBe(false);
    expect(arquivo.podeArquivar(lead({ no_banco_desde: "2026-12-01T00:00:00Z" }), "eu", true)).toBe(
      false,
    );
    expect(arquivo.podeArquivar(lead({ arquivado_em: "2026-12-01T00:00:00Z" }), "eu", true)).toBe(
      false,
    );
  });

  it("desarquivar é só do gestor (o corretor só vê)", () => {
    const l = lead({ arquivado_em: "2026-12-01T00:00:00Z" });
    expect(arquivo.podeDesarquivar(l, true)).toBe(true);
    expect(arquivo.podeDesarquivar(l, false)).toBe(false);
    expect(arquivo.podeDesarquivar(lead({}), true)).toBe(false);
  });

  it("motivo é obrigatório na tela também", () => {
    expect(arquivo.validarArquivar("", "")).toMatch(/motivo/i);
    expect(arquivo.validarArquivar("m1", "x".repeat(1001))).toMatch(/1000/);
    expect(arquivo.validarArquivar("m1", "")).toBeNull();
  });
});

describe("Arquivar lead — telas", () => {
  it("Painel/Meus leads: aba Arquivados e a lista principal sem os arquivados", () => {
    expect(PAGINA).toMatch(/separarArquivados/);
    expect(PAGINA).toMatch(/value="arquivados"/);
    expect(PAGINA).toMatch(/"Arquivados da empresa" : "Arquivados"} \(\s*\{arquivados.length\}\)/);
  });
  it("CRM (quadro e fila do dia) não mostra arquivado", () => {
    expect(CRMDB).toMatch(/separarArquivados\(foraDoReativo\(todos, noReativo\)\)\.ativos/);
    expect(CRMDB).toMatch(/arquivado_em/);
  });
  it("detalhe do lead: Arquivar com motivo da lista de perda e Desarquivar para o gestor", () => {
    expect(DETALHE).toMatch(/arquivarLead\(/);
    expect(DETALHE).toMatch(/desarquivarLead\(/);
    expect(DETALHE).toMatch(/aria-label="Motivo do arquivamento"/);
    expect(DB).toMatch(/rpc\("lead_arquivar"/);
    expect(DB).toMatch(/rpc\("lead_desarquivar"/);
    expect(DB).toMatch(/const LEAD_COLS =[^;]*arquivado_em/);
  });
});

describe("Arquivar lead — migration", () => {
  it("motivo vem da lista de motivos de perda e é obrigatório", () => {
    expect(COD).toMatch(/REFERENCES public\.lead_motivos_perda\(id, organization_id\)/);
    expect(COD).toMatch(
      /leads_arquivado_tem_motivo CHECK \(\(arquivado_em IS NULL\) = \(arquivado_motivo_id IS NULL\)\)/,
    );
    expect(COD).toMatch(/Informe o motivo do arquivamento/);
  });
  it("desarquivar só gestor/administrador", () => {
    const fn = COD.split("FUNCTION public.lead_desarquivar")[1] ?? "";
    expect(fn).toMatch(/IF NOT public\.leads_gestor\(\) THEN/);
  });
  it("sem prazo de espera e sem disparo (decisão de Denis): nenhuma coluna de prazo, nenhum envio novo", () => {
    // Parte NOVA da migration (antes das funções existentes, que são os corpos de produção + o filtro).
    const NOVO = COD.split("CREATE OR REPLACE FUNCTION public.leads_processar_prazos")[0];
    expect(NOVO).toMatch(/FUNCTION public\.lead_arquivar/);
    expect(COD).not.toMatch(/arquivad\w*_dias/);
    expect(COD).not.toMatch(/lead_config\s+ADD COLUMN/);
    expect(NOVO).not.toMatch(/INSERT INTO public\.lead_aquecer\b/);
    expect(NOVO).not.toMatch(/INSERT INTO public\.lead_mensagens/);
    expect(NOVO).not.toMatch(/lead_aquecer_envios/);
    expect(NOVO).not.toMatch(/lead_notificar|lead_avisos_corretor/);
  });
  it("motivo NÃO é critério da reativação; SAIR (qualquer imobiliária) continua bloqueado", () => {
    const fn =
      COD.split("FUNCTION public.lead_arquivados_reativacao")[1]?.split("$function$;")[0] ?? "";
    expect(fn).not.toMatch(/arquivado_motivo_id/);
    expect(fn).toMatch(/lead_ia_optouts op\s+WHERE op\.contato = ANY/);
    expect(COD).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.lead_arquivados_reativacao\(uuid\) TO service_role;/,
    );
    expect(COD).toMatch(
      /REVOKE ALL ON FUNCTION public\.lead_arquivados_reativacao\(uuid\) FROM PUBLIC, anon, authenticated;/,
    );
  });
  it("arquivado não vai ao banco, não é escolhido pelo aquecimento automático e não trava a reativação", () => {
    expect(COD).toMatch(/l\.no_banco_desde IS NULL\n\s+AND l\.arquivado_em IS NULL/);
    expect(COD).toMatch(/_l\.id IS NULL OR _l\.arquivado_em IS NOT NULL OR _l\.simulado/);
    // Só destrava o lead importado DEPOIS do arquivamento (entrada manual); nunca um envio que já estava na fila.
    expect(COD).toMatch(
      /AND NOT \(l3\.arquivado_em IS NOT NULL AND l3\.arquivado_em < l\.created_at\)/,
    );
  });
  it("arquivado nunca fica escondido com atividade: conversa reativada ou etapa/responsável mudou -> sai do arquivo", () => {
    expect(COD).toMatch(
      /CREATE TRIGGER zz_lead_arquivado_reabrir AFTER UPDATE OF estado ON public\.lead_conversas/,
    );
    expect(COD).toMatch(
      /CREATE TRIGGER zz_lead_arquivado_mexido BEFORE UPDATE OF etapa, responsavel_id ON public\.leads/,
    );
  });
  it("rollback zera o relógio dos arquivados (não despeja todos no banco de uma vez)", () => {
    expect(RB).toMatch(/UPDATE public\.leads SET ultima_interacao_em = now\(\)/);
    expect(RB.indexOf("ultima_interacao_em = now()")).toBeLessThan(
      RB.indexOf("COLUMN IF EXISTS arquivado_em"),
    );
  });
});

describe("Arquivar lead — site no ar antes da migration", () => {
  it("reconhece o erro de coluna inexistente só quando é a coluna do arquivar", () => {
    expect(
      arquivo.semColunaArquivo({
        code: "42703",
        message: "column leads.arquivado_em does not exist",
      }),
    ).toBe(true);
    expect(
      arquivo.semColunaArquivo({
        code: "PGRST204",
        message: "Could not find the 'arquivado_em' column",
      }),
    ).toBe(true);
    expect(
      arquivo.semColunaArquivo({ code: "42703", message: "column leads.outra does not exist" }),
    ).toBe(false);
    expect(arquivo.semColunaArquivo({ code: "42501", message: "permission denied" })).toBe(false);
  });
  it("listas repetem a consulta antiga (sem as colunas) e filtram o arquivado no banco", () => {
    expect(DB).toMatch(/semColunaArquivo\(error\)/);
    expect(DB).toMatch(/q\.is\("arquivado_em", null\)/);
    expect(DB).toMatch(/LEAD_COLS_BASE = LEAD_COLS\.replace/);
    // F1 requer o arquivo: o CRM não pode repetir sem o filtro.
    expect(CRMDB).not.toMatch(/semColunaArquivo/);
    expect(CRMDB).toMatch(/q\.is\("arquivado_em", null\)/);
  });
  it("rollback volta as 3 funções, o CHECK dos eventos e tira as colunas", () => {
    for (const f of [
      "leads_processar_prazos",
      "lead_aquecer_elegivel",
      "lead_aquecer_preparar_chips",
    ])
      expect(RB).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${f}\\(`));
    // As 3 funções devolvidas são os corpos de produção: sem nenhuma menção ao arquivado.
    const corpos = RB.slice(
      RB.indexOf("CREATE OR REPLACE FUNCTION public.leads_processar_prazos"),
      RB.indexOf("INDEX IF EXISTS public.leads_arquivados_idx"),
    );
    expect(corpos.length).toBeGreaterThan(1000);
    expect(corpos).not.toMatch(/arquivad/);
    expect(RB).toMatch(/COLUMN IF EXISTS arquivado_em/);
    expect(RB).toMatch(/'convertido', 'funil'\)\);/);
  });
});
