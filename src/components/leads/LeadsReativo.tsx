import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { RotateCcw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, ListSkeleton, Pill } from "@/components/visual/base";
import { errorMessage } from "@/lib/errors";
import type { Pessoa } from "@/lib/leads";
import {
  linhasFunil,
  linhasPlacar,
  reais,
  type LeadReativo,
  type PlacarReativo,
} from "@/lib/leads-reativo";
import { distribuirReativo, listarReativo, placarReativo } from "@/lib/leads-reativo-db";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring sm:w-56";

const dia = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—";

/**
 * Aba "Reativo" (t_75223afe): só aparece para o responsável da reativação. O banco é quem trava
 * (policy zz_reativo_so_dono + RPCs lead_reativo_*): outra pessoa recebe erro 42501 / zero linhas.
 */
export function LeadsReativo({
  pessoas,
  versao,
  onChanged,
  onTotal,
}: {
  pessoas: Pessoa[];
  versao: number;
  onChanged: () => void;
  onTotal?: (n: number | null) => void;
}) {
  const [itens, setItens] = useState<LeadReativo[] | null>(null);
  const [placar, setPlacar] = useState<PlacarReativo | null>(null);
  const [erro, setErro] = useState(false);
  const [escolha, setEscolha] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [l, p] = await Promise.all([listarReativo(), placarReativo()]);
      setItens(l);
      setPlacar(p);
      setErro(false);
      onTotal?.(l.length);
    } catch (e) {
      setItens(null);
      setErro(true);
      onTotal?.(null);
      toast.error(errorMessage(e, "Não foi possível carregar o Reativo."));
    }
  }, [onTotal]);

  useEffect(() => {
    void carregar();
  }, [carregar, versao]);

  const distribuir = async (l: LeadReativo) => {
    const corretor = escolha[l.id];
    if (!corretor) return;
    setBusy(l.id);
    try {
      await distribuirReativo(l.id, corretor);
      toast.success(
        `Lead enviado para ${pessoas.find((p) => p.id === corretor)?.nome ?? "o corretor"}.`,
      );
      await carregar();
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível distribuir o lead."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="reativo">
      {placar && (
        <section
          className="space-y-2"
          aria-label="Placar da reativação"
          data-testid="reativo-placar"
        >
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {linhasPlacar(placar).map((x) => (
              <div key={x.rotulo} className="rounded-lg border bg-card px-3 py-2">
                <dt className="text-xs text-muted-foreground">{x.rotulo}</dt>
                <dd className="text-lg font-semibold tabular-nums">{x.valor}</dd>
              </div>
            ))}
          </dl>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-7">
            {linhasFunil(placar).map((x) => (
              <div key={x.rotulo} className="rounded-md border border-dashed px-3 py-1.5">
                <dt className="text-xs text-muted-foreground">{x.rotulo}</dt>
                <dd className="font-medium tabular-nums">{x.valor}</dd>
              </div>
            ))}
          </dl>
          {placar.vendidos.length > 0 && (
            <ul className="divide-y rounded-lg border text-sm" data-testid="reativo-vendidos">
              {placar.vendidos.map((v, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-1.5">
                  <span>{v.corretor}</span>
                  <span className="text-muted-foreground">{dia(v.data)}</span>
                  <span className="font-medium tabular-nums">{reais(v.valor)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Só você vê esta aba. Aqui ficam os clientes da reativação que responderam com interesse.
        Escolha o corretor e clique em “Distribuir”: o lead vai para “Novo” dele, já aceito, com o
        resumo da conversa, e ele recebe o aviso no WhatsApp com a etiqueta “Reativação”.
      </p>

      {erro ? (
        <ErrorState onRetry={() => void carregar()}>
          Não foi possível carregar o Reativo. Nada foi mostrado para não exibir números errados.
        </ErrorState>
      ) : itens === null ? (
        <ListSkeleton />
      ) : itens.length === 0 ? (
        <EmptyState icon={RotateCcw}>
          Nenhum cliente da reativação esperando distribuição.
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-lg border bg-card" data-testid="reativo-lista">
          {itens.map((l) => (
            <li key={l.id} className="space-y-2 px-3 py-3" data-testid="reativo-linha">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{l.nome}</span>
                <Pill tom="violet">Reativação</Pill>
                <span className="text-xs text-muted-foreground">
                  respondeu em {dia(l.respondeu_em)}
                  {l.anuncio_codigo ? ` · Ref. ${l.anuncio_codigo}` : ""}
                </span>
              </div>
              {l.resumo && (
                <p className="whitespace-pre-line rounded-md bg-muted/50 px-2 py-1.5 text-sm">
                  {l.resumo}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className={SELECT}
                  aria-label={`Corretor para ${l.nome}`}
                  value={escolha[l.id] ?? ""}
                  onChange={(e) => setEscolha((s) => ({ ...s, [l.id]: e.target.value }))}
                >
                  <option value="">Escolha o corretor</option>
                  {pessoas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nome}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  disabled={!escolha[l.id] || busy !== null}
                  onClick={() => void distribuir(l)}
                >
                  <Send className="mr-1 h-4 w-4" /> Distribuir
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
