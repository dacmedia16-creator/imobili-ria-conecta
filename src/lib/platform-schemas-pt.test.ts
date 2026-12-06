import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { inviteEmailSchema, inviteIdSchema } from "./org-invites";
import { firstAdminSchema, organizationFormSchema } from "./platform-organizations";
import {
  grupoCriarSchema,
  grupoDaImobiliariaSchema,
  grupoRenomearSchema,
  liberarUnidadeSchema,
  orgCreateSchema,
  orgInviteAdminSchema,
  orgModuleSchema,
  orgStatusSchema,
  orgTesteSchema,
  orgUpdateSchema,
  retirarUnidadeSchema,
  unidadesDaPessoaSchema,
  userResetPasswordSchema,
  userSetActiveSchema,
  userSetRoleSchema,
  userUpdateSchema,
  xmlOrgSchema,
  xmlSalvarSchema,
  xmlTestarSchema,
} from "./platform-schemas";

// Lote B4 (t_0fc557c8): o zod 4 traz o texto padrão em inglês ("Too small: expected string to have
// >=2 characters", "Invalid input: expected string, received undefined", "Invalid UUID"...). A tela
// Plataforma → Imobiliárias mostra issues[0].message direto; as demais telas recebem o erro da server
// function. Todo campo inválido precisa de frase em português, sem mudar limite nem formato.
const INGLES = /expected|Invalid|Too (small|big)|Required|received|must|characters/i;
const PT = /[a-zà-ú]{3,}.*\.$/i;
const longo = (n: number) => "a".repeat(n);
const ID = "2b000000-0000-4000-8000-0000000000c0";
const ID2 = "2b000000-0000-4000-8000-0000000000c1";
const ausente = undefined;

type Caso = [string, unknown];

function semIngles(schema: z.ZodType, casos: Caso[]) {
  it.each(casos)("%s: nenhuma mensagem em inglês", (_nome, entrada) => {
    const r = schema.safeParse(entrada);
    expect(r.success).toBe(false);
    if (r.success) return;
    for (const issue of r.error.issues) {
      expect(issue.message).not.toMatch(INGLES);
      expect(issue.message).toMatch(PT);
    }
  });
}

// ── Imobiliárias ────────────────────────────────────────────────────────────────────────────────

const form = {
  nome: "Agência C",
  slug: "agencia-c",
  cnpj: "11.222.333/0001-81",
  corPrimaria: "#1A2B3C",
  corSecundaria: "",
};
const admin = { organizationId: ID, nome: "Ana Souza", email: "A@x.test" };
const criar = {
  form,
  logo: { base64: "aGVsbG8=", contentType: "image/png" },
  firstAdmin: { nome: "Ana Souza", email: "a@x.test", role: "admin" },
  redirectTo: "https://adm.example.test/auth",
  remaxOffices: [12345],
};

describe("organizationFormSchema (tela Plataforma → Imobiliárias, issues[0].message)", () => {
  it("entrada válida continua aceita", () => {
    expect(organizationFormSchema.safeParse(form).success).toBe(true);
    expect(organizationFormSchema.safeParse({ nome: "Agência C", slug: "agencia-c" }).success).toBe(
      true,
    );
  });
  semIngles(organizationFormSchema, [
    ["nome vazio", { ...form, nome: "" }],
    ["nome curto", { ...form, nome: "A" }],
    ["nome longo", { ...form, nome: longo(121) }],
    ["nome de tipo errado", { ...form, nome: 5 }],
    ["nome ausente", { ...form, nome: ausente }],
    ["identificador vazio", { ...form, slug: "" }],
    ["identificador com formato errado", { ...form, slug: "Agência C" }],
    ["identificador longo", { ...form, slug: longo(64) }],
    ["identificador de tipo errado", { ...form, slug: 5 }],
    ["identificador ausente", { ...form, slug: ausente }],
    ["CNPJ inválido", { ...form, cnpj: "11222333000182" }],
    ["CNPJ de tipo errado", { ...form, cnpj: 123 }],
    ["cor primária inválida", { ...form, corPrimaria: "azul" }],
    ["cor secundária de tipo errado", { ...form, corSecundaria: 5 }],
    ["formulário de tipo errado", "texto"],
    ["formulário ausente", ausente],
  ]);
});

describe("firstAdminSchema (primeiro administrador)", () => {
  it("entrada válida continua aceita", () => {
    expect(firstAdminSchema.safeParse(admin).success).toBe(true);
  });
  semIngles(firstAdminSchema, [
    ["imobiliária com id em formato errado", { ...admin, organizationId: "x" }],
    ["imobiliária ausente", { ...admin, organizationId: ausente }],
    ["nome vazio", { ...admin, nome: "" }],
    ["nome curto", { ...admin, nome: "A" }],
    ["nome longo", { ...admin, nome: `${longo(60)} ${longo(60)}` }],
    ["nome sem sobrenome", { ...admin, nome: "Ana" }],
    ["nome de tipo errado", { ...admin, nome: 5 }],
    ["nome ausente", { ...admin, nome: ausente }],
    ["e-mail vazio", { ...admin, email: "" }],
    ["e-mail com formato errado", { ...admin, email: "x" }],
    ["e-mail longo", { ...admin, email: `${longo(250)}@x.test` }],
    ["e-mail de tipo errado", { ...admin, email: 5 }],
    ["e-mail ausente", { ...admin, email: ausente }],
  ]);
});

describe("orgCreateSchema (cadastrar imobiliária)", () => {
  it("entrada válida continua aceita", () => {
    expect(orgCreateSchema.safeParse(criar).success).toBe(true);
    expect(
      orgCreateSchema.safeParse({
        form,
        redirectTo: criar.redirectTo,
        logo: null,
        firstAdmin: null,
      }).success,
    ).toBe(true);
  });
  semIngles(orgCreateSchema, [
    ["formulário ausente", { ...criar, form: ausente }],
    ["formulário com nome curto", { ...criar, form: { ...form, nome: "A" } }],
    ["logo vazio", { ...criar, logo: { base64: "", contentType: "image/png" } }],
    ["logo longo", { ...criar, logo: { base64: longo(1_500_001), contentType: "image/png" } }],
    [
      "logo com tipo de arquivo errado",
      { ...criar, logo: { base64: "aGk=", contentType: "image/gif" } },
    ],
    ["logo de tipo errado", { ...criar, logo: "logo.png" }],
    ["logo sem conteúdo", { ...criar, logo: { contentType: "image/png" } }],
    [
      "administrador com papel errado",
      { ...criar, firstAdmin: { ...criar.firstAdmin, role: "corretor" } },
    ],
    ["administrador sem e-mail", { ...criar, firstAdmin: { nome: "Ana Souza", role: "admin" } }],
    ["administrador de tipo errado", { ...criar, firstAdmin: "Ana" }],
    ["link de retorno com formato errado", { ...criar, redirectTo: "nao-e-link" }],
    ["link de retorno longo", { ...criar, redirectTo: `https://x.test/${longo(500)}` }],
    ["link de retorno ausente", { ...criar, redirectTo: ausente }],
    ["escritório RE/MAX não inteiro", { ...criar, remaxOffices: [1.5] }],
    ["escritório RE/MAX negativo", { ...criar, remaxOffices: [-1] }],
    ["escritório RE/MAX grande demais", { ...criar, remaxOffices: [1_000_000_000] }],
    ["escritório RE/MAX de tipo errado", { ...criar, remaxOffices: ["12"] }],
    [
      "escritórios RE/MAX demais",
      { ...criar, remaxOffices: Array.from({ length: 21 }, (_, i) => i + 1) },
    ],
    ["lista de escritórios de tipo errado", { ...criar, remaxOffices: "12" }],
    ["entrada de tipo errado", "texto"],
  ]);
});

describe("orgUpdateSchema / orgStatusSchema / orgModuleSchema / orgTesteSchema", () => {
  it("entradas válidas continuam aceitas", () => {
    expect(orgUpdateSchema.safeParse({ organizationId: ID, form, logo: null }).success).toBe(true);
    expect(orgStatusSchema.safeParse({ organizationId: ID, status: "suspensa" }).success).toBe(
      true,
    );
    expect(
      orgModuleSchema.safeParse({ organizationId: ID, module: "leads", enabled: true }).success,
    ).toBe(true);
    expect(orgTesteSchema.safeParse({ organizationId: ID, teste: false }).success).toBe(true);
  });
  semIngles(orgUpdateSchema, [
    ["id vazio", { organizationId: "", form }],
    ["id com formato errado", { organizationId: "x", form }],
    ["id de tipo errado", { organizationId: 5, form }],
    ["id ausente", { form }],
    ["formulário ausente", { organizationId: ID }],
    ["formulário com nome longo", { organizationId: ID, form: { ...form, nome: longo(121) } }],
  ]);
  semIngles(orgStatusSchema, [
    ["status vazio", { organizationId: ID, status: "" }],
    ["status errado", { organizationId: ID, status: "excluida" }],
    ["status de tipo errado", { organizationId: ID, status: 1 }],
    ["status ausente", { organizationId: ID }],
    ["id ausente", { status: "ativa" }],
  ]);
  semIngles(orgModuleSchema, [
    ["módulo vazio", { organizationId: ID, module: "", enabled: true }],
    ["módulo inexistente", { organizationId: ID, module: "nao_existe", enabled: true }],
    ["ligado de tipo errado", { organizationId: ID, module: "leads", enabled: "sim" }],
    ["ligado ausente", { organizationId: ID, module: "leads" }],
    ["id com formato errado", { organizationId: "x", module: "leads", enabled: true }],
  ]);
  semIngles(orgTesteSchema, [
    ["teste de tipo errado", { organizationId: ID, teste: "sim" }],
    ["teste ausente", { organizationId: ID }],
    ["id vazio", { organizationId: "", teste: true }],
    ["entrada ausente", ausente],
  ]);
});

describe("orgInviteAdminSchema (convidar administrador)", () => {
  const ok = { ...admin, role: "super_admin", redirectTo: "https://adm.example.test/auth" };
  it("entrada válida continua aceita", () => {
    expect(orgInviteAdminSchema.safeParse(ok).success).toBe(true);
  });
  semIngles(orgInviteAdminSchema, [
    ["nome curto", { ...ok, nome: "A" }],
    ["e-mail com formato errado", { ...ok, email: "x" }],
    ["papel errado", { ...ok, role: "gestor" }],
    ["papel ausente", { ...ok, role: ausente }],
    ["link de retorno vazio", { ...ok, redirectTo: "" }],
    ["link de retorno de tipo errado", { ...ok, redirectTo: 5 }],
  ]);
});

describe("link do XML (portais)", () => {
  it("entradas válidas continuam aceitas", () => {
    expect(xmlOrgSchema.safeParse({ organizationId: ID }).success).toBe(true);
    expect(xmlSalvarSchema.safeParse({ organizationId: ID, url: "" }).success).toBe(true);
    expect(xmlTestarSchema.safeParse({ url: "https://x.test/feed.xml" }).success).toBe(true);
  });
  semIngles(xmlOrgSchema, [
    ["id com formato errado", { organizationId: "x" }],
    ["id ausente", {}],
  ]);
  semIngles(xmlSalvarSchema, [
    ["link longo", { organizationId: ID, url: longo(501) }],
    ["link de tipo errado", { organizationId: ID, url: 5 }],
    ["link ausente", { organizationId: ID }],
  ]);
  semIngles(xmlTestarSchema, [
    ["link vazio", { url: "" }],
    ["link só com espaços", { url: "   " }],
    ["link longo", { url: longo(501) }],
    ["link de tipo errado", { url: 5 }],
    ["link ausente", {}],
  ]);
});

describe("convites do painel (inviteEmailSchema / inviteIdSchema)", () => {
  it("entradas válidas continuam aceitas", () => {
    expect(inviteEmailSchema.parse(" Dono@X.test ")).toBe("dono@x.test");
    expect(inviteIdSchema.safeParse({ inviteId: ID }).success).toBe(true);
  });
  semIngles(inviteEmailSchema, [
    ["e-mail vazio", ""],
    ["e-mail com formato errado", "x"],
    ["e-mail longo", `${longo(250)}@x.test`],
    ["e-mail de tipo errado", 5],
    ["e-mail ausente", ausente],
  ]);
  semIngles(inviteIdSchema, [
    ["id com formato errado", { inviteId: "x" }],
    ["id ausente", {}],
  ]);
});

// ── Grupos ──────────────────────────────────────────────────────────────────────────────────────

describe("grupos de imobiliárias", () => {
  it("entradas válidas continuam aceitas", () => {
    expect(grupoCriarSchema.safeParse({ nome: "Grupo Sul" }).success).toBe(true);
    expect(grupoRenomearSchema.safeParse({ groupId: ID, nome: "Grupo Norte" }).success).toBe(true);
    expect(grupoDaImobiliariaSchema.safeParse({ orgId: ID, groupId: null }).success).toBe(true);
  });
  semIngles(grupoCriarSchema, [
    ["nome vazio", { nome: "" }],
    ["nome curto", { nome: "A" }],
    ["nome longo", { nome: longo(121) }],
    ["nome de tipo errado", { nome: 5 }],
    ["nome ausente", {}],
    ["entrada ausente", ausente],
  ]);
  semIngles(grupoRenomearSchema, [
    ["grupo com formato errado", { groupId: "x", nome: "Grupo" }],
    ["grupo ausente", { nome: "Grupo" }],
  ]);
  semIngles(grupoDaImobiliariaSchema, [
    ["imobiliária com formato errado", { orgId: "x", groupId: null }],
    ["grupo de tipo errado", { orgId: ID, groupId: 5 }],
    ["grupo ausente", { orgId: ID }],
  ]);
});

// ── 2ª unidade ──────────────────────────────────────────────────────────────────────────────────

describe("2ª unidade", () => {
  const ok = { userId: ID, orgId: ID2, roles: ["corretor"] };
  it("entradas válidas continuam aceitas", () => {
    expect(unidadesDaPessoaSchema.safeParse({ userId: ID }).success).toBe(true);
    expect(liberarUnidadeSchema.safeParse(ok).success).toBe(true);
    expect(retirarUnidadeSchema.safeParse({ userId: ID, orgId: ID2 }).success).toBe(true);
  });
  semIngles(unidadesDaPessoaSchema, [
    ["pessoa com formato errado", { userId: "x" }],
    ["pessoa ausente", {}],
  ]);
  semIngles(liberarUnidadeSchema, [
    ["papéis vazios", { ...ok, roles: [] }],
    ["papel inexistente", { ...ok, roles: ["dono"] }],
    ["papéis demais", { ...ok, roles: Array.from({ length: 12 }, () => "corretor") }],
    ["papéis de tipo errado", { ...ok, roles: "corretor" }],
    ["papéis ausentes", { userId: ID, orgId: ID2 }],
    ["unidade com formato errado", { ...ok, orgId: "x" }],
  ]);
  semIngles(retirarUnidadeSchema, [
    ["pessoa vazia", { userId: "", orgId: ID2 }],
    ["unidade ausente", { userId: ID }],
  ]);
});

// ── Usuários ────────────────────────────────────────────────────────────────────────────────────

describe("usuários da plataforma", () => {
  const motivo = "Pedido do gestor";
  const editar = { userId: ID, nome: "Ana Souza", email: "a@x.test", telefone: null, motivo };
  it("entradas válidas continuam aceitas", () => {
    expect(
      userResetPasswordSchema.safeParse({ userId: ID, password: "12345678", motivo }).success,
    ).toBe(true);
    expect(userSetActiveSchema.safeParse({ userId: ID, ativo: false, motivo }).success).toBe(true);
    expect(
      userSetRoleSchema.safeParse({ userId: ID, role: "gestor", grant: true, motivo }).success,
    ).toBe(true);
    expect(userUpdateSchema.safeParse(editar).success).toBe(true);
    expect(userUpdateSchema.safeParse({ ...editar, telefone: "15999990000" }).success).toBe(true);
  });
  semIngles(userResetPasswordSchema, [
    ["senha vazia", { userId: ID, password: "", motivo }],
    ["senha curta", { userId: ID, password: "1234567", motivo }],
    ["senha longa", { userId: ID, password: longo(73), motivo }],
    ["senha de tipo errado", { userId: ID, password: 12345678, motivo }],
    ["senha ausente", { userId: ID, motivo }],
  ]);
  semIngles(userSetActiveSchema, [
    ["ativo de tipo errado", { userId: ID, ativo: "sim", motivo }],
    ["ativo ausente", { userId: ID, motivo }],
    ["motivo vazio", { userId: ID, ativo: true, motivo: "" }],
    ["motivo curto", { userId: ID, ativo: true, motivo: "abc" }],
    ["motivo longo", { userId: ID, ativo: true, motivo: longo(301) }],
    ["motivo de tipo errado", { userId: ID, ativo: true, motivo: 5 }],
    ["motivo ausente", { userId: ID, ativo: true }],
  ]);
  semIngles(userSetRoleSchema, [
    ["papel inexistente", { userId: ID, role: "dono", grant: true, motivo }],
    ["papel ausente", { userId: ID, grant: true, motivo }],
    ["conceder de tipo errado", { userId: ID, role: "gestor", grant: "sim", motivo }],
    ["pessoa com formato errado", { userId: "x", role: "gestor", grant: true, motivo }],
  ]);
  semIngles(userUpdateSchema, [
    ["nome vazio", { ...editar, nome: "" }],
    ["nome curto", { ...editar, nome: "A" }],
    ["nome longo", { ...editar, nome: longo(121) }],
    ["nome de tipo errado", { ...editar, nome: 5 }],
    ["nome ausente", { ...editar, nome: ausente }],
    ["e-mail com formato errado", { ...editar, email: "x" }],
    ["e-mail longo", { ...editar, email: `${longo(250)}@x.test` }],
    ["e-mail ausente", { ...editar, email: ausente }],
    ["telefone longo", { ...editar, telefone: "1".repeat(21) }],
    ["telefone de tipo errado", { ...editar, telefone: 15999990000 }],
    ["telefone ausente", { ...editar, telefone: ausente }],
    ["entrada de tipo errado", "texto"],
  ]);
});
