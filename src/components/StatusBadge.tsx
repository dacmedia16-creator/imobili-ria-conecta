import { STATUS_TONE, type SaleStatus } from "@/lib/status";
import { rotuloStatusVenda, type TipoEncerramento } from "@/lib/venda-distrato";
import { cn } from "@/lib/utils";

export function StatusBadge({
  status,
  className,
  label,
  tipoEncerramento,
}: {
  status: SaleStatus;
  className?: string;
  /** Texto no lugar do rótulo padrão (ex.: "Aguardando assinatura manual"). */
  label?: string | null;
  /** PR4a: venda cancelada depois de assinada mostra "Distrato" (venda_tipo_encerramento). */
  tipoEncerramento?: TipoEncerramento | null;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium",
        STATUS_TONE[status],
        className,
      )}
    >
      {label || rotuloStatusVenda(status, tipoEncerramento)}
    </span>
  );
}
