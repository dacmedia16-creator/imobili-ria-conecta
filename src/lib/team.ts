import { supabase } from "@/integrations/supabase/client";

/**
 * IDs dos corretores que este usuário lidera: membros da(s) equipe(s) onde ele é lider_id (ou
 * líder auxiliar, via team_co_leaders — mesmas capacidades, só escopadas à equipe), mais membros
 * de sub-equipes cujo pai ele lidera/co-lidera (mesma hierarquia de 1 nível de is_lead_of()).
 */
export async function fetchLedMemberIds(userId: string): Promise<Set<string>> {
  const [{ data: teams }, { data: coLeaderRows }] = await Promise.all([
    supabase.from("teams").select("id, lider_id, parent_team_id"),
    supabase.from("team_co_leaders").select("team_id").eq("user_id", userId),
  ]);
  const byId: Record<string, { lider_id: string | null; parent_team_id: string | null }> = {};
  (teams ?? []).forEach((t) => {
    byId[t.id] = t;
  });
  const coLeaderTeamIds = new Set((coLeaderRows ?? []).map((r) => r.team_id));
  const myTeamIds = (teams ?? [])
    .filter(
      (t) =>
        t.lider_id === userId ||
        coLeaderTeamIds.has(t.id) ||
        (t.parent_team_id &&
          (byId[t.parent_team_id]?.lider_id === userId || coLeaderTeamIds.has(t.parent_team_id))),
    )
    .map((t) => t.id);
  if (myTeamIds.length === 0) return new Set();
  const { data } = await supabase.from("team_members").select("membro_id").in("team_id", myTeamIds);
  const memberIds = new Set((data ?? []).map((r) => r.membro_id));
  // Um gestor/team leader também pode operar como corretor da própria equipe. Nesse caso ele não
  // aparece em team_members (é o líder da equipe), mas ainda precisa entrar na fila "Só minha vez"
  // quando a venda própria estiver numa etapa operacional do gestor.
  memberIds.add(userId);
  return memberIds;
}
