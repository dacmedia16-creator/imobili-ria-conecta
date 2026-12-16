import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { errorMessage } from "@/lib/errors";
import {
  ALERTA_DUPLICADO,
  C2S_ACOMPANHAR_AJUDA,
  C2S_ACOMPANHAR_ATENCAO_1,
  C2S_ACOMPANHAR_ATENCAO_2,
  C2S_ACOMPANHAR_INSTRUCAO,
  C2S_ACOMPANHAR_TITULO,
  CHAVESNAMAO_EMAIL_ATENDIMENTO,
  CLIQUEIMUDEI_EMAIL_ATIVACAO,
  ESTADO_CARTAO_TEXTO,
  emailAtivacaoChaves,
  emailAtivacaoCliqueiMudei,
  ORIGEM_PAINEL_TITULO,
  ORIGEM_PASSO,
  alertaDuplicado,
  erroOrigemTexto,
  estadoCartao,
  urlDaOrigem,
  type OrigemEstado,
  type OrigemPainel,
  type PainelOrigens,
  type Prontidao,
} from "@/lib/leads-origens";
import {
  configurarAvisoPortal,
  configurarC2sAcompanhar,
  lerPainelOrigens,
  lerProntidao,
  tokenOrigem,
} from "@/lib/leads-origens-db";

const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

const PILL: Record<string, string> = {
  ligado: "bg-green-100 text-green-800",
  desligado: "bg-muted text-muted-foreground",
  aguardando: "bg-amber-100 text-amber-800",
};

type Confirmar =
  | { tipo: "gerar"; origem: OrigemPainel }
  | { tipo: "desligar"; origem: OrigemPainel }
  | { tipo: "aviso"; ativo: boolean }
  | { tipo: "c2s"; ativo: boolean }
  | null;

/**
 * t_badc5082: "Origens dos leads" (só administrador; o banco confere). Um cartão por origem com estado, contadores
 * (sem dado pessoal), Gerar link / Copiar / Desligar e o passo a passo. No topo, a chave do aviso no WhatsApp e a
 * prontidão (só números). Qualquer falha ao carregar (sem permissão, migration ausente) = a seção não aparece.
 */
export function LeadsOrigensPainel({ open }: { open: boolean }) {
  const [p, setP] = useState<PainelOrigens | null>(null);
  const [pr, setPr] = useState<Prontidao | null>(null);
  const [busy, setBusy] = useState(false);
  // URL com o token novo: só na memória desta tela, logo depois de gerar.
  const [url, setUrl] = useState<{ origem: OrigemPainel; url: string } | null>(null);
  const [confirmar, setConfirmar] = useState<Confirmar>(null);

  const carregar = useCallback(async () => {
    const [painel, pront] = await Promise.all([
      lerPainelOrigens().catch(() => null),
      lerProntidao().catch(() => null),
    ]);
    setP(painel);
    setPr(pront);
  }, []);

  useEffect(() => {
    if (!open) {
      setUrl(null);
      setConfirmar(null);
      return;
    }
    void carregar();
  }, [open, carregar]);

  if (!p) return null;

  const gerar = async (origem: OrigemPainel) => {
    setBusy(true);
    try {
      const token = await tokenOrigem(origem, "gerar");
      if (!token) throw new Error("Não foi possível gerar o link.");
      setUrl({ origem, url: urlDaOrigem(origem, window.location.origin, token) });
      toast.success("Link novo gerado. Copie e cole no portal.");
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível gerar o link."));
    } finally {
      setBusy(false);
    }
  };

  const desligar = async (origem: OrigemPainel) => {
    setBusy(true);
    try {
      await tokenOrigem(origem, "desligar");
      if (url?.origem === origem) setUrl(null);
      toast.success("Recebimento desligado.");
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível desligar."));
    } finally {
      setBusy(false);
    }
  };

  const aviso = async (ativo: boolean) => {
    setBusy(true);
    try {
      await configurarAvisoPortal(ativo);
      toast.success(ativo ? "Aviso no WhatsApp ligado." : "Aviso no WhatsApp desligado.");
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível alterar o aviso."));
    } finally {
      setBusy(false);
    }
  };

  // C2S acompanhar (F1/F2): só o administrador chega aqui (o painel inteiro some para os outros papéis) e o banco
  // ainda barra com 42501; a mensagem em português sai do mesmo mapa das outras chaves.
  const c2sAcompanhar = async (ativo: boolean) => {
    setBusy(true);
    try {
      await configurarC2sAcompanhar(ativo);
      toast.success(ativo ? "Acompanhamento do C2S ligado." : "Acompanhamento do C2S desligado.");
      await carregar();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível alterar o acompanhamento do C2S."));
    } finally {
      setBusy(false);
    }
  };

  const copiar = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url.url);
      toast.success("Link copiado.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o link e copie manualmente.");
    }
  };

  const confirmarAcao = () => {
    const c = confirmar;
    setConfirmar(null);
    if (!c) return;
    if (c.tipo === "gerar") void gerar(c.origem);
    else if (c.tipo === "desligar") void desligar(c.origem);
    else if (c.tipo === "c2s") void c2sAcompanhar(c.ativo);
    else void aviso(c.ativo);
  };

  const pedirGerar = (o: OrigemEstado) =>
    o.ligado ? setConfirmar({ tipo: "gerar", origem: o.origem }) : void gerar(o.origem);

  return (
    <section className="space-y-3 rounded-lg border p-3 text-sm" data-testid="origens-painel">
      <div>
        <h3 className="font-medium">Origens dos leads</h3>
        <p className="text-xs text-muted-foreground">
          Cada portal manda o lead direto para o ADM. O lead entra na distribuição da imobiliária.
          Só o administrador vê esta seção.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
        <div className="flex-1 space-y-1">
          <p className="font-medium">Avisar o corretor no WhatsApp (pelo número da Única)</p>
          <p className="text-xs text-muted-foreground" data-testid="origens-prontidao">
            {pr
              ? `Prontidão: corretores aptos ${pr.aptos} · sem celular cadastrado ${pr.sem_celular}.`
              : "Prontidão indisponível."}{" "}
            {p.aviso_whats
              ? "Cada lead de portal avisa o corretor da vez."
              : "Nenhum aviso sai enquanto estiver desligado."}
          </p>
        </div>
        <Switch
          aria-label="Avisar o corretor no WhatsApp"
          checked={p.aviso_whats}
          disabled={busy}
          onCheckedChange={(v) => setConfirmar({ tipo: "aviso", ativo: v })}
        />
      </div>

      {alertaDuplicado(p.origens) && (
        <p
          className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700"
          role="alert"
          data-testid="origens-alerta-duplicado"
        >
          {ALERTA_DUPLICADO}
        </p>
      )}

      {p.origens.map((o) => {
        const est = estadoCartao(o);
        return (
          <div
            key={o.origem}
            className="space-y-2 rounded-lg border p-3"
            data-testid={`origem-${o.origem}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="flex-1 font-medium">{ORIGEM_PAINEL_TITULO[o.origem]}</h4>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PILL[est]}`}>
                {ESTADO_CARTAO_TEXTO[est]}
              </span>
            </div>
            {est !== "aguardando" && (
              <>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="rounded-md bg-muted/50 p-2">
                    <b className="block text-base">{o.total}</b>
                    leads recebidos
                  </div>
                  <div className="rounded-md bg-muted/50 p-2">
                    <b className="block">{dataHora(o.ultimo_em)}</b>
                    último lead
                  </div>
                  <div className="rounded-md bg-muted/50 p-2">
                    <b className="block">{erroOrigemTexto(o.ultimo_erro)}</b>
                    último erro{o.ultimo_erro_em ? ` (${dataHora(o.ultimo_erro_em)})` : ""}
                  </div>
                </div>
                {o.ligado && o.ligado_em && (
                  <p className="text-xs text-muted-foreground">
                    Link gerado em {dataHora(o.ligado_em)}.
                  </p>
                )}
                {url?.origem === o.origem && (
                  <div className="grid gap-1">
                    <Label htmlFor={`url-${o.origem}`}>Link para colar no portal</Label>
                    <div className="flex gap-2">
                      <Input
                        id={`url-${o.origem}`}
                        readOnly
                        value={url.url}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <Button size="sm" variant="outline" onClick={() => void copiar()}>
                        Copiar
                      </Button>
                    </div>
                    <p className="text-xs text-amber-700">
                      Guarde só no portal: por segurança, este link aparece só agora. Se perder,
                      gere outro.
                    </p>
                    {o.origem === "chavesnamao" && (
                      <a
                        className="text-xs font-medium text-primary underline"
                        href={emailAtivacaoChaves(url.url).mailto}
                        data-testid="chavesnamao-email"
                      >
                        Abrir e-mail para {CHAVESNAMAO_EMAIL_ATENDIMENTO} pedindo a ativação
                      </a>
                    )}
                    {o.origem === "cliqueimudei" && (
                      <a
                        className="text-xs font-medium text-primary underline"
                        href={emailAtivacaoCliqueiMudei(url.url).mailto}
                        data-testid="cliqueimudei-email"
                      >
                        Abrir e-mail para {CLIQUEIMUDEI_EMAIL_ATIVACAO} pedindo a ativação
                      </a>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => pedirGerar(o)}>
                    {o.ligado ? "Gerar link novo" : "Gerar link"}
                  </Button>
                  {o.ligado && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmar({ tipo: "desligar", origem: o.origem })}
                    >
                      Desligar
                    </Button>
                  )}
                </div>
              </>
            )}
            <p className="text-xs text-muted-foreground">{ORIGEM_PASSO[o.origem]}</p>
            {o.origem === "c2s" && (
              <div
                className="space-y-2 rounded-md border border-dashed p-2"
                data-testid="c2s-acompanhar"
              >
                <div className="flex items-start gap-3">
                  <Label htmlFor="c2s-acompanhar-chave" className="flex-1 font-medium leading-snug">
                    {C2S_ACOMPANHAR_TITULO}
                  </Label>
                  <Switch
                    id="c2s-acompanhar-chave"
                    checked={p.c2s_acompanhar}
                    disabled={busy}
                    onCheckedChange={(v) => setConfirmar({ tipo: "c2s", ativo: v })}
                  />
                </div>
                {p.c2s_acompanhar_em && (
                  <p className="text-xs text-muted-foreground" data-testid="c2s-acompanhar-quem">
                    {p.c2s_acompanhar ? "Ligado" : "Desligado"}
                    {p.c2s_acompanhar_por ? ` por ${p.c2s_acompanhar_por}` : ""} em{" "}
                    {dataHora(p.c2s_acompanhar_em)}.
                  </p>
                )}
                <div
                  className="space-y-1 text-xs text-muted-foreground"
                  data-testid="c2s-acompanhar-ajuda"
                >
                  {C2S_ACOMPANHAR_AJUDA.map((t) => (
                    <p key={t}>{t}</p>
                  ))}
                  <p className="text-amber-700">{C2S_ACOMPANHAR_ATENCAO_1}</p>
                  <p className="text-amber-700">{C2S_ACOMPANHAR_ATENCAO_2}</p>
                </div>
                {p.c2s_acompanhar && (
                  <p
                    className="rounded-md bg-muted/50 p-2 text-xs"
                    data-testid="c2s-acompanhar-instrucao"
                  >
                    {C2S_ACOMPANHAR_INSTRUCAO}
                  </p>
                )}
              </div>
            )}
          </div>
        );
      })}

      <ConfirmDialog
        open={confirmar !== null}
        onOpenChange={(v) => !v && setConfirmar(null)}
        title={
          confirmar?.tipo === "gerar"
            ? "Gerar um link novo?"
            : confirmar?.tipo === "desligar"
              ? "Desligar o recebimento?"
              : confirmar?.tipo === "c2s"
                ? confirmar.ativo
                  ? "Ligar o acompanhamento do C2S?"
                  : "Desligar o acompanhamento do C2S?"
                : confirmar?.tipo === "aviso" && confirmar.ativo
                  ? "Ligar o aviso no WhatsApp?"
                  : "Desligar o aviso no WhatsApp?"
        }
        description={
          confirmar?.tipo === "gerar"
            ? "O link atual para de funcionar na hora. Você vai precisar colar o link novo no portal."
            : confirmar?.tipo === "desligar"
              ? "O portal deixa de conseguir entregar leads aqui."
              : confirmar?.tipo === "c2s"
                ? confirmar.ativo
                  ? "O Hub passa a seguir o C2S: troca de corretor, bolsão e arquivamento. Depois, marque no webhook do C2S os eventos de alteração e de encerramento."
                  : "Volta ao comportamento de hoje: só lead novo entra. Nada do que já foi feito é apagado."
                : confirmar?.tipo === "aviso" && confirmar.ativo
                  ? "Cada lead novo de portal avisa o corretor da vez no WhatsApp, pelo número da Única."
                  : "Os corretores deixam de receber o aviso no WhatsApp. O sino do sistema continua."
        }
        confirmLabel={
          confirmar?.tipo === "gerar"
            ? "Gerar link novo"
            : confirmar?.tipo === "desligar"
              ? "Desligar"
              : (confirmar?.tipo === "aviso" || confirmar?.tipo === "c2s") && confirmar.ativo
                ? "Ligar"
                : "Desligar"
        }
        destructive={confirmar?.tipo === "desligar"}
        onConfirm={confirmarAcao}
      />
    </section>
  );
}
