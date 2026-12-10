import { createFileRoute, Link } from "@tanstack/react-router";
import { requireRoles } from "@/lib/route-access";
import { podeAcessarPainelEquipe } from "@/lib/painel-equipe-calc";
import { PainelMetasGestor } from "@/components/metas-2027/PainelMetasGestor";
import { CorretorXImobiliaria } from "@/components/metas-2027/CorretorXImobiliaria";
import { ABA_CXI, NOME_ABA } from "@/components/metas-2027/CorretorXImobiliariaCalc";
import { Acompanhar } from "@/components/metas-2027/Acompanhar";

// Painel de metas 2027 · Equipes (cartão t_863b7590). Tela NOVA, separada do Painel da Equipe e do Farol.
// Três camadas: rota (aqui: gestor, TL, admin, super_admin), menu e RPC (metas_equipe_* recusa os demais e
// restringe o TL à equipe dele).
// Aba "Metas 2027 — Corretor × Imobiliária" (?v=corretor-x-imobiliaria; F2 do cartão t_7818adca, SPEC t_5dadbee1
// §3.2/D5): mesma rota e mesma guarda, sem item novo de menu. O banco (metas_quadro_ajustes_ler) é a proteção real.
// Aba "Acompanhar" (?v=acompanhar; F3 do cartão t_df62e2b7, SPEC t_b487d1eb D1/D2): mesma rota e mesma guarda; tela e
// leitura em components/metas-2027/Acompanhar*.tsx (nenhuma conta aqui). Menu único e aba padrão ficam para a F5.
const ABA_ACOMPANHAR = "acompanhar" as const;
type Busca = { v?: typeof ABA_CXI | typeof ABA_ACOMPANHAR };

export const Route = createFileRoute("/_authenticated/painel-metas")({
  head: () => ({ meta: [{ title: "Metas 2027 · Equipes" }] }),
  validateSearch: (raw: Record<string, unknown>): Busca =>
    raw.v === ABA_CXI ? { v: ABA_CXI } : raw.v === ABA_ACOMPANHAR ? { v: ABA_ACOMPANHAR } : {},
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
  const acomp = v === ABA_ACOMPANHAR;
  const geral = !cxi && !acomp;
  return (
    <div className="mx-auto max-w-6xl space-y-4 sm:p-2">
      <nav className="flex flex-wrap gap-2" aria-label="Visões de Metas 2027 · Equipes">
        <Link
          to="/painel-metas"
          search={{}}
          aria-current={geral ? "page" : undefined}
          className={`${ABA} ${geral ? ATIVA : INATIVA}`}
          data-testid="aba-visao-geral"
        >
          Visão geral
        </Link>
        <Link
          to="/painel-metas"
          search={{ v: ABA_ACOMPANHAR }}
          aria-current={acomp ? "page" : undefined}
          className={`${ABA} ${acomp ? ATIVA : INATIVA}`}
          data-testid="aba-acompanhar"
        >
          Acompanhar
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
      {cxi ? <CorretorXImobiliaria /> : acomp ? <Acompanhar /> : <PainelMetasGestor />}
    </div>
  );
}
