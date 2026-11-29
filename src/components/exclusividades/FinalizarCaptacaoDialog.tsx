// "Finalizar captação" com motivo obrigatório (t_bea96dd2). O banco (exclusive_finalizar) repete a validação.
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import {
  DESCRICAO_MAX,
  MOTIVOS_FINALIZAR,
  descricaoParaEnvio,
  validarFinalizacao,
} from "@/lib/captacao-finalizar";
import { finalizarCaptacao } from "@/lib/exclusive-captures-db";
import { errorMessage } from "@/lib/errors";

export function FinalizarCaptacaoDialog({
  captureId,
  open,
  onOpenChange,
  onDone,
}: {
  captureId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [motivo, setMotivo] = useState<string>("");
  const [descricao, setDescricao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const erro = validarFinalizacao(motivo, descricao);

  const fechar = (o: boolean) => {
    if (salvando) return;
    if (!o) {
      setMotivo("");
      setDescricao("");
    }
    onOpenChange(o);
  };

  const salvar = async () => {
    if (erro) {
      toast.error(erro);
      return;
    }
    setSalvando(true);
    try {
      await finalizarCaptacao(captureId, motivo, descricaoParaEnvio(motivo, descricao));
      toast.success("Captação finalizada. Ela parou de gerar cobranças e pode ser reaberta.");
      setSalvando(false);
      fechar(false);
      onDone();
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Não foi possível finalizar"));
      setSalvando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="max-w-md" data-testid="finalizar-dialog">
        <DialogHeader>
          <DialogTitle>Finalizar captação</DialogTitle>
          <DialogDescription>
            A captação sai das cobranças (Minha carreira, 1:1, painel do gestor, reunião de 45 dias
            e avisos). Nada do plano é apagado. Dá para reabrir depois.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-sm font-medium">Motivo (obrigatório)</p>
          <RadioGroup value={motivo} onValueChange={setMotivo} aria-label="Motivo da finalização">
            {MOTIVOS_FINALIZAR.map((m) => (
              <div key={m.id} className="flex items-center gap-2">
                <RadioGroupItem id={`motivo-${m.id}`} value={m.id} />
                <Label htmlFor={`motivo-${m.id}`} className="cursor-pointer font-normal">
                  {m.rotulo}
                </Label>
              </div>
            ))}
          </RadioGroup>
          {motivo === "outros" && (
            <div className="space-y-1">
              <Label htmlFor="finalizar-descricao">Descreva o motivo (obrigatório)</Label>
              <Textarea
                id="finalizar-descricao"
                rows={2}
                maxLength={DESCRICAO_MAX}
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                placeholder="Ex.: proprietário decidiu alugar"
              />
              <p className="text-xs text-muted-foreground">
                {descricao.trim().length}/{DESCRICAO_MAX}
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={salvando} onClick={() => fechar(false)}>
            Cancelar
          </Button>
          <Button disabled={salvando || !!erro} onClick={salvar} data-testid="finalizar-confirmar">
            Finalizar captação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
