import { assertNotImpersonating } from "@/lib/impersonation-guard";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { CallerRpcClient, OrgAdminClient } from "@/lib/org-scope";
import {
  ALL_MANAGED_ROLES,
  CONTRACT_ROLES,
  decideContratoNaCriacao,
  isAdminLevel,
  type ManagedRole,
} from "@/lib/user-management-policy";
import { LOGIN_SO_GOOGLE, SENHA_DESATIVADA } from "@/lib/login-so-google";
import { creciReal } from "@/lib/exclusive-captures-ocr";

/**
 * Gestão de usuários da agência (multiempresa, marco 1e). Toda decisão papel × ação × agência vem
 * da regra única `user-management-policy.ts`, aplicada em `user-management.server.ts` ANTES de usar
 * o service_role. Admin e gestor só alcançam usuários da própria agência; gestor não cria/promove
 * administrador; ninguém altera o próprio papel nem move usuário entre agências.
 */

/**
 * Cliente service_role + agência ativa + papéis de quem chama (falha fechada).
 *
 * Super-admin da plataforma no contexto de uma imobiliária (Parte 2/3): LEITURAS usam a agência
 * do contexto com os papéis virtuais de administrador; ESCRITAS com service_role são bloqueadas
 * (elas não passariam pela auditoria do contexto e usariam a agência de origem do ator).
 */
async function callerContext(
  callerId: string,
  user: CallerRpcClient,
  mode: "read" | "write" = "write",
  motivo?: string | null,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const scope = await import("@/lib/org-scope");
  const policy = await import("@/lib/user-management.server");
  const admin = supabaseAdmin as unknown as OrgAdminClient;
  const { orgId, inPlatformContext } = await scope.resolveCallerScope(user, admin, callerId);
  // Gestão de usuários na visão da plataforma (aprovado por Denis, 02/10/2026): o super-admin
  // pode editar, redefinir senha, ativar/desativar e mudar papéis na imobiliária do contexto
  // (validada no banco), sempre com motivo obrigatório e registro em activity_logs.
  if (mode === "write" && inPlatformContext) assertPlatformReason(motivo);
  const actor = inPlatformContext
    ? {
        userId: callerId,
        orgId,
        roles: ["super_admin", "admin"] as ManagedRole[],
        // Só a plataforma concede/retira "Administrador principal" (t_44d957b1).
        isPlatformAdmin: true,
      }
    : await policy.loadActor(admin, orgId, callerId);
  return { supabaseAdmin, admin, orgId, actor, scope, policy, inPlatformContext };
}

export const PLATFORM_REASON_REQUIRED =
  "Na visão da plataforma, informe o motivo da alteração (mínimo 5 caracteres).";

function assertPlatformReason(motivo?: string | null) {
  if (!motivo || motivo.trim().length < 5) throw new Error(PLATFORM_REASON_REQUIRED);
}

/** Registro de auditoria; no contexto da plataforma marca a origem e guarda o motivo. */
async function logUserAction(
  admin: OrgAdminClient,
  orgId: string,
  callerId: string,
  acao: string,
  payload: Record<string, unknown>,
  inPlatformContext: boolean,
  motivo?: string | null,
) {
  if (inPlatformContext) {
    // O perfil do super-admin é de outra imobiliária: sem autor_id, o ator vai no payload
    // (t_2cd53d1e — antes o gatilho recusava e a falha passava em silêncio).
    const { insertPlatformAudit } = await import("@/lib/platform-audit.server");
    await insertPlatformAudit(admin, {
      orgId,
      actorId: callerId,
      acao: `${acao}_platform_context`,
      payload: { ...payload, motivo: motivo?.trim(), via: "plataforma" },
    });
    return;
  }
  await admin.from("activity_logs").insert({
    organization_id: orgId,
    autor_id: callerId,
    sale_id: null,
    acao,
    payload,
  });
}

const ROLES = ALL_MANAGED_ROLES as [ManagedRole, ...ManagedRole[]];

const fullName = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .refine(
    (v) => v.trim().split(/\s+/).filter(Boolean).length >= 2,
    "Digite o nome completo (nome e sobrenome).",
  );

const contratoSchema = {
  dataContrato: z.string().nullable().optional(),
  prazoMeses: z.number().int().nullable().optional(),
};

const schema = z.object({
  nome: fullName,
  email: z.string().trim().email().max(255),
  telefone: z.string().trim().min(10, "Telefone inválido.").max(20),
  role: z.enum(ROLES),
  ...contratoSchema,
});

const motivo = z.string().trim().max(300).nullable().optional();

const resetPasswordSchema = z.object({
  userId: z.string().uuid(),
  password: z.string().min(8).max(72),
  motivo,
});

const updateUserSchema = z.object({
  userId: z.string().uuid(),
  cpf: z.string().trim().max(30).nullable(),
  creci: z.string().trim().max(50).nullable(),
  remax_id: z
    .string()
    .trim()
    // O padrão 63 é cobrado pelo banco só quando o ID MUDA (IDs antigos fora do padrão não travam
    // a edição de outros dados da pessoa; ela é cobrada no aviso do cadastro).
    .regex(/^[0-9]{9}$/, "O ID RE/MAX tem 9 números e começa com 63 (ex.: 630601272).")
    .nullable()
    .optional(),
  nome: fullName,
  email: z.string().trim().email().max(255),
  telefone: z.string().trim().min(10, "Telefone inválido.").max(20),
  /** "Participa do 60 Dias MAX" (t_2ea96382). Ausente = não mexe. */
  participa_sessenta: z.boolean().optional(),
  ...contratoSchema,
  motivo,
});

const setActiveSchema = z.object({ userId: z.string().uuid(), ativo: z.boolean(), motivo });
const setRoleSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(ROLES),
  grant: z.boolean(),
  motivo,
});

/** Cadastro de usuário: nasce na agência de quem cadastra. A lógica (regra + Auth + papéis +
 * equipe do gestor) fica em `createAgencyUser`, a mesma usada pelo E2E da homologação. */
export const createUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => schema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const policy = await import("@/lib/user-management.server");
    const scope = await import("@/lib/org-scope");
    const admin = supabaseAdmin as unknown as OrgAdminClient;
    // Exceção aprovada por Denis (02/10/2026): na visão da plataforma, o super-admin pode
    // CADASTRAR usuário na imobiliária do contexto (validada no banco). Demais escritas seguem
    // bloqueadas. O cadastro fica registrado em activity_logs com o autor real.
    const ctxOrg = await scope.currentContextOrg(context.supabase);
    if (!ctxOrg)
      return policy.createAgencyUser(admin, context.userId, data, undefined, context.supabase);
    const created = await policy.createAgencyUser(admin, context.userId, data, {
      userId: context.userId,
      orgId: ctxOrg,
      roles: ["super_admin", "admin"] as ManagedRole[],
      // Só a plataforma cadastra alguém já como "Administrador principal" (t_44d957b1).
      isPlatformAdmin: true,
    });
    const { insertPlatformAudit } = await import("@/lib/platform-audit.server");
    await insertPlatformAudit(admin, {
      orgId: ctxOrg,
      actorId: context.userId,
      acao: "user_created_platform_context",
      payload: { target_user: created.id, role: data.role, via: "plataforma" },
    });
    return created;
  });

/** Redefine a senha de outro usuário da própria agência. Admin/super admin: qualquer conta da
 * agência; gestor/team leader: somente corretores da própria equipe. */
export const resetUserPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => resetPasswordSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    // Login só com Google (t_93e80346): redefinir senha foi desativado também no servidor.
    if (LOGIN_SO_GOOGLE) throw new Error(SENHA_DESATIVADA);
    const { userId: callerId } = context;
    if (data.userId === callerId) {
      throw new Error('Use a tela "Meu acesso" para trocar a sua própria senha.');
    }
    const { supabaseAdmin, admin, orgId, actor, policy, inPlatformContext } = await callerContext(
      callerId,
      context.supabase,
      "write",
      data.motivo,
    );
    await policy.assertUserActionAllowed(admin, actor, "reset_password", data.userId);

    // updateUserById substitui user_metadata inteiro — busca o atual pra não perder o que já tem lá.
    const { data: existing, error: getErr } = await supabaseAdmin.auth.admin.getUserById(
      data.userId,
    );
    if (getErr || !existing?.user) throw new Error(getErr?.message ?? "Usuário não encontrado.");

    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
      password: data.password,
      user_metadata: { ...existing.user.user_metadata },
    });
    if (updErr) throw new Error(updErr.message);

    // Auditoria sem armazenar ou expor a senha temporária.
    await logUserAction(
      admin,
      orgId,
      callerId,
      "user_password_reset",
      { target_user: data.userId },
      inPlatformContext,
      data.motivo,
    );

    return { ok: true };
  });

/** Corrige nome/e-mail/telefone de outro usuário da própria agência. Admin/super admin: qualquer
 * um da agência; gestor/team leader: só quem está na própria equipe (is_lead_of). E-mail muda
 * tanto o profile quanto o login em auth.users. */
export const updateUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => updateUserSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { userId: callerId } = context;
    if (data.userId === callerId) {
      throw new Error('Use a tela "Meu acesso" para editar seus próprios dados.');
    }
    const { supabaseAdmin, admin, orgId, actor, policy, inPlatformContext } = await callerContext(
      callerId,
      context.supabase,
      "write",
      data.motivo,
    );
    await policy.assertUserActionAllowed(admin, actor, "edit_user", data.userId);
    // Contrato: decide TUDO antes de qualquer escrita; grava por último (t_fc156fd5 devolução 1).
    // Ausente = intocado na tela: não reenvia nem sobrescreve o que outra pessoa salvou.
    const contratoPedido = data.dataContrato !== undefined || data.prazoMeses !== undefined;
    if (contratoPedido) {
      if (!isAdminLevel(actor.roles)) throw new Error("Só administradores editam o contrato.");
      const decisao = decideContratoNaCriacao(actor.roles, "corretor", data);
      if (!decisao.allowed) throw new Error(decisao.reason);
    }

    const { data: existing, error: getErr } = await supabaseAdmin.auth.admin.getUserById(
      data.userId,
    );
    if (getErr || !existing?.user) throw new Error(getErr?.message ?? "Usuário não encontrado.");

    const emailChanged =
      (existing.user.email ?? "").trim().toLowerCase() !== data.email.trim().toLowerCase();
    if (emailChanged) {
      // O e-mail é o login: trocar sem confirmação equivale a tomar a conta. Gestor/TL só de
      // corretor da própria equipe (mesma regra da senha); contas protegidas, ninguém.
      await policy.assertUserActionAllowed(admin, actor, "change_email", data.userId);
      const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(data.userId, {
        email: data.email,
        email_confirm: true,
      });
      if (updErr) {
        const msg = updErr.message ?? "Falha ao atualizar e-mail";
        if (/already|registered|exists/i.test(msg))
          throw new Error("Já existe um usuário com esse e-mail.");
        throw new Error(msg);
      }
    }

    const { error: profErr } = await admin
      .from("profiles")
      .update({
        nome: data.nome,
        email: data.email,
        telefone: data.telefone,
        cpf: data.cpf || null,
        // Só zeros (ex.: 0000000000) não é CRECI: grava null (t_77132312), também no servidor.
        creci: creciReal(data.creci),
        ...(data.remax_id !== undefined ? { remax_id: data.remax_id || null } : {}),
      })
      .eq("organization_id", orgId)
      .eq("id", data.userId);
    if (profErr) {
      if (/profiles_remax_id_(org_)?uniq|duplicate/i.test(profErr.message))
        throw new Error("Esse ID RE/MAX já está no cadastro de outra pessoa.");
      if (/ID RE\/MAX invalido/i.test(profErr.message))
        throw new Error("O ID RE/MAX tem 9 números e começa com 63 (ex.: 630601272).");
      throw new Error(profErr.message);
    }

    // "Participa do 60 Dias MAX": mesma permissão de editar dados (dono/admin: qualquer um da
    // imobiliária; gestor/team leader: só a própria equipe). Só grava se mudou; o gatilho da sync anota.
    let participaMudou = false;
    if (data.participa_sessenta !== undefined) {
      const { data: om, error: omErr } = await admin
        .from("organization_members")
        .update({ participa_sessenta: data.participa_sessenta })
        .eq("organization_id", orgId)
        .eq("user_id", data.userId)
        .neq("participa_sessenta", data.participa_sessenta)
        .select("user_id");
      if (omErr) throw new Error(omErr.message);
      participaMudou = (om ?? []).length > 0;
      if (participaMudou && !inPlatformContext) {
        await logUserAction(
          admin,
          orgId,
          callerId,
          data.participa_sessenta ? "sessenta_participa_on" : "sessenta_participa_off",
          { target_user: data.userId },
          false,
          null,
        );
      }
    }

    if (inPlatformContext) {
      await logUserAction(
        admin,
        orgId,
        callerId,
        "user_updated",
        {
          target_user: data.userId,
          email_changed: existing.user.email !== data.email,
          ...(participaMudou ? { participa_sessenta: data.participa_sessenta } : {}),
        },
        true,
        data.motivo,
      );
    }
    if (!contratoPedido) return { ok: true, contratoNaoSalvo: false };
    // JWT de quem edita: a RPC da F1 confere papel, alvo e imobiliária da sessão e audita.
    // Os outros dados já foram salvos; falha aqui vira sucesso parcial explícito na tela.
    const { error: contratoErro } = await (
      context.supabase as {
        rpc: (name: string, params: object) => PromiseLike<{ error: { message: string } | null }>;
      }
    ).rpc("contrato_corretor_salvar", {
      _user: data.userId,
      _data: data.dataContrato ?? null,
      _prazo: data.prazoMeses ?? null,
    });
    return { ok: true, contratoNaoSalvo: Boolean(contratoErro) };
  });

/** Ativa/desativa usuário da própria agência. Admin: qualquer um da agência (exceto a si mesmo);
 * gestor/team leader: só corretores da própria equipe. */
export const setUserActive = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => setActiveSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { userId: callerId } = context;
    const { admin, orgId, actor, policy, inPlatformContext } = await callerContext(
      callerId,
      context.supabase,
      "write",
      data.motivo,
    );
    await policy.assertUserActionAllowed(admin, actor, "set_active", data.userId);
    const { error } = await admin
      .from("profiles")
      .update({ ativo: data.ativo })
      .eq("organization_id", orgId)
      .eq("id", data.userId);
    if (error) throw new Error(error.message);
    await logUserAction(
      admin,
      orgId,
      callerId,
      data.ativo ? "user_activated" : "user_deactivated",
      { target_user: data.userId },
      inPlatformContext,
      data.motivo,
    );
    return { ok: true };
  });

/** Concede/retira papel de usuário da própria agência. Só admin/super admin; admin não mexe em
 * papel de administrador; ninguém altera o próprio papel. Lógica em `setAgencyUserRole`. */
export const setUserRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => setRoleSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, orgId, actor, policy, inPlatformContext } = await callerContext(
      context.userId,
      context.supabase,
      "write",
      data.motivo,
    );
    if (!inPlatformContext)
      return policy.setAgencyUserRole(admin, context.userId, data, undefined, context.supabase);
    const res = await policy.setAgencyUserRole(admin, context.userId, data, actor);
    await logUserAction(
      admin,
      orgId,
      context.userId,
      data.grant ? "user_role_granted" : "user_role_revoked",
      { target_user: data.userId, role: data.role },
      true,
      data.motivo,
    );
    return res;
  });

export type ContratoUsuarioLinha = {
  user_id: string;
  data_contrato: string | null;
  prazo_meses: number | null;
  pendente: boolean;
};

/** Leitura só da diretoria; gestor/TL não chama nem recebe o resultado. */
export const listUserContracts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ContratoUsuarioLinha[]> => {
    const { actor } = await callerContext(context.userId, context.supabase, "read");
    if (!isAdminLevel(actor.roles)) throw new Error("Sem permissão para ler contratos.");
    const { data, error } = await (
      context.supabase as {
        rpc: (
          name: string,
        ) => PromiseLike<{ data: { corretores: ContratoUsuarioLinha[] } | null; error: unknown }>;
      }
    ).rpc("contratos_corretores_listar");
    if (error || !data || !Array.isArray(data.corretores))
      throw new Error("Não foi possível carregar os contratos. Tente de novo.");
    return data.corretores.map(({ user_id, data_contrato, prazo_meses, pendente }) => ({
      user_id,
      data_contrato,
      prazo_meses,
      pendente,
    }));
  });

/** Papéis dos usuários da própria agência, para a tela decidir o que mostrar a gestor/team leader
 * (a policy user_roles_self_select só deixa admin ler papéis de terceiros). Somente leitura,
 * filtrada pela agência ativa; o servidor repete a regra em cada escrita. */
export const listAgencyRoles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { admin, orgId, actor } = await callerContext(context.userId, context.supabase, "read");
    if (
      !actor.roles.some((r) =>
        (["admin", "super_admin", "gestor", "team_leader"] as ManagedRole[]).includes(r),
      )
    ) {
      throw new Error("Você não tem permissão para ver essa informação.");
    }
    const { data, error } = await admin
      .from("user_roles")
      .select("user_id, role")
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);
    return (data ?? []) as { user_id: string; role: ManagedRole }[];
  });

/** Último login (auth.users.last_sign_in_at) dos usuários da própria agência — lido pelo
 * servidor (service role) via RPC por agência; não existe em public.profiles nem é exposto por RLS. */
export const listLastSignIns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { userId } = context;
    const { admin, orgId, actor, scope } = await callerContext(userId, context.supabase, "read");
    if (
      !actor.roles.some((r) =>
        (["admin", "super_admin", "gestor", "team_leader"] as ManagedRole[]).includes(r),
      )
    ) {
      throw new Error("Você não tem permissão para ver essa informação.");
    }

    // auth.users é global: a RPC do banco devolve só os usuários da agência de quem pergunta.
    return scope.listOrgLastSignIns(admin, orgId);
  });
