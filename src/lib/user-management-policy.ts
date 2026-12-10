/**
 * Fronteira admin/gestor (multiempresa, marco 1e) — regra ÚNICA usada pelo servidor e pela tela.
 *
 * A tela usa estas funções só para mostrar/ocultar botões e explicar o motivo; o servidor repete a
 * mesma decisão antes de usar o service_role, e o banco (RLS + gatilhos) barra as tentativas diretas.
 *
 * Decisões de Denis (27/09/2026):
 * - admin e gestor cadastram/editam/desativam usuários SOMENTE da própria agência;
 * - gestor não cria nem promove administrador e não altera o próprio papel;
 * - só o super-admin da plataforma cria/edita/suspende imobiliárias;
 * - nenhum papel de agência move usuário entre agências.
 *
 * Decisão de Denis (21/10/2026, cartão t_44d957b1): "Super Admin" é SÓ o super-admin da plataforma.
 * O papel `super_admin` de agência continua no banco, mas na tela se chama "Administrador principal":
 * faz tudo que o administrador faz, concede/retira papel de administrador na própria agência e
 * acessa Configurações; NÃO concede "Administrador principal" (só a plataforma concede) e não
 * "entra como" outro usuário (exclusivo da plataforma).
 */
export type ManagedRole =
  | "corretor"
  | "coordenador"
  | "gestor"
  | "team_leader"
  | "juridico"
  | "financeiro"
  | "lancamento"
  | "admin"
  | "super_admin"
  | "staff"
  | "fotografo"
  | "locacao";

export const ALL_MANAGED_ROLES: ManagedRole[] = [
  "corretor",
  "gestor",
  "team_leader",
  "juridico",
  "financeiro",
  "lancamento",
  "admin",
  "super_admin",
  "staff",
  "fotografo",
  "locacao",
];

const ADMIN_LEVEL: ManagedRole[] = ["admin", "super_admin"];
/** Papel que só o super-admin da plataforma concede ou retira ("Administrador principal"). */
const PLATFORM_GRANTED: ManagedRole[] = ["super_admin"];
const LEAD_LEVEL: ManagedRole[] = ["gestor", "team_leader"];

export type UserAction =
  | "create_user"
  | "edit_user"
  | "change_email"
  | "reset_password"
  | "set_active"
  | "change_roles"
  | "move_user_org";

export type OrgAction = "create_org" | "edit_org" | "suspend_org";

export type Actor = {
  userId: string;
  orgId: string | null;
  roles: ManagedRole[];
  isPlatformAdmin?: boolean;
};

export type Target = {
  userId: string;
  orgId: string | null;
  roles: ManagedRole[];
  /** O ator é líder (ou líder auxiliar / líder da equipe-mãe) do alvo — mesma regra de is_lead_of. */
  ledByActor?: boolean;
  /** O alvo é administrador da plataforma (tabela platform_admins). Lido só pelo servidor. */
  isPlatformAdmin?: boolean;
};

export type Decision = { allowed: true } | { allowed: false; reason: string };

const allow: Decision = { allowed: true };
const deny = (reason: string): Decision => ({ allowed: false, reason });

export const REASONS = {
  // Não revela se o usuário existe em outra agência.
  otherOrg: "Usuário não encontrado na sua agência.",
  noOrg: "Seu usuário não está vinculado a uma agência ativa.",
  self: 'Você não pode fazer isso na própria conta; use a tela "Meu acesso".',
  selfRole: "Ninguém altera o próprio papel.",
  noPermission: "Seu perfil não gerencia usuários.",
  leadOnlyCorretor:
    "Gestor gerencia só corretores da imobiliária; team leader, só corretores da própria equipe.",
  leadCreatesOnlyCorretor: "Gestor e team leader só cadastram corretores.",
  leadNoTeam:
    "Você ainda não lidera nenhuma equipe. Peça a um administrador para criar a sua equipe antes de cadastrar corretores.",
  leadNoRoles: "Somente administradores alteram papéis.",
  adminGrantsAdmin: "Somente o administrador principal da agência concede papel de administrador.",
  platformGrantsPrincipal:
    'Somente o super-admin da plataforma concede ou retira o papel "Administrador principal".',
  moveOrg: "Nenhum papel de agência move usuário entre agências.",
  platformOnly:
    "Somente o super-admin da plataforma (Denis) cadastra, edita ou suspende imobiliárias.",
  protectedPlatformAdmin:
    "Esta conta é do administrador da plataforma e não pode ser alterada pela gestão da agência.",
  protectedSuperAdmin:
    "Somente outro administrador principal da agência pode alterar a conta de um administrador principal.",
  impersonateProtected:
    'Não é possível "entrar como" um administrador principal ou o administrador da plataforma.',
  impersonatePlatformOnly: 'Somente o super-admin da plataforma pode "entrar como" outro usuário.',
  // Não revela se a pessoa existe em outra equipe/imobiliária nem qual regra negou (SPEC §7).
  impersonateLeaderDenied: 'Você só pode "entrar como" corretores da sua equipe.',
  impersonatingBlocked: "Disponível só na sua conta. Volte para a sua conta para fazer isso.",
  leadEmailOnlyTeam:
    "Gestor e team leader só trocam o e-mail de corretores da própria equipe (mesma regra da senha).",
} as const;

const hasAnyOf = (roles: ManagedRole[], set: ManagedRole[]) => roles.some((r) => set.includes(r));

export const isAdminLevel = (roles: ManagedRole[]) => hasAnyOf(roles, ADMIN_LEVEL);
export const isLeadLevel = (roles: ManagedRole[]) => hasAnyOf(roles, LEAD_LEVEL);
export const CONTRACT_ROLES: ManagedRole[] = ["corretor", "gestor", "team_leader"];
export type ContratoInput = { dataContrato?: string | null; prazoMeses?: number | null };

/** Antes de criar o login: papel, não e-mail, determina a exigência. */
export function decideContratoNaCriacao(
  roles: ManagedRole[],
  papelNovo: ManagedRole,
  contrato: ContratoInput,
): Decision {
  const data = contrato.dataContrato ?? null;
  const prazo = contrato.prazoMeses ?? null;
  const completo = Boolean(data) && Number.isInteger(prazo) && prazo! >= 1 && prazo! <= 120;
  if ((data === null) !== (prazo === null))
    return deny("Informe a data e o prazo do contrato juntos.");
  if (data !== null && !/^\d{4}-\d{2}-\d{2}$/.test(data))
    return deny("Informe a data do contrato em dd/mm/aaaa.");
  if (data !== null) {
    const [ano, mes, dia] = data.split("-").map(Number);
    const verificada = new Date(Date.UTC(ano, mes - 1, dia));
    if (
      verificada.getUTCFullYear() !== ano ||
      verificada.getUTCMonth() !== mes - 1 ||
      verificada.getUTCDate() !== dia
    )
      return deny("Informe uma data do contrato válida.");
  }
  if (data !== null && !completo) return deny("Falta o prazo do contrato (de 1 a 120 meses).");
  if (!CONTRACT_ROLES.includes(papelNovo) && completo) return deny("Este papel não pede contrato.");
  if (CONTRACT_ROLES.includes(papelNovo) && !roles.includes("super_admin") && !completo)
    return deny("Falta a data do contrato e o prazo.");
  return allow;
}
const isOnlyCorretor = (roles: ManagedRole[]) =>
  roles.length > 0 && roles.every((r) => r === "corretor");

/**
 * Papéis que o ator pode atribuir ao cadastrar (ou conceder na edição de papéis).
 * `isPlatformAdmin`: super-admin da plataforma (visão de uma imobiliária) concede todos.
 * Administrador principal (super_admin): todos, MENOS "Administrador principal".
 */
export function grantableRoles(
  actorRoles: ManagedRole[],
  opts: { isPlatformAdmin?: boolean } = {},
): ManagedRole[] {
  if (opts.isPlatformAdmin) return [...ALL_MANAGED_ROLES];
  if (actorRoles.includes("super_admin"))
    return ALL_MANAGED_ROLES.filter((r) => !PLATFORM_GRANTED.includes(r));
  if (actorRoles.includes("admin"))
    return ALL_MANAGED_ROLES.filter((r) => !ADMIN_LEVEL.includes(r));
  if (isLeadLevel(actorRoles)) return ["corretor"];
  return [];
}

/** Cadastro de usuário: sempre na agência de quem cadastra (o servidor não aceita outra). */
export function decideCreateUser(actor: Actor, role: ManagedRole): Decision {
  if (!actor.orgId) return deny(REASONS.noOrg);
  const grantable = grantableRoles(actor.roles, { isPlatformAdmin: actor.isPlatformAdmin });
  if (grantable.length === 0) return deny(REASONS.noPermission);
  if (grantable.includes(role)) return allow;
  if (PLATFORM_GRANTED.includes(role) && actor.roles.includes("super_admin"))
    return deny(REASONS.platformGrantsPrincipal);
  if (isLeadLevel(actor.roles) && !isAdminLevel(actor.roles))
    return deny(REASONS.leadCreatesOnlyCorretor);
  return deny(REASONS.adminGrantsAdmin);
}

/** Ações sobre um usuário existente. `role` é usado em change_roles (papel concedido/removido). */
export function decideUserAction(
  actor: Actor,
  action: Exclude<UserAction, "create_user">,
  target: Target,
  role?: ManagedRole,
): Decision {
  if (action === "move_user_org") return deny(REASONS.moveOrg);
  if (!actor.orgId) return deny(REASONS.noOrg);
  if (!target.orgId || target.orgId !== actor.orgId) return deny(REASONS.otherOrg);
  if (actor.userId === target.userId) {
    return deny(action === "change_roles" ? REASONS.selfRole : REASONS.self);
  }

  const actorPlatform = actor.isPlatformAdmin === true;
  const actorSuper = actorPlatform || actor.roles.includes("super_admin");
  const actorAdmin = actorPlatform || isAdminLevel(actor.roles);
  const actorLead = isLeadLevel(actor.roles);

  if (!actorAdmin && !actorLead) return deny(REASONS.noPermission);

  // Contas mais poderosas (achado ALTO, revisão de segurança 12/10/2026 — cartão t_6a39a961):
  // - administrador da plataforma: nenhum papel de agência edita, troca e-mail, redefine senha,
  //   ativa/desativa ou muda papéis (senão um admin de agência viraria dono da plataforma);
  // - super admin da agência: só outro super admin age sobre ele.
  if (target.isPlatformAdmin) return deny(REASONS.protectedPlatformAdmin);
  if (target.roles.includes("super_admin") && !actorSuper) {
    return deny(REASONS.protectedSuperAdmin);
  }

  if (actorAdmin) {
    // "Administrador principal" (super_admin) só é concedido/retirado pela plataforma (21/10/2026).
    if (action === "change_roles" && role && PLATFORM_GRANTED.includes(role) && !actorPlatform) {
      return deny(REASONS.platformGrantsPrincipal);
    }
    // Legado preservado: admin gerencia qualquer usuário da própria agência, mas só o super admin
    // da agência concede ou retira papel de administrador (mesma regra da policy user_roles).
    if (action === "change_roles" && role && ADMIN_LEVEL.includes(role) && !actorSuper) {
      return deny(REASONS.adminGrantsAdmin);
    }
    return allow;
  }

  // Gestor / team leader (decisão de Denis, 11/10/2026 — cartão t_d8d3ada2):
  // - nunca mexe em papéis, administradores ou contas de outros papéis: só corretor puro;
  // - gestor edita dados de corretores de toda a própria imobiliária;
  // - team leader edita só corretores da própria equipe (mesma hierarquia de is_lead_of);
  // - redefinir senha e desativar/reativar ficam IGUAIS ao que já era: só corretores da própria
  //   equipe (não ampliado para a imobiliária inteira).
  // - trocar o E-MAIL (que é o login) segue a regra da senha: só corretores da própria equipe;
  //   senão o gestor trocaria o e-mail para um dele e usaria "esqueci a senha" (achado MÉDIO).
  if (action === "change_roles") return deny(REASONS.leadNoRoles);
  if (!isOnlyCorretor(target.roles)) return deny(REASONS.leadOnlyCorretor);
  if (action === "edit_user" && actor.roles.includes("gestor")) return allow;
  if (!target.ledByActor) {
    return deny(action === "change_email" ? REASONS.leadEmailOnlyTeam : REASONS.leadOnlyCorretor);
  }
  return allow;
}

/**
 * Chave do servidor ENTRAR_COMO_LIDERES (SPEC t_00bd5f3c, D10). Só o texto exato "on" liga; qualquer
 * outro valor (inclusive ausente) = desligada = "entrar como" só da plataforma, exatamente como antes.
 */
export function entrarComoLideresLigado(valor: string | undefined | null): boolean {
  return valor === "on";
}

/**
 * "Entrar como" — QUEM pode:
 * - super-admin da plataforma (decisão de Denis, 21/10/2026), sempre;
 * - gestor/team leader SÓ com a chave ENTRAR_COMO_LIDERES ligada E quando a regra única do banco
 *   `impersonation_pode_entrar(ator, alvo)` disser sim (D4: a decisão de líder NÃO é repetida em TS;
 *   `liderPodeEntrar` é o resultado dessa função, lido pelo servidor com service_role).
 * Nenhum outro papel de agência (inclusive "Administrador principal") entra como outro usuário.
 */
export function decideImpersonationActor(
  actor: Pick<Actor, "isPlatformAdmin"> & { lideresLigado?: boolean; liderPodeEntrar?: boolean },
): Decision {
  if (actor.isPlatformAdmin === true) return allow;
  if (actor.lideresLigado !== true) return deny(REASONS.impersonatePlatformOnly);
  return actor.liderPodeEntrar === true ? allow : deny(REASONS.impersonateLeaderDenied);
}

/**
 * "Entrar como" usuário — ALVO.
 * - modo "plataforma" (padrão, como antes): nunca administrador da plataforma nem administrador principal.
 * - modo "lider" (espelho da função do banco, D1/D2/Q1/Q6, só para a TELA esconder o botão): alvo
 *   somente `corretor` (nenhum papel somado), não plataforma e da equipe do ator (is_lead_of). O servidor
 *   NÃO usa este espelho para decidir: chama `impersonation_pode_entrar`.
 */
export function decideImpersonationTarget(
  target: Target,
  modo: "plataforma" | "lider" = "plataforma",
): Decision {
  if (target.isPlatformAdmin) return deny(REASONS.impersonateProtected);
  if (target.roles.includes("super_admin")) return deny(REASONS.impersonateProtected);
  if (modo === "lider") {
    if (!isOnlyCorretor(target.roles)) return deny(REASONS.impersonateLeaderDenied);
    if (target.ledByActor !== true) return deny(REASONS.impersonateLeaderDenied);
  }
  return allow;
}

/** Imobiliárias (organizations): exclusivo do super-admin da plataforma. */
export function decideOrgAction(actor: Actor, _action: OrgAction): Decision {
  return actor.isPlatformAdmin ? allow : deny(REASONS.platformOnly);
}
