import { describe, expect, it } from "vitest";
import { checarPorta, segredoIgual } from "../../supabase/functions/porta-sistemas/logic";

const secret = "x".repeat(32);
const base = {
  sub: "w_1",
  email: "pessoa@teste.invalid",
  satelite: "visita" as const,
  org: "visita-org",
};
function mock(overrides: Record<string, unknown> = {}, idsPorEmail: unknown = []) {
  const records: Record<string, unknown> = {
    conta_max_identity_links: { adm_user_id: "adm-1", active: true },
    sync_org_map: { adm_org_id: "adm-org", mode: "live" },
    organization_members: { organization_id: "adm-org" },
    organizations: { id: "adm-org" },
    platform_admins: null,
    ...overrides,
  };
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: records[table], error: null }),
      };
      return chain;
    },
    rpc: async () => ({ data: idsPorEmail, error: null }),
    auth: {
      admin: {
        getUserById: async () => ({
          data: { user: { id: "adm-1", email: base.email, banned_until: null } },
          error: null,
        }),
      },
    },
  };
}
describe("porta ADM — verificação no servidor", () => {
  it("exige segredo compartilhado e não aceita string curta", () => {
    expect(segredoIgual(secret, secret)).toBe(true);
    expect(segredoIgual("curto", "curto")).toBe(false);
    expect(segredoIgual("z".repeat(32), secret)).toBe(false);
    expect(segredoIgual(null, secret)).toBe(false);
    expect(segredoIgual(secret, undefined)).toBe(false);
  });
  it("libera vínculo ativo na imobiliária mapeada", async () => {
    expect(await checarPorta(mock(), base)).toEqual({ status: 200, allowed: true });
  });
  it("recusa sem conta no ADM, sem mapa, mapa fora de live e em imobiliária diferente", async () => {
    expect((await checarPorta(mock({ conta_max_identity_links: null }), base)).status).toBe(403);
    expect((await checarPorta(mock({ sync_org_map: null }), base)).error).toBe(
      "organization_not_mapped",
    );
    expect(
      (await checarPorta(mock({ sync_org_map: { adm_org_id: "adm-org", mode: "dry_run" } }), base))
        .error,
    ).toBe("organization_not_mapped");
    expect((await checarPorta(mock({ organization_members: null }), base)).error).toBe(
      "organization_mismatch",
    );
    expect((await checarPorta(mock({ organizations: null }), base)).status).toBe(403);
  });
  it("sem vínculo Google ainda: aceita só UMA conta do ADM com o mesmo e-mail; revogado nunca passa", async () => {
    expect(
      (await checarPorta(mock({ conta_max_identity_links: null }, [{ id: "adm-1" }]), base)).status,
    ).toBe(200);
    expect(
      (
        await checarPorta(
          mock({ conta_max_identity_links: null }, [{ id: "a" }, { id: "b" }]),
          base,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await checarPorta(
          mock({ conta_max_identity_links: { adm_user_id: "adm-1", active: false } }, [
            { id: "adm-1" },
          ]),
          base,
        )
      ).status,
    ).toBe(403);
  });
  it("e-mail do passe diferente da conta do ADM é recusado", async () => {
    expect((await checarPorta(mock(), { ...base, email: "outra@teste.invalid" })).status).toBe(403);
  });
  it("plataforma exige papel nos dois lados", async () => {
    expect(
      (await checarPorta(mock({ platform_admins: null }), { ...base, org: "platform" })).status,
    ).toBe(403);
    expect(
      (
        await checarPorta(mock({ platform_admins: { user_id: "adm-1" } }), {
          ...base,
          org: "platform",
        })
      ).status,
    ).toBe(200);
  });
});
