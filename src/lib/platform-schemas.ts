/**
 * Schemas de entrada das server functions da Plataforma (imobiliárias, grupos, unidades e usuários).
 * Módulo puro (sem servidor) para os testes conseguirem conferir as regras e as mensagens.
 * As server functions em `platform-*.functions.ts` só chamam `.parse` destes schemas.
 */
import { z } from "zod";
import {
  firstAdminSchema,
  LOGO_TYPES,
  ORGANIZATION_MODULES,
  organizationFormSchema,
} from "@/lib/platform-organizations";
import { MAX_OFFICES } from "@/lib/remax-offices";
import { ALL_MANAGED_ROLES, type ManagedRole } from "@/lib/user-management-policy";

const ROLES = ALL_MANAGED_ROLES as [ManagedRole, ...ManagedRole[]];
const uuid = z.string().uuid();

// ── Imobiliárias (platform-organizations.functions.ts) ──────────────────────────────────────────

const logoSchema = z
  .object({
    base64: z.string().min(1).max(1_500_000),
    contentType: z.enum(LOGO_TYPES),
  })
  .nullable()
  .optional();

const redirectSchema = z.string().url().max(500);

// Código do escritório RE/MAX no cadastro (t_7faf9125): mesmos limites da RPC remax_site_offices_set.
const remaxOfficesSchema = z
  .array(z.number().int().positive().max(999_999_999))
  .max(MAX_OFFICES)
  .nullable()
  .optional();

const adminRole = z.enum(["super_admin", "admin"]);

export const orgCreateSchema = z.object({
  form: organizationFormSchema,
  logo: logoSchema,
  firstAdmin: z
    .object({
      nome: firstAdminSchema.shape.nome,
      email: firstAdminSchema.shape.email,
      role: adminRole,
    })
    .nullable()
    .optional(),
  redirectTo: redirectSchema,
  remaxOffices: remaxOfficesSchema,
});

export const orgUpdateSchema = z.object({
  organizationId: uuid,
  form: organizationFormSchema,
  logo: logoSchema,
});

export const orgStatusSchema = z.object({
  organizationId: uuid,
  status: z.enum(["ativa", "suspensa"]),
});

export const orgModuleSchema = z.object({
  organizationId: uuid,
  module: z.enum(ORGANIZATION_MODULES),
  enabled: z.boolean(),
});

export const orgInviteAdminSchema = firstAdminSchema.extend({
  role: adminRole,
  redirectTo: redirectSchema,
});

// "Link do XML (portais)" (card t_76243950): só o administrador da plataforma lê, altera e testa.
export const xmlOrgSchema = z.object({ organizationId: uuid });
export const xmlSalvarSchema = z.object({
  organizationId: uuid,
  url: z.string().trim().max(500),
});
export const xmlTestarSchema = z.object({ url: z.string().trim().min(1).max(500) });

export const orgTesteSchema = z.object({ organizationId: uuid, teste: z.boolean() });

// ── Grupos de imobiliárias (platform-groups.functions.ts) ───────────────────────────────────────

const nomeGrupo = z.string().trim().min(2, "Nome muito curto.").max(120, "Nome muito longo.");

export const grupoCriarSchema = z.object({ nome: nomeGrupo });
export const grupoRenomearSchema = z.object({ groupId: uuid, nome: nomeGrupo });
export const grupoDaImobiliariaSchema = z.object({ orgId: uuid, groupId: uuid.nullable() });

// ── 2ª unidade (platform-units.functions.ts) ────────────────────────────────────────────────────

export const unidadesDaPessoaSchema = z.object({ userId: uuid });
export const liberarUnidadeSchema = z.object({
  userId: uuid,
  orgId: uuid,
  roles: z.array(z.enum(ROLES)).min(1, "Escolha ao menos um papel.").max(ROLES.length),
});
export const retirarUnidadeSchema = z.object({ userId: uuid, orgId: uuid });

// ── Usuários da plataforma (platform-users.functions.ts) ────────────────────────────────────────

const motivo = z.string().trim().min(5, "Informe o motivo (mínimo 5 caracteres).").max(300);

export const userResetPasswordSchema = z.object({
  userId: uuid,
  password: z.string().min(8).max(72),
  motivo,
});
export const userSetActiveSchema = z.object({ userId: uuid, ativo: z.boolean(), motivo });
export const userSetRoleSchema = z.object({
  userId: uuid,
  role: z.enum(ROLES),
  grant: z.boolean(),
  motivo,
});
export const userUpdateSchema = z.object({
  userId: uuid,
  nome: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().max(255),
  telefone: z.string().trim().max(20).nullable(),
  motivo,
});
