// Chamadas da F2 (tela do corretor) da aprovação automática da captação manual (cartão t_e37cca2b).
// Nenhuma delas envia data: o banco grava em signed_on a data da leitura vigente (exclusive_auto_leitura), no servidor,
// na mesma transação do envio.
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { TelaAuto } from "./captacao-auto-textos";

const db = () => supabase as unknown as SupabaseClient;
const check = (error: { message: string; code?: string } | null) => {
  if (error) throw Object.assign(new Error(error.message), { code: error.code ?? "" });
};

/**
 * Modo da imobiliária + avaliação (só em `valendo`).
 * Falha NÃO vira `so_registrar`: devolve "erro" e a tela oferece "Tentar de novo" (sem envio às cegas).
 */
export async function lerTelaAuto(
  captureId: string,
  client: SupabaseClient = db(),
): Promise<TelaAuto | "erro"> {
  try {
    const { data, error } = await client.rpc("exclusive_auto_tela", { _id: captureId });
    // Função ausente (migration da F2 ainda não aplicada) PROVA que não há 'valendo': tela de hoje.
    if (error && (error.code === "PGRST202" || error.code === "42883"))
      return { modo: "so_registrar", manual: true, data_travada: false, avaliacao: null };
    if (error || !data || typeof data !== "object") return "erro";
    const t = data as TelaAuto;
    if (!["desligado", "so_registrar", "valendo"].includes(t.modo)) return "erro";
    return t;
  } catch {
    return "erro";
  }
}

/** Caso (a): o corretor digita a data que aparece no contrato (vira data_fonte='corretor', selo G7). */
export async function informarDataAuto(
  captureId: string,
  date: string,
  client: SupabaseClient = db(),
) {
  const { error } = await client.rpc("exclusive_auto_informar_data", {
    _id: captureId,
    _date: date,
  });
  check(error);
}

export type ResultadoEnvioAuto = { status: string; destino: string | null };

const resultado = (data: unknown): ResultadoEnvioAuto => {
  const r = (data ?? {}) as Partial<ResultadoEnvioAuto>;
  return { status: String(r.status ?? ""), destino: r.destino ?? null };
};

/** Enviar (valendo): só o id. O banco reavalia, recusa bloqueios a–d e grava a data da leitura. */
export async function enviarAuto(
  captureId: string,
  client: SupabaseClient = db(),
): Promise<ResultadoEnvioAuto> {
  const { data, error } = await client.rpc("exclusive_auto_enviar", { _id: captureId });
  check(error);
  return resultado(data);
}

/**
 * "Enviar para o gestor" (e "A data está errada" com dataErrada=true + o id do contrato mostrado na tela).
 * Nenhuma data no payload.
 */
export async function enviarAoGestorAuto(
  captureId: string,
  dataErrada: boolean,
  documentId: string | null,
  client: SupabaseClient = db(),
): Promise<ResultadoEnvioAuto> {
  const { data, error } = await client.rpc("exclusive_auto_enviar_gestor", {
    _id: captureId,
    _data_errada: dataErrada,
    _document_id: dataErrada ? documentId : null,
  });
  check(error);
  return resultado(data);
}
