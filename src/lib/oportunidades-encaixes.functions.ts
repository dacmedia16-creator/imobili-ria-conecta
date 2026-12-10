import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { encaixesVisiveis } from "@/lib/oportunidades";
import { contatosDoViewer, type MuralComContatos } from "@/lib/oportunidades-contato";

const VAZIO: MuralComContatos = { grupo: {}, equipe: {} };

/**
 * Encaixes do mural de Oportunidades que o usuário logado pode ver (t_6dd4a31b).
 *
 * Quem decide a imobiliária, o módulo ligado e se a pessoa é staff é o banco, com o JWT dela
 * (RPC opportunity_viewer: vazio = módulo desligado / sem imobiliária → nada). Só depois o
 * service_role lê posts (com o autor), captações e pares ocultos DAQUELA imobiliária, e o filtro
 * de envolvimento devolve a cada um só os pares de que ele faz parte. O captor_id e o autor dos
 * posts não saem do servidor.
 *
 * F2 (t_f58842a6): `contatos` diz, só nos pares de que a pessoa é PARTE, se o botão
 * "Falar com…" aparece ("falar") ou se o colega não tem cadastro ("grupo"). Telefone NUNCA vai
 * neste pacote: ele só é lido no clique, por contatoDoEncaixe.
 */
export const encaixesDoMural = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MuralComContatos> => {
    const user = context.supabase as unknown as SupabaseClient;
    const { data: v, error: vErr } = await user.rpc("opportunity_viewer");
    if (vErr) throw new Error("Não foi possível conferir o acesso ao mural.");
    const viewer = (Array.isArray(v) ? v[0] : v) as {
      org_id: string | null;
      is_staff: boolean;
    } | null;
    if (!viewer?.org_id) return VAZIO;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { lerMuralDaOrg } = await import("@/lib/oportunidades-mural.server");
    const { posts, captures, hidden } = await lerMuralDaOrg(
      supabaseAdmin as unknown as SupabaseClient,
      viewer.org_id,
    );
    const visiveis = encaixesVisiveis(posts, captures, hidden, {
      userId: context.userId,
      isStaff: viewer.is_staff === true,
    });
    const contatos = contatosDoViewer(posts, captures, hidden, context.userId);
    // Quem não é parte de nenhum par recebe o pacote de antes, sem a chave.
    return Object.keys(contatos).length ? { ...visiveis, contatos } : visiveis;
  });
