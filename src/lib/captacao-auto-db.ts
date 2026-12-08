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
 * Estado da tela quando não deu para ler a avaliação:
 * - "erro_valendo": o modo `valendo` está CONFIRMADO (exclusive_auto_modo), mas a avaliação falhou ou veio inválida.
 *   A tela oferece "Tentar de novo" e "Enviar para o gestor" (o banco reavalia; com avaliação indisponível vai ao
 *   gestor sem aprovar).
 * - "erro": não deu para saber o modo. Só "Tentar de novo" (nada de envio às cegas, nem o envio de hoje).
 */
export type TelaAutoFalha = "erro" | "erro_valendo";

const MODOS = ["desligado", "so_registrar", "valendo"];
const ehLista = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
const ehData = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v));

/** Confere o formato que a tela usa; qualquer coisa fora dele = retorno inválido (nunca vira modo legado). */
export function telaValida(d: unknown): d is TelaAuto {
  if (!d || typeof d !== "object") return false;
  const t = d as Record<string, unknown>;
  if (!MODOS.includes(t.modo as string) || typeof t.manual !== "boolean") return false;
  if (t.modo !== "valendo") return t.avaliacao === null || t.avaliacao === undefined;
  if (!t.manual) return true;
  const a = t.avaliacao as Record<string, unknown> | null;
  if (!a || typeof a !== "object") return false;
  return (
    ehLista(a.bloqueios) &&
    ehLista(a.avisos) &&
    ehLista(a.motivos_gestor) &&
    typeof a.tem_leitura === "boolean" &&
    ehData(a.data_base) &&
    ehData(a.vence_em)
  );
}

/** Modo confirmado pelo banco (função da F1, já em produção), ou null se não deu para confirmar. */
async function modoConfirmado(orgId: string, client: SupabaseClient): Promise<string | null> {
  try {
    const { data, error } = await client.rpc("exclusive_auto_modo", { _org: orgId });
    return !error && typeof data === "string" && MODOS.includes(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Modo da imobiliária + avaliação (só em `valendo`).
 * Falha ou retorno inválido de exclusive_auto_tela NÃO vira `so_registrar` por conta própria: o modo é confirmado
 * por exclusive_auto_modo. Confirmado `so_registrar`/`desligado` (inclusive banco sem a migration da F2) = tela de
 * hoje — e, mesmo que o modo mude no meio, o banco aplica as travas no envio de hoje em `valendo`.
 * Confirmado `valendo` = "erro_valendo"; sem confirmação = "erro".
 */
export async function lerTelaAuto(
  captureId: string,
  orgId: string | null | undefined,
  client: SupabaseClient = db(),
): Promise<TelaAuto | TelaAutoFalha> {
  try {
    const { data, error } = await client.rpc("exclusive_auto_tela", { _id: captureId });
    if (!error && telaValida(data)) return data;
  } catch {
    // segue para a confirmação do modo
  }
  const modo = orgId ? await modoConfirmado(orgId, client) : null;
  if (modo === "so_registrar" || modo === "desligado")
    return { modo, manual: true, data_travada: false, avaliacao: null };
  return modo === "valendo" ? "erro_valendo" : "erro";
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

/** Contrato e versão da leitura que estavam na tela quando o corretor tocou em "A data está errada". */
export type LeituraMostrada = { documentId: string | null; leituraEm: string | null };

/**
 * "Enviar para o gestor" (e "A data está errada" com a leitura MOSTRADA, fixada ao abrir a confirmação).
 * Nenhuma data de assinatura no payload.
 */
export async function enviarAoGestorAuto(
  captureId: string,
  mostrada: LeituraMostrada | null,
  client: SupabaseClient = db(),
): Promise<ResultadoEnvioAuto> {
  const { data, error } = await client.rpc("exclusive_auto_enviar_gestor", {
    _id: captureId,
    _data_errada: !!mostrada,
    _document_id: mostrada?.documentId ?? null,
    _leitura_em: mostrada?.leituraEm ?? null,
    _so_encaminhar: false,
  });
  check(error);
  return resultado(data);
}

/**
 * Saída do estado de erro da tela ("Enviar para o gestor" quando a conferência falhou): pedido EXPLÍCITO de análise
 * humana. O banco deixa a captação em 'enviada' e nunca aprova, mesmo que a conferência volte antes do toque.
 */
export async function encaminharAoGestorAuto(
  captureId: string,
  client: SupabaseClient = db(),
): Promise<ResultadoEnvioAuto> {
  const { data, error } = await client.rpc("exclusive_auto_enviar_gestor", {
    _id: captureId,
    _data_errada: false,
    _document_id: null,
    _leitura_em: null,
    _so_encaminhar: true,
  });
  check(error);
  return resultado(data);
}
