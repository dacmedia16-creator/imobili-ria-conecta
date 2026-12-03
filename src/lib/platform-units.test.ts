// @vitest-environment jsdom
/**
 * Multiunidade Fase 3 (t_bd292506): liberação da 2ª unidade. Dados fictícios.
 * - negada a quem não é dono da plataforma (inclusive admin de uma unidade): o banco nem é chamado;
 * - papéis obrigatórios: lista vazia é recusada no servidor; na tela nenhum papel vem marcado
 *   (admin nunca por padrão) e o botão só habilita com papel escolhido;
 * - o banco recebe o JWT de quem age (auditoria: quem liberou), e a tela mostra quem liberou,
 *   quem recebeu e quando + histórico GRANT/REVOKE; retirar chama revoke_unit;
 * - não existe botão/atalho para ligar admins_liberam.
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fakeAdmin } from "./fake-admin.test-helper";

vi.mock("./platform-organizations.server", () => ({
  assertPlatformAdmin: vi.fn(async (_a: unknown, callerId: string) => {
    if (callerId !== "dono") throw new Error("Somente o super-admin da plataforma (Denis).");
  }),
}));

import {
  exigirPapeis,
  liberarSegundaUnidade,
  PAPEIS_OBRIGATORIOS,
  retirarSegundaUnidade,
  unidadesDaPessoa,
} from "./platform-units.server";

const U = "a7000000-0000-4000-8000-0000000000a1";
const ORIG = "00000000-0000-4000-8000-000000000001";
const III = "817aa8cd-3883-484a-a594-18ecd2d36035";
const FORA = "b775f8ae-4269-471a-93bb-5901ea87e310";

function userClient(
  resp: { data?: unknown; error?: { message: string; code?: string } | null } = {},
) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return {
    calls,
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push([fn, args]);
      return {
        data: resp.data ?? { organization_id: III, papeis: ["corretor"] },
        error: resp.error ?? null,
      };
    }),
  };
}

describe("servidor: só o dono da plataforma", () => {
  it("admin de uma unidade (não dono) é barrado antes de chamar o banco — liberar e retirar", async () => {
    const u = userClient();
    const admin = fakeAdmin({}) as unknown as SupabaseClient;
    await expect(
      liberarSegundaUnidade(admin, u, "admin-da-unica", {
        userId: U,
        orgId: III,
        roles: ["corretor"],
      }),
    ).rejects.toThrow(/super-admin da plataforma/);
    await expect(
      retirarSegundaUnidade(admin, u, "admin-da-unica", { userId: U, orgId: III }),
    ).rejects.toThrow(/super-admin da plataforma/);
    await expect(unidadesDaPessoa(admin, "corretor-qualquer", U)).rejects.toThrow(/super-admin/);
    expect(u.rpc).not.toHaveBeenCalled();
  });

  it("papéis obrigatórios: vazio é recusado sem chamar o banco", async () => {
    expect(() => exigirPapeis([])).toThrow(PAPEIS_OBRIGATORIOS);
    expect(() => exigirPapeis(null)).toThrow(PAPEIS_OBRIGATORIOS);
    expect(exigirPapeis(["gestor", "corretor", "corretor"])).toEqual(["corretor", "gestor"]);
    const u = userClient();
    await expect(
      liberarSegundaUnidade(fakeAdmin({}) as never, u, "dono", {
        userId: U,
        orgId: III,
        roles: [],
      }),
    ).rejects.toThrow(PAPEIS_OBRIGATORIOS);
    expect(u.rpc).not.toHaveBeenCalled();
  });

  it("dono libera: chama grant_second_unit com o JWT dele e SÓ os papéis escolhidos", async () => {
    const u = userClient();
    await liberarSegundaUnidade(fakeAdmin({}) as never, u, "dono", {
      userId: U,
      orgId: III,
      roles: ["corretor"],
    });
    expect(u.calls).toEqual([["grant_second_unit", { _user: U, _org: III, _roles: ["corretor"] }]]);
  });

  it("dono não libera para si mesmo", async () => {
    const u = userClient();
    await expect(
      liberarSegundaUnidade(fakeAdmin({}) as never, u, "dono", {
        userId: "dono",
        orgId: III,
        roles: ["corretor"],
      }),
    ).rejects.toThrow(/si mesmo/);
  });

  it("erros do banco viram texto claro (grupo diferente / sem permissão)", async () => {
    const g = userClient({
      error: { code: "42501", message: "So unidades do mesmo grupo podem ser ligadas" },
    });
    await expect(
      liberarSegundaUnidade(fakeAdmin({}) as never, g, "dono", {
        userId: U,
        orgId: FORA,
        roles: ["corretor"],
      }),
    ).rejects.toThrow("Só unidades do mesmo grupo podem ser ligadas.");
    const p = userClient({
      error: { code: "42501", message: "So o dono da plataforma ou quem e administrador" },
    });
    await expect(
      retirarSegundaUnidade(fakeAdmin({}) as never, p, "dono", { userId: U, orgId: III }),
    ).rejects.toThrow("Só o dono da plataforma libera ou retira a 2ª unidade.");
  });

  it("dono retira: chama revoke_unit", async () => {
    const u = userClient({ data: null });
    await retirarSegundaUnidade(fakeAdmin({}) as never, u, "dono", { userId: U, orgId: III });
    expect(u.calls).toEqual([["revoke_unit", { _user: U, _org: III }]]);
  });
});

const BASE = {
  profiles: [
    { id: U, organization_id: ORIG, nome: "Pessoa Sintética" },
    { id: "dono", organization_id: ORIG, nome: "Dono Sintético" },
  ],
  organizations: [
    { id: ORIG, nome: "Unidade Origem", status: "ativa", group_id: "g1" },
    { id: III, nome: "Unidade III", status: "ativa", group_id: "g1" },
    { id: FORA, nome: "Outra Rede", status: "ativa", group_id: null },
  ],
  organization_groups: [{ id: "g1", nome: "Grupo Teste" }],
};

describe("servidor: unidades da pessoa e auditoria", () => {
  it("lista só unidades do mesmo grupo, com quem liberou/quando e histórico", async () => {
    const rows = {
      ...BASE,
      organization_members: [
        {
          user_id: U,
          organization_id: ORIG,
          ativo: true,
          origem: "cadastro",
          liberado_por: null,
          liberado_em: null,
        },
        {
          user_id: U,
          organization_id: III,
          ativo: true,
          origem: "segunda_unidade",
          liberado_por: "dono",
          liberado_em: "2026-12-02T15:00:00Z",
        },
      ],
      user_roles: [
        { user_id: U, organization_id: ORIG, role: "gestor" },
        { user_id: U, organization_id: ORIG, role: "corretor" },
        { user_id: U, organization_id: III, role: "corretor" },
      ],
      organization_member_grants_audit: [
        {
          alvo_user_id: U,
          acao: "GRANT",
          ator_user_id: "dono",
          organization_id: III,
          papeis: ["corretor"],
          em: "2026-12-02T15:00:00Z",
        },
        {
          alvo_user_id: U,
          acao: "REVOKE",
          ator_user_id: "dono",
          organization_id: III,
          papeis: ["corretor"],
          em: "2026-12-01T10:00:00Z",
        },
      ],
    };
    const r = await unidadesDaPessoa(fakeAdmin(rows) as never, "dono", U);
    expect(r.grupo).toBe("Grupo Teste");
    expect(r.unidades.map((x) => [x.nome, x.situacao])).toEqual([
      ["Unidade Origem", "origem"],
      ["Unidade III", "liberada"],
    ]);
    expect(r.unidades.find((x) => x.id === FORA)).toBeUndefined();
    expect(r.unidades[1]).toMatchObject({
      papeis: ["corretor"],
      liberadoPor: "Dono Sintético",
      liberadoEm: "2026-12-02T15:00:00Z",
    });
    expect(r.historico.map((h) => [h.acao, h.unidade, h.quem])).toEqual([
      ["GRANT", "Unidade III", "Dono Sintético"],
      ["REVOKE", "Unidade III", "Dono Sintético"],
    ]);
  });
});

describe("servidor: 2ª unidade suspensa continua retirável", () => {
  it("unidade liberada que foi suspensa aparece como liberada; autor sem perfil = Desconhecido", async () => {
    const rows = {
      ...BASE,
      organizations: [
        BASE.organizations[0],
        { ...BASE.organizations[1], status: "suspensa" },
        BASE.organizations[2],
      ],
      organization_members: [
        {
          user_id: U,
          organization_id: ORIG,
          ativo: true,
          origem: "cadastro",
          liberado_por: null,
          liberado_em: null,
        },
        {
          user_id: U,
          organization_id: III,
          ativo: true,
          origem: "segunda_unidade",
          liberado_por: "sumiu",
          liberado_em: "2026-12-02T15:00:00Z",
        },
      ],
      user_roles: [{ user_id: U, organization_id: III, role: "corretor" }],
      organization_member_grants_audit: [],
    };
    const r = await unidadesDaPessoa(fakeAdmin(rows) as never, "dono", U);
    expect(r.unidades.find((x) => x.id === III)).toMatchObject({
      situacao: "liberada",
      liberadoPor: "Desconhecido",
    });
  });
  it("erro do banco não previsto não vai cru para a tela", async () => {
    const u = userClient({ error: { message: "relation x does not exist", code: "42P01" } });
    await expect(
      retirarSegundaUnidade(fakeAdmin({}) as never, u, "dono", { userId: U, orgId: III }),
    ).rejects.toThrow("Não foi possível concluir. Tente de novo.");
  });
});

// ------------------------------- Tela -------------------------------
const grant = vi.fn();
const revoke = vi.fn();
const load = vi.fn();
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => {
    const b = { middleware: () => b, validator: () => b, handler: (h: unknown) => h };
    return b;
  },
}));
vi.mock("@/lib/platform-units.functions", () => ({
  unidadesDaPessoaFn: (...a: unknown[]) => load(...a),
  liberarSegundaUnidadeFn: (...a: unknown[]) => grant(...a),
  retirarSegundaUnidadeFn: (...a: unknown[]) => revoke(...a),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/auth", () => ({
  ROLE_LABEL: {
    corretor: "Corretor",
    gestor: "Gestor",
    team_leader: "Team Leader",
    juridico: "Jurídico",
    financeiro: "Financeiro",
    admin: "Administrador",
    super_admin: "Administrador principal",
    lancamento: "Lançamento",
    staff: "Staff",
    fotografo: "Fotógrafo",
    locacao: "Locação",
  },
}));

import { UnidadesDialog, PAPEIS_ESCOLHA } from "@/components/platform/UnidadesDialog";

const disponivel = {
  userId: U,
  grupo: "Grupo Teste",
  unidades: [
    {
      id: ORIG,
      nome: "Unidade Origem",
      situacao: "origem",
      papeis: ["admin", "gestor"],
      liberadoPor: null,
      liberadoEm: null,
    },
    {
      id: III,
      nome: "Unidade III",
      situacao: "disponivel",
      papeis: [],
      liberadoPor: null,
      liberadoEm: null,
    },
  ],
  historico: [],
};
const liberada = {
  ...disponivel,
  unidades: [
    disponivel.unidades[0],
    {
      id: III,
      nome: "Unidade III",
      situacao: "liberada",
      papeis: ["corretor"],
      liberadoPor: "Dono Sintético",
      liberadoEm: "2026-12-02T15:00:00Z",
    },
  ],
  historico: [
    {
      acao: "GRANT",
      unidade: "Unidade III",
      papeis: ["corretor"],
      quem: "Dono Sintético",
      em: "2026-12-02T15:00:00Z",
    },
  ],
};

afterEach(cleanup);
beforeEach(() => {
  grant.mockReset();
  revoke.mockReset();
  load.mockReset();
});

describe("tela: liberação", () => {
  it("nenhum papel vem marcado (nem admin, mesmo sendo admin na origem); só libera com papel escolhido", async () => {
    load.mockResolvedValueOnce(disponivel).mockResolvedValueOnce(liberada);
    grant.mockResolvedValue({ organization_id: III, papeis: ["corretor"] });
    render(
      createElement(UnidadesDialog, {
        user: { id: U, nome: "Pessoa Sintética" },
        onClose: vi.fn(),
      }),
    );
    fireEvent.click(await screen.findByText("Liberar esta unidade"));
    const caixa = screen.getByText(/Papéis em Unidade III/).closest("fieldset") as HTMLElement;
    const marcados = within(caixa)
      .getAllByRole("checkbox")
      .filter((c) => (c as HTMLInputElement).checked);
    expect(marcados).toHaveLength(0);
    expect(within(caixa).getAllByRole("checkbox")).toHaveLength(PAPEIS_ESCOLHA.length);
    // t_ec131334: a escolha de papéis recebe o foco (e é rolada para a vista), senão some em tela baixa.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(caixa).getAllByRole("checkbox")[0]),
    );
    const confirmar = screen
      .getByText("Confirmar liberação")
      .closest("button") as HTMLButtonElement;
    expect(confirmar.disabled).toBe(true);
    expect(screen.getByText("Escolha ao menos um papel para liberar.")).toBeTruthy();
    fireEvent.click(confirmar);
    expect(grant).not.toHaveBeenCalled();

    fireEvent.click(within(caixa).getByLabelText("Corretor"));
    expect(confirmar.disabled).toBe(false);
    fireEvent.click(confirmar);
    await waitFor(() =>
      expect(grant).toHaveBeenCalledWith({ data: { userId: U, orgId: III, roles: ["corretor"] } }),
    );
    // Recarregou: mostra quem liberou, quando e o histórico.
    expect(await screen.findByText(/Liberada por Dono Sintético em 02\/12\/2026/)).toBeTruthy();
    expect(
      within(screen.getByTestId("historico-unidades")).getByText(
        /Liberada Unidade III por Dono Sintético \(Corretor\)/,
      ),
    ).toBeTruthy();
  });

  it("retirar pede confirmação e chama revoke (recuperável)", async () => {
    load.mockResolvedValue(liberada);
    revoke.mockResolvedValue({ ok: true });
    render(
      createElement(UnidadesDialog, {
        user: { id: U, nome: "Pessoa Sintética" },
        onClose: vi.fn(),
      }),
    );
    fireEvent.click(await screen.findByText("Retirar esta unidade"));
    expect(screen.getByText(/dá para liberar de novo depois/)).toBeTruthy();
    fireEvent.click(screen.getByText("Confirmar retirada"));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith({ data: { userId: U, orgId: III } }));
  });

  it("erro de permissão do servidor aparece e nada é liberado", async () => {
    load.mockRejectedValue(new Error("Somente o super-admin da plataforma (Denis)."));
    render(
      createElement(UnidadesDialog, {
        user: { id: U, nome: "Pessoa Sintética" },
        onClose: vi.fn(),
      }),
    );
    expect(await screen.findByText(/Somente o super-admin da plataforma/)).toBeTruthy();
    expect(screen.queryByText("Liberar esta unidade")).toBeNull();
  });
});

describe("decisão de Denis: admins_liberam fica desligado", () => {
  it("nenhum código da tela/servidor liga admins_liberam", () => {
    for (const f of [
      "src/components/platform/UnidadesDialog.tsx",
      "src/lib/platform-units.server.ts",
      "src/lib/platform-units.functions.ts",
      "src/components/SeletorUnidade.tsx",
      "src/lib/unidade-ativa.ts",
      "src/routes/_authenticated/plataforma.usuarios.tsx",
    ]) {
      expect(readFileSync(f, "utf8")).not.toMatch(
        /admins_liberam\s*[:=]|update\([^)]*admins_liberam/,
      );
    }
  });
  it("a liberação só existe na tela do dono da plataforma (rota guardada)", () => {
    const rota = readFileSync("src/routes/_authenticated/plataforma.usuarios.tsx", "utf8");
    expect(rota).toMatch(/beforeLoad: guardPlatformRoute/);
    expect(rota).toMatch(/UnidadesDialog/);
  });
});
