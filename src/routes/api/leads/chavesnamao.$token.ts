import { createFileRoute } from "@tanstack/react-router";
import { receberLeadChavesNaMao, rpcChavesReal } from "@/lib/leads-chavesnamao.server";
import { dispararPrimeiraAuto } from "@/lib/leads-ia-retorno.server";

// Webhook de leads do Chaves na Mão (t_11a77c19). URL: https://<app>/api/leads/chavesnamao/<token>.
// O token vem do painel Leads -> Configurar -> Origens dos leads; o administrador manda a URL ao atendimento do portal
// (atendimento@chavesnamao.com.br), que ativa o envio. Sem página: só POST (o resto recebe 405).
export const Route = createFileRoute("/api/leads/chavesnamao/$token")({
  server: {
    handlers: {
      // Lead gravado (200) -> 1ª mensagem automática em segundo plano (só onde a imobiliária ligou), como no Grupo ZAP.
      POST: async ({ request, params }) => {
        const res = await receberLeadChavesNaMao(request, params.token, await rpcChavesReal());
        if (res.status === 200) await dispararPrimeiraAuto(request).catch(() => undefined);
        return res;
      },
      GET: () => new Response(null, { status: 405, headers: { allow: "POST" } }),
    },
  },
});
