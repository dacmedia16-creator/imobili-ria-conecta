import { proximaAcao } from "@/lib/crm-venda";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import type { Lead } from "@/lib/leads";
import {
  DIAS_ACOMPANHAMENTO,
  FUNIL,
  funilDe,
  hojeSP,
  OBS_CONTATO_MAX,
  RESULTADO_CONTATO_LABEL,
  RESULTADOS_CONTATO,
  somarDias,
  sugestaoProximo,
  validarFeito,
  type ResultadoContato,
} from "@/lib/crm";
import { registrarContatoFeito } from "@/lib/crm-db";

/**
 * "Como foi?" — o "✅ Feito" do próximo contato (t_32c9eb41, SPEC t_cdb7bcae). Registra o resultado do contato e
 * obriga o NOVO próximo contato, tudo numa chamada só (crm_contato_feito). O banco repete todas as regras.
 */
export function CrmFeitoDialog({
  lead,
  onClose,
  onDone,
}: {
  lead: Lead | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const hoje = hojeSP();
  const [resultado, setResultado] = useState<ResultadoContato | "">("");
  const [obs, setObs] = useState("");
  const [data, setData] = useState(somarDias(hoje, 1));
  const digitou = useRef(false);
  const [motivo, setMotivo] = useState("");
  const [busy, setBusy] = useState(false);
  // Trava síncrona contra clique duplo (o estado `busy` só vale no próximo render).
  const enviando = useRef(false);

  // Mesma sugestão do "registrar contato" de hoje: venda em Visita/Proposta = +7 com atalhos 7/10/15;
  // captação em Acompanhamento = +7 com motivo sugerido; fora disso, amanhã.
  const sugestao = lead ? sugestaoProximo(lead, null, hoje) : null;

  useEffect(() => {
    if (!lead) return;
    const hoje = hojeSP();
    const s = sugestaoProximo(lead, null, hoje);
    setResultado("");
    setObs("");
    setData(s ? s.data : somarDias(hoje, 1));
    digitou.current = false;
    setMotivo(s?.motivo ?? "");
  }, [lead]);

  if (!lead) return null;
  const erro = validarFeito(resultado, obs, data, motivo, hoje);

  const salvar = async () => {
    if (enviando.current) return;
    const mensagem = validarFeito(resultado, obs, data, motivo, hojeSP());
    if (mensagem) {
      toast.error(mensagem);
      return;
    }
    enviando.current = true;
    setBusy(true);
    try {
      await registrarContatoFeito(lead.id, {
        resultado: resultado as ResultadoContato,
        obs,
        data,
        motivo,
        vistoEm: lead.proximo_contato_em ?? null,
      });
      toast.success("Contato registrado.");
      onDone();
      onClose();
    } catch (e) {
      const msg = errorMessage(e, "Não foi possível registrar o contato.");
      toast.error(msg);
      // Aba antiga: o banco não gravou nada; recarrega para mostrar o próximo contato atual.
      if (msg.startsWith("Este contato já foi alterado")) {
        onDone();
        onClose();
      }
    } finally {
      enviando.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:min-h-11 [&_button]:whitespace-normal">
        <DialogHeader>
          <DialogTitle>Como foi?</DialogTitle>
          <DialogDescription className="break-words">
            {lead.nome} · {FUNIL[funilDe(lead)].nome}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Resultado do contato">
            {RESULTADOS_CONTATO.map((r) => (
              <Button
                key={r}
                type="button"
                size="sm"
                variant={resultado === r ? "default" : "outline"}
                aria-pressed={resultado === r}
                onClick={() => {
                  setResultado(r);
                  if (!digitou.current && lead.funil === "venda")
                    setMotivo(proximaAcao(lead, null, r));
                }}
              >
                {RESULTADO_CONTATO_LABEL[r]}
              </Button>
            ))}
          </div>
          <label className="block">
            <span className="text-xs text-muted-foreground">Observação (opcional)</span>
            <Textarea
              value={obs}
              maxLength={OBS_CONTATO_MAX}
              placeholder="Ex.: pediu para voltar na sexta"
              onChange={(e) => setObs(e.target.value)}
            />
          </label>

          <div className="space-y-2 rounded-md border p-2">
            <p className="font-medium">Novo próximo contato</p>
            <p className="text-xs text-muted-foreground">
              Todo lead em andamento precisa de um próximo passo.
            </p>
            <label className="block">
              <span className="text-xs text-muted-foreground">Data do próximo contato</span>
              <Input
                type="date"
                value={data}
                min={hoje}
                max={somarDias(hoje, 366)}
                onChange={(e) => setData(e.target.value)}
              />
            </label>
            {sugestao && sugestao.atalhos.length > 0 && (
              <div className="flex flex-wrap items-center gap-2" data-testid="crm-feito-atalhos">
                <span className="text-xs text-muted-foreground">Retornar em:</span>
                {sugestao.atalhos.map((d) => {
                  const alvo = somarDias(hoje, d);
                  return (
                    <Button
                      key={d}
                      type="button"
                      size="sm"
                      variant={data === alvo ? "default" : "outline"}
                      aria-pressed={data === alvo}
                      onClick={() => setData(alvo)}
                    >
                      {d} dias
                    </Button>
                  );
                })}
              </div>
            )}
            {sugestao && sugestao.atalhos.length === 0 && (
              <p
                className="text-xs text-muted-foreground"
                data-testid="crm-feito-sugestao-acompanhamento"
              >
                Sugestão do acompanhamento pós-dossiê: retorno em {DIAS_ACOMPANHAMENTO} dias. Pode
                alterar.
              </p>
            )}
            <label className="block">
              <span className="text-xs text-muted-foreground">Motivo</span>
              <Input
                value={motivo}
                maxLength={200}
                placeholder="Ex.: ligar para confirmar a visita"
                onChange={(e) => {
                  digitou.current = true;
                  setMotivo(e.target.value);
                }}
              />
            </label>
          </div>
          {erro && resultado && motivo && <p className="text-xs text-red-600">{erro}</p>}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button disabled={busy || Boolean(erro)} onClick={() => void salvar()}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
