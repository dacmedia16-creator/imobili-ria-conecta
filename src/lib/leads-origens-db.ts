// Chamadas do painel "Origens dos leads" (t_badc5082). Todas são RPCs SECURITY DEFINER que exigem administrador
// (o banco responde 42501 para os outros papéis). Migration 20270219120000_leads_origens_painel.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { mensagemErroLead } from "@/lib/leads";
import {
  normalizarPainel,
  type OrigemPainel,
  type PainelOrigens,
  type Prontidao,
} from "@/lib/leads-origens";

const db = supabase as unknown as SupabaseClient;

function falha(error: { message?: string } | null): never {
  throw new Error(mensagemErroLead(error?.message ?? ""));
}

export async function lerPainelOrigens(): Promise<PainelOrigens> {
  const { data, error } = await db.rpc("lead_origens_painel");
  if (error) falha(error);
  return normalizarPainel(data);
}

/** "gerar" devolve o token novo (aparece só agora; o anterior para na hora). "desligar" apaga o link. */
export async function tokenOrigem(
  origem: OrigemPainel,
  acao: "gerar" | "desligar",
): Promise<string | null> {
  const { data, error } = await db.rpc("lead_origem_token", { _origem: origem, _acao: acao });
  if (error) falha(error);
  return (data as string | null) ?? null;
}

export async function configurarAvisoPortal(ativo: boolean): Promise<boolean> {
  const { data, error } = await db.rpc("lead_portal_aviso_configurar", { _ativo: ativo });
  if (error) falha(error);
  return data === true;
}

export async function configurarC2sAcompanhar(ativo: boolean): Promise<boolean> {
  const { data, error } = await db.rpc("lead_c2s_acompanhar_configurar", { _ativo: ativo });
  if (error) falha(error);
  return data === true;
}

export async function lerProntidao(): Promise<Prontidao> {
  const { data, error } = await db.rpc("lead_portal_prontidao");
  if (error) falha(error);
  const d = (data ?? {}) as Partial<Prontidao>;
  return { aptos: Number(d.aptos ?? 0), sem_celular: Number(d.sem_celular ?? 0) };
}
