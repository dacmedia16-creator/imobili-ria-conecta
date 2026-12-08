// Acesso a "Minha carreira" (Gestão Diária) × "Minha imobiliária" — t_3fb22707, D1 de Denis 07/12/2026:
// corretor, TL e gestor veem Minha carreira, inclusive quando acumulam admin/super_admin (veem os dois itens).
// Admin/super_admin PURO não vê Minha carreira e é redirecionado para /minha-imobiliaria.
// A guarda é EXECUTADA (beforeLoad real com sessão/papéis mockados), não só procurada no texto.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({ atual: { user: { id: "u-1" } } as unknown }));
const modulo = vi.hoisted(() => ({ ligado: true }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: () => Promise.resolve({ data: { session: sessao.atual } }) } },
}));
vi.mock("@/lib/exclusive-captures-db", () => ({
  exclusiveEnabled: () => Promise.resolve(modulo.ligado),
}));

import { destinoForaDaCarreira, podeVerMinhaCarreira, podeVerMinhaImobiliaria } from "./acesso";
import { guardaMinhaCarreira } from "@/lib/minha-carreira-guarda";
import { montarMenuLateral } from "@/lib/menu-lateral";

const CARREIRA = ["corretor", "gestor", "team_leader"] as const;
const ADMINS = ["admin", "super_admin"] as const;
const DUPLOS: string[][] = ADMINS.flatMap((a) => CARREIRA.map((c) => [a, c]));

/** Executa o beforeLoad: devolve o destino do redirect ou null (entrou). */
async function guarda(roles: string[]): Promise<string | null> {
  const auth = {
    getAccess: () =>
      Promise.resolve({ roles, inPlatformContext: false, error: false, userId: "u-1" }),
  };
  try {
    await guardaMinhaCarreira({ context: { auth } });
    return null;
  } catch (e) {
    const r = e as { options?: { to?: string }; to?: string };
    const to = r.options?.to ?? r.to;
    if (!to) throw e;
    return to;
  }
}

function menu(roles: string[]) {
  const grupos = montarMenuLateral({
    roles,
    platformAdmin: false,
    exclusiveVisible: true,
    roomVisible: true,
    feedbackVisible: true,
    carreiraVisible: true,
  });
  return grupos.flatMap((g) => g.items.filter((i) => i.show).map((i) => i.to));
}

beforeEach(() => {
  sessao.atual = { user: { id: "u-1" } };
  modulo.ligado = true;
});

describe("helper podeVerMinhaCarreira (D1 nova)", () => {
  it.each(CARREIRA.map((r) => [r]))("%s vê Minha carreira e não Minha imobiliária", (r) => {
    expect(podeVerMinhaCarreira([r])).toBe(true);
    expect(podeVerMinhaImobiliaria([r])).toBe(false);
    expect(destinoForaDaCarreira([r])).toBeNull();
  });

  it.each(DUPLOS.map((d) => [d]))("%j (papel duplo) vê as DUAS", (roles) => {
    expect(podeVerMinhaCarreira(roles)).toBe(true);
    expect(podeVerMinhaImobiliaria(roles)).toBe(true);
    expect(destinoForaDaCarreira(roles)).toBeNull();
  });

  it.each([[["admin"]], [["super_admin"]], [["admin", "super_admin"]], [["admin", "financeiro"]]])(
    "%j (admin puro) NÃO vê Minha carreira e vai para /minha-imobiliaria",
    (roles) => {
      expect(podeVerMinhaCarreira(roles)).toBe(false);
      expect(podeVerMinhaImobiliaria(roles)).toBe(true);
      expect(destinoForaDaCarreira(roles)).toBe("/minha-imobiliaria");
    },
  );

  it("sem papel ou outros papéis: nenhuma das duas, e a guarda não manda para /minha-imobiliaria", () => {
    for (const roles of [[], ["financeiro"], ["juridico"], ["staff"]]) {
      expect(podeVerMinhaCarreira(roles)).toBe(false);
      expect(podeVerMinhaImobiliaria(roles)).toBe(false);
      expect(destinoForaDaCarreira(roles)).toBeNull();
    }
  });
});

describe("guarda /minha-carreira executada (beforeLoad)", () => {
  it.each(CARREIRA.map((r) => [r]))("%s entra", async (r) => {
    expect(await guarda([r])).toBeNull();
  });

  it.each(DUPLOS.map((d) => [d]))("%j entra (não redireciona)", async (roles) => {
    expect(await guarda(roles)).toBeNull();
  });

  it.each([[["admin"]], [["super_admin"]]])(
    "%j puro é redirecionado para /minha-imobiliaria",
    async (roles) => {
      expect(await guarda(roles)).toBe("/minha-imobiliaria");
    },
  );

  it("sem sessão vai para /dashboard; módulo de captação desligado também (como antes)", async () => {
    sessao.atual = null;
    expect(await guarda(["corretor"])).toBe("/dashboard");
    sessao.atual = { user: { id: "u-1" } };
    modulo.ligado = false;
    expect(await guarda(["admin", "corretor"])).toBe("/dashboard");
    // admin puro continua indo para Minha imobiliária antes de olhar o módulo.
    expect(await guarda(["admin"])).toBe("/minha-imobiliaria");
  });

  it("a rota usa exatamente essa guarda e a Gestão Diária só mora nela", () => {
    const rota = readFileSync("src/routes/_authenticated/minha-carreira.tsx", "utf8");
    expect(rota).toMatch(/beforeLoad: guardaMinhaCarreira,/);
    expect(rota).toContain("<GestaoDiaria");
  });
});

describe("menu lateral por papel", () => {
  it.each(CARREIRA.map((r) => [r]))("%s: só Minha carreira", (r) => {
    const m = menu([r]);
    expect(m).toContain("/minha-carreira");
    expect(m).not.toContain("/minha-imobiliaria");
  });

  it.each(DUPLOS.map((d) => [d]))("%j: os DOIS itens", (roles) => {
    const m = menu(roles);
    expect(m).toContain("/minha-carreira");
    expect(m).toContain("/minha-imobiliaria");
  });

  it.each([[["admin"]], [["super_admin"]]])("%j puro: só Minha imobiliária", (roles) => {
    const m = menu(roles);
    expect(m).toContain("/minha-imobiliaria");
    expect(m).not.toContain("/minha-carreira");
  });
});
