// Chamadas do painel "Distribuição" (t_737ad55e). RPCs SECURITY DEFINER que exigem administrador (o banco responde
// 42501 aos outros papéis). Migration 20270224120000_leads_distribuicao_modos.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { mensagemErroLead } from "@/lib/leads";
import {
  normalizarFila,
  payloadDistribuicao,
  type ConfigDistribuicao,
  type FilaDistribuicao,
  type ModoDistribuicao,
} from "@/lib/leads-distribuicao";

const db = supabase as unknown as SupabaseClient;

function falha(error: { message?: string } | null): never {
  throw new Error(mensagemErroLead(error?.message ?? ""));
}

export async function lerFila(): Promise<FilaDistribuicao> {
  const { data, error } = await db.rpc("lead_fila_ler");
  if (error) falha(error);
  return normalizarFila(data);
}

export async function salvarDistribuicao(modo: ModoDistribuicao, c: ConfigDistribuicao) {
  const { error } = await db.rpc("lead_distribuicao_salvar", payloadDistribuicao(modo, c));
  if (error) falha(error);
}

/** Nova ordem da fila geral (teamId null) ou da equipe. */
export async function ordenarFila(teamId: string | null, ids: string[]) {
  const { error } = await db.rpc("lead_fila_ordenar", { _team: teamId, _ids: ids });
  if (error) falha(error);
}

export async function pausarCorretor(userId: string, pausado: boolean) {
  const { error } = await db.rpc("lead_fila_pausar", { _user: userId, _pausado: pausado });
  if (error) falha(error);
}
