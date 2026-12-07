import { useEffect, useRef, useState } from "react";
import { ClipboardCheck, NotebookPen, Info, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoDot } from "@/components/dashboard/shared";
import { ErrorState } from "@/components/visual/base";
import type { AppRole } from "@/lib/auth";
import {
  AVISO_FONTES,
  ERRO_VISITAS,
  INFO_COMPROVADAS,
  INFO_DECLARADAS,
  TITULO_BLOCO_VISITAS,
  TITULO_COMPROVADAS,
  TITULO_DECLARADAS,
  lerVisitasResumo,
  linhasComprovadas,
  linhasDeclaradas,
  podeVerBlocoVisitas,
  type VisitasResumo,
} from "@/lib/visitas-resumo";

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

function CartaoFonte({
  icon: Icon,
  titulo,
  info,
  linhas,
}: {
  icon: LucideIcon;
  titulo: string;
  info: string;
  linhas: { rotulo: string; valor: number }[];
}) {
  return (
    <Card className="relative" data-testid="cartao-visitas">
      <InfoDot text={info} />
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 pr-6 text-base">
          <Icon className="h-4 w-4 text-primary" />
          {titulo}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-3 gap-3">
          {linhas.map((l) => (
            <div key={l.rotulo}>
              <dd className="text-xl font-bold leading-none">{l.valor.toLocaleString("pt-BR")}</dd>
              <dt className="mt-1 text-xs text-muted-foreground">{l.rotulo}</dt>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

/**
 * Bloco "Visitas" da tela Desempenho (PR4b, SPEC t_9394be96 item 6). Dois cartões separados, sem total, sem soma
 * e sem gráfico combinado. Só admin, super_admin, financeiro, gestor e TL (a RPC repete a regra e recusa os demais).
 * Falha da RPC (inclusive função removida no rollback) = aviso de erro, nunca zero (fail-closed).
 */
export function BlocoVisitas({
  roles,
  de,
  ate,
  periodoLabel,
  rpc = (fn, args) => supabase.rpc(fn as never, args as never),
}: {
  roles: readonly AppRole[];
  de: string;
  ate: string;
  periodoLabel: string;
  rpc?: Rpc;
}) {
  const pode = podeVerBlocoVisitas(roles);
  const [resumo, setResumo] = useState<VisitasResumo | null>(null);
  const [erro, setErro] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [tentativa, setTentativa] = useState(0);
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;

  useEffect(() => {
    if (!pode || !de || !ate || ate < de) return;
    let ativo = true;
    setCarregando(true);
    setErro(false);
    Promise.resolve(rpcRef.current("visitas_resumo_periodo", { _de: de, _ate: ate }))
      .then(({ data, error }) => {
        if (!ativo) return;
        const lido = error ? null : lerVisitasResumo(data);
        setResumo(lido);
        setErro(lido === null);
      })
      .catch(() => {
        if (!ativo) return;
        setResumo(null);
        setErro(true);
      })
      .finally(() => {
        if (ativo) setCarregando(false);
      });
    return () => {
      ativo = false;
    };
  }, [pode, de, ate, tentativa]);

  if (!pode) return null;

  return (
    <section aria-labelledby="bloco-visitas-titulo" data-testid="bloco-visitas">
      <h2
        id="bloco-visitas-titulo"
        className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {TITULO_BLOCO_VISITAS} — {periodoLabel}
      </h2>
      {erro ? (
        <ErrorState onRetry={() => setTentativa((t) => t + 1)}>{ERRO_VISITAS}</ErrorState>
      ) : carregando || !resumo ? (
        <p className="text-sm text-muted-foreground">Carregando visitas…</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <CartaoFonte
            icon={ClipboardCheck}
            titulo={TITULO_COMPROVADAS}
            info={INFO_COMPROVADAS}
            linhas={linhasComprovadas(resumo.comprovadas)}
          />
          <CartaoFonte
            icon={NotebookPen}
            titulo={TITULO_DECLARADAS}
            info={INFO_DECLARADAS}
            linhas={linhasDeclaradas(resumo.declaradas)}
          />
        </div>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {AVISO_FONTES}
      </p>
    </section>
  );
}
