import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod/v4";
import { supabase } from "@/integrations/supabase/client";
import { hojeSP } from "./crm";
import { ORIGENS_TODAS, type Lead } from "./leads";

const db = supabase as unknown as SupabaseClient;
const id = z.guid(); // O banco aceita uuid inclusive de integrações e registros legados.
const texto = z.string().nullable();
const instante = z.iso.datetime({ offset: true });
const revisao = z.int().nonnegative();
const temperatura = z.enum(["quente", "morno", "frio"]).nullable();
const item = z.strictObject({
  id,
  nome: z.string(),
  origem: z.enum(ORIGENS_TODAS),
  mensagem: texto,
  etapa: z.enum(["novo", "em_atendimento", "visita_agendada", "proposta", "ganho", "perdido"]),
  etapa_em: instante,
  responsavel_id: id,
  atribuido_em: instante.nullable(),
  capture_id: id.nullable(),
  captador_id: id.nullable(),
  motivo_perda_id: id.nullable(),
  motivo_perda_obs: texto,
  created_at: instante,
  updated_at: instante,
  aceito_em: instante.nullable(),
  ultima_interacao_em: instante.nullable(),
  no_banco_desde: instante.nullable(),
  simulado: z.boolean(),
  anuncio_codigo: texto,
  anuncio_portal_id: texto,
  portal_tipo: texto,
  portal_temperatura: z.enum(["alta", "media", "baixa"]).nullable(),
  portal_transacao: z.enum(["venda", "aluguel"]).nullable(),
  funil: z.literal("venda"),
  proximo_contato_em: z.iso.date().nullable(),
  proximo_contato_motivo: texto,
  sale_id: id.nullable(),
  capture_convertida_id: id.nullable(),
  convertido_em: instante.nullable(),
  arquivado_em: z.null(),
  imovel_interesse: texto,
  temperatura,
  revisao,
  pode_classificar: z.boolean(),
});
const envelope = z.strictObject({
  hoje_sp: z.iso.date(),
  total: z.int().nonnegative(),
  itens: z.array(item),
});
const marca = z.strictObject({ lead_id: id, temperatura, revisao });
export type Temperatura = z.infer<typeof temperatura>;
export type Venda = Lead & z.infer<typeof item>;
export class ErroVenda extends Error {
  constructor(readonly codigo: string) {
    super("Não foi possível confirmar os dados do CRM.");
  }
}

// A F1 registra início/fim com organização e correlação no servidor. Não repassar
// mensagens do transporte nem objetos do validador (contêm o cartão inteiro).
export async function quadroVenda(meuId: string) {
  const { data, error } = await db.rpc("crm_venda_quadro");
  if (error) throw new ErroVenda(error.code);
  const r = envelope.safeParse(data);
  if (!r.success) throw new ErroVenda("formato");
  const { total, itens, hoje_sp } = r.data;
  if (
    hoje_sp !== hojeSP() ||
    itens.length !== total ||
    new Set(itens.map((l) => l.id)).size !== total ||
    itens.some(
      (l) =>
        l.responsavel_id !== meuId ||
        (l.revisao === 0 && l.temperatura !== null) ||
        (l.pode_classificar &&
          (!l.aceito_em || l.no_banco_desde || l.etapa === "ganho" || l.etapa === "perdido")),
    )
  )
    throw new ErroVenda("recorte");
  return itens;
}
export async function classificar(l: Venda, valor: Temperatura) {
  if (!l.pode_classificar || !temperatura.safeParse(valor).success) throw new ErroVenda("22023");
  const { data, error } = await db.rpc("crm_venda_temperatura_definir", {
    _lead: l.id,
    _temperatura: valor,
    _revisao: l.revisao,
    _atribuido_em: l.atribuido_em,
  });
  if (error) throw new ErroVenda(error.code);
  const r = marca.safeParse(data);
  if (
    !r.success ||
    r.data.lead_id !== l.id ||
    r.data.temperatura !== valor ||
    r.data.revisao !== l.revisao + Number(valor !== l.temperatura)
  )
    throw new ErroVenda("confirmacao");
  return r.data;
}

// Reservados ficam fora também da carga legada. Não converter erro em lista vazia.
export async function reservadosCrm() {
  const dono = await db.rpc("lead_reativo_sou_dono");
  if (dono.error || typeof dono.data !== "boolean") throw new ErroVenda("reativacao");
  if (!dono.data) return new Set<string>();
  const { data, error } = await db.rpc("lead_reativo_pagina");
  const r = z.array(z.object({ id })).safeParse(data);
  if (error || !r.success) throw new ErroVenda("reativacao");
  return new Set(r.data.map((l) => l.id));
}

// Uma linha no máximo por ID. O total exato distingue omissão pela RLS de truncamento.
const contato = z.object({ id, telefone: texto, email: texto });
const resumo = z
  .strictObject({
    lead_id: id,
    total: z.int().positive(),
    concluidas: z.int().nonnegative(),
    proximo_prazo: z.iso.date().nullable(),
  })
  .refine((r) => r.concluidas <= r.total && (r.concluidas < r.total || !r.proximo_prazo));
export async function emLotes<T>(
  ids: string[],
  limite: number,
  ler: (lote: string[]) => Promise<T[]>,
) {
  const unicos = [...new Set(ids.filter(Boolean))];
  const dados: T[] = [];
  for (let i = 0; i < unicos.length; i += limite)
    dados.push(...(await ler(unicos.slice(i, i + limite))));
  return dados;
}
function complemento<T>(ids: string[], rpc: string, tipo: z.ZodType<T>, chave: (r: T) => string) {
  return emLotes(ids, 500, async (lote) => {
    const { data, error, count } = await db.rpc(rpc, { _ids: lote }, { count: "exact" });
    const r = z.array(tipo).safeParse(data);
    if (error || !r.success || count !== r.data.length) throw new ErroVenda("incompleto");
    const esperados = new Set(lote);
    if (r.data.some((x) => !esperados.delete(chave(x)))) throw new ErroVenda("inconsistente");
    return r.data;
  });
}
export const contatosCrm = (ids: string[]) =>
  complemento(ids, "lead_contatos", contato, (x) => x.id);
export const tarefasCrm = (ids: string[]) =>
  complemento(ids, "lead_tarefas_resumo", resumo, (x) => x.lead_id);
