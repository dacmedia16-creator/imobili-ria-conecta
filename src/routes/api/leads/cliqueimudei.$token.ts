import { createFileRoute } from "@tanstack/react-router";
import { receberLeadCliqueiMudei, rpcCliqueiMudeiReal } from "@/lib/leads-cliqueimudei.server";
import { dispararPrimeiraAuto } from "@/lib/leads-ia-retorno.server";

// Webhook de leads da Cliquei Mudei / Leads4Sales (t_9da5244f). URL: https://<app>/api/leads/cliqueimudei/<token>.
// O token vem do painel Leads -> Configurar -> Origens dos leads; o administrador manda a URL a
// contato@leads4sales.com.br, que ativa o envio. Sem página: só POST (o resto recebe 405).
export const Route = createFileRoute("/api/leads/cliqueimudei/$token")({
  server: {
    handlers: {
      // Lead gravado (200) -> 1ª mensagem automática em segundo plano (só onde a imobiliária ligou), como no Grupo ZAP.
      POST: async ({ request, params }) => {
        const res = await receberLeadCliqueiMudei(
          request,
          params.token,
          await rpcCliqueiMudeiReal(),
        );
        if (res.status === 200) await dispararPrimeiraAuto(request).catch(() => undefined);
        return res;
      },
      GET: () => new Response(null, { status: 405, headers: { allow: "POST" } }),
    },
  },
});
