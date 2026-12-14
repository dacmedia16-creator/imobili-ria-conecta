// CRM — dois funis (card t_188fb282). Chamadas ao banco das RPCs crm_* (migration 20261029100000).
// O banco é a proteção real: RLS do módulo Leads + RPCs que exigem módulo ligado, aceite, papel e
// próximo contato. Aqui só traduzimos as mensagens para a tela.
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { juntarContatos, mensagemErroLead, type Lead, type LeadSemContato } from "@/lib/leads";
import { mensagemErroCrm, type Etapa, type Funil, type ResultadoContato } from "@/lib/crm";
import {
  contatosCrm,
  emLotes,
  ErroVenda,
  quadroVenda,
  tarefasCrm,
  reservadosCrm,
} from "./crm-venda-db";
import { foraDoReativo } from "./leads-reativo";
import { separarArquivados } from "./leads-arquivo";
import { hojeSP } from "./crm";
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
  // P é a única fonte de Venda. O piloto dos outros funis mantém seu limite e a
  // ordem; não deixar Venda ocupar as vagas nem entrar pela consulta antiga.
  const dia = hojeSP();
  const q = db
    .from("leads")
    .select(CRM_LEAD_COLS + ",arquivado_em")
    .eq("responsavel_id", meuId)
    .in("funil", ["captacao", "locacao"]);
  const [venda, noReativo, { data, error }] = await Promise.all([
    quadroVenda(meuId),
    reservadosCrm(),
    q.is("arquivado_em", null).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (error || !Array.isArray(data)) throw new ErroVenda("leads");
  const ids = new Set(venda.map((l) => l.id));
  const outros = (data as unknown as LeadSemContato[]).filter(
    (l) =>
      l.responsavel_id === meuId &&
      (l.funil === "captacao" || l.funil === "locacao") &&
      !ids.has(l.id),
  );
  const todos = [...venda, ...outros];
  const lista = separarArquivados(foraDoReativo(todos, noReativo)).ativos;
  let resultado: Lead[];
  try {
    resultado = juntarContatos(lista, await contatosCrm(lista.map((l) => l.id)));
  } catch {
    resultado = juntarContatos(lista, []).map((l) => ({ ...l, contatoIndisponivel: true }));
  }
  if (dia !== hojeSP()) throw new ErroVenda("virada");
  return resultado;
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
 * Uma linha por lead com tarefas. Se qualquer lote falhar não produzir zeros.
 */
export async function resumoTarefas(leadIds: string[]): Promise<ResumoTarefas[]> {
  return tarefasCrm(leadIds);
}

/**
 * Status das vendas vinculadas aos leads do quadro, em lotes curtos (t_0a1a69a3). Leitura comum de
 * `sales`: o RLS atual decide; venda que o usuário não vê simplesmente não volta (selo genérico).
 */
export async function statusVendas(saleIds: string[]): Promise<Map<string, SaleStatus>> {
  const linhas = await emLotes(saleIds, 80, async (ids) => {
    const { data, error } = await db.from("sales").select("id,status").in("id", ids);
    if (error) falha(error);
    return data as { id: string; status: string | null }[];
  });
  return mapaStatusVendas(linhas);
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
