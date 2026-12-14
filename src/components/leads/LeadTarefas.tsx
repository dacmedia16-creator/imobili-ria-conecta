import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { AjudaInfo } from "@/components/visual/AjudaInfo";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/errors";
import { hojeSP } from "@/lib/crm";
import { concluirTarefa, criarTarefa, excluirTarefa, listarTarefas } from "@/lib/crm-db";
import {
  estadoPrazoTarefa,
  ordenarTarefas,
  podeMexerTarefa,
  textoPrazoTarefa,
  type LeadTarefa,
} from "@/lib/crm-tarefas";

/**
 * Tarefas do lead (t_e2f9a8f3): criar, marcar como concluída e excluir as próprias. Quem vê o lead vê as
 * tarefas dele (RLS); concluir/excluir só quem criou ou o responsável da tarefa — o banco repete as regras.
 */
export function LeadTarefas({
  leadId,
  userId,
  podeCriar,
  nomeDe,
  onChanged,
}: {
  leadId: string;
  userId: string | undefined;
  podeCriar: boolean;
  nomeDe: (id: string | null) => string;
  onChanged: () => void;
}) {
  const [falhou, setFalhou] = useState(false);
  const [tarefas, setTarefas] = useState<LeadTarefa[] | null>(null);
  const [titulo, setTitulo] = useState("");
  const [prazo, setPrazo] = useState("");
  const [busy, setBusy] = useState(false);
  const [versao, setVersao] = useState(0);
  const hoje = hojeSP();

  useEffect(() => {
    let vivo = true;
    setFalhou(false);
    setTarefas(null);
    listarTarefas(leadId)
      .then((t) => vivo && setTarefas(t))
      .catch(() => {
        if (vivo) setFalhou(true);
      });
    return () => {
      vivo = false;
    };
  }, [leadId, versao]);

  useEffect(() => {
    setTitulo("");
    setPrazo("");
    setTarefas(null);
  }, [leadId]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      setVersao((v) => v + 1);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível salvar a tarefa."));
    } finally {
      setBusy(false);
    }
  };

  const lista = tarefas ? ordenarTarefas(tarefas) : null;
  const feitas = tarefas?.filter((t) => t.concluida).length ?? 0;

  return (
    <section className="space-y-2 rounded-lg border p-3" data-testid="lead-tarefas">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1 font-medium">
          Tarefas
          <AjudaInfo texto="Checklist do que falta fazer neste lead (ex.: mandar fotos, agendar visita). Cada tarefa pode ter prazo; vencida deixa o card vermelho, e o “x de y” mostra o progresso." />
        </h3>
        {tarefas && tarefas.length > 0 && (
          <span
            className="text-xs tabular-nums text-muted-foreground"
            data-testid="lead-tarefas-contagem"
          >
            {feitas} de {tarefas.length} concluídas
          </span>
        )}
      </div>
      {falhou ? (
        <p role="alert">
          Tarefas indisponíveis.{" "}
          <Button onClick={() => setVersao((v) => v + 1)}>Tentar de novo</Button>
        </p>
      ) : lista === null ? (
        <p className="text-muted-foreground">Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="text-muted-foreground">Nenhuma tarefa ainda.</p>
      ) : (
        <ul className="space-y-1.5">
          {lista.map((t) => {
            const minha = podeMexerTarefa(t, userId);
            const est = t.prazo && !t.concluida ? estadoPrazoTarefa(t.prazo, hoje) : null;
            return (
              <li
                key={t.id}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-2 py-1.5",
                  est === "vencida" && "border-red-300 bg-red-50 dark:bg-red-950/30",
                )}
                data-testid="lead-tarefa"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={t.concluida}
                  disabled={busy || !minha}
                  aria-label={
                    t.concluida ? `Reabrir tarefa ${t.titulo}` : `Concluir tarefa ${t.titulo}`
                  }
                  onCheckedChange={(v) =>
                    run(
                      () => concluirTarefa(t.id, v === true),
                      v === true ? "Tarefa concluída." : "Tarefa reaberta.",
                    )
                  }
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={cn(
                      "break-words [overflow-wrap:anywhere]",
                      t.concluida && "text-muted-foreground line-through",
                    )}
                  >
                    {t.titulo}
                  </div>
                  <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                    {t.prazo && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1",
                          est === "vencida" && "font-medium text-red-700 dark:text-red-300",
                          est === "hoje" && "font-medium text-orange-700 dark:text-orange-300",
                        )}
                      >
                        <CalendarClock className="h-3 w-3" aria-hidden />
                        {t.concluida
                          ? `Prazo ${t.prazo.slice(8, 10)}/${t.prazo.slice(5, 7)}`
                          : textoPrazoTarefa(t.prazo, hoje)}
                      </span>
                    )}
                    {t.responsavel_id && t.responsavel_id !== userId && (
                      <span>Responsável: {nomeDe(t.responsavel_id)}</span>
                    )}
                  </div>
                </div>
                {minha && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                    disabled={busy}
                    aria-label={`Excluir tarefa ${t.titulo}`}
                    onClick={() => {
                      if (window.confirm(`Excluir a tarefa “${t.titulo}”?`))
                        void run(() => excluirTarefa(t.id), "Tarefa excluída.");
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {podeCriar && (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!titulo.trim()) return;
            void run(async () => {
              await criarTarefa(leadId, titulo, prazo || null);
              setTitulo("");
              setPrazo("");
            }, "Tarefa criada.");
          }}
        >
          <Input
            value={titulo}
            onChange={(e) => setTitulo(e.target.value)}
            maxLength={200}
            placeholder="Nova tarefa"
            aria-label="Título da nova tarefa"
            className="text-base sm:flex-1 md:text-sm"
          />
          <Input
            type="date"
            value={prazo}
            onChange={(e) => setPrazo(e.target.value)}
            aria-label="Prazo da nova tarefa"
            className="text-base sm:w-40 md:text-sm"
          />
          <Button type="submit" size="sm" className="sm:h-9" disabled={busy || !titulo.trim()}>
            Adicionar
          </Button>
        </form>
      )}
    </section>
  );
}
