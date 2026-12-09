import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { whatsappLink } from "@/lib/owner-feedback";
import { mensagemContato, paresDoViewer, primeiroNome } from "@/lib/oportunidades-contato";

/** Resposta do clique: só a URL pronta, ou o aviso "chame pelo grupo". Nunca o telefone solto. */
export type RespostaContato = { status: "ok"; url: string } | { status: "sem_telefone" };

const ID = /^[0-9a-zA-Z_-]{1,64}$/;

/** Validador da entrada: dois ids curtos (post do cartão e linha do par). */
export function validarEntradaContato(input: unknown): { postId: string; targetId: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  if (typeof o.postId !== "string" || typeof o.targetId !== "string")
    throw new Error("Pedido inválido.");
  if (!ID.test(o.postId) || !ID.test(o.targetId)) throw new Error("Pedido inválido.");
  return { postId: o.postId, targetId: o.targetId };
}

/** Telefone que o WhatsApp aceita: 10 a 13 dígitos (com ou sem 55). Senão, "chame pelo grupo". */
function telefoneValido(raw: string | null | undefined): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (d.length < 10 || d.length > 13) return null;
  if (d.length > 11 && !d.startsWith("55")) return null;
  return d;
}

/**
 * "Falar com o corretor" (F2, SPEC t_041fa6ab §3.6; D7, D8, D12). Chamado SÓ no clique.
 * 1. O banco diz a imobiliária e o módulo pelo JWT de quem clica (opportunity_viewer).
 * 2. Refaz o mesmo cruzamento do mural (vencido, "não encaixa" e mesmo autor ficam de fora).
 * 3. Exige que a pessoa seja PARTE do par (autor de um dos posts ou dono da captação). Staff que
 *    não é parte NÃO passa (D7): ser gestor não dá telefone de ninguém.
 * 4. Só então lê profiles.telefone do OUTRO lado, da mesma imobiliária e ativo, e devolve a URL
 *    do wa.me com a mensagem aprovada. Sem cadastro, inativo ou telefone inválido → sem_telefone.
 * Nada é gravado nem enviado: o corretor lê a mensagem e aperta enviar no WhatsApp.
 */
export const contatoDoEncaixe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(validarEntradaContato)
  .handler(async ({ data, context }): Promise<RespostaContato> => {
    const negado = () => new Error("Você não faz parte deste encaixe.");
    const user = context.supabase as unknown as SupabaseClient;
    const { data: v, error: vErr } = await user.rpc("opportunity_viewer");
    if (vErr) throw new Error("Não foi possível conferir o acesso ao mural.");
    const viewer = (Array.isArray(v) ? v[0] : v) as { org_id: string | null } | null;
    if (!viewer?.org_id) throw negado();
    const orgId = viewer.org_id;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { lerMuralDaOrg } = await import("@/lib/oportunidades-mural.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const { posts, captures, hidden } = await lerMuralDaOrg(admin, orgId);
    const par = paresDoViewer(posts, captures, hidden, context.userId).find(
      (p) => p.cartao === data.postId && p.linha === data.targetId,
    );
    if (!par) throw negado();
    if (!par.outroId) return { status: "sem_telefone" };

    const { data: perfil, error: pErr } = await admin
      .from("profiles")
      .select("telefone,ativo")
      .eq("organization_id", orgId)
      .eq("id", par.outroId)
      .maybeSingle();
    if (pErr) throw new Error("Não foi possível buscar o contato.");
    const p = perfil as { telefone: string | null; ativo: boolean | null } | null;
    const fone = p && p.ativo !== false ? telefoneValido(p.telefone) : null;
    if (!fone) return { status: "sem_telefone" };

    const texto = mensagemContato({
      euSou: par.euSou,
      nivel: par.nivel,
      nome: primeiroNome(par.outroNome),
      procura: par.procura,
      oferta: par.oferta,
    });
    return { status: "ok", url: whatsappLink(texto, fone) };
  });
