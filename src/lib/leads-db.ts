import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  CONFIG_PADRAO,
  lerContagemPainel,
  mensagemErroLead,
  type ContagemPainel,
  normalizarTelefone,
  type CapturaOpcao,
  type Etapa,
  type Lead,
  type LeadBanco,
  type LeadConfig,
  type LeadContato,
  type LeadSemContato,
  juntarContatos,
  LeadJaSeuErro,
  leadJaSeuId,
  LIMITE_LISTA_LEADS,
  type LeadEvento,
  type OrigemSimulador,
  type MotivoPerda,
  type NovoLeadForm,
  type Pessoa,
} from "@/lib/leads";
import type { ConversaIa, IaConfig, MensagemIa } from "@/lib/leads-ia";
import { semColunaArquivo } from "@/lib/leads-arquivo";
import { semColunaDistribuicao } from "@/lib/leads-distribuicao";
import { semColunaC2s } from "@/lib/leads-c2s-aviso";

// Tabelas/RPCs da migração 20261025120000_leads_piloto (ainda fora de types.ts).
const db = supabase as unknown as SupabaseClient;

const LEAD_COLS =
  "id,nome,funil,origem,mensagem,etapa,etapa_em,responsavel_id,atribuido_em,capture_id,captador_id,motivo_perda_id,motivo_perda_obs,created_at,updated_at,aceito_em,ultima_interacao_em,no_banco_desde,simulado,anuncio_codigo,anuncio_portal_id,portal_tipo,portal_temperatura,portal_transacao,sem_prazo,imovel_interesse,arquivado_em,arquivado_por,arquivado_motivo_id,arquivado_obs,prazo_aceite_ate,distribuir_apos,c2s_sem_dono";
// t_8be64394: as mesmas sem as colunas do "Arquivar" (banco ainda sem a migration 20270121120000).
const LEAD_COLS_BASE = LEAD_COLS.replace(/,arquivado_\w+/g, "");
// t_737ad55e: as mesmas sem as colunas da distribuição (banco ainda sem a migration 20270224120000).
// t_f5201c46: sem a coluna do C2S acompanhar (banco ainda sem a migration 20270504120000).
const SEM_C2S = (cols: string) => cols.replace(/,c2s_sem_dono/g, "");
const SEM_DIST = (cols: string) => cols.replace(/,(prazo_aceite_ate|distribuir_apos)/g, "");

function falha(error: { message?: string } | null): never {
  throw new Error(mensagemErroLead(error?.message ?? ""));
}

/** Módulo Leads ligado na imobiliária atual. Falha = fechado. */
export async function leadsEnabled(): Promise<boolean> {
  const { data, error } = await db.rpc("leads_enabled");
  if (error) return false;
  return data === true;
}

/** Guarda das rotas; o banco repete a checagem (policy RESTRICTIVE + RPCs). */
export async function guardLeadsRoute() {
  const { data } = await supabase.auth.getSession();
  if (!data.session || !(await leadsEnabled())) throw redirect({ to: "/dashboard" });
}

/**
 * Leads visíveis para quem está logado (a RLS decide: próprio, equipe ou imobiliária).
 * t_8be64394: `arquivados` false (padrão) = lista de trabalho (sem arquivados, filtrado no banco para não ocupar as
 * 500 vagas); true = só os arquivados. Banco ainda sem a migration do arquivar: lista igual à de antes e nenhum
 * arquivado (a tela não quebra se o site sair antes do banco).
 */
export async function listarLeads(
  opts: { responsavel?: string; arquivados?: boolean } = {},
): Promise<Lead[]> {
  // t_e203fd2f: antes era "500 mais novos por created_at" e Venda/responsável filtravam no navegador sobre esse
  // corte; lead antigo distribuído agora (Reativação) sumia do Painel. Agora a lista traz até LIMITE_LISTA_LEADS
  // leads em páginas de 1000 (teto do PostgREST) e, acima do teto, ficam os de movimento mais recente
  // (maior entre created_at e atribuido_em; a distribuição da Reativação grava atribuido_em = now()).
  // shortcut: reativo_distribuido_em não é legível por authenticated; atribuido_em cobre a distribuição.
  const consulta = (cols: string, comArquivo: boolean, ordem: string, de: number, ate: number) => {
    let q = db
      .from("leads")
      .select(cols)
      .order(ordem, { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(de, ate);
    if (opts.responsavel) q = q.eq("responsavel_id", opts.responsavel);
    if (comArquivo)
      q = opts.arquivados ? q.not("arquivado_em", "is", null) : q.is("arquivado_em", null);
    return q;
  };
  // Descobre as colunas que o banco tem (site pode sair antes da migration), como antes.
  let cols = LEAD_COLS;
  let comArquivo = true;
  const pagina = (ordem: string, de: number) =>
    consulta(cols, comArquivo, ordem, de, Math.min(de + PAGINA_PG, LIMITE_LISTA_LEADS) - 1);
  let { data, error } = await pagina("created_at", 0);
  if (error && semColunaC2s(error)) {
    cols = SEM_C2S(cols);
    ({ data, error } = await pagina("created_at", 0));
  }
  if (error && semColunaDistribuicao(error)) {
    cols = SEM_C2S(SEM_DIST(LEAD_COLS));
    ({ data, error } = await pagina("created_at", 0));
  }
  if (error && semColunaArquivo(error)) {
    if (opts.arquivados) return [];
    cols = SEM_C2S(SEM_DIST(LEAD_COLS_BASE));
    comArquivo = false;
    ({ data, error } = await pagina("created_at", 0));
  }
  if (error) falha(error);
  const lerOrdem = async (ordem: string, primeira: LeadSemContato[] | null) => {
    const out: LeadSemContato[] = [];
    let lote = primeira;
    for (let de = 0; de < LIMITE_LISTA_LEADS; de += PAGINA_PG) {
      if (!lote) {
        const r = await pagina(ordem, de);
        if (r.error) falha(r.error);
        lote = (r.data ?? []) as unknown as LeadSemContato[];
      }
      out.push(...lote);
      if (lote.length < Math.min(PAGINA_PG, LIMITE_LISTA_LEADS - de))
        return { leads: out, completo: true };
      lote = null;
    }
    return { leads: out, completo: false };
  };
  const porCriacao = await lerOrdem("created_at", (data ?? []) as unknown as LeadSemContato[]);
  // Coube tudo: não precisa da segunda ordem. Senão, junta com os mais recentes por atribuição.
  const extra = porCriacao.completo ? [] : (await lerOrdem("atribuido_em", null)).leads;
  const leads = maisRecentesPorMovimento([...porCriacao.leads, ...extra], LIMITE_LISTA_LEADS);
  return juntarContatos(leads, await lerContatos(leads.map((l) => l.id)));
}

/** Teto de linhas por pedido do PostgREST do ADM (max_rows = 1000). */
const PAGINA_PG = 1000;
/** lead_contatos aceita no máximo 500 ids por chamada. */
const LOTE_CONTATOS = 500;

const movimento = (l: Pick<Lead, "created_at" | "atribuido_em">) =>
  l.atribuido_em && l.atribuido_em > l.created_at ? l.atribuido_em : l.created_at;

/** Sem repetidos, do movimento mais recente para o mais antigo, no máximo `n`. */
export function maisRecentesPorMovimento<
  T extends Pick<Lead, "id" | "created_at" | "atribuido_em">,
>(leads: readonly T[], n: number): T[] {
  const unicos = [...new Map(leads.map((l) => [l.id, l])).values()];
  return unicos
    .sort((a, b) => movimento(b).localeCompare(movimento(a)) || b.id.localeCompare(a.id))
    .slice(0, n);
}

/**
 * t_2cffae73: cartões do Painel contados no banco (leads_painel_contagem, migration 20270215120000), sem o limite
 * de 500 da lista. A RLS decide o escopo (corretor os seus, gestor/TL a equipe, admin a imobiliária).
 * Função ausente (site publicado antes do banco) ou qualquer erro = null: a tela usa a reserva resumoPainel
 * sobre a lista, como antes, sem quebrar.
 */
export async function contarPainelLeads(
  opts: { responsavel?: string } = {},
  rpc: (
    nome: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: unknown }> = (nome, args) => db.rpc(nome, args),
): Promise<ContagemPainel | null> {
  try {
    const { data, error } = await rpc("leads_painel_contagem", {
      _responsavel: opts.responsavel ?? null,
    });
    if (error) return null;
    return lerContagemPainel(data);
  } catch {
    return null;
  }
}

/**
 * Telefone/e-mail vêm só pela RPC lead_contatos: o banco entrega para gestor/admin sempre e para o
 * responsável (ou o Team Leader dele) só depois do aceite. A tabela leads não entrega essas colunas ao app.
 */
async function lerContatos(ids: string[]): Promise<LeadContato[]> {
  if (ids.length === 0) return [];
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += LOTE_CONTATOS) lotes.push(ids.slice(i, i + LOTE_CONTATOS));
  const partes = await Promise.all(
    lotes.map(async (lote) => {
      const { data, error } = await db.rpc("lead_contatos", { _ids: lote });
      if (error) falha(error);
      return (data ?? []) as LeadContato[];
    }),
  );
  return partes.flat();
}

export async function listarEventos(leadId: string, exigirCompleto = false): Promise<LeadEvento[]> {
  const { data, error, count } = await db
    .from("lead_eventos")
    .select(
      "id,lead_id,tipo,de,para,nota,autor_id,created_at",
      exigirCompleto ? { count: "exact" } : undefined,
    )
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true });
  if (error) falha(error);
  if (
    exigirCompleto &&
    (!Array.isArray(data) || data.length !== count || data.some((e) => e.lead_id !== leadId))
  )
    throw new Error("Histórico indisponível");
  return (data ?? []) as LeadEvento[];
}

export async function listarMotivos(): Promise<MotivoPerda[]> {
  const { data, error } = await db
    .from("lead_motivos_perda")
    .select("id,nome,ordem,ativo")
    .eq("ativo", true)
    .order("ordem");
  if (error) falha(error);
  return (data ?? []) as MotivoPerda[];
}

export async function carregarOpcoes(): Promise<{
  responsaveis: Pessoa[];
  capturas: CapturaOpcao[];
}> {
  const { data, error } = await db.rpc("lead_opcoes");
  if (error) falha(error);
  const d = (data ?? {}) as { responsaveis?: Pessoa[]; capturas?: CapturaOpcao[] };
  return { responsaveis: d.responsaveis ?? [], capturas: d.capturas ?? [] };
}

/**
 * `comResponsavel` (padrão true = gestor, contrato de produção): envia `_responsavel_id` (escolhido ou null =
 * distribuição). Corretor/team leader (t_b9bc4578, D-e) passa `false`: a chave NÃO vai no payload e o banco
 * força o responsável = quem cadastrou.
 */
export async function criarLead(
  f: NovoLeadForm,
  opts: { comResponsavel?: boolean } = {},
): Promise<string> {
  const comResponsavel = opts.comResponsavel ?? true;
  const args: Record<string, unknown> = {
    _nome: f.nome.trim(),
    _telefone: normalizarTelefone(f.telefone) || null,
    _email: f.email.trim() || null,
    _origem: f.origem,
    _mensagem: f.mensagem.trim() || null,
    _capture_id: f.captureId || null,
  };
  if (comResponsavel) args._responsavel_id = f.responsavelId || null;
  // t_d0b4389b (D6): sempre envia o funil (padrão "venda"), também para corretor/TL. Exige a migration 20270422120000.
  args._funil = f.funil ?? "venda";
  // t_4ee24958 (D4): sempre envia o imóvel de interesse (texto aparado ou null). Exige a migration 20270423120000.
  args._imovel_interesse = (f.imovelInteresse ?? "").trim() || null;
  const { data, error } = await db.rpc("lead_criar", args);
  if (error) {
    // t_bfdac791 (resposta 3): contato de lead do próprio autor -> a tela abre o lead existente (id no hint).
    const existente = leadJaSeuId(error);
    if (existente) throw new LeadJaSeuErro(existente);
    falha(error);
  }
  return data as string;
}

export async function mudarEtapa(leadId: string, etapa: Etapa, motivoId?: string, obs?: string) {
  const { error } = await db.rpc("lead_mudar_etapa", {
    _lead: leadId,
    _etapa: etapa,
    _motivo_perda_id: motivoId || null,
    _obs: obs?.trim() || null,
  });
  if (error) falha(error);
}

export async function atribuirLead(leadId: string, responsavelId: string) {
  const { error } = await db.rpc("lead_atribuir", {
    _lead: leadId,
    _responsavel_id: responsavelId,
  });
  if (error) falha(error);
}

/** t_8be64394: arquivar (motivo da lista de perda, obrigatório). Responsável com aceite ou gestor/admin. */
export async function arquivarLead(leadId: string, motivoId: string, obs: string) {
  const { error } = await db.rpc("lead_arquivar", {
    _lead: leadId,
    _motivo_id: motivoId,
    ...(obs.trim() && { _obs: obs.trim() }),
  });
  if (error?.code === "P0002")
    throw new Error(
      "Este lead já foi arquivado ou não está mais disponível. Volte e atualize a lista.",
    );
  if (error) falha(error);
}

/** t_8be64394: desarquivar (só gestor/admin). */
export async function desarquivarLead(leadId: string) {
  const { error } = await db.rpc("lead_desarquivar", { _lead: leadId });
  if (error) falha(error);
}

export async function anotarLead(leadId: string, nota: string) {
  const { error } = await db.rpc("lead_anotar", { _lead: leadId, _nota: nota });
  if (error) falha(error);
}

// --- P2/P3 (migration 20261025150000) ------------------------------------------------------------

export async function aceitarLead(leadId: string) {
  const { error } = await db.rpc("lead_aceitar", { _lead: leadId });
  if (error) falha(error);
}

export async function registrarLigacao(leadId: string, nota: string) {
  const { error } = await db.rpc("lead_registrar_ligacao", {
    _lead: leadId,
    _nota: nota.trim() || null,
  });
  if (error) falha(error);
}

/** Banco "Leads da imobiliária": sem telefone/e-mail até alguém pegar. */
export async function listarBanco(): Promise<LeadBanco[]> {
  const { data, error } = await db.rpc("lead_banco_listar");
  if (error) falha(error);
  return (data ?? []) as LeadBanco[];
}

export async function pegarLead(leadId: string) {
  const { error } = await db.rpc("lead_pegar", { _lead: leadId });
  if (error) falha(error);
}

export async function simularLeads(n: number, origem: OrigemSimulador, comCaptacao: boolean) {
  const { data, error } = await db.rpc("lead_simular", {
    _n: n,
    _origem: origem,
    _com_captacao: comCaptacao,
  });
  if (error) falha(error);
  return data as number;
}

/** Configuração da imobiliária (a RLS só entrega a da própria). Sem linha = padrão. */
export async function lerConfig(): Promise<LeadConfig> {
  const colunas =
    "prazo_aceite_min,prazo_primeira_interacao_dias,prazo_sem_interacao_dias,distribuicao,form_publico_ativo,form_token,grupo_olx_token_em";
  let { data, error } = await db
    .from("lead_config")
    .select(colunas + ",c2s_acompanhar")
    .maybeSingle();
  // Banco ainda sem a migration do C2S acompanhar: chave desligada, nada muda.
  if (error && semColunaC2s(error))
    ({ data, error } = await db.from("lead_config").select(colunas).maybeSingle());
  if (error) falha(error);
  return { ...CONFIG_PADRAO, ...((data ?? {}) as Partial<LeadConfig>) };
}

export async function salvarConfig(c: LeadConfig) {
  const { error } = await db.rpc("lead_config_salvar", {
    _prazo_aceite_min: c.prazo_aceite_min,
    _prazo_primeira_dias: c.prazo_primeira_interacao_dias,
    _prazo_sem_interacao_dias: c.prazo_sem_interacao_dias,
    _distribuicao: c.distribuicao,
  });
  if (error) falha(error);
}

/**
 * Grupo ZAP ("Receber leads no CRM"): "gerar" devolve um token novo (aparece só agora; o banco guarda
 * o hash e o anterior para na hora); "desligar" apaga o token.
 */
export async function tokenGrupoOlx(acao: "gerar" | "desligar"): Promise<string | null> {
  const { data, error } = await db.rpc("lead_grupo_olx_token", { _acao: acao });
  if (error) falha(error);
  return (data as string | null) ?? null;
}

/** Liga/desliga o formulário público de teste; devolve o token do link. */
export async function configurarFormulario(ativo: boolean): Promise<string> {
  const { data, error } = await db.rpc("lead_form_configurar", { _ativo: ativo });
  if (error) falha(error);
  return data as string;
}

// --- IA de atendimento (migration 20261025180000, card t_8046ecb0) --------------------------------

/** Conversa da IA do lead (a RLS só entrega para gestor/admin e para o responsável depois do aceite). */
export async function lerConversaIa(
  leadId: string,
): Promise<{ conversa: ConversaIa | null; mensagens: MensagemIa[] }> {
  const { data, error } = await db
    .from("lead_conversas")
    .select("id,lead_id,canal,estado,passo,motivo_fim,resumo,created_at")
    .eq("lead_id", leadId)
    .maybeSingle();
  if (error) falha(error);
  if (!data) return { conversa: null, mensagens: [] };
  const conversa = data as ConversaIa;
  const { data: m, error: e2 } = await db
    .from("lead_mensagens")
    .select("id,autor,texto,status,created_at")
    .eq("conversa_id", conversa.id)
    .order("created_at", { ascending: true })
    .limit(200);
  if (e2) falha(e2);
  return { conversa, mensagens: (m ?? []) as MensagemIa[] };
}

export async function pararIa(leadId: string) {
  const { error } = await db.rpc("lead_ia_parar", { _lead: leadId });
  if (error) falha(error);
}

export async function lerIaConfig(): Promise<IaConfig> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_ativa,ia_nome,ia_boas_vindas,ia_canal")
    .maybeSingle();
  if (error) falha(error);
  // Roteiro novo (migration 20261026170000): lido à parte para a tela seguir funcionando sem ela.
  const { data: rot } = await db
    .from("lead_config")
    .select("ia_primeira_msg,ia_reengajar")
    .maybeSingle();
  // Lembrete de 15 min (migration 20261028190000, t_b3f753a5): lido à parte; sem a coluna, fica desligado.
  const { data: t15 } = await db.from("lead_config").select("ia_toque15").maybeSingle();
  return {
    ia_ativa: false,
    ia_nome: "Victoria",
    ia_boas_vindas: null,
    ia_canal: "teste",
    ia_primeira_msg: null,
    ia_reengajar: false,
    ia_toque15: false,
    ...((data ?? {}) as Partial<IaConfig>),
    ...((rot ?? {}) as Partial<IaConfig>),
    ...((t15 ?? {}) as Partial<IaConfig>),
  };
}

/** Texto da 1ª mensagem e reengajamento (só administrador; o banco confere e recusa link). */
export async function salvarRoteiroIa(c: Pick<IaConfig, "ia_primeira_msg" | "ia_reengajar">) {
  const { error } = await db.rpc("lead_ia_roteiro_salvar", {
    _primeira_msg: c.ia_primeira_msg?.trim() || null,
    _reengajar: c.ia_reengajar === true,
  });
  if (error) falha(error);
}

/** Lembrete de 15 min (só administrador; o banco confere). Só chama se mudou, para a tela seguir sem a migration. */
export async function salvarToque15Ia(ligado: boolean) {
  const { error } = await db.rpc("lead_ia_toque15_salvar", { _ligado: ligado });
  if (error) falha(error);
}

/** Nome da imobiliária do usuário (a RLS entrega só a própria), para a prévia da 1ª mensagem. */
export async function nomeImobiliaria(): Promise<string | null> {
  const { data: org } = await db.rpc("current_org_id");
  if (!org) return null;
  const { data } = await db
    .from("organizations")
    .select("nome")
    .eq("id", org as string)
    .maybeSingle();
  return (data as { nome?: string } | null)?.nome ?? null;
}

// --- Retorno ZionTalk e escolha de modelo (migration 20261025200000, card t_6f688b4b) ----------------

export type IaRetornoConfig = {
  ia_retorno_token_em: string | null;
  ia_modelo_provedor: "gemini" | "openrouter";
  ia_modelo: string | null;
};

export async function lerIaRetornoConfig(): Promise<IaRetornoConfig> {
  const { data, error } = await db
    .from("lead_config")
    .select("ia_retorno_token_em,ia_modelo_provedor,ia_modelo")
    .maybeSingle();
  if (error) falha(error);
  return {
    ia_retorno_token_em: null,
    ia_modelo_provedor: "gemini",
    ia_modelo: null,
    ...((data ?? {}) as Partial<IaRetornoConfig>),
  };
}

/** "gerar" devolve o token novo UMA vez (o banco guarda só o hash; o anterior para na hora). */
export async function tokenRetornoIa(acao: "gerar" | "desligar"): Promise<string | null> {
  const { data, error } = await db.rpc("lead_ia_retorno_token", { _acao: acao });
  if (error) falha(error);
  return (data as string | null) ?? null;
}

export async function salvarModeloIa(provedor: "gemini" | "openrouter", modelo: string | null) {
  const { error } = await db.rpc("lead_ia_modelo_salvar", { _provedor: provedor, _modelo: modelo });
  if (error) falha(error);
}

export async function salvarIaConfig(c: Pick<IaConfig, "ia_ativa" | "ia_nome" | "ia_boas_vindas">) {
  const { error } = await db.rpc("lead_ia_config_salvar", {
    _ativa: c.ia_ativa,
    _nome: c.ia_nome.trim(),
    _boas_vindas: c.ia_boas_vindas?.trim() || null,
  });
  if (error) falha(error);
}
