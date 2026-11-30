import { useEffect, useState } from "react";
import { MessageSquare, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorState, ListSkeleton } from "@/components/visual/base";
import type { MensagemIa } from "@/lib/leads-ia";
import { STATUS_MSG_LABEL } from "@/lib/leads-ia";
import { lerConversaIa } from "@/lib/leads-db";
import { autorConversa, ehMarcadorMidia, ordenarConversa } from "@/lib/leads-reativo";

const hora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });

/** Botão "Ver conversa" de cada lead da Reativação. */
export function BotaoVerConversa({
  onClick,
  nome,
  className,
}: {
  onClick: () => void;
  nome: string;
  className?: string;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      className={className}
      aria-label={`Ver conversa com ${nome}`}
      onClick={onClick}
      data-testid="reativacao-ver-conversa"
    >
      <MessageSquare className="mr-1 h-4 w-4" /> Ver conversa
    </Button>
  );
}

/**
 * Conversa completa com a assistente (t_a375b24e). Reaproveita a consulta de "Meus leads" (lerConversaIa):
 * a RLS de lead_conversas/lead_mensagens (lead_ia_pode_ver + lead_reativo_oculto) só entrega lead do
 * Reativo ainda não distribuído ao DONO; outro admin recebe vazio e o anon não lê nada. Só leitura.
 */
export function ReativacaoConversa({
  lead,
  assistente,
  onClose,
}: {
  lead: { id: string; nome: string } | null;
  assistente: string;
  onClose: () => void;
}) {
  const [msgs, setMsgs] = useState<MensagemIa[] | null | undefined>(undefined);
  const [erro, setErro] = useState(false);
  const [versao, setVersao] = useState(0);
  const leadId = lead?.id ?? null;

  useEffect(() => {
    if (!leadId) return;
    let vivo = true;
    setMsgs(undefined);
    setErro(false);
    lerConversaIa(leadId)
      .then((r) => vivo && setMsgs(r.conversa ? ordenarConversa(r.mensagens) : null))
      .catch(() => vivo && setErro(true));
    return () => {
      vivo = false;
    };
  }, [leadId, versao]);

  return (
    <Dialog open={lead !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="flex max-w-lg flex-col gap-3 p-4 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none sm:p-6"
        data-testid="reativacao-conversa"
      >
        <DialogHeader className="pr-10 text-left">
          <DialogTitle>Conversa com {lead?.nome}</DialogTitle>
          <DialogDescription>
            Tudo o que o cliente, a {assistente} e o sistema escreveram, do mais antigo ao mais
            novo.
          </DialogDescription>
        </DialogHeader>
        {erro ? (
          <ErrorState onRetry={() => setVersao((v) => v + 1)}>
            Não foi possível carregar a conversa.
          </ErrorState>
        ) : msgs === undefined ? (
          <ListSkeleton />
        ) : msgs === null || msgs.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="reativacao-conversa-vazia">
            Ainda não há conversa com este cliente.
          </p>
        ) : (
          <ol
            className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain sm:max-h-[60vh]"
            aria-label={`Mensagens da conversa com ${lead?.nome}`}
          >
            {msgs.map((m) => {
              const cliente = m.autor === "cliente";
              const midia = ehMarcadorMidia(m.texto);
              return (
                <li
                  key={m.id}
                  className={cliente ? "text-right" : ""}
                  data-testid="reativacao-msg"
                  data-autor={m.autor}
                >
                  <div
                    className={`inline-block max-w-[90%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-left text-sm ${
                      cliente
                        ? "bg-primary/10"
                        : m.autor === "sistema"
                          ? "border border-dashed bg-background text-muted-foreground"
                          : "bg-muted"
                    }`}
                  >
                    {midia ? (
                      <span className="inline-flex items-center gap-1 italic">
                        <Paperclip className="h-4 w-4" aria-hidden /> Áudio ou arquivo (não aparece
                        aqui)
                      </span>
                    ) : (
                      m.texto
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    <b className="font-medium">{autorConversa(m.autor, assistente)}</b> ·{" "}
                    {hora(m.created_at)}
                    {STATUS_MSG_LABEL[m.status] ? ` · ${STATUS_MSG_LABEL[m.status]}` : ""}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
