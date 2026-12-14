import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { Lead, MotivoPerda } from "@/lib/leads";
import { validarArquivar } from "@/lib/leads-arquivo";
import { arquivarLead } from "@/lib/leads-db";

/** O quadro e a ficha usam a mesma confirmação; nada é movido antes da resposta. */
export function ArquivarVendaDialog({
  lead,
  motivos,
  onClose,
  onArchived,
}: {
  lead: Lead;
  motivos: MotivoPerda[];
  onClose: () => void;
  onArchived: (id: string) => void;
}) {
  const [id, setId] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const enviando = useRef(false);
  const ativos = motivos.filter((m) => m.ativo);
  const motivo = ativos.find((m) => m.id === id);
  const invalido = !motivo || !!validarArquivar(id, obs);

  async function confirmar() {
    if (invalido || enviando.current) return;
    enviando.current = true;
    setBusy(true);
    try {
      await arquivarLead(lead.id, id, obs);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível arquivar. Tente de novo.");
      enviando.current = false;
      setBusy(false);
      return;
    }
    toast.success("Lead arquivado. O gestor pode devolver.");
    onArchived(lead.id);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !enviando.current && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 w-[calc(100%-2rem)] grid-cols-1 rounded-lg p-5 sm:max-w-md">
        <DialogHeader className="text-left">
          <DialogTitle className="break-words">Arquivar {lead.nome}?</DialogTitle>
          <DialogDescription>
            Este lead vai sair da sua lista e ir para os arquivados da empresa. Você não consegue
            desfazer; só o gestor pode reabrir.
          </DialogDescription>
        </DialogHeader>
        <label className="grid min-w-0 gap-1 text-sm font-medium">
          Motivo do arquivamento
          <select
            required
            disabled={busy}
            value={id}
            onChange={(e) => setId(e.target.value)}
            className="h-11 w-full rounded-md border bg-background px-2 text-base"
          >
            <option value="">Escolha o motivo…</option>
            {ativos.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome}
              </option>
            ))}
          </select>
        </label>
        {!ativos.length && (
          <p role="status" className="text-sm">
            Nenhum motivo disponível. Volte e atualize a página ou peça ao gestor para conferir o
            cadastro.
          </p>
        )}
        <Textarea
          disabled={busy}
          value={obs}
          onChange={(e) => setObs(e.target.value)}
          maxLength={1000}
          aria-label="Observação (opcional)"
          placeholder="Observação (opcional)"
        />
        {motivo && (
          <p aria-live="polite" className="break-words rounded-md bg-muted p-3 text-sm">
            Motivo: <strong>{motivo.nome}</strong>
          </p>
        )}
        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button className="h-11" disabled={busy} onClick={onClose}>
            Voltar
          </Button>
          <Button
            className="h-11"
            variant="outline"
            disabled={busy || invalido}
            onClick={confirmar}
          >
            {busy ? "Arquivando…" : "Arquivar"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
