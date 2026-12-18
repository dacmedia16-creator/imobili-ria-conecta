// Lista de vendas multiunidade (E2b, tópico 6238). Só entra em ação quando a chave da pessoa
// está LIGADA e ela tem 2+ imobiliárias (mu_lista_unificada_estado). Fora disso a tela usa o
// caminho de hoje, sem nenhuma diferença. Texto na tela: sempre "imobiliária".
import { supabase } from "@/integrations/supabase/client";
import type { VendaComercialPaginada } from "@/lib/vendas-comerciais-query";

export type ImobiliariaLista = { id: string; sigla: string; nome: string };
export type EstadoUnificada = { ativa: boolean; imobiliarias: ImobiliariaLista[] };
export const ESTADO_DESLIGADO: EstadoUnificada = { ativa: false, imobiliarias: [] };

/** Resposta de `mu_lista_unificada_estado()`; formato fora do esperado = desligada (falha fechada). */
export function parseEstadoUnificada(raw: unknown): EstadoUnificada {
  if (!raw || typeof raw !== "object") return ESTADO_DESLIGADO;
  const x = raw as Record<string, unknown>;
  const imobiliarias = (Array.isArray(x.imobiliarias) ? x.imobiliarias : []).flatMap((r) => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    if (typeof o.organization_id !== "string" || !o.organization_id) return [];
    const sigla = typeof o.sigla === "string" && o.sigla.trim() ? o.sigla.trim() : "—";
    const nome = typeof o.nome === "string" && o.nome.trim() ? o.nome.trim() : "Imobiliária";
    return [{ id: o.organization_id, sigla, nome }];
  });
  return { ativa: x.ligada === true && imobiliarias.length >= 2, imobiliarias };
}

export async function carregarEstadoUnificada(signal?: AbortSignal): Promise<EstadoUnificada> {
  try {
    const consulta = supabase.rpc("mu_lista_unificada_estado" as never);
    const { data, error } = await (signal ? consulta.abortSignal(signal) : consulta);
    if (error) return ESTADO_DESLIGADO;
    return parseEstadoUnificada(data);
  } catch {
    return ESTADO_DESLIGADO;
  }
}

export type VendaUnificada = VendaComercialPaginada & {
  organization_id: string;
  org_sigla: string | null;
  org_nome: string | null;
  midia?: string | null;
  midia_outro_detalhe?: string | null;
  desde_etapa?: string | null;
  assinada_historico?: boolean;
  /** Nomes resolvidos pela RPC na imobiliária da venda (não vêm de teams/profiles da sessão). */
  corretores_nomes?: string[];
  lideres_nomes?: string[];
};
export type CursorUnificada = { updated_at: string; id: string } | null;
export type PaginaUnificada = {
  rows: VendaUnificada[];
  proximoCursor: CursorUnificada;
  total_count: number | null;
  total_limitado: boolean;
  total_valor: number;
};

export type FiltrosUnificada = {
  status?: string;
  statuses?: string[];
  desde?: string;
  ate?: string;
  q?: string;
  corretorIds?: string[];
  midia?: string;
  pagamento?: string;
  soMinhaVez?: boolean;
};

type Resposta = {
  rows?: Array<Record<string, unknown>>;
  proximo_cursor?: { updated_at?: string; id?: string } | null;
  total_count?: number | null;
  total_limitado?: boolean;
  total_valor?: number | string | null;
};

const nomesDe = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((c) =>
          c && typeof c === "object" ? ((c as { nome?: unknown }).nome as string) : null,
        )
        .map((n) => n || "—")
    : [];

export function montarFiltrosUnificada(f: FiltrosUnificada, limite: number, contar: boolean) {
  const out: Record<string, unknown> = { limite, contar };
  if (f.status) out.status = f.status;
  if (f.statuses) out.statuses = f.statuses;
  if (f.desde) out.desde = f.desde;
  if (f.ate) out.ate = f.ate;
  if (f.q?.trim()) out.q = f.q.trim();
  if (f.corretorIds) out.corretor_ids = f.corretorIds;
  if (f.midia) out.midia = f.midia;
  if (f.pagamento) out.pagamento = f.pagamento;
  if (f.soMinhaVez) out.so_minha_vez = true;
  return out;
}

export function adaptarPaginaUnificada(raw: unknown): PaginaUnificada {
  const r = (raw ?? {}) as Resposta;
  const rows = (r.rows ?? []).map((x) => {
    const corretores = nomesDe(x.corretores);
    const lideres = nomesDe(x.lideres);
    return {
      ...x,
      corretores_nomes: corretores,
      lideres_nomes: lideres,
    } as unknown as VendaUnificada;
  });
  const c = r.proximo_cursor;
  return {
    rows,
    proximoCursor: c && c.updated_at && c.id ? { updated_at: c.updated_at, id: c.id } : null,
    total_count: typeof r.total_count === "number" ? r.total_count : null,
    total_limitado: r.total_limitado === true,
    total_valor: Number(r.total_valor) || 0,
  };
}

export async function fetchVendasUnificada(params: {
  cursor: CursorUnificada;
  limite: number;
  filtros: FiltrosUnificada;
  org?: string | null;
  contar?: boolean;
  signal?: AbortSignal;
}): Promise<PaginaUnificada> {
  const consulta = supabase.rpc(
    "vendas_lista_unificada" as never,
    {
      _cursor: params.cursor,
      _filtros: montarFiltrosUnificada(params.filtros, params.limite, params.contar ?? true),
      _org: params.org ?? null,
    } as never,
  );
  const { data, error } = await (params.signal ? consulta.abortSignal(params.signal) : consulta);
  if (error) throw error;
  return adaptarPaginaUnificada(data);
}

/** Texto do contador: "N vendas encontradas · somando as N imobiliárias" / "· só UE3". */
export function textoContadorUnificada(opts: {
  total: number;
  limitado: boolean;
  totalImobiliarias: number;
  siglaFiltrada: string | null;
}): { principal: string; complemento: string } {
  const n = opts.limitado ? `mais de ${opts.total}` : String(opts.total);
  const plural = !opts.limitado && opts.total === 1 ? "venda encontrada" : "vendas encontradas";
  return {
    principal: `${n} ${plural}`,
    complemento: opts.siglaFiltrada
      ? `· só ${opts.siglaFiltrada}`
      : `· somando as ${opts.totalImobiliarias} imobiliárias`,
  };
}

/* "Mais usadas por você": contagem local (só neste navegador), sem dado pessoal. */
const CHAVE_USO = "adm-max:vendas-imob-uso:v1";
export function lerUsoImobiliarias(local: Storage | null): Record<string, number> {
  try {
    const raw = local?.getItem(CHAVE_USO);
    const x = raw ? (JSON.parse(raw) as unknown) : null;
    return x && typeof x === "object" ? (x as Record<string, number>) : {};
  } catch {
    return {};
  }
}
export function registrarUsoImobiliaria(local: Storage | null, id: string) {
  try {
    const uso = lerUsoImobiliarias(local);
    uso[id] = (uso[id] ?? 0) + 1;
    local?.setItem(CHAVE_USO, JSON.stringify(uso));
  } catch {
    // sem armazenamento: só não lembra as mais usadas
  }
}
export function maisUsadas(imobs: ImobiliariaLista[], uso: Record<string, number>, n = 3) {
  return imobs
    .filter((i) => (uso[i.id] ?? 0) > 0)
    .sort((a, b) => (uso[b.id] ?? 0) - (uso[a.id] ?? 0) || a.sigla.localeCompare(b.sigla))
    .slice(0, n);
}
