// Visita do Visita MAX sem captação (t_ed5bc39b; migration 20270510120000).
// O banco guarda a visita como "pendente" e decide quem vê (corretor da visita e líder), imobiliária e módulo.
// Aqui só se lê em lista fechada e se chamam as 3 RPCs com o login de quem está na tela.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as unknown as SupabaseClient;

export type VisitaPendente = {
  fichaId: string;
  data: string; // AAAA-MM-DD
  endereco: string | null;
  corretorId: string | null;
  corretorNome: string | null;
  minha: boolean;
};

export type CaptacaoCandidata = {
  captacaoId: string;
  endereco: string | null;
  bairro: string | null;
  codigo: string | null;
  sugerida: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function lerVisitasPendentes(bruto: unknown): VisitaPendente[] {
  if (!Array.isArray(bruto)) return [];
  const saida: VisitaPendente[] = [];
  for (const x of bruto) {
    const o = obj(x);
    const id = txt(o?.ficha_id);
    if (!o || !id || !UUID.test(id)) continue;
    saida.push({
      fichaId: id,
      data: txt(o.data_visita) ?? "",
      endereco: txt(o.endereco),
      corretorId: txt(o.corretor_id),
      corretorNome: txt(o.corretor_nome),
      minha: o.minha === true,
    });
  }
  return saida;
}

export function lerCandidatas(bruto: unknown): CaptacaoCandidata[] {
  if (!Array.isArray(bruto)) return [];
  const saida: CaptacaoCandidata[] = [];
  for (const x of bruto) {
    const o = obj(x);
    const id = txt(o?.captacao_id);
    if (!o || !id || !UUID.test(id)) continue;
    saida.push({
      captacaoId: id,
      endereco: txt(o.endereco),
      bairro: txt(o.bairro),
      codigo: txt(o.codigo),
      sugerida: o.sugerida === true,
    });
  }
  return saida;
}

/** "2026-12-16" -> "16/12/2026". Qualquer outra coisa volta como veio. */
export function dataBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Texto do alerta em "O que fazer hoje". */
export function textoAlertaVisitas(itens: VisitaPendente[]): string {
  const n = itens.length;
  const deLiderados = itens.filter((v) => !v.minha).length;
  const base =
    n === 1
      ? "1 visita do Visita MAX sem captação ligada"
      : `${n} visitas do Visita MAX sem captação ligada`;
  return deLiderados > 0 && deLiderados === n ? `${base} (do seu time)` : base;
}

/** Linha curta de uma captação na lista de escolha: "Rua X, 10 · Bairro · 123456". */
export function rotuloCandidata(c: CaptacaoCandidata): string {
  return [c.endereco ?? "Endereço não informado", c.bairro, c.codigo].filter(Boolean).join(" · ");
}

async function rpc<T>(nome: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(nome, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const listarVisitasPendentes = async (): Promise<VisitaPendente[]> =>
  lerVisitasPendentes(await rpc<unknown>("visitas_pendentes_ligacao", { _estado: "pendente" }));

export const buscarCaptacoesDaVisita = async (
  fichaId: string,
  busca: string | null,
): Promise<CaptacaoCandidata[]> =>
  lerCandidatas(
    await rpc<unknown>("visita_captacoes_buscar", { _ficha: fichaId, _q: busca?.trim() || null }),
  );

export const ligarVisita = (fichaId: string, captacaoId: string) =>
  rpc<unknown>("visita_sem_captacao_decidir", {
    _ficha: fichaId,
    _acao: "ligar",
    _captacao: captacaoId,
  });

export const marcarVisitaDeTerceiro = (fichaId: string) =>
  rpc<unknown>("visita_sem_captacao_decidir", { _ficha: fichaId, _acao: "terceiro" });
