// CRM — dois funis (card t_188fb282). Chamadas ao banco das RPCs crm_* (migration 20261029100000).
// O banco é a proteção real: RLS do módulo Leads + RPCs que exigem módulo ligado, aceite, papel e
// próximo contato. Aqui só traduzimos as mensagens para a tela.
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  juntarContatos,
  mensagemErroLead,
  type Lead,
  type LeadContato,
  type LeadSemContato,
} from "@/lib/leads";
import { mensagemErroCrm, type Etapa, type Funil, type ResultadoContato } from "@/lib/crm";
import { semColunaArquivo } from "@/lib/leads-arquivo";
import type { LeadTarefa, ResumoTarefas } from "@/lib/crm-tarefas";
import { mapaStatusVendas } from "@/lib/crm-venda-selo";
import type { SaleStatus } from "@/lib/status";

// Tabelas/RPCs ainda fora de types.ts.
const db = supabase as unknown as SupabaseClient;

const CRM_LEAD_COLS =
  "id,nome,origem,mensagem,etapa,etapa_em,responsavel_id,atribuido_em,capture_id,captador_id,motivo_perda_id,motivo_perda_obs,created_at,updated_at,aceito_em,ultima_interacao_em,no_banco_desde,simulado,anuncio_codigo,anuncio_portal_id,portal_tipo,portal_temperatura,portal_transacao," +
  "funil,proximo_contato_em,proximo_contato_motivo,sale_id,capture_convertida_id,convertido_em";

function falha(error: { message?: string } | null): never {
  const msg = error?.message ?? "";
  throw new Error(mensagemErroCrm(msg) ?? mensagemErroLead(msg));
}

/** CRM ligado na imobiliária atual (módulo crm E módulo leads). Falha = fechado. */
export async function crmEnabled(): Promise<boolean> {
  const { data, error } = await db.rpc("crm_enabled");
  if (error) return false;
  return data === true;
}

/** Guarda da rota /crm; o banco repete a checagem em cada RPC. */
export async function guardCrmRoute() {
  const { data } = await supabase.auth.getSession();
  if (!data.session || !(await crmEnabled())) throw redirect({ to: "/dashboard" });
}

/**
 * Leads do CRM: SÓ os do próprio usuário (responsavel_id = meuId), para qualquer papel — regra de
 * Denis 24/11 (t_b855dbb8): "o CRM tem que ser individual". A visão de equipe/imobiliária fica só no
 * painel Leads (lá a RLS decide: próprio, equipe ou imobiliária). Sem usuário, não lista nada.
 */
export async function listarLeadsCrm(meuId: string | null | undefined): Promise<Lead[]> {
  if (!meuId) return [];
  // t_8be64394: arquivado fica fora do quadro e da fila do dia (filtro no banco, não ocupa as 1000 vagas).
  // Banco sem a migration do arquivar: consulta de antes (a tela não quebra se o site sair antes do banco).
  const consulta = (comArquivo: boolean) => {
    let q = db
      .from("leads")
      .select(comArquivo ? CRM_LEAD_COLS + ",arquivado_em" : CRM_LEAD_COLS)
      .eq("responsavel_id", meuId);
    if (comArquivo) q = q.is("arquivado_em", null);
    return q.order("created_at", { ascending: false }).limit(1000); // shortcut: até 1000 leads por tela (piloto); acima disso precisa paginar.
  };
  let { data, error } = await consulta(true);
  if (error && semColunaArquivo(error)) ({ data, error } = await consulta(false));
  if (error) falha(error);
  const leads = (data ?? []) as unknown as LeadSemContato[];
  if (leads.length === 0) return [];
  const { data: c, error: e2 } = await db.rpc("lead_contatos", { _ids: leads.map((l) => l.id) });
  if (e2) falha(e2);
  return juntarContatos(leads, (c ?? []) as LeadContato[]);
}

/** Mover no quadro. Etapa aberta exige próximo contato; perdido exige motivo da perda. */
export async function moverLead(
  leadId: string,
  etapa: Etapa,
  p: { proximoEm?: string; proximoMotivo?: string; motivoPerdaId?: string; obs?: string } = {},
) {
  const { error } = await db.rpc("crm_mover", {
    _lead: leadId,
    _etapa: etapa,
    _proximo_em: p.proximoEm || null,
    _proximo_motivo: p.proximoMotivo?.trim() || null,
    _motivo_perda_id: p.motivoPerdaId || null,
    _obs: p.obs?.trim() || null,
  });
  if (error) falha(error);
}

export async function salvarProximo(leadId: string, data: string, motivo: string) {
  const { error } = await db.rpc("crm_proximo_contato", {
    _lead: leadId,
    _proximo_em: data,
    _proximo_motivo: motivo.trim(),
  });
  if (error) falha(error);
}

/**
 * "✅ Feito" (t_32c9eb41, migration 20270308120000): registra que o contato aconteceu e grava o NOVO próximo
 * contato numa transação só (crm_contato_feito). `vistoEm` = data do próximo contato que a tela mostrava: se mudou
 * (outra aba), o banco recusa sem gravar nada.
 */
export async function registrarContatoFeito(
  leadId: string,
  p: {
    resultado: ResultadoContato;
    obs: string;
    data: string;
    motivo: string;
    vistoEm: string | null;
  },
) {
  const { error } = await db.rpc("crm_contato_feito", {
    _lead: leadId,
    _resultado: p.resultado,
    _obs: p.obs.trim() || null,
    _proximo_em: p.data,
    _proximo_motivo: p.motivo.trim(),
    _visto_em: p.vistoEm || null,
  });
  if (error) falha(error);
}

export async function definirFunil(leadId: string, funil: Funil) {
  const { error } = await db.rpc("crm_definir_funil", { _lead: leadId, _funil: funil });
  if (error) falha(error);
}

/** Cria a venda pré-preenchida (ou devolve a já vinculada) e põe o lead em Fechado. */
export async function converterVenda(leadId: string): Promise<string> {
  const { data, error } = await db.rpc("crm_converter_venda", { _lead: leadId });
  if (error) falha(error);
  return data as string;
}

// --- Tarefas do lead (t_e2f9a8f3, migration 20270109120000) -------------------------------------

const TAREFA_COLS =
  "id,lead_id,titulo,prazo,responsavel_id,concluida,concluida_em,criado_por,created_at";

/**
 * Resumo de tarefas do quadro INTEIRO numa consulta só (nunca uma por cartão). A RLS do banco filtra:
 * só volta linha de lead que o usuário já vê. Lead sem tarefa não vem (a tela cai na etapa do funil).
 */
export async function resumoTarefas(leadIds: string[]): Promise<ResumoTarefas[]> {
  if (leadIds.length === 0) return [];
  const { data, error } = await db.rpc("lead_tarefas_resumo", { _ids: leadIds });
  if (error) falha(error);
  return (data ?? []) as ResumoTarefas[];
}

/**
 * Status das vendas vinculadas aos leads do quadro, numa consulta só (t_0a1a69a3). Leitura comum de
 * `sales`: o RLS atual decide; venda que o usuário não vê simplesmente não volta (selo genérico).
 */
export async function statusVendas(saleIds: string[]): Promise<Map<string, SaleStatus>> {
  const ids = [...new Set(saleIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await db.from("sales").select("id,status").in("id", ids);
  if (error) falha(error);
  return mapaStatusVendas(data as { id: string; status: string | null }[]);
}

export async function listarTarefas(leadId: string): Promise<LeadTarefa[]> {
  const { data, error } = await db
    .from("lead_tarefas")
    .select(TAREFA_COLS)
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true });
  if (error) falha(error);
  return (data ?? []) as LeadTarefa[];
}

export async function criarTarefa(leadId: string, titulo: string, prazo?: string | null) {
  const { data, error } = await db.rpc("lead_tarefa_criar", {
    _lead: leadId,
    _titulo: titulo.trim(),
    _prazo: prazo || null,
  });
  if (error) falha(error);
  return data as string;
}

export async function concluirTarefa(id: string, concluida: boolean) {
  const { error } = await db.rpc("lead_tarefa_concluir", { _id: id, _concluida: concluida });
  if (error) falha(error);
}

export async function excluirTarefa(id: string) {
  const { error } = await db.rpc("lead_tarefa_excluir", { _id: id });
  if (error) falha(error);
}

/** Cria a captação exclusiva (o responsável vira captador) e põe o lead em Captado. */
export async function converterCaptacao(leadId: string, unitId: string): Promise<string> {
  const { data, error } = await db.rpc("crm_converter_captacao", {
    _lead: leadId,
    _unit_id: unitId,
  });
  if (error) falha(error);
  return data as string;
}
