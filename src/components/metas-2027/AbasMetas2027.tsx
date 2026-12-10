/**
 * Metas 2027 — barra única de 3 abas (fatia F5, cartão t_dee500c4; SPEC t_b487d1eb §3 decisão 1, §9 D1/D2).
 * Acompanhar (?v=acompanhar, padrão de /painel-metas) · Ajustar metas (?v=corretor-x-imobiliaria) · Preenchimento
 * (link para /minha-carreira/plano?v=equipe — a tela não é re-hospedada; D2). Usada em /painel-metas e em
 * /minha-carreira/plano?v=equipe. Só navegação: nenhuma conta e nenhuma leitura de meta aqui.
 * Preenchimento só aparece com o módulo Meu Plano 2027 ligado e para broker/líder (mesma regra do item de menu
 * antigo "Planos 2027 · Preenchimento", t_889fb3c1); módulo desconhecido ou com erro = aba escondida (fechado).
 */
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth";
import { ehBroker, ehLider, meuPlanoEnabled } from "@/lib/meu-plano-2027/modulo";
import { ABA_CXI, NOME_ABA } from "./CorretorXImobiliariaCalc";

export const ABA_ACOMPANHAR = "acompanhar" as const;
export type AbaMetas = "acompanhar" | "ajustar" | "preenchimento";

// Celular: grade fixa de 3 colunas — a 3ª (Preenchimento) aparece depois de ler o módulo e NÃO empurra as outras duas
// (o Chrome a 390 px mostrou o toque caindo fora quando a barra se reorganizava). Computador: lado a lado, à esquerda.
const BARRA = "grid grid-cols-3 gap-2 sm:flex sm:flex-wrap";
const ABA =
  "inline-flex min-h-11 min-w-0 items-center justify-center rounded-md border px-2 py-2 text-center text-sm font-medium leading-tight transition-colors sm:px-3";
const ATIVA = "border-primary bg-primary text-primary-foreground";
const INATIVA = "bg-background hover:bg-muted";

/** Módulo Meu Plano 2027 ligado (null = ainda lendo). Erro = desligado (meuPlanoEnabled já falha fechado). */
function useModuloPlano(ligadoConhecido?: boolean): boolean | null {
  const [ligado, setLigado] = useState<boolean | null>(ligadoConhecido ?? null);
  useEffect(() => {
    if (ligadoConhecido !== undefined) return;
    let vivo = true;
    void meuPlanoEnabled().then((v) => {
      if (vivo) setLigado(v);
    });
    return () => {
      vivo = false;
    };
  }, [ligadoConhecido]);
  return ligado;
}

export function AbasMetas2027({
  atual,
  moduloPlanoLigado,
}: {
  atual: AbaMetas;
  /** Já sabido pela rota (ex.: /minha-carreira/plano só abre com o módulo ligado). Omitido = lê do banco. */
  moduloPlanoLigado?: boolean;
}) {
  const { roles } = useAuth();
  const modulo = useModuloPlano(moduloPlanoLigado);
  const preenchimento = modulo === true && (ehBroker(roles) || ehLider(roles));
  const props = (aba: AbaMetas) => ({
    "aria-current": atual === aba ? ("page" as const) : undefined,
    className: `${ABA} ${atual === aba ? ATIVA : INATIVA}`,
  });
  return (
    <nav className={BARRA} aria-label="Abas de Metas 2027" data-testid="abas-metas-2027">
      <Link
        to="/painel-metas"
        search={{ v: ABA_ACOMPANHAR }}
        {...props("acompanhar")}
        data-testid="aba-acompanhar"
      >
        Acompanhar
      </Link>
      <Link to="/painel-metas" search={{ v: ABA_CXI }} {...props("ajustar")} data-testid="aba-cxi">
        {NOME_ABA}
      </Link>
      {preenchimento ? (
        <Link
          to="/minha-carreira/plano"
          search={{ v: "equipe" }}
          {...props("preenchimento")}
          data-testid="aba-preenchimento"
        >
          Preenchimento
        </Link>
      ) : null}
    </nav>
  );
}
