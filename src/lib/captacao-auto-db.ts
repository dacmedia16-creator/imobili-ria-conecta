// Chamadas da F2 (tela do corretor) da aprovação automática da captação manual (cartão t_e37cca2b).
// Nenhuma delas envia a data lida: o banco usa só a leitura gravada pelo servidor (exclusive_auto_leitura).
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { TelaAuto } from "./captacao-auto-textos";

const db = () => supabase as unknown as SupabaseClient;
const check = (error: { message: string; code?: string } | null) => {
  if (error) throw Object.assign(new Error(error.message), { code: error.code ?? "" });
};

/** Modo da imobiliária + avaliação (só em `valendo`). Falha => null (a tela fica a de hoje). */
export async function lerTelaAuto(captureId: string, client: SupabaseClient = db()) {
  const { data, error } = await client.rpc("exclusive_auto_tela", { _id: captureId });
  if (error || !data || typeof data !== "object") return null;
  return data as TelaAuto;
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

/** "Enviar para o gestor" (e "A data está errada" com dataErrada=true). Só o id e a marca: nenhuma data. */
export async function enviarAoGestorAuto(
  captureId: string,
  dataErrada: boolean,
  client: SupabaseClient = db(),
) {
  const { error } = await client.rpc("exclusive_auto_enviar_gestor", {
    _id: captureId,
    _data_errada: dataErrada,
  });
  check(error);
}
