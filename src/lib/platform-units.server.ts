/**
 * Multiunidade — Fase 3 (t_bd292506): liberar / retirar a 2ª unidade de uma pessoa.
 *
 * Decisão de Denis (02/12/2026): SÓ o dono da plataforma libera. `admins_liberam` continua false e
 * não há atalho para ligar. Duas travas independentes:
 * 1. aqui no servidor: `assertPlatformAdmin` (platform_admins, falha fechada);
 * 2. no banco: `grant_second_unit` / `revoke_unit` chamadas com o JWT de quem age (auth.uid()),
 *    que repetem a checagem, exigem o mesmo grupo e gravam a auditoria
 *    (organization_member_grants_audit: quem liberou, quem recebeu, unidade, papéis, quando).
 * Os papéis na unidade nova são obrigatórios e escolhidos um a um (M10: sem "copiar todos").
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertPlatformAdmin } from "./platform-organizations.server";

export const PAPEIS_OBRIGATORIOS = "Escolha ao menos um papel da pessoa na nova unidade.";

export type UnidadeDaPessoa = {
  id: string;
  nome: string;
  situacao: "origem" | "liberada" | "disponivel";
  papeis: string[];
  liberadoPor: string | null;
  liberadoEm: string | null;
};

export type EventoLiberacao = {
  acao: "GRANT" | "REVOKE";
  unidade: string;
  papeis: string[];
  quem: string;
  em: string;
};

export type UnidadesDaPessoa = {
  userId: string;
  grupo: string | null;
  unidades: UnidadeDaPessoa[];
  historico: EventoLiberacao[];
};

type Admin = SupabaseClient;
type Q<T> = { data: T | null; error: { message: string } | null };

export function exigirPapeis(roles: readonly string[] | null | undefined): string[] {
  const r = [...new Set((roles ?? []).filter(Boolean))].sort();
  if (r.length === 0) throw new Error(PAPEIS_OBRIGATORIOS);
  return r;
}

/** Unidades do mesmo grupo da origem da pessoa, com a situação dela em cada uma + histórico. */
export async function unidadesDaPessoa(
  admin: Admin,
  callerId: string,
  userId: string,
): Promise<UnidadesDaPessoa> {
  await assertPlatformAdmin(admin, callerId);
  const prof = (await admin
    .from("profiles")
    .select("organization_id")
    .eq("id", userId)
    .maybeSingle()) as Q<{ organization_id: string | null }>;
  if (prof.error) throw new Error(prof.error.message);
  const origem = prof.data?.organization_id;
  if (!origem) throw new Error("Usuário não encontrado ou sem imobiliária.");

  const orgsRes = (await admin.from("organizations").select("id, nome, status, group_id")) as Q<
    { id: string; nome: string; status: string | null; group_id: string | null }[]
  >;
  if (orgsRes.error) throw new Error(orgsRes.error.message);
  const orgs = orgsRes.data ?? [];
  const nomeOrg = new Map(orgs.map((o) => [o.id, o.nome]));
  const grupoId = orgs.find((o) => o.id === origem)?.group_id ?? null;

  let grupo: string | null = null;
  if (grupoId) {
    const g = (await admin
      .from("organization_groups")
      .select("nome")
      .eq("id", grupoId)
      .maybeSingle()) as Q<{ nome: string }>;
    if (g.error) throw new Error(g.error.message);
    grupo = g.data?.nome ?? null;
  }

  const [mem, papeis, aud] = await Promise.all([
    admin
      .from("organization_members")
      .select("organization_id, ativo, origem, liberado_por, liberado_em")
      .eq("user_id", userId) as unknown as Promise<
      Q<
        {
          organization_id: string;
          ativo: boolean;
          origem: string;
          liberado_por: string | null;
          liberado_em: string | null;
        }[]
      >
    >,
    admin
      .from("user_roles")
      .select("organization_id, role")
      .eq("user_id", userId) as unknown as Promise<Q<{ organization_id: string; role: string }[]>>,
    admin
      .from("organization_member_grants_audit")
      .select("acao, ator_user_id, organization_id, papeis, em")
      .eq("alvo_user_id", userId) as unknown as Promise<
      Q<
        {
          acao: "GRANT" | "REVOKE";
          ator_user_id: string;
          organization_id: string;
          papeis: string[] | null;
          em: string;
        }[]
      >
    >,
  ]);
  for (const r of [mem, papeis, aud]) if (r.error) throw new Error(r.error.message);

  const atores = [
    ...new Set([
      ...(aud.data ?? []).map((a) => a.ator_user_id),
      ...(mem.data ?? []).flatMap((m) => (m.liberado_por ? [m.liberado_por] : [])),
    ]),
  ];
  const nomes = new Map<string, string>();
  if (atores.length) {
    const p = (await admin.from("profiles").select("id, nome").in("id", atores)) as Q<
      { id: string; nome: string | null }[]
    >;
    if (p.error) throw new Error(p.error.message);
    for (const x of p.data ?? []) nomes.set(x.id, x.nome ?? "(sem nome)");
  }
  // Sem perfil encontrado: não atribui a ação a ninguém sem prova.
  const nomeDe = (id: string | null) => (id ? (nomes.get(id) ?? "Desconhecido") : null);

  // Unidades do grupo disponíveis + qualquer 2ª unidade ainda ativa (mesmo se suspensa ou fora do
  // grupo depois), para que sempre dê para retirá-la por aqui.
  const ativasDaPessoa = new Set(
    (mem.data ?? []).filter((m) => m.ativo).map((m) => m.organization_id),
  );
  const candidatas = orgs.filter(
    (o) =>
      o.id === origem ||
      ativasDaPessoa.has(o.id) ||
      (grupoId && o.group_id === grupoId && o.status === "ativa"),
  );
  const unidades = candidatas
    .map((o): UnidadeDaPessoa => {
      const m = (mem.data ?? []).find((x) => x.organization_id === o.id);
      const ativa = Boolean(m?.ativo);
      return {
        id: o.id,
        nome: o.nome,
        situacao: o.id === origem ? "origem" : ativa ? "liberada" : "disponivel",
        papeis: ativa
          ? (papeis.data ?? [])
              .filter((r) => r.organization_id === o.id)
              .map((r) => r.role)
              .sort()
          : [],
        liberadoPor: ativa && o.id !== origem ? nomeDe(m?.liberado_por ?? null) : null,
        liberadoEm: ativa && o.id !== origem ? (m?.liberado_em ?? null) : null,
      };
    })
    .sort((a, b) => Number(b.situacao === "origem") - Number(a.situacao === "origem"));

  const historico = (aud.data ?? [])
    .map((a) => ({
      acao: a.acao,
      unidade: nomeOrg.get(a.organization_id) ?? "Unidade",
      papeis: [...(a.papeis ?? [])].sort(),
      quem: nomeDe(a.ator_user_id) as string,
      em: a.em,
    }))
    .sort((a, b) => b.em.localeCompare(a.em));

  return { userId, grupo, unidades, historico };
}

/** Converte o erro do banco em texto para a tela (sem detalhes internos). */
function erroDoBanco(e: { message?: string; code?: string }): Error {
  const m = e.message ?? "";
  if (/mesmo grupo/i.test(m)) return new Error("Só unidades do mesmo grupo podem ser ligadas.");
  if (/papeis da pessoa|Informe ao menos um papel/i.test(m)) return new Error(PAPEIS_OBRIGATORIOS);
  if (/ja esta nesta unidade/i.test(m)) return new Error("A pessoa já está nesta unidade.");
  if (/contexto de imobiliaria/i.test(m))
    return new Error("Saia da imobiliária em que você entrou antes de liberar unidades.");
  if (e.code === "42501" || /dono da plataforma|administrador ativo/i.test(m))
    return new Error("Só o dono da plataforma libera ou retira a 2ª unidade.");
  // Erro não previsto: texto genérico (o detalhe do banco não vai para a tela).
  return new Error("Não foi possível concluir. Tente de novo.");
}

type UserClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{
    data: unknown;
    error: { message?: string; code?: string } | null;
  }>;
};

export async function liberarSegundaUnidade(
  admin: Admin,
  user: UserClient,
  callerId: string,
  input: { userId: string; orgId: string; roles: string[] },
) {
  await assertPlatformAdmin(admin, callerId);
  const roles = exigirPapeis(input.roles);
  if (input.userId === callerId) throw new Error("Você não pode liberar unidade para si mesmo.");
  const { data, error } = await user.rpc("grant_second_unit", {
    _user: input.userId,
    _org: input.orgId,
    _roles: roles,
  });
  if (error) throw erroDoBanco(error);
  return data as { organization_id: string; papeis: string[] };
}

export async function retirarSegundaUnidade(
  admin: Admin,
  user: UserClient,
  callerId: string,
  input: { userId: string; orgId: string },
) {
  await assertPlatformAdmin(admin, callerId);
  const { error } = await user.rpc("revoke_unit", { _user: input.userId, _org: input.orgId });
  if (error) throw erroDoBanco(error);
  return { ok: true };
}
