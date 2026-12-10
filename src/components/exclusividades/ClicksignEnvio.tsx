import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/errors";
import { ClicksignGestaoEnvelope } from "@/components/exclusividades/ClicksignGestaoEnvelope";
import {
  canFollowEnvelope,
  canManageEnvelope,
  canStartEnvelope,
  CLICKSIGN_DISABLED,
  clicksignCaptureConfig,
  envelopeStatusLabel,
  reconcileClicksign,
  corretorContratoAssina,
  cpfsProprietarios,
  extrasProblemas,
  resumoExtras,
  sendDialogErrors,
  sendToClicksign,
  AVISO_PDF_TESTEMUNHAS,
  clicksignCaptureConfigOuErro,
  erroRegerarPdf,
  orientacaoPdfSemBotao,
  type ClicksignCaptureConfig,
  type TestemunhasCaptacao,
  cancelCaptureClicksignPapel,
  modoAssinaturaCaptacao,
  mostrarEscolhaCaptacao,
  podeTrocarCaptacaoParaClicksign,
  podeTrocarCaptacaoParaPapel,
  podeCancelarCorrigir,
  orientacaoDevolver,
} from "@/lib/exclusive-clicksign";
import { CancelarEnvioCorrigir } from "@/components/exclusividades/CancelarEnvioCorrigir";
import { canReconcile } from "@/lib/sale-clicksign";
import {
  EscolhaAssinaturaVenda,
  TrocarParaPapelButton,
} from "@/components/vendas/AssinaturaManualVenda";
import { TestemunhasAutomaticas } from "@/components/exclusividades/TestemunhasAutomaticas";
import { ContratoSemCreci } from "@/components/exclusividades/ContratoSemCreci";
import { TITULO_ESCOLHA_CLICKSIGN } from "@/lib/captacao-textos-proprio";

const db = supabase as unknown as SupabaseClient;

/**
 * Envio da captação para assinatura na Clicksign. Fica oculto enquanto a organização não habilitar
 * a integração (clicksign_org_settings.enabled = false por padrão) ou se a leitura falhar.
 * Com a Clicksign ligada, mostra "Como vai ser assinado?" (Clicksign ou papel) e a troca nos dois
 * sentidos sem envio em dobro (t_e6f778ac; o banco confere de novo).
 */
export function ClicksignEnvio({
  captureId,
  status,
  form,
  hasGerado,
  dirty,
  onSent,
  podeManual = false,
  temAssinado = false,
  onManual,
  onModo,
  testemunhas,
  onTestemunhas,
  podeCorrigirContato = false,
  ehCaptador = false,
  onRegerarPdf,
  podeDevolver = false,
}: {
  /**
   * t_492f6aaa (Plano B, decisão de Denis 10/12): regera o PDF para assinatura com as testemunhas
   * atuais (a mesma geração do cartão "Gerar PDF para assinatura"). A janela fecha, o PDF é gerado e
   * a janela reabre lendo tudo do zero; falhou = erro no cartão com "Tentar de novo", sem reabrir.
   * Lança se o PDF não ficou pronto para a Clicksign. Ausente = sem o botão no aviso.
   */
  onRegerarPdf?: () => Promise<void>;
  /** Mesma condição do cartão "Conferência do gestor" (com "Devolver"): orienta quem não gera. */
  podeDevolver?: boolean;
  /** Quem vê é o corretor captador: também pode "Cancelar envio e corrigir" (t_56fe674e, decisão 1). */
  ehCaptador?: boolean;
  /** Corretor captador ou gestor da captação: "Corrigir contato" em Signatários (t_867f464c). */
  podeCorrigirContato?: boolean;
  captureId: string;
  status: string;
  form: Record<string, unknown> | null;
  /** Testemunhas automáticas (corretor + gestor da equipe, t_e8078685). null = não deu para ler. */
  testemunhas: TestemunhasCaptacao | null;
  onTestemunhas: (t: TestemunhasCaptacao | null) => void;
  hasGerado: boolean;
  dirty: boolean;
  onSent: () => Promise<unknown> | void;
  /** Gestor/TL/ADM da captação: pode levar para a assinatura no papel (regra do banco). */
  podeManual?: boolean;
  /** Já há contrato assinado válido anexado (aí é conferir e aprovar, não trocar). */
  temAssinado?: boolean;
  /** "Manual – papel": registra a captação em em_assinatura sem Clicksign. */
  onManual?: () => Promise<void>;
  /** Informa à tela se a Clicksign está disponível e se há envelope ativo. */
  onModo?: (m: {
    disponivel: boolean;
    envelopeAtivo: boolean;
    /** t_56fe674e (Fatia 2): orientação do Devolver travado; null = livre. */
    devolver: string | null;
  }) => void;
}) {
  const [config, setConfig] = useState<ClicksignCaptureConfig>(CLICKSIGN_DISABLED);
  const [open, setOpen] = useState(false);
  const [imob, setImob] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [algumAssinou, setAlgumAssinou] = useState<boolean | null>(null);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erroPdf, setErroPdf] = useState<string | null>(null);
  /** PDF novo confirmado, mas a releitura da Clicksign falhou: só reabrir a janela (sem gerar). */
  const [abrirFalhou, setAbrirFalhou] = useState(false);
  /** "Abrir envio de novo" em andamento (só relê a configuração; não gera PDF). */
  const [abrindo, setAbrindo] = useState(false);

  const refresh = useCallback(
    () => clicksignCaptureConfig(db, captureId).then(setConfig),
    [captureId],
  );
  useEffect(() => {
    void refresh();
  }, [refresh, status]);
  useEffect(() => {
    onModo?.({
      disponivel: config.enabled && config.can_send,
      envelopeAtivo:
        config.enabled &&
        (!canStartEnvelope(config.envelope) ||
          (status === "em_assinatura" && config.envelope?.status === "canceled")),
      devolver: config.enabled
        ? orientacaoDevolver({
            status,
            envelope: config.envelope,
            algumAssinou,
            temAssinado,
            podeCancelar: podeCancelarCorrigir(config, status, ehCaptador),
            podeConferir: canReconcile(config.can_send, config.envelope ?? null, Date.now()),
          })
        : null,
    });
  }, [config, onModo, status, algumAssinou, temAssinado, ehCaptador]);

  const errors = useMemo(
    () =>
      config.enabled
        ? [
            ...sendDialogErrors({
              form,
              imobiliariaIds: imob,
              testemunhas,
              pdfSize: config.pdf_size,
            }),
            // t_e0053841: extra com conflito novo (marcada pelo banco) trava o envio com o que fazer.
            ...extrasProblemas(testemunhas),
          ]
        : [],
    [config, form, imob, testemunhas],
  );

  // Falha ambígua (t_492f6aaa): só sai do "não confirmado" com uma leitura NOVA do banco dizendo
  // pdf_ok (ex.: o gestor gerou pelo cartão da tela). A página zera pdfOk antes do upload.
  // A leitura de referência é a que estava na tela quando o erro apareceu (pode ser anterior ao
  // upload); só uma leitura POSTERIOR com pdf_ok libera.
  const twNoErro = useRef<TestemunhasCaptacao | null | undefined>(undefined);
  useEffect(() => {
    if (!erroPdf) {
      twNoErro.current = undefined;
      return;
    }
    if (twNoErro.current === undefined) {
      twNoErro.current = testemunhas;
      return;
    }
    if (testemunhas !== twNoErro.current && testemunhas?.pdfOk) setErroPdf(null);
  }, [erroPdf, testemunhas]);

  if (!config.enabled) return null;
  const envelope = config.envelope;
  const trocarParaClicksign = podeTrocarCaptacaoParaClicksign(config, status, temAssinado);
  const podeEnviar =
    config.can_send &&
    hasGerado &&
    canStartEnvelope(envelope) &&
    (status === "enviada" || trocarParaClicksign);
  const escolha = !!onManual && podeEnviar && mostrarEscolhaCaptacao(status, envelope, podeManual);
  const trocarParaPapel = podeManual && podeTrocarCaptacaoParaPapel(config, status);
  const manualAtivo = modoAssinaturaCaptacao(status, envelope) === "manual";
  if (!podeEnviar && !envelope) return null;

  const bloqueioAbrir = dirty
    ? "Salve as alterações antes de enviar"
    : config.imobiliaria.length === 0
      ? "Nenhuma pessoa configurada para assinar pela imobiliária. Peça ao administrador."
      : null;

  const enviar = async () => {
    if (errors.length) return;
    setBusy(true);
    try {
      const r = await sendToClicksign(db, { captureId, imobiliariaIds: imob });
      if (r.warning) toast.warning(r.warning);
      else
        toast.success(
          `Enviado pela Clicksign${r.is_test ? " (TESTE)" : ""} para ${r.signers} signatários.`,
        );
      setOpen(false);
      setImob([]);
      await onSent();
    } catch (e) {
      toast.error(errorMessage(e, "Falha ao enviar para a Clicksign"));
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  // Plano B: fecha a janela, gera o PDF e só reabre (com tudo lido de novo e sem escolhas antigas)
  // se a geração terminou certa. Falha: o erro fica no cartão com "Tentar de novo".
  const regerarPdf = async () => {
    if (!onRegerarPdf || gerandoPdf) return;
    setOpen(false);
    setImob([]);
    setErroPdf(null);
    setAbrirFalhou(false);
    setGerandoPdf(true);
    try {
      try {
        await onRegerarPdf();
      } catch (e) {
        setErroPdf(erroRegerarPdf(errorMessage(e, "erro desconhecido")));
        return;
      }
      // "Gerando PDF…" segue até a configuração da Clicksign ser relida: nada abre a janela antes.
      await reabrirEnvio();
    } finally {
      setGerandoPdf(false);
    }
  };

  // Relê a configuração da Clicksign uma vez e reabre a janela. Falha de leitura NÃO vira
  // "desligado" (o cartão fica, com "Abrir envio de novo"); desativação confirmada fecha o cartão.
  const reabrirEnvio = async () => {
    try {
      const c = await clicksignCaptureConfigOuErro(db, captureId);
      setConfig(c);
      setAbrirFalhou(false);
      if (c.enabled) setOpen(true);
    } catch {
      setAbrirFalhou(true);
    }
  };

  // Gerando/abrindo, PDF novo não confirmado (erroPdf: saída = gerar de novo) ou PDF pronto com a
  // releitura falha (saída = "Abrir envio de novo"): os botões normais ficam "Aguarde…" desabilitados.
  const travadoRegerar = gerandoPdf || abrindo || abrirFalhou || !!erroPdf;
  const abrirEnvio = () => {
    if (travadoRegerar) return;
    if (bloqueioAbrir) toast.warning(bloqueioAbrir);
    else setOpen(true);
  };

  const cancelarParaPapel = async () => {
    try {
      const r = await cancelCaptureClicksignPapel(db, captureId);
      if (r.warning) toast.warning(r.warning, { duration: 12000 });
      else toast.success("Clicksign cancelada. Siga com a assinatura no papel.");
      await onSent();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível cancelar na Clicksign agora"));
    } finally {
      void refresh();
    }
  };

  const conferir = async () => {
    setBusy(true);
    try {
      const r = await reconcileClicksign(db, captureId);
      if (r.result === "manual") toast.warning(r.message, { duration: 12000 });
      else toast.success(r.message);
      if (r.warning) toast.warning(r.warning, { duration: 10000 });
      await onSent();
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível conferir na Clicksign agora"));
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  return (
    <Card data-testid="clicksign-envio">
      <CardHeader>
        <CardTitle>Assinatura pela Clicksign{config.test_mode ? " (modo teste)" : ""}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {gerandoPdf && (
          <p role="status" className="text-sm font-medium" data-testid="regerar-pdf-gerando">
            Gerando PDF… A janela de envio abre de novo quando terminar.
          </p>
        )}
        {abrindo && (
          <p role="status" className="text-sm font-medium" data-testid="regerar-pdf-abrindo">
            Abrindo envio…
          </p>
        )}
        {abrirFalhou && !gerandoPdf && !abrindo && (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="regerar-pdf-abrir-falhou"
          >
            <p>
              PDF gerado, mas não consegui abrir o envio. Toque em "Abrir envio de novo" (não gera
              outro PDF).
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 w-full bg-white sm:w-auto"
              disabled={busy || abrindo}
              onClick={() => {
                setAbrindo(true);
                void reabrirEnvio().finally(() => setAbrindo(false));
              }}
            >
              Abrir envio de novo
            </Button>
          </div>
        )}
        {erroPdf && !gerandoPdf && (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800"
            data-testid="regerar-pdf-erro"
          >
            <p>{erroPdf}</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 w-full bg-white sm:w-auto"
              disabled={busy}
              data-testid="regerar-pdf-de-novo"
              onClick={() => void regerarPdf()}
            >
              Gerar PDF de novo
            </Button>
          </div>
        )}
        {envelope && !(manualAtivo && envelope.status === "canceled") && (
          <p className="text-sm">{envelopeStatusLabel(envelope)}</p>
        )}
        {canReconcile(config.can_send, envelope) && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            data-testid="clicksign-conferir"
            onClick={() => void conferir()}
          >
            Conferir na Clicksign
          </Button>
        )}
        {envelope?.status === "canceled" && podeCancelarCorrigir(config, status, ehCaptador) && (
          <div className="space-y-2">
            <p className="text-sm text-amber-800">
              O envio foi cancelado na Clicksign, mas a captação ainda está em assinatura. Confirme
              abaixo para concluir a correção.
            </p>
            <CancelarEnvioCorrigir
              db={db}
              captureId={captureId}
              envio={envelope.created_at}
              algumAssinou={false}
              onCanceled={async () => {
                await refresh();
                await onSent();
              }}
            />
          </div>
        )}
        {envelope && canFollowEnvelope(config) && (
          <ClicksignGestaoEnvelope
            db={db}
            captureId={captureId}
            envelope={envelope}
            testMode={config.test_mode}
            canManage={canManageEnvelope(config)}
            podeCorrigirContato={
              status === "em_assinatura" && (podeCorrigirContato || canManageEnvelope(config))
            }
            onChanged={async () => {
              await refresh();
              await onSent();
            }}
            onAssinaturas={setAlgumAssinou}
            acaoExtra={
              podeCancelarCorrigir(config, status, ehCaptador)
                ? (algumAssinou) => (
                    <CancelarEnvioCorrigir
                      db={db}
                      captureId={captureId}
                      envio={envelope.created_at}
                      algumAssinou={algumAssinou}
                      onCanceled={async () => {
                        await refresh();
                        await onSent();
                      }}
                    />
                  )
                : undefined
            }
          />
        )}
        {trocarParaPapel && (
          <TrocarParaPapelButton alvo="a captação" onConfirm={cancelarParaPapel} />
        )}
        {escolha && onManual && (
          <EscolhaAssinaturaVenda
            bloqueado={false}
            alvo="A captação"
            tituloClicksign={TITULO_ESCOLHA_CLICKSIGN}
            contratoNome="PDF para assinatura: contrato + Plano de Marketing"
            ultimoPasso="aprove a captação"
            onClicksign={abrirEnvio}
            onManual={onManual}
            clicksignAguarde={travadoRegerar}
          />
        )}
        {trocarParaClicksign && !escolha && (
          <>
            <p className="text-sm text-muted-foreground">
              Assinatura manual (papel) em andamento. Se preferir, troque para a Clicksign: ninguém
              recebe o contrato duas vezes.
            </p>
            <Button
              variant="outline"
              disabled={busy || !!bloqueioAbrir || travadoRegerar}
              data-testid="trocar-clicksign"
              onClick={abrirEnvio}
            >
              {travadoRegerar ? "Aguarde…" : "Trocar para Clicksign"}
            </Button>
            {bloqueioAbrir && <p className="text-xs text-muted-foreground">{bloqueioAbrir}</p>}
          </>
        )}
        {podeEnviar && !escolha && !trocarParaClicksign && (
          <>
            <p className="text-sm text-muted-foreground">
              Assinam ao mesmo tempo, com código por e-mail: proprietário(s),{" "}
              {corretorContratoAssina(testemunhas)
                ? testemunhas!.modo === "captador_corretor"
                  ? `${testemunhas!.contrato!.nome || "o captador"} como Corretor, `
                  : `${testemunhas!.contrato!.nome || "o gestor/TL do contrato"} como Corretor (o captador não tem CRECI), `
                : ""}
              imobiliária e 2{" "}
              {testemunhas?.captadorProprietario
                ? "testemunhas digitadas (o captador também é proprietário e assina como proprietário)"
                : testemunhas?.modo === "sem_creci"
                  ? "testemunhas (o captador, que não tem CRECI, e a testemunha 2 digitada)"
                  : testemunhas?.modo === "captador_corretor"
                    ? "testemunhas (o gestor da equipe e a testemunha 2 escolhida ou avulsa)"
                    : "testemunhas (o corretor da captação e o gestor da equipe dele)"}
              {resumoExtras(testemunhas)}. Prazo: {config.deadline_days} dias. Quando todos
              assinarem, o PDF assinado é anexado sozinho; a aprovação continua manual.
            </p>
            <Button disabled={busy || !!bloqueioAbrir || travadoRegerar} onClick={abrirEnvio}>
              {travadoRegerar ? "Aguarde…" : "Enviar pela Clicksign"}
            </Button>
            {bloqueioAbrir && <p className="text-xs text-muted-foreground">{bloqueioAbrir}</p>}
          </>
        )}
      </CardContent>
      <Dialog open={open && !gerandoPdf && !abrindo} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Enviar para assinatura na Clicksign</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                Quem assina pela imobiliária (1 ou mais)
              </legend>
              {config.imobiliaria.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={imob.includes(p.id)}
                    onCheckedChange={(v) =>
                      setImob((cur) =>
                        v === true ? [...cur, p.id] : cur.filter((x) => x !== p.id),
                      )
                    }
                  />
                  {p.nome}
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                {testemunhas?.modo === "sem_creci" || testemunhas?.modo === "captador_corretor"
                  ? "Corretor no contrato e testemunhas"
                  : testemunhas?.captadorProprietario
                    ? "Testemunhas (digitadas)"
                    : "Testemunhas (automáticas)"}
              </legend>
              {testemunhas?.modo === "sem_creci" || testemunhas?.captadorProprietario ? (
                <ContratoSemCreci
                  db={db}
                  captureId={captureId}
                  testemunhas={testemunhas}
                  donos={cpfsProprietarios(form)}
                  podeTrocar={status === "enviada" && canStartEnvelope(envelope)}
                  onChange={onTestemunhas}
                />
              ) : testemunhas ? (
                <TestemunhasAutomaticas
                  db={db}
                  captureId={captureId}
                  testemunhas={testemunhas}
                  donos={cpfsProprietarios(form)}
                  podeTrocar={status === "enviada" && canStartEnvelope(envelope)}
                  onChange={onTestemunhas}
                />
              ) : (
                <p className="text-sm text-amber-900">
                  Não foi possível conferir as testemunhas. Atualize a página.
                </p>
              )}
            </fieldset>
            {errors.length > 0 && (
              <ul
                role="status"
                className="list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-6 pr-3 text-sm text-amber-900"
              >
                {errors.map((e) => (
                  <li key={e}>
                    {e}
                    {e === AVISO_PDF_TESTEMUNHAS &&
                      (onRegerarPdf ? (
                        <div className="mt-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="min-h-11 w-full border-amber-400 bg-white sm:w-auto"
                            disabled={busy || gerandoPdf}
                            data-testid="regerar-pdf"
                            onClick={() => void regerarPdf()}
                          >
                            Gerar PDF de novo
                          </Button>
                          <p className="mt-1 text-xs">
                            A janela fecha enquanto o PDF é gerado e abre de novo em seguida. Aí é
                            só marcar quem assina pela imobiliária e enviar.
                          </p>
                        </div>
                      ) : (
                        <p className="mt-1 font-medium" data-testid="pdf-orientacao-sem-botao">
                          {orientacaoPdfSemBotao({ status, podeDevolver })}
                        </p>
                      ))}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={busy || errors.length > 0}
              title={errors[0]}
              onClick={() => void enviar()}
            >
              {busy ? "Enviando…" : "Enviar para assinatura"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
