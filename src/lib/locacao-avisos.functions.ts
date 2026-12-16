import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { avisosSuprimidosNoContexto } from "@/lib/sale-notifications.functions";
import { EVENTOS_VEZ_LOCACAO, avisosLocacaoLigados } from "@/lib/locacao-avisos";
import { enviarFilaLocacao } from "@/lib/locacao-avisos.server";
import { assertSessaoPodeAgir } from "@/lib/impersonation-guard";

/**
 * Envia os avisos de WhatsApp pendentes DESTA locação ao corretor (t_8f09d406, item 7).
 * - Quem gera os avisos é o banco (gatilhos), com chave única por evento: o mesmo evento nunca vira dois avisos.
 * - Esta função é chamada pela tela logo depois de cada ação (enviar minuta, cobrar pendência, marcar ajuste,
 *   devolver, registrar andamento, agendar vistoria, registrar laudo). O banco confere se quem chamou vê a locação;
 *   só então o servidor reserva no máximo 5 avisos de até 24 h (os mais velhos expiram) e envia pelo MESMO ZionTalk
 *   das vendas (ZIONTALK_API_KEY). O envio em si está em locacao-avisos.server.ts, também usado pelos lembretes
 *   da vistoria (t_c3ea1b18).
 * - Reserva com "FOR UPDATE SKIP LOCKED": duas abas ao mesmo tempo não enviam o mesmo aviso.
 * - Sem ZIONTALK_API_KEY (dev/homologação) nada sai: os avisos ficam "pendente" e expiram em 24 h.
 */
export const enviarAvisosLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => z.object({ locacaoId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    // Trava geral (t_3194d2d4): desligada por padrão. Sai antes de reservar, então a fila fica "pendente".
    if (!avisosLocacaoLigados(process.env.LOCACAO_AVISOS_WHATSAPP))
      return { enviados: 0, falhas: 0, ignorados: 0, desligado: true };
    const user = context.supabase as unknown as SupabaseClient;
    const { data: pode, error } = await user.rpc("locacao_avisos_pode", { _id: data.locacaoId });
    if (error || pode !== true) return { enviados: 0, falhas: 0, ignorados: 0 };
    // Visão da plataforma (super-admin dentro de outra imobiliária): igual às vendas, não manda WhatsApp.
    if (await avisosSuprimidosNoContexto(context.supabase))
      return { enviados: 0, falhas: 0, ignorados: 0 };
    if (!process.env.ZIONTALK_API_KEY) return { enviados: 0, falhas: 0, ignorados: 0 };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    // F2A (t_cb2d39b9): a aba não consome avisos de mudança de vez (correcao_pre/reenvio_pre); eles saem só
    // na rodada interna (avisosVezRodada). Havendo um pendente nesta ficha, a aba não reserva nada.
    const deps = {
      rpc: (fn: string, args: Record<string, unknown>) => admin.rpc(fn, args),
      env: process.env as Record<string, string | undefined>,
    };
    const opcoes = {
      adiarVez: true,
      pendenteVez: async (id: string) => {
        const { data: linhas, error: e } = await admin
          .from("locacao_avisos")
          .select("id")
          .eq("locacao_id", id)
          .in("evento", [...EVENTOS_VEZ_LOCACAO])
          // Só o que ainda pode sair (24 h do F1); falha definitiva ou antiga não trava a aba.
          .in("status", ["pendente", "enviando"])
          .gte("criado_em", new Date(Date.now() - 24 * 3600 * 1000).toISOString())
          .limit(1);
        if (e) throw new Error("leitura");
        return (linhas ?? []).length > 0;
      },
    };
    return await enviarFilaLocacao(data.locacaoId, deps, opcoes);
  });
