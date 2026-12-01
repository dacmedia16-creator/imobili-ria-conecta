import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agruparReativacao, situacaoReativacao, type ItemReativacao } from "./leads-reativo";

// t_bc62f5dc (Denis 01/12/2026): botão "Descartar" na lista "Responderam com interesse" da Reativação.
// O comportamento no banco (permissão, motivo, reabrir quando o cliente escreve de novo) é provado na homologação:
// supabase/tests/run-leads-reativo-descartar.sh (falha antes / passa depois / rollback).
const MIG = readFileSync("supabase/migrations/20270118120000_leads_reativo_descartar.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270118120000_leads_reativo_descartar.rollback.sql",
  "utf8",
);
const PAGINA = readFileSync("src/components/leads/ReativacaoPagina.tsx", "utf8");
const COD = MIG.split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n");

const item = (p: Partial<ItemReativacao>): ItemReativacao => ({
  id: "x",
  nome: "Cliente",
  anuncio_codigo: null,
  situacao: null,
  motivo: null,
  enviado_em: null,
  lembrete_em: null,
  respondeu_em: null,
  resumo: null,
  ...p,
});

describe("Reativação — descartado sai de 'Responderam com interesse'", () => {
  it("lead com interesse mas etapa perdido vai para 'Sem interesse', não para interesse", () => {
    const g = agruparReativacao([
      item({ id: "a", situacao: "retomado", etapa: "novo" }),
      item({ id: "b", situacao: "retomado", etapa: "perdido", motivo_perda: "Desistiu" }),
      item({ id: "c", situacao: "nao" }),
      item({ id: "d", situacao: "enviado", etapa: "perdido" }),
    ]);
    expect(g.interesse.map((x) => x.id)).toEqual(["a"]);
    expect(g.semInteresse.map((x) => x.id)).toEqual(["b", "c", "d"]);
    expect(g.aguardando.map((x) => x.id)).toEqual([]);
  });
  it("sem o campo etapa (banco antigo) o agrupamento fica igual ao de antes", () => {
    const g = agruparReativacao([item({ id: "a", situacao: "retomado" })]);
    expect(g.interesse.map((x) => x.id)).toEqual(["a"]);
  });
  it("etiqueta do descartado mostra o motivo", () => {
    expect(
      situacaoReativacao(
        item({ situacao: "retomado", etapa: "perdido", motivo_perda: "Desistiu" }),
      ),
    ).toEqual({ texto: "Descartado · Desistiu", tom: "red" });
    expect(situacaoReativacao(item({ situacao: "retomado", etapa: "perdido" })).texto).toBe(
      "Descartado",
    );
  });
});

describe("Reativação — botão Descartar na tela", () => {
  it("só na lista de interesse, abre confirmação com motivo (lista de perda) e chama a RPC do dono", () => {
    expect(PAGINA).toMatch(/data-testid="reativacao-descartar"/);
    expect(PAGINA).toMatch(/listarMotivos\(\)/);
    expect(PAGINA).toMatch(/descartarReativo\(/);
    expect(PAGINA).toMatch(/data-testid="reativacao-descartar-confirmar"/);
    // Confirmar fica desabilitado sem motivo.
    expect(PAGINA).toMatch(/disabled=\{busy \|\| !motivoId\}/);
  });
});

describe("Reativação — migration do descarte", () => {
  it("RPC exige o dono, motivo ativo da própria imobiliária e só lead com interesse ainda no Reativo", () => {
    const i = MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_reativo_descartar(");
    const corpo = MIG.slice(i, MIG.indexOf("$function$;", i));
    expect(corpo).toMatch(/IF NOT public\.lead_reativo_e_dono\(_org\)/);
    expect(corpo).toMatch(/m\.organization_id = _org AND m\.ativo/);
    expect(corpo).toMatch(/reativo_distribuido_em IS NOT NULL/);
    expect(corpo).toMatch(/a\.estado = 'retomado'/);
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.lead_reativo_descartar\(uuid, uuid, text\) FROM PUBLIC, anon/,
    );
  });
  it("cliente que escreve de novo reabre e avisa o dono; SAIR não reabre", () => {
    expect(MIG).toMatch(
      /CREATE TRIGGER zz_lead_reativo_reabrir AFTER INSERT ON public\.lead_mensagens[\s\S]*NEW\.autor = 'cliente'/,
    );
    const i = MIG.indexOf("CREATE OR REPLACE FUNCTION public.lead_reativo_reabrir(");
    const corpo = MIG.slice(i, MIG.indexOf("$function$;", i));
    expect(corpo).toMatch(/lead_ia_e_optout\(NEW\.texto\)/);
    expect(corpo).toMatch(/lead_notificar\(_dono/);
    expect(corpo).toMatch(/etapa = 'novo'/);
  });
  it("não toca em chip, freio, limite, aviso de venda nem manda mensagem a cliente", () => {
    expect(COD).not.toMatch(
      /lead_aquecer_chips|aquecer_freio|aquecer_sair_taxa|limite_dia|sale_|vendas_aviso/,
    );
    expect(COD).not.toMatch(/INSERT INTO public\.lead_mensagens/);
    expect(COD).not.toMatch(/INSERT INTO public\.lead_avisos_corretor/);
    expect(COD).not.toMatch(/SET[^;]*(ia_ativa|aquecer_ativo|aquecer_reativacao)\s*=/i);
  });
  it("rollback tira RPC e gatilho, devolve os descartados para 'novo' e a página antiga", () => {
    expect(RB).toMatch(/DROP TRIGGER IF EXISTS zz_lead_reativo_reabrir/);
    expect(RB).toMatch(
      /DROP FUNCTION IF EXISTS public\.lead_reativo_descartar\(uuid, uuid, text\)/,
    );
    expect(RB).toMatch(/SET etapa = 'novo'/);
    expect(RB).not.toMatch(/motivo_perda'/);
  });
});
