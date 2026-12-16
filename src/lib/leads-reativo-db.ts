import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { mensagemErroLead } from "@/lib/leads";
import type { ItemReativacao, PlacarReativo } from "@/lib/leads-reativo";
import { idsNoReativoCom } from "@/lib/leads-reativo-ids";
import {
  ErroLote,
  normalizarEstado,
  normalizarPrevia,
  type EstadoLote,
  type PreviaLote,
  type RecusaLote,
} from "@/lib/leads-reativo-lote";

// RPCs da migration 20270115120000 (t_75223afe), ainda fora de types.ts.
const db = supabase as unknown as SupabaseClient;

function falha(error: { message?: string } | null): never {
  throw new Error(mensagemErroLead(error?.message ?? ""));
}

/** O banco responde se esta pessoa é o responsável da reativação. Erro (migration ainda não aplicada) = não. */
export async function souDonoReativo(): Promise<boolean> {
  const { data, error } = await db.rpc("lead_reativo_sou_dono");
  return !error && data === true;
}

export async function placarReativo(): Promise<PlacarReativo> {
  const { data, error } = await db.rpc("lead_reativo_placar");
  if (error) falha(error);
  return data as PlacarReativo;
}

export async function distribuirReativo(leadId: string, corretorId: string) {
  const { error } = await db.rpc("lead_reativo_distribuir", {
    _lead: leadId,
    _corretor: corretorId,
  });
  if (error) falha(error);
}

/** t_bc62f5dc: descartar (etapa "perdido" com motivo da lista de perda). Só o dono; lead segue no Reativo. */
export async function descartarReativo(leadId: string, motivoId: string, obs: string) {
  const { error } = await db.rpc("lead_reativo_descartar", {
    _lead: leadId,
    _motivo_perda_id: motivoId,
    _obs: obs.trim() || null,
  });
  if (error) falha(error);
}

/** t_a740a3a1: todos os leads ainda no Reativo (3 grupos da página "Reativação"). Só o dono. */
export async function listarPaginaReativacao(): Promise<ItemReativacao[]> {
  const { data, error } = await db.rpc("lead_reativo_pagina");
  if (error) falha(error);
  return (data ?? []) as ItemReativacao[];
}

/** Texto do WhatsApp que o corretor vai receber (mesmo montador do envio). Falha = null (só a prévia some). */
export async function previaAvisoReativacao(leadId: string): Promise<string | null> {
  const { data, error } = await db.rpc("lead_reativo_aviso_previa", { _lead: leadId });
  if (error) return null;
  return typeof data === "string" ? data : null;
}

/**
 * Ids dos leads que ainda estão no Reativo, para tirá-los do Painel/Meus leads/CRM do dono (os outros
 * usuários já não os recebem: policy zz_reativo_so_dono). Regra em leads-reativo-ids.ts.
 */
export function idsNoReativo(): Promise<Set<string>> {
  return idsNoReativoCom((nome) => db.rpc(nome));
}

// ---------------------------------------------------------------------------------------------
// t_fee4419c (F3b): lote da Reativação. Contratos da migration 20270502120000 (+ chave do F3a).
// Erro de leitura NUNCA vira zero/lista vazia: sobe como ErroLote (42501 = sem acesso).
function falhaLote(error: { message?: string; code?: string }): never {
  throw new ErroLote(
    error.code === "42501"
      ? "Só o responsável pela reativação, nesta imobiliária, vê o lote."
      : "Não foi possível conferir o lote.",
    error.code ?? "",
  );
}

/** Prévia da seleção (lista vazia só consulta). Não envia nada nem reserva nada. */
export async function previaLote(ids: string[]): Promise<PreviaLote | RecusaLote> {
  const { data, error } = await db.rpc("lead_reativo_lote_previa", { _ids: ids });
  if (error) falhaLote(error);
  return normalizarPrevia(data);
}

/** Sela e inicia exatamente a revisão conferida. Repetir a mesma revisão devolve o mesmo lote. */
export async function iniciarLote(revisao: string): Promise<EstadoLote | RecusaLote> {
  const { data, error } = await db.rpc("lead_reativo_lote_iniciar", { _revisao: revisao });
  if (error) falhaLote(error);
  return normalizarEstado(data);
}

/** Estado do lote lido do servidor (fonte da verdade, também após recarga ou resposta perdida). */
export async function estadoLote(): Promise<EstadoLote | RecusaLote> {
  const { data, error } = await db.rpc("lead_reativo_lote_estado");
  if (error) falhaLote(error);
  return normalizarEstado(data);
}

/** Quais destes leads são da reativação (etiqueta). Tolerante: sem a coluna no banco, nenhum. */
export async function idsReativacao(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await db
    .from("leads")
    .select("id")
    .in("id", ids.slice(0, 500))
    .eq("reativacao", true);
  if (error) return new Set();
  return new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
}
