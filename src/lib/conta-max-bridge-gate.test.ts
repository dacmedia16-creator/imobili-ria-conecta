import { describe, expect, it } from "vitest";
import { bridgeOrgGate } from "../../supabase/functions/conta-max-bridge/core.ts";

import { fakeAdmin, type Rows } from "./fake-admin.test-helper";

const ORG = "00000000-0000-4000-8000-000000000001";
const base: Rows = {
  organizations: [{ id: ORG, status: "ativa" }],
  organization_members: [{ user_id: "membro", organization_id: ORG, ativo: true }],
  platform_admins: [{ user_id: "plataforma" }],
};

describe("bridgeOrgGate", () => {
  it("membro ativo de agência ativa recebe sessão da agência", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base), "membro")).toEqual({ ok: true, organizationId: ORG });
  });

  it("admin da plataforma sem agência recebe sessão sem agência", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base), "plataforma")).toEqual({
      ok: true,
      organizationId: null,
    });
  });

  it("usuário sem agência e sem ser da plataforma continua barrado", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base), "ninguem")).toEqual({
      ok: false,
      error: "organization_inactive",
    });
  });

  it("erro ao ler vínculo barra mesmo admin da plataforma", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base, "organization_members"), "plataforma")).toEqual({
      ok: false,
      error: "organization_inactive",
    });
  });

  it("erro ao ler platform_admins barra", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base, "platform_admins"), "plataforma")).toEqual({
      ok: false,
      error: "organization_inactive",
    });
  });

  it("membro com ticket de outra agência continua barrado", async () => {
    expect(await bridgeOrgGate(fakeAdmin(base), "membro", "outra")).toEqual({
      ok: false,
      error: "organization_mismatch",
    });
  });
});

// Multiunidade Fase 2 (t_40749e8f): pessoa com 2 vínculos ativos (unidades do mesmo grupo).
describe("bridgeOrgGate com 2 unidades", () => {
  const III = "817aa8cd-3883-484a-a594-18ecd2d36035";
  const FORA = "b775f8ae-4269-471a-93bb-5901ea87e310";
  const duas: Rows = {
    organizations: [
      { id: ORG, status: "ativa" },
      { id: III, status: "ativa" },
      { id: FORA, status: "ativa" },
    ],
    organization_members: [
      { user_id: "x", organization_id: ORG, ativo: true },
      { user_id: "x", organization_id: III, ativo: true },
    ],
    profiles: [{ id: "x", organization_id: ORG }],
    platform_admins: [],
  };

  it("entra (antes: maybeSingle com 2 linhas dava erro e barrava o login)", async () => {
    expect(await bridgeOrgGate(fakeAdmin(duas), "x")).toEqual({ ok: true, organizationId: ORG });
  });

  it("ticket com a 2ª unidade vale; ticket de unidade fora dos vínculos continua barrado", async () => {
    expect(await bridgeOrgGate(fakeAdmin(duas), "x", III)).toEqual({ ok: true, organizationId: III });
    expect(await bridgeOrgGate(fakeAdmin(duas), "x", FORA)).toEqual({
      ok: false,
      error: "organization_mismatch",
    });
  });

  it("2ª unidade suspensa não conta; vínculo revogado (ativo=false) não conta", async () => {
    const suspensa: Rows = {
      ...duas,
      organizations: [
        { id: ORG, status: "ativa" },
        { id: III, status: "suspensa" },
      ],
    };
    expect(await bridgeOrgGate(fakeAdmin(suspensa), "x", III)).toEqual({
      ok: false,
      error: "organization_mismatch",
    });
    const revogada: Rows = {
      ...duas,
      organization_members: [
        { user_id: "x", organization_id: ORG, ativo: true },
        { user_id: "x", organization_id: III, ativo: false },
      ],
    };
    expect(await bridgeOrgGate(fakeAdmin(revogada), "x", III)).toEqual({
      ok: false,
      error: "organization_mismatch",
    });
  });
});
