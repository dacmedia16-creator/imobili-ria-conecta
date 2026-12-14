import { proximaAcao } from "@/lib/crm-venda";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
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
import { ArquivarVendaDialog } from "@/components/leads/ArquivarVendaDialog";
import type { Lead, MotivoPerda } from "@/lib/leads";
import type { ExclusiveUnit } from "@/lib/exclusive-captures";
import {
  DIAS_ACOMPANHAMENTO,
  FUNIL,
  funilDe,
  hojeSP,
  nomeEtapa,
  somarDias,
  sugestaoProximo,
  validarProximo,
  type Etapa,
  type Pedido,
} from "@/lib/crm";
import { converterCaptacao, converterVenda, moverLead, salvarProximo } from "@/lib/crm-db";

const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

export type PedidoMover = {
  lead: Lead;
  para: Etapa;
  tipo: Exclude<Pedido, "nada" | "bloqueado">;
};

/**
 * Diálogo único do CRM: próximo contato (mover para etapa aberta ou só remarcar), motivo da perda e
 * fechar (converter em venda/captação ou só mover). O banco repete todas as regras.
 */
export function CrmMoverDialog({
  pedido,
  motivos,
  captacaoLigada,
  unidades,
  onClose,
  onDone,
  onArchived,
}: {
  pedido: PedidoMover | { lead: Lead; para: null; tipo: "proximo" } | null;
  motivos: MotivoPerda[];
  captacaoLigada: boolean;
  unidades: ExclusiveUnit[];
  onClose: () => void;
  onDone: () => void;
  onArchived: (id: string) => void;
}) {
  const navigate = useNavigate();
  const hoje = hojeSP();
  const [data, setData] = useState(somarDias(hoje, 1));
  const [motivo, setMotivo] = useState("");
  const [perda, setPerda] = useState("");
  const [obs, setObs] = useState("");
  const [unidade, setUnidade] = useState("");
  const [busy, setBusy] = useState(false);

  // Sugestão do Método Denis (t_ab39e04e): +7 no acompanhamento pós-dossiê; 7/10/15 no retorno da venda.
  const sugestao =
    pedido?.tipo === "proximo" ? sugestaoProximo(pedido.lead, pedido.para, hoje) : null;

  useEffect(() => {
    const hoje = hojeSP();
    const s = pedido?.tipo === "proximo" ? sugestaoProximo(pedido.lead, pedido.para, hoje) : null;
    // Com sugestão: data sugerida; motivo sugerido (acompanhamento) ou o de antes (venda, sem motivo pronto).
    const atual = pedido?.lead.proximo_contato_em;
    setData(s ? s.data : atual && atual >= hoje ? atual : somarDias(hoje, 1));
    const motivoAntes = pedido?.para === null ? (pedido.lead.proximo_contato_motivo ?? "") : "";
    setMotivo(
      s?.motivo ||
        (motivoAntes.trim() ? motivoAntes : pedido ? proximaAcao(pedido.lead, pedido.para) : ""),
    );
    setPerda("");
    setObs("");
  }, [pedido]);
  useEffect(() => {
    setUnidade(unidades.length === 1 ? unidades[0].id : "");
  }, [pedido, unidades]);

  if (!pedido) return null;
  const { lead, para, tipo } = pedido;
  const f = funilDe(lead);
  if (tipo === "perda" && f === "venda") {
    return (
      <ArquivarVendaDialog
        key={lead.id}
        lead={lead}
        motivos={motivos}
        onClose={onClose}
        onArchived={onArchived}
      />
    );
  }
  const ativas = unidades.filter((u) => (u as { ativo?: boolean }).ativo !== false);
  const erroProximo = tipo === "proximo" ? validarProximo(data, motivo, hoje) : null;

  const run = async (fn: () => Promise<void>, ok: string) => {
    if (busy) return;
    if (tipo === "proximo") {
      const erro = validarProximo(data, motivo, hojeSP());
      if (erro) {
        toast.error(erro);
        return;
      }
    }
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      onDone();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível concluir."));
    } finally {
      setBusy(false);
    }
  };

  const titulo =
    para === null
      ? "Próximo contato"
      : tipo === "perda"
        ? "Marcar como perdido"
        : tipo === "fechar"
          ? `${nomeEtapa(f, "ganho")}: ${lead.nome}`
          : `Mover para ${nomeEtapa(f, para)}`;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md [overflow-wrap:anywhere] [&_button]:min-h-11 [&_button]:min-w-11 [&_input]:min-h-11 [&_button]:whitespace-normal">
        <DialogHeader>
          <DialogTitle className="break-words">{titulo}</DialogTitle>
          <DialogDescription className="break-words">
            {lead.nome} · {FUNIL[f].nome}
          </DialogDescription>
        </DialogHeader>

        {tipo === "proximo" && (
          <div className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              Todo lead em andamento precisa de um próximo passo: data e motivo do próximo contato.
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
              <div className="flex flex-wrap items-center gap-2" data-testid="crm-atalhos-retorno">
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
                data-testid="crm-sugestao-acompanhamento"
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
                onChange={(e) => setMotivo(e.target.value)}
              />
            </label>
            {erroProximo && motivo && <p className="text-xs text-red-600">{erroProximo}</p>}
          </div>
        )}

        {tipo === "perda" && (
          <div className="space-y-2 text-sm">
            <select
              className={SELECT}
              value={perda}
              onChange={(e) => setPerda(e.target.value)}
              aria-label="Motivo da perda"
            >
              <option value="">Motivo da perda…</option>
              {motivos.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
            </select>
            <Textarea
              value={obs}
              onChange={(e) => setObs(e.target.value)}
              maxLength={1000}
              placeholder="Observação (opcional)"
            />
          </div>
        )}

        {tipo === "fechar" && (
          <div className="space-y-3 text-sm">
            {f === "venda" ? (
              <p className="text-muted-foreground">
                “Converter em venda” cria a venda já preenchida (comprador, imóvel e captador quando
                houver) e vincula ao lead. Depois é só completar na tela da venda.
              </p>
            ) : f === "locacao" ? (
              <p className="text-muted-foreground">
                O lead vai para Fechado. O contrato de locação é feito no módulo Locação.
              </p>
            ) : captacaoLigada ? (
              <>
                <p className="text-muted-foreground">
                  “Converter em captação” cria a captação exclusiva com o proprietário já
                  preenchido. Você vira o captador.
                </p>
                <select
                  className={SELECT}
                  value={unidade}
                  onChange={(e) => setUnidade(e.target.value)}
                  aria-label="Unidade da captação"
                >
                  <option value="">Unidade da captação…</option>
                  {ativas.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nome}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <p className="text-muted-foreground">
                A Captação exclusiva está desligada nesta imobiliária: o lead só muda de etapa.
              </p>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          {tipo === "proximo" && (
            <Button
              disabled={busy || Boolean(erroProximo)}
              onClick={() =>
                para === null
                  ? run(() => salvarProximo(lead.id, data, motivo), "Próximo contato salvo.")
                  : run(
                      () => moverLead(lead.id, para, { proximoEm: data, proximoMotivo: motivo }),
                      `Movido para ${nomeEtapa(f, para)}.`,
                    )
              }
            >
              {para === null ? "Salvar" : "Mover"}
            </Button>
          )}
          {tipo === "perda" && (
            <Button
              variant="destructive"
              disabled={busy || !perda}
              onClick={() =>
                run(
                  () => moverLead(lead.id, "perdido", { motivoPerdaId: perda, obs }),
                  "Lead marcado como perdido.",
                )
              }
            >
              Marcar perdido
            </Button>
          )}
          {tipo === "fechar" && (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(() => moverLead(lead.id, "ganho"), `Movido para ${nomeEtapa(f, "ganho")}.`)
                }
              >
                Só mover (vincular depois)
              </Button>
              {f === "venda" && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const id = await converterVenda(lead.id);
                      void navigate({ to: "/vendas/$id", params: { id } });
                    }, "Venda criada a partir do lead.")
                  }
                >
                  Converter em venda
                </Button>
              )}
              {f === "captacao" && captacaoLigada && (
                <Button
                  disabled={busy || !unidade}
                  onClick={() =>
                    run(async () => {
                      const id = await converterCaptacao(lead.id, unidade);
                      void navigate({ to: "/exclusividades/$id", params: { id } });
                    }, "Captação criada a partir do lead.")
                  }
                >
                  Converter em captação
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
