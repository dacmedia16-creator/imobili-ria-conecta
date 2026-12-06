/**
 * Botão Cancelar da agenda de salas (t_9cf08be7).
 *
 * A RPC `can_cancel_room_reservation(_responsible_id)` decide só por quem chama (auth.uid()) e pelo
 * responsável da reserva. Por isso basta perguntar UMA vez por responsável distinto, em vez de uma vez
 * por reserva (antes: ~1.600 RPCs por carga). O resultado é o mesmo; a RLS segue sendo a trava real.
 */
export type CancelCheck = (responsibleId: string) => Promise<boolean | null | undefined>;

export async function resolveCancelPermissions(
  rows: ReadonlyArray<{ responsible_id: string }>,
  check: CancelCheck,
): Promise<boolean[]> {
  const distinct = [...new Set(rows.map((row) => row.responsible_id))];
  const answers = await Promise.all(
    distinct.map(async (responsibleId) => {
      try {
        return [responsibleId, (await check(responsibleId)) === true] as const;
      } catch {
        // Falha fechada: sem resposta do banco, não mostra Cancelar.
        return [responsibleId, false] as const;
      }
    }),
  );
  const byResponsible = new Map<string, boolean>(answers);
  return rows.map((row) => byResponsible.get(row.responsible_id) ?? false);
}
