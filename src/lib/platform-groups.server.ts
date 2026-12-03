/**
 * Multiunidade — tela "Grupos de imobiliárias" (t_f96ddf5a). Só o dono da plataforma.
 *
 * Reaproveita o modelo da Fase 1 (M1): `organizations.group_id` (uma imobiliária fica em no máximo um grupo),
 * `organization_groups`, `organization_group_audit` e as RPCs `platform_group_create` / `platform_group_set_org`.
 * A M11 acrescenta `platform_group_rename` e `platform_groups_painel` (leitura com auditoria e dependentes).
 *
 * Duas travas independentes, como na liberação da 2ª unidade:
 * 1. aqui no servidor: `assertPlatformAdmin` (platform_admins, falha fechada);
 * 2. no banco: as RPCs são chamadas com o JWT de quem age (auth.uid()), repetem a checagem e gravam o ator.
 * Retirar uma imobiliária com pessoas ligadas a outra unidade do grupo é barrado pelo banco (gatilho M1):
 * nada é apagado automaticamente; o dono decide revogando a 2ª unidade antes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertPlatformAdmin } from "./platform-organizations.server";

export type ImobiliariaDoGrupo = {
  id: string;
  nome: string;
  status: string | null;
  /** Pessoas com vínculo ativo aqui E em outra imobiliária do mesmo grupo (dependem do grupo). */
  dependentes: number;
};
export type GrupoImobiliarias = {
  id: string;
  nome: string;
  criado_em: string;
  admins_liberam: boolean;
  imobiliarias: ImobiliariaDoGrupo[];
};
export type EventoGrupo = {
  acao: "CRIAR_GRUPO" | "ENTRAR" | "SAIR" | "RENOMEAR";
  grupo: string;
  imobiliaria: string | null;
  quem: string;
  em: string;
  nome_anterior: string | null;
  nome_novo: string | null;
};
export type PainelGrupos = {
  grupos: GrupoImobiliarias[];
  sem_grupo: { id: string; nome: string; status: string | null }[];
  auditoria: EventoGrupo[];
};

export type UserClient = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
};

/** Converte o erro do banco em texto para a tela (sem detalhes internos). */
export function erroGrupo(e: { message?: string; code?: string }): Error {
  const m = e.message ?? "";
  if (/pessoas ligadas|revogue/i.test(m))
    return new Error(
      "Há pessoas com 2ª unidade liberada que depende deste grupo. Retire a 2ª unidade delas antes (Usuários da plataforma → Unidades).",
    );
  if (/outro grupo/i.test(m))
    return new Error("Esta imobiliária já está em outro grupo. Retire-a de lá antes.");
  if (/Nome do grupo invalido/i.test(m))
    return new Error("Nome do grupo inválido (de 2 a 120 caracteres).");
  if (/nao encontrad/i.test(m)) return new Error("Grupo ou imobiliária não encontrado.");
  if (e.code === "42501" || /dono da plataforma/i.test(m))
    return new Error("Só o dono da plataforma gerencia grupos.");
  return new Error("Não foi possível concluir. Tente de novo.");
}

export function nomeValido(nome: string): string {
  const n = nome.trim();
  if (n.length < 2 || n.length > 120)
    throw new Error("Nome do grupo inválido (de 2 a 120 caracteres).");
  return n;
}

async function chamar(user: UserClient, fn: string, args?: Record<string, unknown>) {
  const { data, error } = await user.rpc(fn, args);
  if (error) throw erroGrupo(error);
  return data;
}

export async function painelGrupos(admin: SupabaseClient, user: UserClient, callerId: string) {
  await assertPlatformAdmin(admin, callerId);
  const d = (await chamar(user, "platform_groups_painel")) as PainelGrupos | null;
  return {
    grupos: d?.grupos ?? [],
    sem_grupo: d?.sem_grupo ?? [],
    auditoria: d?.auditoria ?? [],
  } satisfies PainelGrupos;
}

export async function criarGrupo(
  admin: SupabaseClient,
  user: UserClient,
  callerId: string,
  input: { nome: string },
) {
  await assertPlatformAdmin(admin, callerId);
  const id = await chamar(user, "platform_group_create", { _nome: nomeValido(input.nome) });
  return { id: id as string };
}

export async function renomearGrupo(
  admin: SupabaseClient,
  user: UserClient,
  callerId: string,
  input: { groupId: string; nome: string },
) {
  await assertPlatformAdmin(admin, callerId);
  await chamar(user, "platform_group_rename", {
    _group: input.groupId,
    _nome: nomeValido(input.nome),
  });
  return { ok: true };
}

/** groupId = null retira a imobiliária do grupo. */
export async function definirGrupoDaImobiliaria(
  admin: SupabaseClient,
  user: UserClient,
  callerId: string,
  input: { orgId: string; groupId: string | null },
) {
  await assertPlatformAdmin(admin, callerId);
  await chamar(user, "platform_group_set_org", { _org: input.orgId, _group: input.groupId });
  return { ok: true };
}
