import { describe, expect, it, vi } from "vitest";
import { createOrganizationFlow } from "./platform-organizations.server";
import { acceptInvite } from "./org-invites.server";
import {
  AVISO_REMAX_TEXTO,
  deveMostrarAvisoRemax,
  saveCadastroOffices,
} from "./remax-offices-cadastro";
import type { FetchLike } from "./remax-site";

const ORG = "22222222-2222-4222-8222-222222222222";

const resp = (body: unknown, ok = true, status = 200) =>
  ({ ok, status, json: async () => body }) as Response;

/** Site RE/MAX falso: `existentes` são escritórios que existem (com 10 anúncios). */
function fakeSite(existentes: number[]): FetchLike {
  return vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { filter: string };
    const office = Number(/OfficeId eq (\d+)/.exec(body.filter)?.[1]);
    if (url.includes("office-search")) {
      return existentes.includes(office)
        ? resp({ "@odata.count": 1, value: [{ content: { OfficeName: `RE/MAX ${office}` } }] })
        : resp({ "@odata.count": 0, value: [] });
    }
    return resp({ "@odata.count": 10, value: [] });
  });
}

type Upsert = { rows: Record<string, unknown>[]; opts: unknown };

/**
 * Banco falso (service_role) com só o necessário: platform_admins, remax_site_offices (com UNIQUE em
 * office_id), profiles e user_roles, e Auth admin. `falhaRemax` simula erro ao gravar o código.
 */
function fakeDb(opts: { falhaRemax?: "erro" | "lanca"; ocupados?: number[] } = {}) {
  const upserts: Upsert[] = [];
  const offices = new Map<number, string>((opts.ocupados ?? []).map((o) => [o, "outra-org"]));
  const chain = (result: { data: unknown; error: unknown }) => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "delete", "update", "insert", "order", "in"]) c[m] = () => c;
    c.maybeSingle = async () => result;
    c.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
    return c;
  };
  const admin = {
    upserts,
    offices,
    from(table: string) {
      if (table === "platform_admins") return chain({ data: { user_id: "denis" }, error: null });
      if (table === "profiles") return chain({ data: { organization_id: ORG }, error: null });
      if (table === "remax_site_offices") {
        return {
          upsert(rows: Record<string, unknown>[], o: unknown) {
            upserts.push({ rows, opts: o });
            return {
              select: async () => {
                if (opts.falhaRemax === "lanca") throw new Error("rede caiu");
                if (opts.falhaRemax === "erro")
                  return { data: null, error: { message: "banco fora" } };
                const inseridos = rows.filter((r) => !offices.has(Number(r.office_id)));
                for (const r of inseridos)
                  offices.set(Number(r.office_id), String(r.organization_id));
                return { data: inseridos.map((r) => ({ office_id: r.office_id })), error: null };
              },
            };
          },
        };
      }
      return chain({ data: null, error: null });
    },
    rpc: vi.fn(async (fn: string) => {
      if (fn === "org_invite_accept")
        return {
          data: { invite_id: "inv-1", organization_id: ORG, email: "dono@exemplo.com" },
          error: null,
        };
      return { data: null, error: null };
    }),
    auth: {
      admin: {
        createUser: async () => ({ data: { user: { id: "user-dono" } }, error: null }),
        deleteUser: vi.fn(async () => ({ error: null })),
      },
    },
  };
  return admin;
}

const user = {
  rpc: vi.fn(async (fn: string) =>
    fn === "platform_create_organization"
      ? { data: ORG, error: null }
      : { data: null, error: null },
  ),
};

const criarPelaPlataforma = (admin: ReturnType<typeof fakeDb>, extra: Record<string, unknown>) =>
  createOrganizationFlow(user as never, admin as never, "denis", {
    form: { nome: "Nova RE/MAX", slug: "nova-remax", cnpj: "", corPrimaria: "", corSecundaria: "" },
    redirectTo: "https://conta.somosmaxhub.com.br/login",
    ...extra,
  } as never);

const form = {
  nome: "Nova RE/MAX",
  razaoSocial: "",
  cnpj: "11.222.333/0001-81",
  creci: "",
  cidade: "Sorocaba",
  uf: "SP",
  corPrimaria: "",
  corSecundaria: "",
  donoNome: "Maria Exemplo",
  donoTelefone: "(15) 99999-0000",
};
const claim = "a".repeat(43);

describe("cadastro pela plataforma (Denis) — código RE/MAX opcional", () => {
  it("com código: cria a imobiliária e grava os códigos na imobiliária NOVA", async () => {
    const admin = fakeDb();
    const r = await criarPelaPlataforma(admin, {
      remaxOffices: [63060, 63059],
      fetchFn: fakeSite([63059, 63060]),
    });
    expect(r.organizationId).toBe(ORG);
    expect(admin.upserts[0].rows).toEqual([
      { organization_id: ORG, office_id: 63059 },
      { organization_id: ORG, office_id: 63060 },
    ]);
    expect(admin.upserts[0].opts).toEqual({ onConflict: "office_id", ignoreDuplicates: true });
    const remax = r.steps.find((s) => s.key === "remax");
    expect(remax).toMatchObject({ status: "ok" });
    expect(remax?.message).toMatch(/63059, 63060/);
  });

  it("sem código: cria normalmente, não grava nada e não consulta o site", async () => {
    const admin = fakeDb();
    const fetchFn = fakeSite([]);
    const r = await criarPelaPlataforma(admin, { remaxOffices: null, fetchFn });
    expect(r.organizationId).toBe(ORG);
    expect(admin.upserts).toHaveLength(0);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(r.steps.find((s) => s.key === "remax")).toMatchObject({ status: "pulado" });
    expect(r.steps.some((s) => s.status === "erro")).toBe(false);
  });

  it("falha ao gravar o código NÃO bloqueia o cadastro (nem erro do banco, nem exceção)", async () => {
    for (const falha of ["erro", "lanca"] as const) {
      const admin = fakeDb({ falhaRemax: falha });
      const r = await criarPelaPlataforma(admin, {
        remaxOffices: [63059],
        fetchFn: fakeSite([63059]),
      });
      expect(r.organizationId).toBe(ORG);
      expect(r.steps.some((s) => s.status === "erro")).toBe(false);
      expect(r.steps.find((s) => s.key === "remax")?.message).toMatch(
        /Não foi possível salvar o código RE\/MAX agora.*Dados da imobiliária/,
      );
    }
  });
});

describe("cadastro pelo convite (dono) — código RE/MAX opcional", () => {
  it("com código: cadastro concluído e código gravado na imobiliária criada", async () => {
    const admin = fakeDb();
    const r = await acceptInvite(admin as never, {
      claim,
      form,
      remaxOffices: [63183],
      fetchFn: fakeSite([63183]),
    });
    expect(r.organizationId).toBe(ORG);
    expect(admin.offices.get(63183)).toBe(ORG);
    expect(r.remaxMessage).toBe("Código RE/MAX salvo: 63183.");
  });

  it("sem código: cadastro concluído, nada gravado, sem mensagem", async () => {
    const admin = fakeDb();
    const r = await acceptInvite(admin as never, { claim, form, fetchFn: fakeSite([]) });
    expect(r.organizationId).toBe(ORG);
    expect(admin.upserts).toHaveLength(0);
    expect(r.remaxMessage).toBeNull();
  });

  it("falha ao gravar o código não bloqueia o cadastro", async () => {
    const admin = fakeDb({ falhaRemax: "lanca" });
    const r = await acceptInvite(admin as never, {
      claim,
      form,
      remaxOffices: [63183],
      fetchFn: fakeSite([63183]),
    });
    expect(r.organizationId).toBe(ORG);
    expect(r.remaxMessage).toMatch(/Não foi possível salvar o código RE\/MAX agora/);
    // Nada foi desfeito: a imobiliária e o dono continuam.
    expect(admin.rpc).not.toHaveBeenCalledWith("org_invite_accept_undo", expect.anything());
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });
});

describe("saveCadastroOffices — mesma conferência do #438", () => {
  it("código que o site diz não existir fica de fora; o resto grava", async () => {
    const admin = fakeDb();
    const r = await saveCadastroOffices(admin as never, fakeSite([63059]), ORG, [63059, 99999]);
    expect(r.saved).toEqual([63059]);
    expect(r.notFound).toEqual([99999]);
    expect(r.message).toMatch(/Não encontrado no site RE\/MAX \(não salvo\): 99999/);
  });

  it("site fora do ar não impede gravar", async () => {
    const admin = fakeDb();
    const fora: FetchLike = async () => resp({}, false, 503);
    const r = await saveCadastroOffices(admin as never, fora, ORG, [63059]);
    expect(r.saved).toEqual([63059]);
  });

  it("código de outra imobiliária é pulado sem mexer nela", async () => {
    const admin = fakeDb({ ocupados: [63060] });
    const r = await saveCadastroOffices(
      admin as never,
      fakeSite([63059, 63060]),
      ORG,
      [63059, 63060],
    );
    expect(r.saved).toEqual([63059]);
    expect(r.inUse).toEqual([63060]);
    expect(admin.offices.get(63060)).toBe("outra-org");
    expect(r.message).toMatch(/outra imobiliária \(não salvo\): 63060/);
  });
});

describe("aviso no Início (sem código RE/MAX)", () => {
  it("só admin, só com zero códigos, e some quando fechado nesta sessão", () => {
    expect(deveMostrarAvisoRemax({ isAdmin: true, codes: [], fechado: false })).toBe(true);
    expect(deveMostrarAvisoRemax({ isAdmin: false, codes: [], fechado: false })).toBe(false);
    expect(deveMostrarAvisoRemax({ isAdmin: true, codes: [63059], fechado: false })).toBe(false);
    expect(deveMostrarAvisoRemax({ isAdmin: true, codes: null, fechado: false })).toBe(false);
    expect(deveMostrarAvisoRemax({ isAdmin: true, codes: [], fechado: true })).toBe(false);
    expect(AVISO_REMAX_TEXTO).toMatch(/código do escritório RE\/MAX/);
  });
});
