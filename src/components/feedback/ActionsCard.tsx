import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { ActionList, ActionSummary } from "@/lib/owner-feedback-actions";

export function ActionsCard({
  title,
  list,
  summary,
  saving,
  onToggle,
  readOnly,
  emptyHint,
}: {
  title: string;
  list: ActionList;
  summary: ActionSummary;
  saving: string | null;
  /** Na captação, false permite marcar e true exibe só leitura. O Feedback omite a prop. */
  readOnly?: boolean;
  emptyHint?: string;
  onToggle: (id: string, on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const captacao = list === "checklist" && readOnly !== undefined;
  if (!summary.total)
    return emptyHint ? (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{title}</CardTitle>
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {emptyHint}
          </p>
        </CardHeader>
      </Card>
    ) : null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <button
          type="button"
          className={`flex w-full items-center justify-between gap-2 text-left ${captacao ? "min-h-11 flex-wrap touch-manipulation" : ""}`}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <CardTitle className="text-base">{title}</CardTitle>
          <span className="text-sm text-muted-foreground">
            {summary.done} de {summary.total} {captacao ? "feitos" : `feitas (${summary.percent}%)`}
            <span aria-hidden="true">{open ? " ▲" : " ▼"}</span>
          </span>
        </button>
        {captacao &&
          (readOnly ? (
            <span className="w-fit rounded-md bg-amber-100 px-2 py-1.5 text-xs font-medium text-amber-950">
              Captação ativa — somente leitura
            </span>
          ) : (
            <p className="text-sm text-muted-foreground">
              Opcional — marque o que você já fez antes da exclusividade
            </p>
          ))}
        <div
          className="mt-2 h-2 w-full overflow-hidden rounded bg-muted"
          role="progressbar"
          aria-label={title}
          aria-valuenow={summary.percent}
        >
          <div
            className="h-2 bg-emerald-600 dark:bg-emerald-500"
            style={{ width: `${summary.percent}%` }}
          />
        </div>
      </CardHeader>
      {open && (
        <CardContent className="space-y-4 text-sm">
          {!captacao && (
            <p className="text-xs text-muted-foreground">
              Marque o que você já fez neste imóvel. O que estiver marcado aparece no PDF do
              proprietário.
            </p>
          )}
          {summary.groups.map((g) => (
            <div key={g.category}>
              <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                {g.category}
              </div>
              <div className="space-y-1">
                {g.items.map((it) => (
                  <label
                    key={it.id}
                    className={`flex gap-2 rounded px-1 py-1 ${captacao ? "min-h-11 touch-manipulation items-center [overflow-wrap:anywhere]" : "items-start"} ${readOnly ? "" : "cursor-pointer hover:bg-muted"}`}
                  >
                    <Checkbox
                      checked={it.done}
                      disabled={readOnly || (captacao ? saving !== null : saving === it.id)}
                      aria-disabled={readOnly || undefined}
                      onCheckedChange={readOnly ? undefined : (v) => onToggle(it.id, v === true)}
                      className={captacao ? "size-5" : "mt-0.5"}
                    />
                    <span className={it.done ? "text-foreground" : "text-muted-foreground"}>
                      {it.label}
                      {it.doneAt && (
                        <span className="ml-2 text-[10px] text-muted-foreground">
                          feito em{" "}
                          {new Date(it.doneAt).toLocaleDateString(
                            "pt-BR",
                            captacao ? { timeZone: "America/Sao_Paulo" } : undefined,
                          )}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  );
}
