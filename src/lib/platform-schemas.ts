/**
 * Schemas de entrada das server functions da Plataforma (imobiliárias, grupos, unidades e usuários).
 * Módulo puro (sem servidor) para os testes conseguirem conferir as regras e as mensagens.
 * As server functions em `platform-*.functions.ts` só chamam `.parse` destes schemas.
 *
 * Lote B4 (t_0fc557c8): toda regra tem mensagem em português. O erro da server function chega à tela
 * pelo toast/aviso (errorMessage); limites e formatos são os mesmos de antes, só o texto mudou.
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
import { emailPt, objetoPt, textoPt, uuidPt } from "@/lib/zod-pt";

const ROLES = ALL_MANAGED_ROLES as [ManagedRole, ...ManagedRole[]];
const uuid = uuidPt();
const booleano = (msg: string) => z.boolean({ error: msg });
const opcao = <const T extends readonly [string, ...string[]]>(valores: T, msg: string) =>
  z.enum(valores, { error: msg });

// ── Imobiliárias (platform-organizations.functions.ts) ──────────────────────────────────────────

const LOGO_INVALIDO = "Logo inválido: envie PNG, JPG ou WEBP de até 1 MB.";
const logoSchema = objetoPt(
  {
    base64: textoPt(LOGO_INVALIDO).min(1, LOGO_INVALIDO).max(1_500_000, LOGO_INVALIDO),
    contentType: opcao(LOGO_TYPES, LOGO_INVALIDO),
  },
  LOGO_INVALIDO,
)
  .nullable()
  .optional();

const LINK_RETORNO = "Endereço de retorno inválido. Atualize a página e tente de novo.";
const redirectSchema = textoPt(LINK_RETORNO).url(LINK_RETORNO).max(500, LINK_RETORNO);

// Código do escritório RE/MAX no cadastro (t_7faf9125): mesmos limites da RPC remax_site_offices_set.
const ESCRITORIO_INVALIDO = "Código do escritório RE/MAX inválido (use só números).";
const remaxOfficesSchema = z
  .array(
    z
      .number({ error: ESCRITORIO_INVALIDO })
      .int(ESCRITORIO_INVALIDO)
      .positive(ESCRITORIO_INVALIDO)
      .max(999_999_999, ESCRITORIO_INVALIDO),
    { error: ESCRITORIO_INVALIDO },
  )
  .max(MAX_OFFICES, `No máximo ${MAX_OFFICES} escritórios.`)
  .nullable()
  .optional();

const PAPEL_ADMIN = "Escolha o papel do administrador.";
const adminRole = opcao(["super_admin", "admin"], PAPEL_ADMIN);

const DADOS_ADMIN = "Para convidar o administrador, informe nome completo e e-mail.";
export const orgCreateSchema = objetoPt({
  form: organizationFormSchema,
  logo: logoSchema,
  firstAdmin: objetoPt(
    {
      nome: firstAdminSchema.shape.nome,
      email: firstAdminSchema.shape.email,
      role: adminRole,
    },
    DADOS_ADMIN,
  )
    .nullable()
    .optional(),
  redirectTo: redirectSchema,
  remaxOffices: remaxOfficesSchema,
});

export const orgUpdateSchema = objetoPt({
  organizationId: uuid,
  form: organizationFormSchema,
  logo: logoSchema,
});

export const orgStatusSchema = objetoPt({
  organizationId: uuid,
  status: opcao(["ativa", "suspensa"], "Status inválido: use ativa ou suspensa."),
});

const LIGADO = "Informe se o módulo fica ligado ou desligado.";
export const orgModuleSchema = objetoPt({
  organizationId: uuid,
  module: opcao(ORGANIZATION_MODULES, "Módulo desconhecido. Atualize a página e tente de novo."),
  enabled: booleano(LIGADO),
});

export const orgInviteAdminSchema = firstAdminSchema.extend({
  role: adminRole,
  redirectTo: redirectSchema,
});

// "Link do XML (portais)" (card t_76243950): só o administrador da plataforma lê, altera e testa.
const LINK_XML = "Link do XML: até 500 caracteres.";
export const xmlOrgSchema = objetoPt({ organizationId: uuid });
export const xmlSalvarSchema = objetoPt({
  organizationId: uuid,
  url: textoPt(LINK_XML).trim().max(500, LINK_XML),
});
const LINK_XML_TESTE = "Informe o link do XML (até 500 caracteres).";
export const xmlTestarSchema = objetoPt({
  url: textoPt(LINK_XML_TESTE).trim().min(1, LINK_XML_TESTE).max(500, LINK_XML_TESTE),
});

export const orgTesteSchema = objetoPt({
  organizationId: uuid,
  teste: booleano("Informe se a imobiliária é de teste."),
});

// ── Grupos de imobiliárias (platform-groups.functions.ts) ───────────────────────────────────────

const NOME_GRUPO = "Informe o nome do grupo (2 a 120 caracteres).";
const nomeGrupo = textoPt(NOME_GRUPO)
  .trim()
  .min(2, "Nome muito curto.")
  .max(120, "Nome muito longo.");

export const grupoCriarSchema = objetoPt({ nome: nomeGrupo });
export const grupoRenomearSchema = objetoPt({ groupId: uuid, nome: nomeGrupo });
export const grupoDaImobiliariaSchema = objetoPt({ orgId: uuid, groupId: uuid.nullable() });

// ── 2ª unidade (platform-units.functions.ts) ────────────────────────────────────────────────────

const PAPEL = "Papel desconhecido. Atualize a página e tente de novo.";
const PAPEIS = "Escolha ao menos um papel.";
export const unidadesDaPessoaSchema = objetoPt({ userId: uuid });
export const liberarUnidadeSchema = objetoPt({
  userId: uuid,
  orgId: uuid,
  roles: z
    .array(opcao(ROLES, PAPEL), { error: PAPEIS })
    .min(1, PAPEIS)
    .max(ROLES.length, "Papéis demais. Atualize a página e tente de novo."),
});
export const retirarUnidadeSchema = objetoPt({ userId: uuid, orgId: uuid });

// ── Usuários da plataforma (platform-users.functions.ts) ────────────────────────────────────────

const MOTIVO = "Informe o motivo (mínimo 5 caracteres).";
const motivo = textoPt(MOTIVO).trim().min(5, MOTIVO).max(300, "Motivo: até 300 caracteres.");

const SENHA = "A senha precisa ter de 8 a 72 caracteres.";
export const userResetPasswordSchema = objetoPt({
  userId: uuid,
  password: textoPt(SENHA).min(8, SENHA).max(72, SENHA),
  motivo,
});
export const userSetActiveSchema = objetoPt({
  userId: uuid,
  ativo: booleano("Informe se o usuário fica ativo."),
  motivo,
});
export const userSetRoleSchema = objetoPt({
  userId: uuid,
  role: opcao(ROLES, PAPEL),
  grant: booleano("Informe se o papel será dado ou retirado."),
  motivo,
});

const NOME_USUARIO = "Informe o nome (2 a 120 caracteres).";
const TELEFONE = "Telefone: até 20 caracteres.";
export const userUpdateSchema = objetoPt({
  userId: uuid,
  nome: textoPt(NOME_USUARIO).trim().min(2, NOME_USUARIO).max(120, NOME_USUARIO),
  email: emailPt(),
  telefone: textoPt(TELEFONE).trim().max(20, TELEFONE).nullable(),
  motivo,
});
