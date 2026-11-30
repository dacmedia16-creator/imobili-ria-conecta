// t_a740a3a1: ids dos leads que ainda estão no Reativo (para tirá-los do Painel/Meus leads/CRM do dono).
// Separado do cliente Supabase para ser testável. Pergunta antes se é o dono: quem não é nem chama a
// lista (evita um 403 no log a cada abertura do Painel/CRM). Qualquer erro = conjunto vazio.

type Rpc = (nome: string) => PromiseLike<{ data: unknown; error: unknown }>;

export async function idsNoReativoCom(rpc: Rpc): Promise<Set<string>> {
  const dono = await rpc("lead_reativo_sou_dono");
  if (dono.error || dono.data !== true) return new Set();
  const { data, error } = await rpc("lead_reativo_pagina");
  if (error || !Array.isArray(data)) return new Set();
  return new Set((data as { id: string }[]).map((r) => r.id));
}
