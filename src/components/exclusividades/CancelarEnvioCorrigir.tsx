import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { cancelarEnvioCorrigir } from "@/lib/exclusive-clicksign";
import {
  CORRIGIR_TEXTOS,
  MOTIVO_CORRIGIR_MAX,
  motivoCorrigirErro,
} from "../../../supabase/functions/_shared/clicksign-corrigir";

/**
 * "Cancelar envio e corrigir" (SPEC t_b5013681, cartão t_56fe674e). Envio rodando na Clicksign e ninguém
 * assinou: cancela o envio e a captação volta para "Devolvida" (editável). Quem vê o botão decide a tela
 * (podeCancelarCorrigir); quem pode de verdade decide o servidor (papel, organização, nenhuma assinatura).
 * algumAssinou = a lista de signatários já mostra assinatura: o botão some e fica o aviso.
 */
export function CancelarEnvioCorrigir({
  db,
  captureId,
  envio,
  algumAssinou,
  onCanceled,
}: {
  db: SupabaseClient;
  captureId: string;
  /** Identidade do envio exibido: uma aba antiga não pode cancelar o envio novo. */
  envio: string;
  algumAssinou: boolean;
  /** Recarrega a tela (a captação volta Devolvida). already = outra aba já tinha cancelado. */
  onCanceled: (r: { already: boolean }) => Promise<unknown> | void;
}) {
  const [open, setOpen] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  // Envio fixado AO ABRIR o diálogo: se a tela recarregar com outro envio enquanto está aberto, o
  // diálogo fecha em vez de mandar a confirmação para o envio novo (revisão 2).
  const [alvo, setAlvo] = useState<string | null>(null);
  const erro = motivoCorrigirErro(motivo);

  useEffect(() => {
    if (open && alvo && alvo !== envio && !busy) {
      setOpen(false);
      setAlvo(null);
      toast.info(CORRIGIR_TEXTOS.envioMudou);
    }
  }, [open, alvo, envio, busy]);

  if (algumAssinou) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="corrigir-ja-assinou">
        Já há assinatura: o envio não pode ser cancelado.
      </p>
    );
  }

  const confirmar = async () => {
    if (erro || busy || !alvo) return;
    setBusy(true);
    try {
      const r = await cancelarEnvioCorrigir(db, { captureId, motivo, envio: alvo });
      if (r.result === "unrecorded") {
        toast.warning(r.warning ?? CORRIGIR_TEXTOS.registroFalhou, { duration: 12000 });
        return; // Mantém motivo/identidade do envio para repetir a gravação idempotente.
      }
      if (r.warning) toast.warning(r.warning, { duration: 12000 });
      else if (r.already) toast.info(CORRIGIR_TEXTOS.ja);
      else toast.success(CORRIGIR_TEXTOS.sucesso);
      setOpen(false);
      setAlvo(null);
      setMotivo("");
      await onCanceled({ already: r.already });
    } catch (e) {
      toast.error(errorMessage(e, CORRIGIR_TEXTOS.falhaClicksign));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        className="min-h-11 w-full border-red-300 text-red-700 hover:bg-red-50 sm:w-auto"
        data-testid="cancelar-envio-corrigir"
        onClick={() => {
          setAlvo(envio);
          setOpen(true);
        }}
      >
        <XCircle className="mr-1 h-4 w-4" /> Cancelar envio e corrigir
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (busy) return;
          setOpen(o);
          if (!o) setAlvo(null);
        }}
      >
        <DialogContent className="max-w-md max-sm:h-full max-sm:max-w-full max-sm:overflow-x-hidden">
          <DialogHeader>
            <DialogTitle>Cancelar envio e corrigir?</DialogTitle>
            <DialogDescription data-testid="corrigir-aviso">
              {CORRIGIR_TEXTOS.aviso}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="corrigir-motivo">Por que está corrigindo?</Label>
            <Textarea
              id="corrigir-motivo"
              maxLength={MOTIVO_CORRIGIR_MAX}
              placeholder="Ex.: valor do imóvel errado"
              value={motivo}
              disabled={busy}
              onChange={(e) => setMotivo(e.target.value)}
            />
            {motivo.trim().length > 0 && erro && (
              <p className="text-xs text-amber-800" data-testid="corrigir-motivo-erro">
                {erro}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setAlvo(null);
              }}
            >
              Voltar
            </Button>
            <Button
              variant="destructive"
              className="min-h-11"
              disabled={busy || !!erro}
              data-testid="corrigir-confirmar"
              onClick={() => void confirmar()}
            >
              {busy ? "Cancelando…" : "Cancelar envio"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
