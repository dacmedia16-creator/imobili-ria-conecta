import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod/v4";
import { supabase } from "@/integrations/supabase/client";
import { hojeSP } from "./crm";
import { ErroVenda } from "./crm-venda-db";
import { PAPEIS_PAINEL } from "./leads";
import { carregarOpcoes } from "./leads-db";

const db = supabase as unknown as SupabaseClient;
const quantidade = z.int().nonnegative();
const id = z.guid().toLowerCase();
const grupo = z
  .strictObject({
    responsavel_id: id,
    quentes: quantidade,
    atrasados_quentes: quantidade,
    sem_proximo_quentes: quantidade,
  })
  .refine((g) => g.atrasados_quentes + g.sem_proximo_quentes <= g.quentes);
const envelope = z.strictObject({
  hoje_sp: z.iso.date(),
  total_grupos: quantidade,
  grupos: z.array(grupo),
});
const unidades = z.array(z.object({ organization_id: id, atual: z.boolean() }));
export type Grupo = z.infer<typeof grupo>;
export type TransacaoGestao = "todos" | "venda";

// O contexto da tela pode ainda conter os papéis da sessão anterior. Não consultar G
// só por eles. A F1 repete as guardas e aplica a RLS antes de agrupar, inclusive no foco.
export async function acessoGestao(sessao: Session, signal: AbortSignal) {
  const [crm, papel, vinculos] = await Promise.all([
    db.rpc("crm_enabled").abortSignal(signal), // inclui Leads
    db.rpc("has_any_role", { _user_id: sessao.user.id, _roles: PAPEIS_PAINEL }).abortSignal(signal),
    db.rpc("minhas_unidades").abortSignal(signal),
  ]);
  if (crm.error || papel.error || vinculos.error) throw new ErroVenda("acesso");
  const lista = unidades.safeParse(vinculos.data);
  if (!lista.success || typeof crm.data !== "boolean" || typeof papel.data !== "boolean")
    throw new ErroVenda("formato");
  if (!crm.data || !papel.data) return null;
  const atuais = lista.data.filter((u) => u.atual);
  if (atuais.length !== 1) return null;
  await conferirSessao(sessao);
  return atuais[0].organization_id;
}

async function conferirSessao(sessao: Session) {
  const { data, error } = await db.auth.getSession();
  if (
    error ||
    data.session?.user.id !== sessao.user.id ||
    data.session.access_token !== sessao.access_token ||
    !sessao.expires_at ||
    sessao.expires_at * 1000 <= Date.now()
  )
    throw new ErroVenda("sessao");
}

// Uma resposta escalar completa, não uma página de leads. Nunca repassar objeto
// de erro ou conteúdo da resposta. A F1 já registra operação, correlação, org e duração.
export async function lerGestao(transacao: TransacaoGestao, signal: AbortSignal) {
  const { data, error } = await db
    .rpc("crm_venda_quentes_por_corretor", { _transacao: transacao })
    .abortSignal(signal);
  if (error) throw new ErroVenda(error.code);
  const r = envelope.safeParse(data);
  if (!r.success) throw new ErroVenda("formato");
  const { grupos, total_grupos, hoje_sp } = r.data;
  if (
    hoje_sp !== hojeSP() ||
    grupos.length !== total_grupos ||
    new Set(grupos.map((g) => g.responsavel_id)).size !== total_grupos
  )
    throw new ErroVenda("recorte");
  return grupos;
}

export async function confirmarContexto(sessao: Session, org: string, signal: AbortSignal) {
  const { data, error } = await db.rpc("current_org_id").abortSignal(signal);
  if (error || data !== org) throw new ErroVenda("unidade");
  await conferirSessao(sessao);
}

export async function nomesGestao() {
  const { responsaveis } = await carregarOpcoes();
  const nomes = new Map<string, string>();
  for (const p of responsaveis) {
    if (!id.safeParse(p?.id).success || typeof p.nome !== "string" || !p.nome.trim()) continue;
    const chave = p.id.toLowerCase();
    if (nomes.has(chave)) throw new ErroVenda("nomes");
    nomes.set(chave, p.nome.trim());
  }
  return nomes;
}
