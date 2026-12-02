import { ArrowRight, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AVISO_PREVISAO_NA_OCORRENCIA } from "@/lib/previsao-ocorrencia";

/**
 * Aviso do Resumo quando a Ocorrência já existe (t_8f18d797): a previsão de recebimento fica só para
 * leitura aqui e o atalho leva ao quadro certo, na etapa 5. Sem `onIrParaOcorrencia`, mostra só o aviso.
 */
export function PrevisaoNaOcorrenciaAviso({
  onIrParaOcorrencia,
}: {
  onIrParaOcorrencia?: () => void;
}) {
  return (
    <div
      role="note"
      data-testid="aviso-previsao-na-ocorrencia"
      className="mb-3 flex flex-col gap-2 rounded-md border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between dark:bg-sky-950 dark:text-sky-100"
    >
      <p className="flex items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{AVISO_PREVISAO_NA_OCORRENCIA}</span>
      </p>
      {onIrParaOcorrencia && (
        <Button type="button" size="sm" variant="outline" onClick={onIrParaOcorrencia}>
          Ir para a Ocorrência
          <ArrowRight className="ml-1 h-4 w-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}
