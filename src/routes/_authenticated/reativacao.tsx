import { createFileRoute, redirect } from "@tanstack/react-router";
import { guardLeadsRoute } from "@/lib/leads-db";
import { souDonoReativo } from "@/lib/leads-reativo-db";
import { ReativacaoPagina } from "@/components/leads/ReativacaoPagina";

// Página "Reativação" (t_a740a3a1, Denis 30/11/2026): só o dono do Reativo. A rota recusa os outros;
// o banco é a proteção real (lead_reativo_e_dono nas RPCs + policy zz_reativo_so_dono).
export const Route = createFileRoute("/_authenticated/reativacao")({
  head: () => ({ meta: [{ title: "Reativação" }] }),
  beforeLoad: async () => {
    await guardLeadsRoute();
    if (!(await souDonoReativo())) throw redirect({ to: "/painel-leads" });
  },
  component: ReativacaoPagina,
});
