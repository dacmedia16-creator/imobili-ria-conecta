/**
 * Metas 2027 · Acompanhar — LEITURA (fatia F3; SPEC t_b487d1eb §5–§8). Só busca e confere o formato das RPCs e monta a
 * entrada do cálculo puro (src/lib/metas-2027/acompanhar.ts, F2). Nenhuma conta de meta/ritmo/farol aqui.
 *
 * Fontes (todas com o login de quem olha; o banco recorta o escopo por metas_equipe_escopo e recusa os demais com 42501):
 * - metas_equipe_planos(_ano)            → pessoas do escopo, equipes e a meta original (meta oficial gravada).
 * - metas_quadro_ajustes_ler(_ano)       → meta da imobiliária (ajuste); NULL = sem ajuste.
 * - metas_equipe_realizado(_inicio,_fim) → ✅ concluído de 01/01/2027 até hoje (dia de SP), limitado a 31/12/2027.
 * - metas_acompanhar_andamento()         → ⏳ em andamento (F1).
 * Antes de 01/01/2027 (planoVigente = false) as duas últimas NÃO são chamadas: a tela só mostra a meta (e nunca envia
 * intervalo invertido ao banco).
 * Qualquer resposta fora do contrato = erro com "Tentar de novo" — nunca vira lista vazia nem zero.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { ANO_PLANO } from "@/lib/meu-plano-2027/telas";
import { planoVigente } from "@/lib/meu-plano-2027/vigencia";
import { contaNaMeta, planoComSelo } from "@/lib/metas-2027/consolidado";
import {
  normalizarRealizadoRpc,
  type EquipeRpc,
  type RealizadoRpc,
} from "@/lib/metas-2027/painel-gestor";
import type { AjusteMetas, AndamentoPessoa, PessoaAcompanhar } from "@/lib/metas-2027/acompanhar";
import {
  FormatoInesperado,
  normalizarAjustesRpc,
  validarPlanosRpc,
  type AjusteRpc,
} from "./CorretorXImobiliariaCalc";

export type DadosAcompanhar = {
  hoje: string;
  vigente: boolean;
  /** true = diretoria (imobiliária inteira); false = gestor/TL (só a própria equipe). */
  todas: boolean;
  equipes: Pick<EquipeRpc, "id" | "nome">[];
  pessoas: PessoaAcompanhar[];
  real: RealizadoRpc;
  andamento: Map<string, AndamentoPessoa>;
};

/** Erro do banco (PostgREST) preservando o código (42501 = sem permissão). */
export class ErroLeitura extends Error {
  constructor(
    readonly code: string | null,
    readonly rpc: string,
  ) {
    super(`Falha ao ler ${rpc}`);
    this.name = "ErroLeitura";
  }
}

const ehObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const numeroOk = (v: unknown) =>
  (typeof v === "number" && Number.isFinite(v)) ||
  (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
const texto = (v: unknown) => typeof v === "string" && v !== "";
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

/** Data civil aaaa-mm-dd que existe no calendário (o banco devolve `date`). Qualquer outra coisa = fora do contrato. */
export const dataCivilOk = (v: unknown): boolean => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [a, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/**
 * Confere metas_equipe_realizado antes do normalizador legado (que transforma null em listas vazias, chave ausente em
 * zero e `conta_equipe` ausente em true). Contrato da RPC canônica:
 * - `comissao`: chave OBRIGATÓRIA; número ou null. Null é legítimo (sum de occurrence_commissions.valor só com valores
 *   nulos) e conta como comissão zero, como no consumidor legado — a venda continua valendo em Transações e VGV.
 * - `venda_em` / `aprovada_em`: data civil válida (aaaa-mm-dd). Data inválida seria descartada em silêncio no recorte.
 * - `conta_equipe`: booleano obrigatório (false = coordenador de lançamento, fora do total da equipe).
 */
export function validarRealizadoRpc(x: unknown): RealizadoRpc {
  const errado = () => new FormatoInesperado("do realizado");
  if (!ehObj(x) || typeof x.captacoes_ligadas !== "boolean") throw errado();
  if (!Array.isArray(x.vendas) || !Array.isArray(x.captacoes)) throw errado();
  for (const v of x.vendas) {
    if (!ehObj(v) || !texto(v.sale_id) || !texto(v.user_id) || !dataCivilOk(v.venda_em))
      throw errado();
    // Só null explícito é aceito: chave ausente (undefined) cai em !numeroOk e vira erro, nunca zero.
    if (v.comissao !== null && !numeroOk(v.comissao)) throw errado();
    if (!numeroOk(v.vgv) || !numeroOk(v.lados)) throw errado();
    if (typeof v.conta_equipe !== "boolean") throw errado();
  }
  for (const c of x.captacoes)
    if (!ehObj(c) || !texto(c.capture_id) || !texto(c.user_id) || !dataCivilOk(c.aprovada_em))
      throw errado();
  return normalizarRealizadoRpc(x);
}

/**
 * Confere metas_acompanhar_andamento: uma linha por pessoa do escopo (a mesma guarda dos planos). Pessoa do escopo sem
 * linha = resposta incompleta (erro), nunca "andamento zero". Captações: número com o módulo ligado, null desligado.
 */
export function validarAndamentoRpc(
  x: unknown,
  idsEscopo: readonly string[],
): Map<string, AndamentoPessoa> {
  const errado = () => new FormatoInesperado("do andamento");
  if (!ehObj(x) || typeof x.captacoes_ligadas !== "boolean" || !Array.isArray(x.pessoas))
    throw errado();
  const ligadas = x.captacoes_ligadas;
  const m = new Map<string, AndamentoPessoa>();
  for (const p of x.pessoas) {
    if (!ehObj(p) || !texto(p.user_id) || m.has(p.user_id as string)) throw errado();
    if (!numeroOk(p.comissao) || !numeroOk(p.vendas) || !numeroOk(p.vgv)) throw errado();
    if (ligadas ? !numeroOk(p.captacoes) : p.captacoes !== null) throw errado();
    m.set(p.user_id as string, {
      user_id: p.user_id as string,
      comissao: Number(p.comissao),
      vendas: Number(p.vendas),
      vgv: Number(p.vgv),
      captacoes: ligadas ? Number(p.captacoes) : null,
    });
  }
  for (const id of idsEscopo) if (!m.has(id)) throw errado();
  return m;
}

/** Ajuste da imobiliária (colunas do quadro) → indicadores do Acompanhar. Coluna NULL = sem ajuste. */
export function ajusteDoQuadro(a: AjusteRpc | undefined): AjusteMetas | null {
  if (!a) return null;
  return {
    comissao: num(a.vgc),
    captacoes: num(a.captacoes),
    vendas: num(a.transacoes),
    vgv: num(a.vgv),
  };
}

/** Limite do Concluído: hoje (SP), nunca depois de 31/12 do ano do plano. */
export const fimDoConcluido = (hoje: string) =>
  hoje > `${ANO_PLANO}-12-31` ? `${ANO_PLANO}-12-31` : hoje;

type Resp = { data: unknown; error: { code?: string | null } | null };
const conferir = (r: Resp, rpc: string) => {
  if (r.error) throw new ErroLeitura(r.error.code ?? null, rpc);
  return r.data;
};

export async function lerAcompanhar(db: SupabaseClient, hoje: string): Promise<DadosAcompanhar> {
  const vigente = planoVigente(hoje);
  const [pl, aj, ra, an] = await Promise.all([
    db.rpc("metas_equipe_planos", { _ano: ANO_PLANO }) as unknown as Promise<Resp>,
    db.rpc("metas_quadro_ajustes_ler", { _ano: ANO_PLANO }) as unknown as Promise<Resp>,
    vigente
      ? (db.rpc("metas_equipe_realizado", {
          _inicio: `${ANO_PLANO}-01-01`,
          _fim: fimDoConcluido(hoje),
        }) as unknown as Promise<Resp>)
      : null,
    vigente ? (db.rpc("metas_acompanhar_andamento", {}) as unknown as Promise<Resp>) : null,
  ]);
  const planos = validarPlanosRpc(conferir(pl, "metas_equipe_planos"));
  const ajustes = normalizarAjustesRpc(conferir(aj, "metas_quadro_ajustes_ler"));
  const vistos = new Set<string>();
  const pessoas: PessoaAcompanhar[] = [];
  for (const p of planos.pessoas) {
    if (vistos.has(p.user_id)) continue;
    vistos.add(p.user_id);
    // Regra única do selo: só a meta oficial GRAVADA dentro do limite conta (a conferir fica sem original).
    const x = p.tem_plano
      ? planoComSelo({
          respostas: p.respostas,
          assinadoEm: p.assinado_em,
          metaOficial: p.meta_oficial,
          metaOficialEm: p.meta_oficial_em,
        })
      : planoComSelo(null);
    pessoas.push({
      userId: p.user_id,
      nome: p.nome?.trim() || "Sem nome",
      teamId: p.team_id,
      original: contaNaMeta(x.selo) ? x.meta : null,
      ajuste: ajusteDoQuadro(ajustes.get(p.user_id)),
    });
  }
  const real = ra
    ? validarRealizadoRpc(conferir(ra, "metas_equipe_realizado"))
    : { captacoes_ligadas: false, vendas: [], captacoes: [] };
  const andamento = an
    ? validarAndamentoRpc(
        conferir(an, "metas_acompanhar_andamento"),
        pessoas.map((p) => p.userId),
      )
    : new Map<string, AndamentoPessoa>();
  return {
    hoje,
    vigente,
    todas: planos.todas,
    equipes: planos.equipes.map((e) => ({ id: e.id, nome: e.nome })),
    pessoas,
    real,
    andamento,
  };
}
