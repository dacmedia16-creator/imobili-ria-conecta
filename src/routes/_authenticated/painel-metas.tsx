import { createFileRoute, Link } from "@tanstack/react-router";
import { requireRoles } from "@/lib/route-access";
import { podeAcessarPainelEquipe } from "@/lib/painel-equipe-calc";
import { PainelMetasGestor } from "@/components/metas-2027/PainelMetasGestor";
import { CorretorXImobiliaria } from "@/components/metas-2027/CorretorXImobiliaria";
import { ABA_CXI, NOME_ABA } from "@/components/metas-2027/CorretorXImobiliariaCalc";

// Painel de metas 2027 · Equipes (cartão t_863b7590). Tela NOVA, separada do Painel da Equipe e do Farol.
// Três camadas: rota (aqui: gestor, TL, admin, super_admin), menu e RPC (metas_equipe_* recusa os demais e
// restringe o TL à equipe dele).
// Aba "Metas 2027 — Corretor × Imobiliária" (?v=corretor-x-imobiliaria; F2 do cartão t_7818adca, SPEC t_5dadbee1
// §3.2/D5): mesma rota e mesma guarda, sem item novo de menu. O banco (metas_quadro_ajustes_ler) é a proteção real.
type Busca = { v?: typeof ABA_CXI };

export const Route = createFileRoute("/_authenticated/painel-metas")({
  head: () => ({ meta: [{ title: "Metas 2027 · Equipes" }] }),
  validateSearch: (raw: Record<string, unknown>): Busca =>
    raw.v === ABA_CXI ? { v: ABA_CXI } : {},
  beforeLoad: ({ context }) => requireRoles(context.auth, podeAcessarPainelEquipe),
  component: PainelMetasPage,
});

const ABA =
  "inline-flex min-h-11 items-center rounded-md border px-3 py-2 text-sm font-medium transition-colors";
const ATIVA = "border-primary bg-primary text-primary-foreground";
const INATIVA = "bg-background hover:bg-muted";

function PainelMetasPage() {
  const { v } = Route.useSearch();
  const cxi = v === ABA_CXI;
  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:p-2">
      <nav className="flex flex-wrap gap-2" aria-label="Visões de Metas 2027 · Equipes">
        <Link
          to="/painel-metas"
          search={{}}
          aria-current={cxi ? undefined : "page"}
          className={`${ABA} ${cxi ? INATIVA : ATIVA}`}
          data-testid="aba-visao-geral"
        >
          Visão geral
        </Link>
        <Link
          to="/painel-metas"
          search={{ v: ABA_CXI }}
          aria-current={cxi ? "page" : undefined}
          className={`${ABA} ${cxi ? ATIVA : INATIVA}`}
          data-testid="aba-cxi"
        >
          {NOME_ABA}
        </Link>
      </nav>
      {cxi ? <CorretorXImobiliaria /> : <PainelMetasGestor />}
    </div>
  );
}
