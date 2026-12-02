// Regras multiempresa da ponte Conta MAX sem dependências do Deno (testável localmente).
// A ponte só emite sessão para usuário com vínculo ativo em agência ativa. Se o ticket trouxer
// `organization_id`, ele precisa coincidir com a agência do usuário (nunca troca de agência).

// deno-lint-ignore no-explicit-any
type AdminClient = any;

// Exceção: administrador da plataforma (platform_admins) sem vínculo de agência recebe sessão
// sem agência — ele cai no Painel da Plataforma e só acessa agências via platform_enter_org.
export type OrgGate =
  | { ok: true; organizationId: string | null }
  | { ok: false; error: string };

async function isPlatformAdmin(admin: AdminClient, admUserId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", admUserId)
    .maybeSingle();
  return !error && Boolean(data?.user_id);
}

// O ticket só vale se a Conta MAX afirmar que o e-mail foi verificado no WorkOS.
// ATENÇÃO na publicação: só publique esta exigência DEPOIS que a Conta MAX já estiver
// emitindo tickets com `email_verified: true`; antes disso, todo login seria recusado.
export function ticketEmailVerified(payload: { email_verified?: unknown }): boolean {
  return payload?.email_verified === true;
}

// Vínculo Conta MAX (workos_user_id) ↔ usuário do ADM.
// Regra de segurança: o e-mail do ticket só serve para criar o PRIMEIRO vínculo de um usuário do ADM.
// - vínculo ativo do mesmo sub → entra;
// - usuário do ADM já ligado (ativo OU revogado) a outro sub → 403 identity_conflict, sem sobrescrever;
// - vínculo revogado do mesmo sub → 403 identity_revoked (reativação só por admin, fora da ponte);
// - sub já ligado a outro usuário do ADM → 403 identity_conflict;
// - nenhum vínculo para o sub nem para o usuário → insert (primeiro vínculo legítimo).
export type LinkResult =
  | { ok: true; admUserId: string; created: boolean }
  | { ok: false; status: number; error: string };

// Busca direta por e-mail em auth.users (função SQL só para service_role), sem o teto de
// 1.000 usuários da antiga listUsers paginada. Retorna null em erro (vira identity_lookup_failed).
export async function findAuthUsersByEmail(
  admin: AdminClient,
  email: string,
): Promise<Array<{ id: string }> | null> {
  const { data, error } = await admin.rpc("conta_max_auth_user_ids_by_email", { _email: email });
  if (error || !Array.isArray(data)) return null;
  return data
    .map((row: { id?: unknown } | string) => ({
      id: String(typeof row === "string" ? row : (row?.id ?? "")),
    }))
    .filter((row: { id: string }) => row.id.length > 0);
}

export async function resolveBridgeLink(
  admin: AdminClient,
  sub: string,
  email: string,
): Promise<LinkResult> {
  const links = () => admin.from("conta_max_identity_links");
  const { data: bySub, error: subError } = await links()
    .select("adm_user_id, active")
    .eq("workos_user_id", sub)
    .maybeSingle();
  if (subError) return { ok: false, status: 500, error: "identity_lookup_failed" };
  if (bySub?.active === true) return { ok: true, admUserId: bySub.adm_user_id, created: false };

  const matches = await findAuthUsersByEmail(admin, email);
  if (matches === null) return { ok: false, status: 500, error: "identity_lookup_failed" };
  if (matches.length !== 1)
    return {
      ok: false,
      status: 403,
      error: matches.length === 0 ? "account_email_not_found" : "account_email_ambiguous",
    };
  const admUserId = matches[0].id as string;

  if (bySub) {
    // Vínculo deste sub existe mas está revogado.
    return {
      ok: false,
      status: 403,
      error: bySub.adm_user_id === admUserId ? "identity_revoked" : "identity_conflict",
    };
  }

  const { data: byAdm, error: admError } = await links()
    .select("id, workos_user_id, active")
    .eq("adm_user_id", admUserId)
    .maybeSingle();
  if (admError) return { ok: false, status: 500, error: "identity_lookup_failed" };
  if (byAdm) return { ok: false, status: 403, error: "identity_conflict" };

  const { error: insertError } = await links().insert({
    workos_user_id: sub,
    adm_user_id: admUserId,
    active: true,
  });
  // Corrida com outro login: as colunas são UNIQUE; nunca cai em update.
  if (insertError) return { ok: false, status: 403, error: "identity_conflict" };
  return { ok: true, admUserId, created: true };
}

export async function bridgeOrgGate(
  admin: AdminClient,
  admUserId: string,
  ticketOrganizationId?: unknown,
): Promise<OrgGate> {
  // Multiunidade (Fase 2, t_40749e8f): a pessoa pode ter mais de um vínculo ativo (unidades do mesmo
  // grupo). Lê TODOS (sem maybeSingle, que dava erro com 2 e barrava o login). A unidade de trabalho não é
  // escolhida aqui: no banco vale a unidade ativa da sessão (mt_ctx_org). Quem tem 1 unidade: idêntico.
  const { data: members, error } = await admin
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", admUserId)
    .eq("ativo", true);
  if (error) return { ok: false, error: "organization_inactive" };
  const ids = Array.from(
    new Set(
      ((members ?? []) as Array<{ organization_id?: string | null }>)
        .map((m) => m.organization_id)
        .filter((o): o is string => Boolean(o)),
    ),
  );
  if (ids.length === 0) {
    if (await isPlatformAdmin(admin, admUserId)) return { ok: true, organizationId: null };
    return { ok: false, error: "organization_inactive" };
  }
  const { data: orgs, error: orgError } = await admin
    .from("organizations")
    .select("id")
    .in("id", ids)
    .eq("status", "ativa");
  const ativas = ((orgs ?? []) as Array<{ id: string }>).map((o) => o.id);
  if (orgError || ativas.length === 0) return { ok: false, error: "organization_inactive" };
  if (ticketOrganizationId !== undefined && ticketOrganizationId !== null) {
    // Ticket com agência: precisa ser uma das unidades ativas da pessoa (nunca outra).
    const t = String(ticketOrganizationId);
    return ativas.includes(t)
      ? { ok: true, organizationId: t }
      : { ok: false, error: "organization_mismatch" };
  }
  if (ativas.length === 1) return { ok: true, organizationId: ativas[0] };
  // Várias unidades e ticket sem agência: informa a de origem (perfil) se for uma delas; senão null.
  const { data: perfil } = await admin
    .from("profiles")
    .select("organization_id")
    .eq("id", admUserId)
    .maybeSingle();
  const origem = (perfil as { organization_id?: string | null } | null)?.organization_id ?? null;
  return { ok: true, organizationId: origem && ativas.includes(origem) ? origem : null };
}
