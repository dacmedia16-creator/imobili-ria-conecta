import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { resolveCancelPermissions } from "./room-reservation-cancel";

// t_9cf08be7: a agenda chamava can_cancel_room_reservation uma vez por reserva (N+1, ~1.600 RPCs por carga).
// A RPC depende só de quem chama (auth.uid()) e do responsável; basta 1 chamada por responsável distinto.

const DONO = "u-dono";
const OUTRO_A = "u-outro-a";
const OUTRO_B = "u-outro-b";

function linhas(n: number, responsaveis: string[]) {
  return Array.from({ length: n }, (_, i) => ({
    id: `r-${i}`,
    responsible_id: responsaveis[i % responsaveis.length],
  }));
}

describe("resolveCancelPermissions — no máximo 1 chamada por responsável (t_9cf08be7)", () => {
  it("N=1.600 reservas de K=3 responsáveis fazem só 3 chamadas", async () => {
    const check = vi.fn(async (_responsibleId: string) => true);
    const rows = linhas(1600, [DONO, OUTRO_A, OUTRO_B]);
    const result = await resolveCancelPermissions(rows, check);
    expect(check).toHaveBeenCalledTimes(3);
    expect(new Set(check.mock.calls.map(([id]) => id))).toEqual(new Set([DONO, OUTRO_A, OUTRO_B]));
    expect(result).toHaveLength(1600);
  });

  it("lista vazia não faz chamada", async () => {
    const check = vi.fn(async () => true);
    expect(await resolveCancelPermissions([], check)).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });

  it("terceiro comum: só as reservas dele ficam canceláveis", async () => {
    // banco responde true só para o próprio responsável (ator = dono)
    const check = vi.fn(async (id: string) => id === DONO);
    const rows = linhas(9, [DONO, OUTRO_A, OUTRO_B]);
    const result = await resolveCancelPermissions(rows, check);
    expect(result).toEqual(rows.map((r) => r.responsible_id === DONO));
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("admin: todas canceláveis, igual a perguntar reserva por reserva", async () => {
    const check = vi.fn(async () => true);
    const rows = linhas(7, [DONO, OUTRO_A]);
    expect(await resolveCancelPermissions(rows, check)).toEqual(rows.map(() => true));
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("resposta diferente de true (null/erro) vira false — falha fechada", async () => {
    const check = vi.fn(async (id: string) => (id === OUTRO_A ? null : false));
    const rows = linhas(4, [OUTRO_A, OUTRO_B]);
    expect(await resolveCancelPermissions(rows, check)).toEqual([false, false, false, false]);
  });

  it("erro numa chamada não derruba a carga: aquele responsável fica sem Cancelar", async () => {
    const check = vi.fn(async (id: string) => {
      if (id === OUTRO_A) throw new Error("rede");
      return true;
    });
    const rows = linhas(4, [OUTRO_A, DONO]);
    expect(await resolveCancelPermissions(rows, check)).toEqual([false, true, false, true]);
  });
});

describe("tela Reservas de Salas usa a consulta por responsável (t_9cf08be7)", () => {
  const tela = readFileSync(
    new URL("../routes/_authenticated/reservas-salas.tsx", import.meta.url),
    "utf8",
  );
  it("não chama a RPC dentro de um map por reserva", () => {
    expect(tela).toContain("resolveCancelPermissions(");
    expect(tela).not.toMatch(/\.map\(async[\s\S]{0,200}can_cancel_room_reservation/);
  });
});
