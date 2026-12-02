import { describe, expect, it, vi } from "vitest";

import {
  assertNotInPlatformContext,
  OrgScopeError,
  PLATFORM_CONTEXT_CHECK_FAILED,
  PLATFORM_CONTEXT_WRITE_BLOCKED,
  resolveActiveOrg,
  resolveCallerScope,
  ACTIVE_UNIT_CHECK_FAILED,
  NO_ACTIVE_ORG,
  type OrgAdminClient,
} from "@/lib/org-scope";
import { fakeAdmin, type Rows } from "./fake-admin.test-helper";

const CTX_ORG = "22222222-2222-2222-2222-222222222222";
const HOME_ORG = "11111111-1111-1111-1111-111111111111";

const caller = (result: { data: unknown; error: unknown }) => ({
  rpc: vi.fn(async () => result),
});

/** Cliente service_role que resolve a imobiliária de origem do ator (HOME_ORG). */
function homeAdmin(): OrgAdminClient {
  return fakeAdmin({
    organization_members: [{ user_id: "u", organization_id: HOME_ORG, ativo: true }],
    organizations: [{ id: HOME_ORG, status: "ativa" }],
  }) as unknown as OrgAdminClient;
}

describe("escopo de quem chama no contexto da plataforma (falha fechada)", () => {
  it("com contexto ativo usa a org destino", async () => {
    const scope = await resolveCallerScope(
      caller({ data: { organization_id: CTX_ORG }, error: null }),
      homeAdmin(),
      "u",
    );
    expect(scope).toEqual({ orgId: CTX_ORG, inPlatformContext: true });
  });

  it("sem contexto (null) usa a imobiliária de origem", async () => {
    const scope = await resolveCallerScope(caller({ data: null, error: null }), homeAdmin(), "u");
    expect(scope).toEqual({ orgId: HOME_ORG, inPlatformContext: false });
  });

  it("RPC inexistente (banco sem migration) = sem contexto", async () => {
    for (const error of [
      { code: "PGRST202", message: "x" },
      { code: "42883", message: "x" },
      { message: "Could not find the function public.platform_current_org" },
    ]) {
      const scope = await resolveCallerScope(caller({ data: null, error }), homeAdmin(), "u");
      expect(scope.orgId).toBe(HOME_ORG);
      await expect(assertNotInPlatformContext(caller({ data: null, error }))).resolves.toBe(
        undefined,
      );
    }
  });

  it("erro de rede/5xx NÃO cai na imobiliária de origem nem libera gravação", async () => {
    for (const error of [
      { code: "", message: "TypeError: fetch failed" },
      { code: "57014", message: "canceling statement due to statement timeout" },
      { code: "PGRST000", message: "503" },
    ]) {
      const user = caller({ data: null, error });
      await expect(resolveCallerScope(user, homeAdmin(), "u")).rejects.toThrow(
        PLATFORM_CONTEXT_CHECK_FAILED,
      );
      await expect(assertNotInPlatformContext(user)).rejects.toBeInstanceOf(OrgScopeError);
    }
  });

  it("gravação service_role bloqueada no contexto e liberada fora dele", async () => {
    await expect(
      assertNotInPlatformContext(caller({ data: { organization_id: CTX_ORG }, error: null })),
    ).rejects.toThrow(PLATFORM_CONTEXT_WRITE_BLOCKED);
    await expect(
      assertNotInPlatformContext(caller({ data: null, error: null })),
    ).resolves.toBeUndefined();
  });
});

// Multiunidade Fase 2 (t_40749e8f): a unidade de quem tem 2+ vínculos é a ATIVA da sessão (banco), nunca
// "o primeiro vínculo"; quem tem 1 unidade fica idêntico (nem consulta a sessão).
describe("resolveActiveOrg com várias unidades", () => {
  const III = "33333333-3333-3333-3333-333333333333";
  const FORA = "44444444-4444-4444-4444-444444444444";
  const duas: Rows = {
    organization_members: [
      { user_id: "x", organization_id: HOME_ORG, ativo: true },
      { user_id: "x", organization_id: III, ativo: true },
    ],
    organizations: [
      { id: HOME_ORG, status: "ativa" },
      { id: III, status: "ativa" },
    ],
  };
  const sessao = (org: string | null, error: unknown = null) => ({
    rpc: vi.fn(async (fn: string) => (fn === "current_org_id" ? { data: org, error } : { data: null, error: null })),
  });
  const adm = (rows: Rows) => fakeAdmin(rows) as unknown as OrgAdminClient;

  it("1 unidade: idêntico ao antes e não consulta a sessão", async () => {
    const user = sessao(III);
    expect(await resolveActiveOrg(homeAdmin(), "u", user)).toBe(HOME_ORG);
    expect(await resolveActiveOrg(homeAdmin(), "u")).toBe(HOME_ORG);
    expect(user.rpc).not.toHaveBeenCalled();
  });

  it("2 unidades: usa a unidade ativa da sessão e acompanha a troca", async () => {
    expect(await resolveActiveOrg(adm(duas), "x", sessao(III))).toBe(III);
    expect(await resolveActiveOrg(adm(duas), "x", sessao(HOME_ORG))).toBe(HOME_ORG);
  });

  it("2 unidades sem o JWT de quem chama: falha fechada (nunca o primeiro vínculo)", async () => {
    await expect(resolveActiveOrg(adm(duas), "x")).rejects.toThrow(ACTIVE_UNIT_CHECK_FAILED);
  });

  it("sessão aponta para unidade fora dos vínculos, nula ou com erro: falha fechada", async () => {
    for (const user of [sessao(FORA), sessao(null), sessao(null, { code: "57014", message: "timeout" })]) {
      await expect(resolveActiveOrg(adm(duas), "x", user)).rejects.toBeInstanceOf(OrgScopeError);
    }
  });

  it("2º vínculo revogado ou unidade suspensa: volta a ser 1 unidade", async () => {
    const revogada: Rows = {
      ...duas,
      organization_members: [
        { user_id: "x", organization_id: HOME_ORG, ativo: true },
        { user_id: "x", organization_id: III, ativo: false },
      ],
    };
    expect(await resolveActiveOrg(adm(revogada), "x", sessao(III))).toBe(HOME_ORG);
    const suspensa: Rows = {
      ...duas,
      organizations: [
        { id: HOME_ORG, status: "ativa" },
        { id: III, status: "suspensa" },
      ],
    };
    expect(await resolveActiveOrg(adm(suspensa), "x", sessao(III))).toBe(HOME_ORG);
  });

  it("sem vínculo ativo continua barrado", async () => {
    await expect(resolveActiveOrg(adm(duas), "ninguem", sessao(HOME_ORG))).rejects.toThrow(
      NO_ACTIVE_ORG,
    );
  });

  it("resolveCallerScope repassa o JWT: 2 unidades fora do contexto da plataforma usam a ativa", async () => {
    const user = {
      rpc: vi.fn(async (fn: string) =>
        fn === "platform_current_org" ? { data: null, error: null } : { data: III, error: null },
      ),
    };
    expect(await resolveCallerScope(user, adm(duas), "x")).toEqual({
      orgId: III,
      inPlatformContext: false,
    });
  });
});
