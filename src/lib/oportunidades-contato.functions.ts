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

/** DDDs que existem no Brasil (Anatel). */
const DDDS = new Set(
  [
    "11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38",
    "41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69",
    "71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99",
  ]
    .join(" ")
    .split(" "),
);

/**
 * Formato nacional brasileiro, com ou sem o DDI 55 (e com ou sem o 0 de longa distância):
 * DDD que existe + celular (9 dígitos começando com 9) ou fixo (8 dígitos começando com 2 a 5).
 * Devolve só os dígitos nacionais (DDD + número) ou null → "chame pelo grupo".
 * Conferir o formato NÃO garante que o número tem WhatsApp; isso só o próprio WhatsApp sabe.
 */
export function telefoneNacional(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  else if (d.length >= 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length !== 10 && d.length !== 11) return null;
  if (!DDDS.has(d.slice(0, 2))) return null;
  const numero = d.slice(2);
  if (numero.length === 9 ? numero[0] !== "9" : !/^[2-5]/.test(numero)) return null;
  if (/^(\d)\1+$/.test(numero)) return null; // 99999-9999, 0000-0000…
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
    const fone = p && p.ativo !== false ? telefoneNacional(p.telefone) : null;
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
