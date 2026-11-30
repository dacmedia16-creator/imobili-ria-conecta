import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { mensagemErroLead } from "@/lib/leads";
import type { LeadReativo, PlacarReativo } from "@/lib/leads-reativo";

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

export async function listarReativo(): Promise<LeadReativo[]> {
  const { data, error } = await db.rpc("lead_reativo_listar");
  if (error) falha(error);
  return (data ?? []) as LeadReativo[];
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
