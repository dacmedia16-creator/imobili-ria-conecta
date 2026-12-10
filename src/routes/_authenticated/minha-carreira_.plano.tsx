import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { ArrowLeft, Target, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/visual/base";
import { ehBroker, ehLider, guardMeuPlanoRoute, veImobiliaria } from "@/lib/meu-plano-2027/modulo";
import { TOTAL_PAGINAS } from "@/lib/meu-plano-2027/book";
import { tela } from "@/lib/meu-plano-2027/telas";
import { MeuPlano, type Vista } from "@/components/minha-carreira/meu-plano/MeuPlano";
import { EquipePlano } from "@/components/minha-carreira/meu-plano/Equipe";
import { PlanoDaPessoa } from "@/components/minha-carreira/meu-plano/PlanoDaPessoa";
import { AbasMetas2027 } from "@/components/metas-2027/AbasMetas2027";

// Meu Plano 2027 (cartão t_1ac2e95d). Rota própria fora do layout de Minha carreira. Só abre com o
// módulo "meu_plano_2027" ligado na imobiliária; o banco repete a regra (RLS + RPCs).
type Busca = {
  // "trilha" = link antigo (antes do caminho único): abre direto os exercícios, de onde parou.
  v?: "trilha" | "tela" | "book" | "fim" | "equipe";
  id?: string;
  p?: number;
  m?: string;
  /** Plano de OUTRA pessoa (t_c9b0f633): aberto pelo nome nos painéis de metas. O banco decide ver/editar. */
  de?: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_authenticated/minha-carreira_/plano")({
  head: () => ({ meta: [{ title: "Meu Plano 2027" }] }),
  validateSearch: (raw: Record<string, unknown>): Busca => {
    const v = raw.v;
    const b: Busca = {};
    if (v === "trilha" || v === "fim" || v === "equipe") b.v = v;
    if (v === "tela" && typeof raw.id === "string" && tela(raw.id)) {
      b.v = "tela";
      b.id = raw.id;
    }
    if (v === "book") {
      const p = Number(raw.p);
      b.v = "book";
      b.p = Number.isInteger(p) && p >= 1 && p <= TOTAL_PAGINAS ? p : 1;
    }
    if (b.v === "equipe" && typeof raw.m === "string" && UUID.test(raw.m)) b.m = raw.m;
    if (b.v !== "equipe" && typeof raw.de === "string" && UUID.test(raw.de)) b.de = raw.de;
    return b;
  },
  beforeLoad: guardMeuPlanoRoute,
  component: MeuPlanoPage,
});

function MeuPlanoPage() {
  const { user, roles } = useAuth();
  const busca = Route.useSearch();
  const navigate = useNavigate({ from: "/minha-carreira/plano" });
  // Equipe (decisão de Denis 21/11/2026, t_48670ed3): admin/dono veem a imobiliária; gestor e team leader veem
  // só a própria equipe (o banco filtra). Gestor segue assinando o pacto como broker (meu_plano_eh_broker).
  const broker = veImobiliaria(roles);
  const assina = ehBroker(roles);
  const veEquipe = assina || ehLider(roles);

  const ir = useCallback(
    (v: Vista, replace?: boolean) => {
      const search: Busca =
        v.v === "tela"
          ? { v: "tela", id: v.id }
          : v.v === "book"
            ? { v: "book", p: v.p }
            : v.v === "fim"
              ? { v: "fim" }
              : {};
      // Plano de outra pessoa: a navegação entre telas continua nele.
      if (busca.de) search.de = busca.de;
      void navigate({ search, replace });
    },
    [navigate, busca.de],
  );
  const abrirMembro = useCallback(
    (m: string | null) => void navigate({ search: m ? { v: "equipe", m } : { v: "equipe" } }),
    [navigate],
  );

  if (!user) return null;
  const vista: Vista =
    busca.v === "tela" && busca.id
      ? { v: "tela", id: busca.id }
      : busca.v === "book"
        ? { v: "book", p: busca.p ?? 1 }
        : busca.v === "fim"
          ? { v: "fim" }
          : { v: "inicio" };

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <div className="flex items-center gap-2">
        <Button asChild size="sm" variant="ghost">
          <Link to="/minha-carreira">
            <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Minha carreira
          </Link>
        </Button>
        {veEquipe ? (
          <Button
            size="sm"
            variant={busca.v === "equipe" ? "default" : "outline"}
            className="ml-auto"
            onClick={() => void navigate({ search: busca.v === "equipe" ? {} : { v: "equipe" } })}
            data-testid="ver-equipe"
          >
            <Users className="mr-1 h-4 w-4" aria-hidden />{" "}
            {busca.v === "equipe" ? "Meu plano" : "Equipe"}
          </Button>
        ) : null}
      </div>
      {busca.v === "equipe" && veEquipe ? (
        <>
          {/* Aba Preenchimento do menu único "Metas 2027" (F5, t_dee500c4; SPEC t_b487d1eb D2): a mesma barra de
              /painel-metas, só nesta visão. A rota só abre com o módulo ligado (guardMeuPlanoRoute). */}
          <AbasMetas2027 atual="preenchimento" moduloPlanoLigado />
          <PageHeader
            icon={Users}
            title="Meu Plano 2027 — equipe"
            description={
              broker
                ? "Planos da imobiliária, somente leitura."
                : "Planos da sua equipe, somente leitura."
            }
          />
          <EquipePlano
            aberto={busca.m ?? null}
            abrir={abrirMembro}
            broker={broker}
            assina={assina}
          />
        </>
      ) : (
        <>
          {vista.v === "inicio" && !busca.de ? (
            <PageHeader
              icon={Target}
              title="Meu Plano 2027"
              description="O book do Agent Summit 2027 para ler e preencher no celular."
            />
          ) : null}
          {busca.de && busca.de !== user.id ? (
            <PlanoDaPessoa userId={busca.de} vista={vista} ir={ir} />
          ) : (
            <MeuPlano userId={user.id} vista={vista} ir={ir} />
          )}
        </>
      )}
    </div>
  );
}
