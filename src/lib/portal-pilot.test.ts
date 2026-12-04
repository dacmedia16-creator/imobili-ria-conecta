import { afterEach, describe, expect, it, vi } from "vitest";

// Trava do piloto (t_b76e1142): admin da Única vê; corretor e outra imobiliária não.
const db = vi.hoisted(() => ({
  session: true as boolean,
  feedback: true as boolean,
  org: "org-unica" as string | null,
  legacy: { "org-unica": true, "org-outra": false } as Record<string, boolean>,
  roles: ["admin"] as string[],
  ativo: true as boolean,
  failTable: "" as string,
}));
vi.mock("./owner-feedback-module", () => ({ ownerFeedbackEnabled: async () => db.feedback }));
vi.mock("@tanstack/react-router", () => ({
  redirect: (o: unknown) => ({ redirect: o }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: db.session ? { user: { id: "u1" } } : null },
      }),
    },
    rpc: async (fn: string) =>
      fn === "current_org_id"
        ? { data: db.org, error: null }
        : { data: null, error: { code: "x" } },
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const chain = {
        select: () => chain,
        eq: (k: string, v: string) => ((filters[k] = v), chain),
        maybeSingle: async () => run(),
        then: (ok: (r: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      const run = () => {
        if (db.failTable === table) return { data: null, error: { code: "500" } };
        if (table === "organizations")
          return { data: { legacy_default: db.legacy[filters.id] ?? false }, error: null };
        if (table === "user_roles")
          return { data: db.roles.map((role) => ({ role })), error: null };
        if (table === "profiles") return { data: { ativo: db.ativo }, error: null };
        return { data: null, error: { code: "?" } };
      };
      return chain;
    },
  },
}));
import { guardPortalPilotRoute, portalPilotAllowed, portalPilotDecision } from "./portal-pilot";

afterEach(() => {
  Object.assign(db, {
    session: true,
    feedback: true,
    org: "org-unica",
    roles: ["admin"],
    ativo: true,
    failTable: "",
  });
});

describe("trava do piloto Conecte seus portais", () => {
  it("admin (ou super_admin) ativo da Única com Feedback ligado: liberado", async () => {
    expect(await portalPilotAllowed()).toBe(true);
    db.roles = ["super_admin"];
    expect(await portalPilotAllowed()).toBe(true);
    await expect(guardPortalPilotRoute()).resolves.toBeUndefined();
  });

  it("corretor/gestor da Única: bloqueado e a rota redireciona ao painel", async () => {
    db.roles = ["corretor", "gestor", "team_leader"];
    expect(await portalPilotAllowed()).toBe(false);
    await expect(guardPortalPilotRoute()).rejects.toEqual({ redirect: { to: "/dashboard" } });
  });

  it("admin de OUTRA imobiliária: liberado na própria (t_57203a51, todas as imobiliárias)", async () => {
    db.org = "org-outra";
    expect(await portalPilotAllowed()).toBe(true);
    await expect(guardPortalPilotRoute()).resolves.toBeUndefined();
    // Não depende mais de organizations.legacy_default: a tabela nem é consultada.
    db.failTable = "organizations";
    expect(await portalPilotAllowed()).toBe(true);
  });

  it("papel conferido só na imobiliária ATUAL (filtro organization_id = current_org_id)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/portal-pilot.ts", "utf8");
    expect(src).toMatch(/from\("user_roles"\)[^;]*\.eq\("organization_id", org\)/);
    const code = src.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*\*[\s\S]*?\*\//g, "");
    expect(code).not.toContain("legacy_default");
    expect(code).not.toContain('from("organizations")');
  });

  it("corretor de outra imobiliária continua bloqueado", async () => {
    db.org = "org-outra";
    db.roles = ["corretor"];
    expect(await portalPilotAllowed()).toBe(false);
    await expect(guardPortalPilotRoute()).rejects.toEqual({ redirect: { to: "/dashboard" } });
  });

  it("sem sessão, Feedback desligado, perfil inativo ou erro no banco: fechado", async () => {
    db.session = false;
    expect(await portalPilotAllowed()).toBe(false);
    db.session = true;
    db.feedback = false;
    expect(await portalPilotAllowed()).toBe(false);
    db.feedback = true;
    db.ativo = false;
    expect(await portalPilotAllowed()).toBe(false);
    db.ativo = true;
    db.org = null;
    expect(await portalPilotAllowed()).toBe(false);
    db.org = "org-unica";
    for (const t of ["user_roles", "profiles"]) {
      db.failTable = t;
      expect(await portalPilotAllowed()).toBe(false);
    }
  });

  it("regra pura exige as quatro condições juntas", () => {
    const ok = {
      hasSession: true,
      feedbackEnabled: true,
      roles: ["admin"],
      active: true,
    };
    expect(portalPilotDecision(ok)).toBe(true);
    for (const k of ["hasSession", "feedbackEnabled", "active"] as const)
      expect(portalPilotDecision({ ...ok, [k]: false })).toBe(false);
    expect(portalPilotDecision({ ...ok, roles: ["corretor"] })).toBe(false);
  });
});

describe("rotas do piloto usam a mesma trava", () => {
  it("/conexoes-portais e /conectar-portal importam guardPortalPilotRoute", async () => {
    const { readFileSync } = await import("node:fs");
    const conexoes = readFileSync("src/lib/portal-connections-route.ts", "utf8");
    const conectar = readFileSync("src/routes/_authenticated/conectar-portal.tsx", "utf8");
    expect(conexoes).toContain("guardPortalPilotRoute as guardPortalConnectionsRoute");
    expect(conectar).toContain("beforeLoad: guardPortalPilotRoute");
    const shell = readFileSync("src/components/AppShell.tsx", "utf8");
    expect(shell).toContain("portalPilotAllowed()");
  });
});
