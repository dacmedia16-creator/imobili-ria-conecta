/**
 * Multiunidade — Fase 3 (t_bd292506): seletor de unidade na tela.
 *
 * O banco é a autoridade (Fase 1, M6): `minhas_unidades()` lista os vínculos ativos da pessoa e
 * `trocar_unidade(org)` troca a unidade da SESSÃO de login, registrando a troca
 * (`user_org_context_actions`). Aqui ficam só as regras de tela:
 * - o seletor aparece só para quem tem 2+ unidades ativas (quem tem 1 não vê nada diferente);
 * - fora do contexto de imobiliária da plataforma (lá a troca é recusada pelo banco);
 * - depois da troca, nada da unidade anterior fica na tela: limpa o estado guardado no navegador
 *   que é da unidade e recarrega a página inteira (caches em memória somem junto).
 */
import { supabase } from "@/integrations/supabase/client";

export type Unidade = { id: string; nome: string; atual: boolean; origem: boolean };

/** Converte a resposta de `minhas_unidades()`; linha fora do formato é descartada (falha fechada). */
export function parseMinhasUnidades(raw: unknown): Unidade[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const x = r as Record<string, unknown>;
    if (typeof x.organization_id !== "string" || !x.organization_id) return [];
    return [
      {
        id: x.organization_id,
        nome: typeof x.nome === "string" && x.nome.trim() ? x.nome : "Unidade",
        atual: x.atual === true,
        origem: x.origem === true,
      },
    ];
  });
}

/** Só quem tem 2+ unidades ativas vê o seletor; no contexto da plataforma, nunca. */
export function mostrarSeletor(unidades: Unidade[], opts: { emContextoPlataforma: boolean }) {
  return !opts.emContextoPlataforma && unidades.length >= 2;
}

export function unidadeAtual(unidades: Unidade[]): Unidade | null {
  return unidades.find((u) => u.atual) ?? null;
}

/**
 * Chaves do navegador com dado da UNIDADE (lista/filtros de vendas guardados para voltar à lista).
 * Preferências da pessoa (menu recolhido, grupos fechados) não são da unidade e ficam.
 */
export const CHAVES_DA_UNIDADE_SESSAO = [
  "adm-max:vendas-list-state",
  "adm-max:vendas-list-restore",
];

/** Fila do Meu Plano ainda não enviada ao banco: trocar agora gravaria na unidade nova. */
export function pendenciaAntesDeTrocar(local: Storage | null, uid: string): string | null {
  if (!local) return null;
  for (let i = 0; i < local.length; i++) {
    const k = local.key(i) ?? "";
    if (/^meu-plano-\d{4}:fila(-admin)?:/.test(k) && k.endsWith(`:${uid}`) && local.getItem(k)) {
      return "Há alterações do Meu Plano ainda não salvas. Aguarde salvar antes de trocar de unidade.";
    }
  }
  return null;
}

export function limparEstadoDaUnidade(sessao: Storage | null) {
  if (!sessao) return;
  for (const k of CHAVES_DA_UNIDADE_SESSAO) sessao.removeItem(k);
}

export const TROCA_FALHOU = "Não foi possível trocar de unidade. Tente de novo.";

type Rpc = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{
  data: unknown;
  error: { code?: string; message?: string } | null;
}>;

export type TrocaDeps = {
  rpc?: Rpc;
  sessao?: Storage | null;
  local?: Storage | null;
  /** Recarrega a página inteira (padrão: vai para o Início). */
  recarregar?: (url: string) => void;
};

function storage(kind: "sessionStorage" | "localStorage"): Storage | null {
  try {
    return typeof window === "undefined" ? null : window[kind];
  } catch {
    return null;
  }
}

/**
 * Troca a unidade da sessão pelo banco e recarrega a tela já na unidade nova.
 * Só recarrega se o banco confirmar exatamente a unidade pedida; qualquer outra resposta = erro.
 */
export async function trocarUnidade(uid: string, orgId: string, deps: TrocaDeps = {}) {
  const rpc = deps.rpc ?? (supabase.rpc as unknown as Rpc);
  const sessao = deps.sessao !== undefined ? deps.sessao : storage("sessionStorage");
  const local = deps.local !== undefined ? deps.local : storage("localStorage");
  const pend = pendenciaAntesDeTrocar(local, uid);
  if (pend) throw new Error(pend);
  const { data, error } = await rpc("trocar_unidade", { _org: orgId });
  if (error) throw new Error(error.message || TROCA_FALHOU);
  const confirmada =
    data && typeof data === "object" ? (data as Record<string, unknown>).organization_id : null;
  if (confirmada !== orgId) throw new Error(TROCA_FALHOU);
  limparEstadoDaUnidade(sessao);
  (deps.recarregar ?? ((url: string) => window.location.assign(url)))("/dashboard");
}

export async function carregarMinhasUnidades(rpc?: Rpc): Promise<Unidade[]> {
  const call = rpc ?? (supabase.rpc as unknown as Rpc);
  const { data, error } = await call("minhas_unidades");
  // Banco sem a função (antes da publicação) ou erro: ninguém vê seletor (comportamento de hoje).
  if (error) return [];
  return parseMinhasUnidades(data);
}
