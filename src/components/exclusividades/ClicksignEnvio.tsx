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
  lerClicksignCaptureConfig,
  testemunhasCaptacao,
  envelopeStatusLabel,
  reconcileClicksign,
  corretorContratoAssina,
  cpfsProprietarios,
  extrasProblemas,
  resumoExtras,
  sendDialogErrors,
  sendToClicksign,
  AVISO_PDF_TESTEMUNHAS,
  AVISO_LEITURA_CLICKSIGN,
  AVISO_LEITURA_PDF_OK,
  ErroPdfSemTestemunhas,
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
  testemunhas: testemunhasTela,
  onTestemunhas,
  podeCorrigirContato = false,
  ehCaptador = false,
  onRegerarPdf,
  podeDevolver = false,
}: {
  /** Mesma condição do cartão "Conferência do gestor" (com "Devolver"): orienta o aviso do PDF. */
  podeDevolver?: boolean;
  /**
   * t_492f6aaa: regera o PDF para assinatura com as testemunhas atuais (a mesma ação do botão
   * "Gerar PDF para assinatura" da tela), sem fechar a janela. Ausente = sem o botão no aviso.
   */
  onRegerarPdf?: () => Promise<void>;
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
  // t_492f6aaa: a última releitura falhou (rede/erro). Mantém o último dado lido (a janela e as
  // escolhas ficam) e trava o envio até conferir de novo. Na 1ª leitura segue fail-closed (oculto).
  const [falhaConfig, setFalhaConfig] = useState(false);
  const [falhaLeituraTw, setFalhaTestemunhas] = useState(false);
  // Falha numa RELEITURA das testemunhas (a janela ou a página já tinham lido): mostra as últimas
  // lidas, trava o envio pelo aviso de leitura e oferece "Conferir de novo", em vez de "Atualize a
  // página". Nunca leu (1ª leitura falhou) = comportamento de antes (fail-closed).
  const [ultimasTestemunhas, setUltimasTestemunhas] = useState(testemunhasTela);
  if (testemunhasTela && testemunhasTela !== ultimasTestemunhas)
    setUltimasTestemunhas(testemunhasTela);
  const falhaTestemunhas = falhaLeituraTw || (!testemunhasTela && !!ultimasTestemunhas);
  const testemunhas = testemunhasTela ?? (falhaTestemunhas ? ultimasTestemunhas : null);
  const leituraFalhou = falhaConfig || falhaTestemunhas;
  // Um único "confirmando": do clique em "Gerar PDF de novo" (ou "Conferir de novo") até as releituras
  // das testemunhas E da Clicksign voltarem. Enquanto isso o envio fica travado.
  const [confirmando, setConfirmando] = useState(false);

  // Revisão 3: cada leitura da configuração ganha um número; só a mais recente vale. Uma resposta
  // antiga que chega depois da confirmação não sobrescreve o resultado nem volta a travar o envio.
  const configSeq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++configSeq.current;
    const r = await lerClicksignCaptureConfig(db, captureId);
    if (n !== configSeq.current) return;
    setFalhaConfig(!r.ok);
    if (r.ok) setConfig(r.config);
  }, [captureId]);
  /** Relê testemunhas + Clicksign (sem novo upload). Falha não apaga o que já está na tela. */
  const releituras = async () => {
    const n = ++configSeq.current;
    const [t, c] = await Promise.all([
      testemunhasCaptacao(db, captureId),
      lerClicksignCaptureConfig(db, captureId),
    ]);
    if (t) onTestemunhas(t);
    setFalhaTestemunhas(!t);
    if (n !== configSeq.current) return;
    setFalhaConfig(!c.ok);
    if (c.ok) setConfig(c.config);
  };
  const conferirDeNovo = async () => {
    setConfirmando(true);
    try {
      await releituras();
    } finally {
      setConfirmando(false);
    }
  };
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
              // Testemunhas não confirmadas: não acusa "PDF antigo" com dado velho (o aviso de
              // leitura abaixo trava o envio e oferece "Conferir de novo", sem gerar outro PDF).
            }).filter((e) => !(falhaTestemunhas && e === AVISO_PDF_TESTEMUNHAS)),
            // t_e0053841: extra com conflito novo (marcada pelo banco) trava o envio com o que fazer.
            ...extrasProblemas(testemunhas),
            ...(leituraFalhou ? [AVISO_LEITURA_CLICKSIGN] : []),
          ]
        : [],
    [config, form, imob, testemunhas, leituraFalhou, falhaTestemunhas],
  );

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

  // Regera o PDF sem fechar a janela: as escolhas (quem assina pela imobiliária) ficam no estado
  // desta janela; ao terminar, as testemunhas relidas tiram o aviso e liberam o envio.
  const regerarPdf = async () => {
    if (!onRegerarPdf) return;
    setConfirmando(true);
    setGerandoPdf(true);
    setErroPdf(null);
    try {
      try {
        await onRegerarPdf();
      } catch (e) {
        setErroPdf(
          erroRegerarPdf(errorMessage(e, "erro desconhecido"), {
            pdfSalvo: e instanceof ErroPdfSemTestemunhas,
          }),
        );
      } finally {
        setGerandoPdf(false);
      }
      await releituras();
    } finally {
      setConfirmando(false);
    }
  };

  const abrirEnvio = () => {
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
              disabled={busy || !!bloqueioAbrir}
              data-testid="trocar-clicksign"
              onClick={() => setOpen(true)}
            >
              Trocar para Clicksign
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
            <Button disabled={busy || !!bloqueioAbrir} onClick={() => setOpen(true)}>
              Enviar pela Clicksign
            </Button>
            {bloqueioAbrir && <p className="text-xs text-muted-foreground">{bloqueioAbrir}</p>}
          </>
        )}
      </CardContent>
      <Dialog open={open} onOpenChange={(o) => !busy && !gerandoPdf && setOpen(o)}>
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
            {confirmando && !gerandoPdf && (
              <p className="text-sm text-muted-foreground" data-testid="confirmando-envio">
                Conferindo o PDF e a Clicksign… O envio libera em seguida.
              </p>
            )}
            {errors.length > 0 && (
              <ul
                role="status"
                className="list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-6 pr-3 text-sm text-amber-900"
              >
                {errors.map((e) => (
                  <li key={e}>
                    {e}
                    {/* Só afirma que o PDF está certo com as testemunhas lidas agora e pdf_ok. */}
                    {e === AVISO_LEITURA_CLICKSIGN &&
                      !falhaTestemunhas &&
                      !erroPdf &&
                      testemunhas?.pdfOk === true && <> {AVISO_LEITURA_PDF_OK}</>}
                    {e === AVISO_LEITURA_CLICKSIGN && (
                      <div className="mt-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 w-full border-amber-400 bg-white sm:w-auto"
                          disabled={confirmando || busy || gerandoPdf}
                          data-testid="conferir-clicksign-de-novo"
                          onClick={() => void conferirDeNovo()}
                        >
                          {confirmando ? "Conferindo…" : "Conferir de novo"}
                        </Button>
                      </div>
                    )}
                    {e === AVISO_PDF_TESTEMUNHAS && !onRegerarPdf && (
                      <p className="mt-1 font-medium" data-testid="pdf-orientacao-sem-botao">
                        {orientacaoPdfSemBotao({ status, podeDevolver })}
                      </p>
                    )}
                    {e === AVISO_PDF_TESTEMUNHAS && onRegerarPdf && (
                      <div className="mt-2 space-y-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 w-full border-amber-400 bg-white sm:w-auto"
                          disabled={gerandoPdf || confirmando || busy}
                          data-testid="regerar-pdf"
                          onClick={() => void regerarPdf()}
                        >
                          {gerandoPdf
                            ? "Gerando PDF…"
                            : confirmando
                              ? "Conferindo…"
                              : "Gerar PDF de novo"}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {erroPdf && (
              <p role="alert" className="text-sm text-red-700" data-testid="regerar-pdf-erro">
                {erroPdf}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy || gerandoPdf} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={busy || gerandoPdf || confirmando || errors.length > 0}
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
