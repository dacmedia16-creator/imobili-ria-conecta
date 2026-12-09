import { assertNotImpersonating } from "@/lib/impersonation-guard";
import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  orgCreateSchema,
  orgInviteAdminSchema,
  orgModuleSchema,
  orgStatusSchema,
  orgTesteSchema,
  orgUpdateSchema,
  xmlOrgSchema,
  xmlSalvarSchema,
  xmlTestarSchema,
} from "@/lib/platform-schemas";

/**
 * Cadastro de imobiliárias (Fase 2b) — funções de servidor. Toda a lógica e as verificações ficam em
 * `platform-organizations.server.ts`; aqui só validação de entrada e montagem dos clientes.
 * As RPCs platform_* rodam com o JWT de quem pede (o banco decide); service_role só após a checagem.
 */
async function clients(context: { supabase: unknown; userId: string }) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const server = await import("@/lib/platform-organizations.server");
  return {
    user: context.supabase as SupabaseClient,
    admin: supabaseAdmin as unknown as SupabaseClient,
    callerId: context.userId,
    server,
  };
}

export const getOrganizationXmlFeed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => xmlOrgSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId } = await clients(context);
    const xml = await import("@/lib/xml-feed.server");
    return xml.lerLinkXml(admin, callerId, data.organizationId);
  });

export const saveOrganizationXmlFeed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => xmlSalvarSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId } = await clients(context);
    const xml = await import("@/lib/xml-feed.server");
    return xml.salvarLinkXml(user, admin, callerId, data.organizationId, data.url);
  });

export const testOrganizationXmlFeed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => xmlTestarSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId } = await clients(context);
    const xml = await import("@/lib/xml-feed.server");
    return xml.testarLinkXml(admin, callerId, data.url);
  });

/** Só diz se quem pede é super-admin da plataforma (para mostrar o menu). Nunca lança. */
export const getPlatformAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { user } = await clients(context);
    const { data, error } = await user.rpc("is_platform_super_admin");
    return { isPlatformAdmin: !error && data === true };
  });

export const listPlatformOrganizations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId, server } = await clients(context);
    return server.listOrganizations(admin, callerId);
  });

/** Lista + totais do Painel da Plataforma; os totais deixam de fora as imobiliárias de teste (t_222ac343). */
export const getPlatformOrganizationsPanel = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId, server } = await clients(context);
    return server.painelOrganizacoes(admin, callerId);
  });

export const setPlatformOrganizationTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgTesteSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId, server } = await clients(context);
    await server.setOrganizationTest(user, admin, callerId, data.organizationId, data.teste);
    return { ok: true };
  });

export const createPlatformOrganization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgCreateSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId, server } = await clients(context);
    return server.createOrganizationFlow(user, admin, callerId, {
      form: data.form,
      logo: data.logo ?? null,
      firstAdmin: data.firstAdmin ?? null,
      redirectTo: data.redirectTo,
      remaxOffices: data.remaxOffices ?? null,
    });
  });

export const updatePlatformOrganization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgUpdateSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId, server } = await clients(context);
    return server.updateOrganizationFlow(user, admin, callerId, {
      organizationId: data.organizationId,
      form: data.form,
      logo: data.logo ?? null,
    });
  });

export const setPlatformOrganizationStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgStatusSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId, server } = await clients(context);
    await server.setOrganizationStatus(user, admin, callerId, data.organizationId, data.status);
    return { ok: true };
  });

export const setPlatformOrganizationModule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgModuleSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { user, admin, callerId, server } = await clients(context);
    await server.setOrganizationModule(
      user,
      admin,
      callerId,
      data.organizationId,
      data.module,
      data.enabled,
    );
    return { ok: true };
  });

export const invitePlatformOrganizationAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => orgInviteAdminSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertNotImpersonating(context);
    const { admin, callerId, server } = await clients(context);
    return server.inviteOrganizationAdmin(admin, callerId, data);
  });
