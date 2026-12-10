import { createFileRoute, redirect } from "@tanstack/react-router";
import { requireRoles } from "@/lib/route-access";
import { podeAcessarPainelEquipe } from "@/lib/painel-equipe-calc";
import { CorretorXImobiliaria } from "@/components/metas-2027/CorretorXImobiliaria";
import { ABA_CXI } from "@/components/metas-2027/CorretorXImobiliariaCalc";
import { Acompanhar } from "@/components/metas-2027/Acompanhar";
import { ABA_ACOMPANHAR, AbasMetas2027 } from "@/components/metas-2027/AbasMetas2027";

// Metas 2027 — item ÚNICO do menu (F5, cartão t_dee500c4; SPEC t_b487d1eb §3 decisão 1, §9 D1/D2). Três camadas:
// rota (aqui: gestor, TL, admin, super_admin), menu e RPC (metas_equipe_* / metas_quadro_* / metas_acompanhar_*
// recusam os demais e restringem gestor/TL à equipe dele).
// Abas: Acompanhar (?v=acompanhar; PADRÃO quando ?v= vem vazio ou desconhecido) · Ajustar metas
// (?v=corretor-x-imobiliaria; o link antigo continua) · Preenchimento (?v=preenchimento manda para
// /minha-carreira/plano?v=equipe, que mostra a mesma barra — D2: a tela não é re-hospedada).
// Decisão de Denis P2 (10/12/2026): a antiga "Visão geral" (PainelMetasGestor) e o painel da imobiliária saem do ar;
// o código continua no repositório e compilando. Nenhuma conta aqui (telas em components/metas-2027).
const ABA_PREENCHIMENTO = "preenchimento" as const;
type Busca = { v?: typeof ABA_CXI | typeof ABA_ACOMPANHAR | typeof ABA_PREENCHIMENTO };

export const Route = createFileRoute("/_authenticated/painel-metas")({
  head: () => ({ meta: [{ title: "Metas 2027" }] }),
  validateSearch: (raw: Record<string, unknown>): Busca =>
    raw.v === ABA_CXI || raw.v === ABA_ACOMPANHAR || raw.v === ABA_PREENCHIMENTO
      ? { v: raw.v }
      : {},
  beforeLoad: async ({ context, search }) => {
    const acesso = await requireRoles(context.auth, podeAcessarPainelEquipe);
    if (search?.v === ABA_PREENCHIMENTO)
      throw redirect({ to: "/minha-carreira/plano", search: { v: "equipe" } });
    return acesso;
  },
  component: PainelMetasPage,
});

function PainelMetasPage() {
  const { v } = Route.useSearch();
  const ajustar = v === ABA_CXI;
  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:p-2">
      <AbasMetas2027 atual={ajustar ? "ajustar" : "acompanhar"} />
      {ajustar ? <CorretorXImobiliaria /> : <Acompanhar />}
    </div>
  );
}
