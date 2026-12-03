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

const FILA_PLANO = /^meu-plano-\d{4}:fila(-admin)?:(.+)$/;

/**
 * Campos que a própria tela grava sozinha ao ABRIR o Meu Plano, sem edição da pessoa:
 * - "ui.*": onde a pessoa parou ("ui.ult"/"ui.pag");
 * - "ms.*": cópia das metas calculadas para o team leader (recalculada ao abrir o plano).
 * Se o envio falhou e ficaram na fila, não podem travar a troca (falso positivo de t_ec131334).
 * Mesma regra de MeuPlanoCartao ("comecou" ignora ui./ms.).
 */
const PREFIXOS_AUTOMATICOS = ["ui.", "ms."] as const;
export const campoAutomaticoDoPlano = (k: string) =>
  PREFIXOS_AUTOMATICOS.some((p) => k.startsWith(p));
const soCampoAutomatico = (fila: Record<string, unknown>) =>
  Object.keys(fila).every(campoAutomaticoDoPlano);

function lerFilaPlano(local: Storage, k: string): Record<string, unknown> | null {
  const raw = local.getItem(k);
  if (!raw) return null;
  try {
    const x = JSON.parse(raw) as unknown;
    return x && typeof x === "object" ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Fila do Meu Plano ainda não enviada ao banco: trocar agora gravaria na unidade nova.
 * Conta só alteração de verdade (campos automáticos "ui.*"/"ms.*" não contam). Com `uid`, a fila do PRÓPRIO plano
 * só conta se for desta pessoa (fila de outro login neste navegador não é gravada por esta sessão).
 * A fila de quem edita o plano de outra pessoa usa o id da pessoa editada na chave: sempre conta.
 */
export function pendenciaAntesDeTrocar(local: Storage | null, uid?: string): string | null {
  if (!local) return null;
  for (let i = 0; i < local.length; i++) {
    const k = local.key(i) ?? "";
    const m = FILA_PLANO.exec(k);
    if (!m) continue;
    const admin = !!m[1];
    if (!admin && uid && m[2] !== uid) continue;
    const fila = lerFilaPlano(local, k);
    if (!fila || Object.keys(fila).length === 0 || soCampoAutomatico(fila)) continue;
    return "Há alterações do Meu Plano ainda não salvas. Aguarde salvar antes de trocar de unidade.";
  }
  return null;
}

/** Tira da fila do próprio plano os campos automáticos ui.* e ms.* (eram da unidade anterior). */
export function limparMarcadoresDoPlano(local: Storage | null, uid: string) {
  if (!local) return;
  const chaves: string[] = [];
  for (let i = 0; i < local.length; i++) {
    const m = FILA_PLANO.exec(local.key(i) ?? "");
    if (m && !m[1] && m[2] === uid) chaves.push(m[0]);
  }
  for (const k of chaves) {
    const fila = lerFilaPlano(local, k);
    if (!fila) continue;
    for (const c of Object.keys(fila)) if (campoAutomaticoDoPlano(c)) delete fila[c];
    try {
      if (Object.keys(fila).length) local.setItem(k, JSON.stringify(fila));
      else local.removeItem(k);
    } catch {
      /* navegador sem armazenamento: nada a limpar */
    }
  }
}

/**
 * A unidade é da SESSÃO de login, que vale para todas as abas. Quando uma aba troca, avisa as outras
 * (evento `storage`) para recarregarem já na unidade nova, sem mostrar/gravar dados da anterior.
 */
export const AVISO_TROCA_KEY = "adm-max:unidade-trocada:v1";

export function avisarOutrasAbas(local: Storage | null, orgId: string, agora = Date.now()) {
  try {
    local?.setItem(AVISO_TROCA_KEY, `${orgId}:${agora}`);
  } catch {
    /* navegador sem armazenamento: as outras abas pegam a unidade nova na próxima recarga */
  }
}

/** Liga o aviso entre abas; devolve a função para desligar. */
export function ouvirTrocaEmOutraAba(
  recarregar: () => void,
  alvo: Pick<Window, "addEventListener" | "removeEventListener"> | null = typeof window ===
  "undefined"
    ? null
    : window,
) {
  if (!alvo) return () => {};
  const fn = (e: StorageEvent) => {
    if (e.key === AVISO_TROCA_KEY && e.newValue) recarregar();
  };
  alvo.addEventListener("storage", fn as EventListener);
  return () => alvo.removeEventListener("storage", fn as EventListener);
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

// Sempre chamar como método (`cliente.rpc(...)`): guardar `supabase.rpc` solto perde o `this` e o
// supabase-js quebra com "reading 'rest'" (falha da publicação t_5e029223; teste em
// unidade-ativa.cliente-real.test.ts).
const rpcPadrao: Rpc = (fn, args) => (supabase as unknown as { rpc: Rpc }).rpc(fn, args);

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
  const rpc = deps.rpc ?? rpcPadrao;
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
  limparMarcadoresDoPlano(local, uid);
  limparCacheUnidades();
  avisarOutrasAbas(local, orgId);
  (deps.recarregar ?? ((url: string) => window.location.assign(url)))("/dashboard");
}

// Uma consulta por carregamento de página (o menu do computador e o do celular usam o mesmo
// resultado). A troca recarrega a página, então o cache nunca sobrevive a ela.
let cacheUnidades: Promise<Unidade[]> | null = null;
export function limparCacheUnidades() {
  cacheUnidades = null;
}

export async function carregarMinhasUnidades(rpc?: Rpc): Promise<Unidade[]> {
  if (!rpc && cacheUnidades) return cacheUnidades;
  const call = rpc ?? rpcPadrao;
  const p = Promise.resolve(call("minhas_unidades")).then(({ data, error }) =>
    // Banco sem a função (antes da publicação) ou erro: ninguém vê seletor (comportamento de hoje).
    error ? [] : parseMinhasUnidades(data),
  );
  if (!rpc) {
    cacheUnidades = p;
    // Erro não fica em cache: a próxima tela tenta de novo.
    void p.then((u) => {
      if (u.length === 0 && cacheUnidades === p) cacheUnidades = null;
    });
  }
  return p;
}
