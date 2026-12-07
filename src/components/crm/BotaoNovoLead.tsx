import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Botão do cabeçalho do CRM (só aparece para admin/gestor/super_admin — a regra fica em CrmPagina).
 * t_ffbfc13c (Denis 07/12): o texto "Novo lead" volta a aparecer também no celular. */
export function BotaoNovoLead({ onClick }: { onClick: () => void }) {
  return (
    <Button onClick={onClick} className="shrink-0 max-sm:h-9 max-sm:px-3">
      <Plus className="mr-1 h-4 w-4" aria-hidden />
      <span>Novo lead</span>
    </Button>
  );
}
