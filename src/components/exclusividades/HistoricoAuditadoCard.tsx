import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

// Card "Histórico auditado" da captação (t_21945a5e, Denis 13/12): abre RECOLHIDO para não ocupar
// espaço; o cabeçalho é um botão que mostra a quantidade de registros e abre/fecha a lista.
// O conteúdo (children) e quem vê continuam iguais.
export function textoRegistros(total: number): string {
  return total === 1 ? "1 registro" : `${total} registros`;
}

export function HistoricoAuditadoCard({ total, children }: { total: number; children: ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const conteudoId = useId();
  return (
    <Card data-testid="historico-auditado">
      <CardHeader className="p-0">
        <button
          type="button"
          aria-expanded={aberto}
          aria-controls={conteudoId}
          onClick={() => setAberto((v) => !v)}
          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
        >
          <span className="font-semibold leading-none tracking-tight">
            Histórico auditado{" "}
            <span className="font-normal text-muted-foreground">({textoRegistros(total)})</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${aberto ? "rotate-180" : ""}`}
          />
        </button>
      </CardHeader>
      {aberto && (
        <CardContent id={conteudoId} className="space-y-1 pt-0 text-sm">
          {children}
        </CardContent>
      )}
    </Card>
  );
}
