import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { lerDataAssinaturaPdf, motivoSemData } from "@/lib/clicksign-data-assinatura";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { idDaSessao } from "@/lib/completar-perfil";
import { imovelSalvo, primeiroNomeCompleto } from "@/components/exclusividades/conferencia-anuncio";
import { useAuth } from "@/lib/auth";
import {
  DETAIL_NOT_FOUND_MESSAGE,
  isDetailRouteId,
  isTransientLoadError,
} from "@/lib/detail-route-state";
import { DetailNotFound } from "@/components/DetailNotFound";
import { guardExclusiveRoute } from "@/lib/exclusive-captures-guard";
import {
  downloadCaptureTemplate,
  downloadDocument,
  listUnits,
  loadCapture,
  saveCapture,
  signedDocument,
  signedDocuments,
  transitionCapture,
  archiveCapture,
  reabrirCaptacao,
  corrigirDataAssinatura,
  addressConflicts,
  type AddressConflict,
  uploadCaptureDocument,
  anexarAssinadoPapel,
  confirmarDataAssinatura,
  vendaDaCaptacao,
  corrigirCaptacaoAprovada,
  virarVenda,
  uploadOutroDocumento,
  type VendaDaCaptacao,
} from "@/lib/exclusive-captures-db";
import {
  OUTROS_DESCRICAO_MAX,
  OUTROS_MAX,
  descricaoOutroErro,
  outrosDocumentos,
  podeEnviarOutro,
  podeRemoverOutro,
} from "@/lib/captacao-outros-documentos";
import { nomeDownloadCaptacao, nomePdfCompletoCaptacao } from "@/lib/contrato-nomes";
import {
  applySignedContract,
  applySuggestedFields,
  captureValidity,
  MANUAL_COLOR,
  manualPendencies,
  ownerNamesSummary,
  formatDateBR,
  fillExclusiveTemplate,
  missingRequirements,
  addOwner,
  canRemoveOwner,
  captureOwners,
  ownerDocKinds,
  ownerNumber,
  ownerRemovalMessage,
  ownerScope,
  removeOwner,
  withOwners,
  OWNER_FIELDS,
  PROPERTY_FIELDS,
  TERMS_FIELDS,
  captureUnit,
  captureUnitLabel,
  contractSource,
  normalizeForm,
  normalizeReais,
  typeReais,
  type Capture,
  type CaptureDocument,
  type ExclusiveUnit,
  type CaptureEvent,
  type CaptureForm,
  type DocumentKind,
  type OwnerField,
  type OwnerScope,
  type PropertyField,
  type TermsField,
} from "@/lib/exclusive-captures";
import {
  CRECI_SO_ZEROS_AVISO,
  creciReal,
  creciSoZeros,
  suggestFromLocalFile,
  validCpf,
  validCreci,
} from "@/lib/exclusive-captures-ocr";
import { fieldsFromDocument, isAiReadableKind } from "@/lib/exclusive-captures-ai";
import { AI_TIMEOUT_MESSAGE } from "@/lib/ai-timeout";
import { AI_UNAVAILABLE_MESSAGE } from "@/lib/ai-indisponivel";
import {
  extractCaptureDocument,
  extractSignedContract,
} from "@/lib/exclusive-captures-ai.functions";
import {
  limparArquivoSubstituido,
  removerDocumentoCaptacao,
  removerProprietarioCaptacao,
} from "@/lib/captacao-remover-documento.functions";
import {
  blocoCorretorContrato,
  bloqueioTestemunhasProprietario,
  cpfsProprietarios,
  clicksignCaptureSigned,
  clicksignManualInstructions,
  currentSignedDoc,
  fixarTestemunhasPdf,
  hasSignedStep,
  testemunhasCaptacao,
  testemunhasParaPdf,
  usarTestemunhasAuto,
  type ClicksignSignedInfo,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";
import { TestemunhasDaCaptacao } from "@/components/exclusividades/TestemunhasDaCaptacao";
import { ClicksignEnvio } from "@/components/exclusividades/ClicksignEnvio";
import { CartaoAnexarPapel } from "@/components/exclusividades/CartaoAnexarPapel";
import { mostraCartaoPapel } from "@/lib/captacao-assinado-papel";
import { OwnerBlocks } from "@/components/exclusividades/OwnerBlocks";
import { useCaptureAutosave } from "@/components/exclusividades/useCaptureAutosave";
import { AutosaveStatus } from "@/components/vendas/shared";
import { STATUS_AGUARDANDO_MANUAL } from "@/lib/assinatura-manual";
import { juntarDocumentosEmPdf } from "@/lib/document-actions";
import { caberNoLimite, compressPdfBytes, formatMB, GERACAO_CONTRATO } from "@/lib/pdf-compress";
import { browserImageCodec } from "@/lib/pdf-compress-browser";
import { DocumentoAssinadoResumo } from "@/components/exclusividades/DocumentoAssinadoResumo";
import { PaginasPdf } from "@/components/exclusividades/PaginasPdf";
import { marcarPrevia, PREVIA_MARCA } from "@/lib/pdf-paginas";
import { CaptureDossieStep } from "@/components/CaptureDossieStep";
import { AnuncioPortais } from "@/components/exclusividades/AnuncioPortais";
import { NotaImovelCard } from "@/components/feedback/NotaImovelCard";
import { PlanoChecklist } from "@/components/exclusividades/PlanoChecklist";
import { encerradaPelaVenda } from "@/lib/captacao-vendida";
import { podeFinalizar, podeReabrir, rotuloMotivo, seloFinalizada } from "@/lib/captacao-finalizar";
import { FinalizarCaptacaoDialog } from "@/components/exclusividades/FinalizarCaptacaoDialog";
import { PropostasCaptacao } from "@/components/proposta-compra/PropostasCaptacao";
import {
  PASSOS_MANUAL,
  passoCompleto,
  pendenciasPorPasso,
  textoDocumentoLido,
  type PassoCaptacao,
} from "@/lib/captacao-pendencias";
import {
  appendDossieToContract,
  buildDossiePdf,
  dossieCatalog,
  dossieMissingFor,
  initialDossieSelection,
  selectedDossie,
  ajustarSemanas,
  totalSemanasPlano,
  type PlanoSemanas,
} from "@/lib/capture-dossie";
import { canBuildCompletePdf, completePdfDocs, signaturePdfName } from "@/lib/capture-pdfs";
import { ActionsCard } from "@/components/feedback/ActionsCard";
import { summarizeActions, type FeedbackAction } from "@/lib/owner-feedback-actions";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  baixarDocumentosComoPdf,
  isImageFile,
  openDocumentPrintWindow,
  printDocumentUrls,
} from "@/lib/document-actions";
import { errorMessage } from "@/lib/errors";
import { precisaPreparar } from "@/lib/upload-documento";
import { hojeSaoPaulo } from "@/lib/hoje-sao-paulo";
import { useRecarregarAoFocar } from "@/lib/use-recarregar-ao-focar";
import { diasEntre, haQuantosDias } from "@/lib/captacao-venda";
import {
  autorDoHistorico,
  AVISO_CLICKSIGN,
  avisarTransicao,
  textoProprietarioRemovido,
  ultimaDevolucao,
  ultimoCancelamentoCorrigir,
} from "@/lib/captacao-auditoria";
import {
  autorAprovacaoAutomatica,
  mostraCartaoGestor,
  podeCorrigirDataAssinatura,
  podeDesfazerAprovada,
} from "@/lib/captacao-sem-aprovacao";
import {
  CartaoConferenciaGestor,
  CartaoCorrigirDataAssinatura,
  CartaoDesfazerAprovada,
} from "@/components/exclusividades/CartaoGestorCaptacao";
import { notifyCaptureTransition } from "@/lib/captacao-notifications.functions";
import {
  AVISO_VENDA_CORRECAO,
  CORRECAO_TRAVADOS,
  lerCorrecao,
  montarCorrecao,
  podeCorrigirAprovada,
  textoMudanca,
} from "@/lib/captacao-correcao";
import {
  captacaoDoProprioGestor,
  DATA_ASSINATURA_MIN,
  podeCaptadorInformarData,
  textoAprovacao,
} from "@/lib/captacoes-painel";
import { deveGerarPdfAuto, PDF_AUTO_FALHA } from "@/lib/captacao-pdf-auto";
import { Button } from "@/components/ui/button";
import { ReuniaoProprietario } from "@/components/exclusividades/ReuniaoProprietario";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HistoricoAuditadoCard } from "@/components/exclusividades/HistoricoAuditadoCard";
import {
  VisaoGestaoAprovada,
  VigenciaAprovada,
} from "@/components/exclusividades/VisaoGestaoAprovada";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FICHA_CAPTACAO_CAMPOS,
  TIPOS_IMOVEL,
  campoVisivel,
  fichaCaptacaoVazia,
  isTipoImovel,
  tipoImovelDoTexto,
  type FichaCaptacao,
} from "@/lib/ficha-imovel";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Download,
  Eye,
  FileCheck2,
  ArrowRightLeft,
  Check,
  CircleCheckBig,
  Handshake,
  Pencil,
  Printer,
  Trash2,
  Upload,
} from "lucide-react";
import { ListSkeleton } from "@/components/visual/base";
import {
  captacaoPropriaGestorTexto,
  destinoEnvio,
  mostraConferenciaGestor,
  OPCAO_ASSINAR_SISTEMA,
  OPCAO_JA_ASSINADO,
  ROTULO_PASSO_MANUAL_ENVIO,
  textoBotaoEnvio,
  textoConfiraConflito,
  textoGerarPdfAssinatura,
  textoPdfOficial,
  textoPendenciaManual,
  TEXTO_MANUAL_ENVIO,
  tituloCartaoEnvio,
} from "@/lib/captacao-textos-proprio";
import { TransferirCaptacaoDialog } from "@/components/exclusividades/TransferirCaptacaoDialog";
import { EnvioAutoManual, PreviaGestor } from "@/components/exclusividades/EnvioAutoManual";
import {
  encaminharAoGestorAuto,
  enviarAoGestorAuto,
  enviarAuto,
  informarDataAuto,
  lerTelaAuto,
  type LeituraMostrada,
  type TelaAutoFalha,
} from "@/lib/captacao-auto-db";
import {
  autoValendo,
  BOTAO_ENVIAR_GESTOR,
  BOTAO_TENTAR_DE_NOVO,
  dataBr,
  textoDataLida,
  TEXTO_APROVADA,
  TEXTO_ENVIADO_GESTOR,
  TEXTO_ENVIADO_GESTOR_AGUARDA,
  TEXTO_ERRO_TELA_AUTO,
  TEXTO_ERRO_TELA_AUTO_VALENDO,
  TEXTO_MANUAL_ENVIO_VALENDO,
  leituraContestada,
  textoConfirmaEnviar,
  type TelaAuto,
} from "@/lib/captacao-auto-textos";
import {
  avisoContratoOutroCorretor,
  contratoNaTransferencia,
  lerTransferencia,
  papelPodeTransferir,
  podeTransferir,
  textoTransferencia,
  TEXTO_CONTRATO,
} from "@/lib/captacao-transferencia";

export const Route = createFileRoute("/_authenticated/exclusividades/$id")({
  beforeLoad: guardExclusiveRoute,
  head: () => ({ meta: [{ title: "Captação exclusiva" }] }),
  component: ExclusiveDetail,
});

const documentLabels: Record<DocumentKind, string> = {
  rg: "RG",
  cpf: "CPF",
  cnh: "CNH",
  residencia: "Comprovante de residência",
  iptu: "IPTU",
  matricula: "Matrícula",
  gerado: "Contrato gerado",
  assinado: "Contrato assinado",
  outros: "Outros documentos",
};
const statusLabels: Record<Capture["status"], string> = {
  rascunho: "Rascunho",
  devolvida: "Devolvida para ajuste",
  enviada: "Enviada ao gestor",
  em_assinatura: "Em assinatura (Clicksign externa)",
  aprovada: "Aprovada",
};
const normalSteps = [
  { key: "documentos", label: "Documentos" },
  { key: "dados", label: "Dados do contrato" },
  { key: "dossie", label: "Plano de Marketing" },
  { key: "revisao", label: "Revisão e envio" },
] as const;
// Passo 5 só existe depois que o contrato assinado chega (Clicksign ou upload manual).
const signedStepItem = { key: "assinado", label: "Documento assinado" } as const;
// Cadastro manual (contrato já assinado no papel): contrato → documentos → conferência → Plano de
// Marketing → envio (PASSOS_MANUAL em captacao-pendencias, t_f5d57861).
type CaptureStep =
  | (typeof normalSteps)[number]["key"]
  | (typeof PASSOS_MANUAL)[number]["key"]
  | typeof signedStepItem.key;

function ExclusiveDetail() {
  const { id } = Route.useParams();
  const { user, session, platformContext, roles, loading } = useAuth();
  if (loading) return <ListSkeleton rows={5} label="Carregando captação" />;
  if (!user || (session && session.user.id !== user.id))
    return (
      <DetailNotFound
        message={DETAIL_NOT_FOUND_MESSAGE.captacao}
        backTo="/exclusividades"
        backLabel="Voltar para exclusividades"
      />
    );
  const org = platformContext?.organizationId;
  const scope = JSON.stringify([id, user.id, idDaSessao(session?.access_token), org, roles]);
  return <DetalheDaSessao key={scope} id={id} org={org} />;
}

// Só aparece quando o erro não traz mensagem legível (os erros do PDF já vêm em português).
const PDF_FALHA_INESPERADA =
  "falha inesperada ao montar o PDF; tente de novo e, se repetir, avise o suporte";

function DetalheDaSessao({ id, org }: { id: string; org?: string }) {
  const { user, hasAny } = useAuth();
  const [capture, setCapture] = useState<Capture | null>(null);
  const [units, setUnits] = useState<ExclusiveUnit[]>([]);
  const [form, setForm] = useState<CaptureForm | null>(null);
  const [cpf, setCpf] = useState("");
  const [creci, setCreci] = useState("");
  const [docs, setDocs] = useState<CaptureDocument[]>([]);
  const [history, setHistory] = useState<CaptureEvent[]>([]);
  // Testemunhas automáticas da Clicksign (corretor + gestor da equipe, t_e8078685).
  const [testemunhas, setTestemunhas] = useState<TestemunhasCaptacao | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  // Falha de rede/servidor (não "não encontrada"): mostra "Tentar de novo" (item 1 t_8730be75).
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [step, setStep] = useState<CaptureStep>("documentos");
  const [dossieActions, setDossieActions] = useState<FeedbackAction[]>([]);
  const [dossieLoading, setDossieLoading] = useState(true);
  const [preview, setPreview] = useState<{ doc: CaptureDocument; url: string } | null>(null);
  // "Outros documentos" (t_33900b4d): descrição digitada antes de escolher o arquivo.
  const [outroDescricao, setOutroDescricao] = useState("");
  const [reason, setReason] = useState("");
  const [signedOn, setSignedOn] = useState("");
  // Data lida do PDF assinado (t_834c16c9): sugestão que o corretor/gestor confere antes de salvar.
  const [dataPdf, setDataPdf] = useState<{ data: string | null; aviso: string | null } | null>(
    null,
  );
  const sugestaoPdf = useRef<string | null | undefined>(undefined);
  // "Corrigir dados" na captação aprovada (t_9f9f0c6a): libera só imóvel, ficha e proprietários.
  const [corrigindo, setCorrigindo] = useState(false);
  const [conflicts, setConflicts] = useState<AddressConflict[]>([]);
  // "Virou venda": permissão e venda ativa ligada à captação (o banco decide quem pode).
  const [vendaInfo, setVendaInfo] = useState<{
    pode_virar: boolean;
    pode_abrir: boolean;
    venda: VendaDaCaptacao | null;
  }>({ pode_virar: false, pode_abrir: false, venda: null });
  const [suggestions, setSuggestions] = useState<
    {
      scope: OwnerScope | "imovel";
      values: Record<string, string>;
    }[]
  >([]);
  const loadedId = useRef<string | null>(null);
  // Sempre o formulário mais recente (a leitura termina depois do clique).
  const formRef = useRef<CaptureForm | null>(null);
  formRef.current = form;
  const manager = hasAny(["gestor", "team_leader", "admin", "super_admin"]);
  // PR3b (pergunta 2): só o admin desfaz uma captação aprovada (o banco confere de novo).
  const isAdmin = hasAny(["admin", "super_admin"]);
  // Captação do próprio gestor/TL (Denis 22/10/2026): o envio já gera o PDF para assinatura.
  const proprioGestor =
    !!capture && captacaoDoProprioGestor(capture, user?.id, hasAny(["gestor", "team_leader"]));
  // Só textos (t_489c7e76): captação própria do gestor/TL, incluindo o cadastro manual dele.
  const propriaTexto = captacaoPropriaGestorTexto(
    capture,
    user?.id,
    hasAny(["gestor", "team_leader"]),
  );
  // Cadastro manual: contrato de exclusividade já assinado no papel (sem PDF gerado pelo sistema).
  const manual = !!capture?.manual;
  // Passo 5 "Documento assinado": captação normal com contrato assinado anexado (Clicksign ou
  // upload). Captações antigas sem assinado e o cadastro manual seguem com 4 passos.
  // Mesma regra do banco: só conta o assinado anexado depois do gerado (ou aprovada antiga).
  const currentSigned = currentSignedDoc(manual, capture?.status, docs);
  const signedStep = hasSignedStep(manual, docs, capture?.status);
  const captureSteps: ReadonlyArray<{ key: CaptureStep; label: string }> = manual
    ? PASSOS_MANUAL
    : signedStep
      ? [...normalSteps, signedStepItem]
      : normalSteps;
  const [signedInfo, setSignedInfo] = useState<ClicksignSignedInfo | null | "unknown">(null);
  // Com a Clicksign ligada, a escolha "Como vai ser assinado?" (ClicksignEnvio) substitui o botão
  // "Registrar envio para assinatura externa"; sem Clicksign, o botão continua igual.
  const [clicksignModo, setClicksignModo] = useState<{
    disponivel: boolean;
    envelopeAtivo: boolean;
    devolver: string | null;
  }>({ disponivel: false, envelopeAtivo: false, devolver: null });
  const signedDocId = currentSigned?.id ?? null;
  useEffect(() => {
    if (!signedStep) {
      setSignedInfo(null);
      return;
    }
    let alive = true;
    void clicksignCaptureSigned(supabase as unknown as SupabaseClient, id, signedDocId).then(
      (r) => {
        if (alive) setSignedInfo(r);
      },
    );
    return () => {
      alive = false;
    };
  }, [id, signedStep, signedDocId]);
  // Assinado removido (ex.: devolvida e contrato trocado): volta para o passo 4.
  useEffect(() => {
    if (!signedStep && step === "assinado") setStep("revisao");
  }, [signedStep, step]);
  const [reading, setReading] = useState<{ ok: boolean; filled: string[] } | null>(null);
  // F2 aprovação automática (t_e37cca2b): modo da imobiliária + avaliação do banco. Só muda a tela em `valendo`.
  // "erro" = não deu para saber o modo/avaliação: NÃO vira tela de hoje (oferece "Tentar de novo").
  // "erro_valendo" = `valendo` confirmado mas a conferência falhou: "Tentar de novo" + "Enviar para o gestor".
  const [telaAuto, setTelaAuto] = useState<TelaAuto | TelaAutoFalha | null>(null);
  const valendo = autoValendo(telaAuto);
  const telaAutoErro = (telaAuto === "erro" || telaAuto === "erro_valendo") && !!capture?.manual;
  const telaAutoErroValendo = telaAuto === "erro_valendo" && !!capture?.manual;
  const orgRef = useRef<string | null>(null);
  // exclusive_captures é lida com select("*"): organization_id vem junto (o tipo Capture não o declara).
  orgRef.current = (capture as { organization_id?: string } | null)?.organization_id ?? null;
  const manualRef = useRef(false);
  manualRef.current = !!capture?.manual;
  const navigate = useNavigate();
  const archived = !!capture?.archived_at;
  const editable = !archived && (capture?.status === "rascunho" || capture?.status === "devolvida");
  // Mesma regra do banco (exclusive_corrigir_aprovada); o banco ainda confere liderança e organização.
  const podeCorrigir =
    !!capture &&
    podeCorrigirAprovada({
      status: capture.status,
      archived,
      userId: user?.id,
      captorId: capture.captor_id,
      manager,
    });
  const corrigindoAtivo = corrigindo && podeCorrigir;
  // Finalizar com motivo / reabrir (t_bea96dd2): dono ou quem gere a captação; o banco confere de novo.
  const [finalizando, setFinalizando] = useState(false);
  // Quem abre o dossiê com papel de gestão já passou por exclusive_can_view (admin ou líder do captador),
  // então o papel basta aqui — mesma conta de exclusive_is_manager.
  const podeFin =
    !!capture && podeFinalizar(capture, user?.id, manager, encerradaPelaVenda(vendaInfo.venda));
  const podeReab = !!capture && podeReabrir(capture, user?.id, manager);
  const finalizada = !!capture?.finalizada_at;
  // Transferir para outro corretor (t_997545e5): só dono/gestor; o banco confere de novo.
  const [transferindo, setTransferindo] = useState(false);
  const [podeTransf, setPodeTransf] = useState(false);
  const papelTransfere = papelPodeTransferir(hasAny);
  useEffect(() => {
    if (!capture?.id || !user?.id || !papelTransfere) {
      setPodeTransf(false);
      return;
    }
    let vivo = true;
    void podeTransferir(capture.id, user.id).then((ok) => vivo && setPodeTransf(ok));
    return () => {
      vivo = false;
    };
  }, [capture?.id, capture?.captor_id, user?.id, papelTransfere]);
  const transfAvulsa = useMemo(() => {
    if (!capture) return undefined;
    const contrato = contratoNaTransferencia(capture, clicksignModo.envelopeAtivo);
    const i = capture.form_data?.imovel;
    const endereco = [i?.endereco, i?.complemento].filter((x) => x?.trim()).join(", ");
    const ultima = history.find((h) => h.action === "transferida");
    return {
      id: capture.id,
      captorId: capture.captor_id,
      // broker_name fica no nome antigo quando o contrato já foi assinado; o histórico tem o atual.
      captorNome: ultima ? lerTransferencia(ultima.detail).para_nome : capture.broker_name || "—",
      endereco,
      item: {
        id: capture.id,
        endereco: endereco || "—",
        bairro: i?.bairro ?? null,
        status: capture.status,
        manual: !!capture.manual,
        arquivada: !!capture.archived_at,
        bloqueio: contrato === "bloqueado" ? TEXTO_CONTRATO.bloqueado : null,
        contrato,
        leads_abertos: 0,
      },
    };
  }, [capture, history, clicksignModo.envelopeAtivo]);
  const avisoTransferida = capture ? avisoContratoOutroCorretor(capture, history) : null;
  // Na aprovada não há salvamento automático: avisa antes de fechar/recarregar com correção pendente.
  useEffect(() => {
    if (!corrigindoAtivo || !dirty) return;
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [corrigindoAtivo, dirty]);
  // Campos do imóvel, da ficha e dos proprietários: editáveis no rascunho/devolvida ou na correção.
  const editaDados = editable || corrigindoAtivo;
  const generation = useRef(0);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
    };
  }, []);
  // silencioso = recarga ao voltar o foco: mantém a tela (e o <input type=file>) montada, sem skeleton.
  const carregarCaptacao = useCallback(
    async (silencioso: boolean) => {
      if (!mounted.current) return;
      const version = ++generation.current;
      const current = () => version === generation.current;
      if (!silencioso) setLoading(true);
      setLoadFailed(false);
      try {
        const [result, unitList, scope] = await Promise.all([
          loadCapture(id),
          listUnits(),
          (supabase as unknown as SupabaseClient).rpc("current_org_id"),
        ]);
        if (!current()) return;
        if (scope.error) throw scope.error;
        const storedOrg = (result.capture as Capture & { organization_id?: string })
          .organization_id;
        if (
          !storedOrg ||
          storedOrg !== scope.data ||
          (org && org !== storedOrg) ||
          result.capture.id !== id
        ) {
          setCapture(null);
          return;
        }
        // Valores JSON antigos fora do contrato não podem derrubar nem os campos de consulta.
        const formSalvo = normalizeForm(result.savedForm, captureUnit(result.capture, unitList));
        for (const form of [result.capture.form_data, formSalvo]) {
          const i = form.imovel;
          if (i)
            for (const field of ["tipo_imovel", "endereco", "bairro", "municipio"] as const)
              if (typeof i[field] !== "string") i[field] = "";
          const owner = form.proprietario_1;
          if (owner && typeof owner.nome_completo !== "string") owner.nome_completo = "";
        }
        const auto = result.capture.manual ? await lerTelaAuto(id, storedOrg) : null;
        if (!current()) return;
        setTelaAuto(auto);
        setUnits(unitList);
        if (loadedId.current !== id) {
          setSuggestions([]);
          setPreview(null);
          setReading(null);
          // Contrato já assinado aguardando aprovação: abre direto no passo 5.
          const aguardandoAprovacao =
            !result.capture.manual &&
            ["enviada", "em_assinatura"].includes(result.capture.status) &&
            hasSignedStep(!!result.capture.manual, result.docs, result.capture.status);
          setStep(
            result.capture.manual ? "contrato" : aguardandoAprovacao ? "assinado" : "documentos",
          );
          loadedId.current = id;
        }
        setCapture(result.capture);
        // Foro ainda não gravado = cidade/estado da unidade; foro já salvo (ou editado) é mantido.
        setForm(formSalvo);
        setCpf(result.capture.broker_cpf);
        setCreci(result.capture.broker_creci);
        setDocs(result.docs);
        setHistory(result.history);
        // Manual: o gestor parte da data escrita no contrato (lida e conferida no cadastro).
        const contractDate = result.capture.manual
          ? normalizeForm(result.savedForm).data_assinatura
          : undefined;
        // PDF assinado recém-lido: a data lida (ou vazio, sem data confiável) vale até ser salva.
        const sug = sugestaoPdf.current;
        setSignedOn(
          sug !== undefined
            ? (sug ?? "")
            : (result.capture.signed_on ?? contractDate ?? hojeSaoPaulo()),
        );
        // Aviso de endereço repetido: falha aqui nunca bloqueia a tela.
        addressConflicts(id)
          .then((v) => current() && setConflicts(v))
          .catch(() => current() && setConflicts([]));
        vendaDaCaptacao(id)
          .then((v) => current() && setVendaInfo(v))
          .catch(
            () => current() && setVendaInfo({ pode_virar: false, pode_abrir: false, venda: null }),
          );
        // Falha aqui = null: a tela mostra o aviso e o envio pela Clicksign fica bloqueado.
        testemunhasCaptacao(supabase as unknown as SupabaseClient, id).then(
          (v) => current() && setTestemunhas(v),
        );
        setDirty(false);
      } catch (e) {
        if (!current()) return;
        // Recarga silenciosa que falha: mantém a tela atual (não derruba a captação por um 520 passageiro).
        if (silencioso) return;
        setCapture(null);
        setLoadFailed(isTransientLoadError(e as { code?: unknown }));
      } finally {
        if (current()) setLoading(false);
      }
    },
    [id, org],
  );
  const reload = useCallback(() => carregarCaptacao(false), [carregarCaptacao]);
  useEffect(() => {
    // ID malformado, inexistente ou de outra imobiliária caem no mesmo estado neutro abaixo, sem
    // toast com a mensagem crua do banco (que diferenciaria os casos).
    if (!isDetailRouteId(id)) {
      setCapture(null);
      setLoading(false);
      return;
    }
    void reload();
  }, [id, reload, reloadKey]);
  // Salvamento automático (igual às Vendas) enquanto a captação é editável; nunca durante uma
  // ação em andamento (upload, leitura da IA, envio), que já grava o que estiver pendente.
  const persistCapture = useCallback(
    (f: CaptureForm, c: string, r: string) => saveCapture(id, f, c, r),
    [id],
  );
  const onAutosaved = useCallback(() => {
    setDirty(false);
    // O exclusive_save apaga o PDF gerado antigo (não pode ser submetido depois da edição).
    setDocs((list) => list.filter((d) => d.kind !== "gerado"));
    // F2: prazo/comissão corrigidos no formulário mudam a avaliação (caso b) -> reavalia no banco.
    if (manualRef.current) void lerTelaAuto(id, orgRef.current).then(setTelaAuto);
  }, [id]);
  const autosave = useCaptureAutosave({
    enabled: editable && !busy,
    dirty,
    form,
    cpf,
    creci,
    savedCpf: capture?.broker_cpf ?? "",
    savedCreci: capture?.broker_creci ?? "",
    persist: persistCapture,
    onSaved: onAutosaved,
  });
  // Página aberta há tempo mostra estado antigo (ex.: já aprovada). Nunca recarrega por cima de
  // edição não salva ou de ação em andamento.
  useRecarregarAoFocar(() => {
    if (dirty || busy || autosave.saving || !isDetailRouteId(id)) return;
    return carregarCaptacao(true).catch(() => undefined);
  });
  useEffect(() => {
    // Catálogo do Feedback (plano de marketing). Falha/módulo desligado = sem Plano de Marketing, sem travar.
    let alive = true;
    (supabase as unknown as SupabaseClient)
      .from("owner_feedback_actions")
      .select("id,list,category,label,weight,sort")
      .eq("active", true)
      .eq("list", "marketing")
      .order("sort")
      .then(({ data, error }) => {
        if (!alive) return;
        setDossieActions(error ? [] : ((data ?? []) as FeedbackAction[]));
        setDossieLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  // Começa vazio: o corretor escolhe as ações. Obrigatório ter ao menos 1 quando há catálogo
  // (mesma regra na captação normal e no cadastro manual).
  const dossieIds = form?.dossie ?? [];
  // Semanas do Plano: Semana 1 = assinatura (manual: aprovação); até a última semana da exclusividade (sem prazo: 4).
  const planoSemanas = form?.plano_semanas;
  const aprovadaEm = useMemo(() => {
    const ev = history
      .filter((h) => h.action === "aprovar")
      .map((h) => h.created_at)
      .sort()
      .at(-1);
    const ap = ev ? hojeSaoPaulo(new Date(ev)) : (capture?.signed_on ?? null);
    // Fluxo normal: Semana 1 = data de assinatura (mesma regra de exclusive_inicio_plano).
    return !capture?.manual && capture?.signed_on ? capture.signed_on : ap;
  }, [history, capture?.signed_on, capture?.manual]);
  const semanasInfo = totalSemanasPlano({
    aprovadaEm: capture?.status === "aprovada" ? aprovadaEm : null,
    fimExclusividade: capture ? (captureValidity(capture, hojeSaoPaulo())?.end ?? null) : null,
    prazoDias: form?.condicoes?.prazo_dias_numero,
  });
  // Semana por ação é opcional (Denis, 15/10/2026): só a falta de ação marcada trava.
  const dossieMissing = dossieMissingFor(dossieActions, dossieIds);
  const planoFaltaTexto = "Plano de Marketing: marque ao menos 1 ação";
  const devolucao = ultimaDevolucao(history);
  // t_56fe674e: devolvida pelo "Cancelar envio e corrigir" (o mais recente entre devolver e cancelar).
  const cancelamentoCorrigir = ultimoCancelamentoCorrigir(history);
  // Cadastro manual: vitais já marcadas (defaultDossieSelection) para o corretor conferir; entra no
  // rascunho como alteração a salvar, para o gestor receber o que o corretor viu.
  const prefillDossie = manual && editable && !dossieLoading && form?.dossie === undefined;
  useEffect(() => {
    if (!prefillDossie || !dossieCatalog(dossieActions).length) return;
    const ids = initialDossieSelection(dossieActions, undefined, true);
    const sem = ajustarSemanas(dossieActions, ids, undefined, semanasInfo.total);
    setForm((current) =>
      current && current.dossie === undefined
        ? { ...current, dossie: ids, plano_semanas: sem }
        : current,
    );
    setDirty(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só no pré-preenchimento inicial
  }, [prefillDossie, dossieActions]);
  // Plano novo ou editado passa a gravar as semanas (planos antigos só mudam se forem editados).
  const setDossie = (ids: string[], semanas: PlanoSemanas) => {
    setForm((current) => (current ? { ...current, dossie: ids, plano_semanas: semanas } : current));
    setDirty(true);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Ação não concluída"));
    } finally {
      setBusy(false);
    }
  };
  // Proprietário N (1, 2, 3…): grava na lista e devolve ao formato salvo.
  const editOwner = (n: number, key: OwnerField, value: string) => {
    setForm((f) => {
      if (!f) return f;
      const list = captureOwners(f);
      if (!list[n - 1]) return f;
      list[n - 1] = { ...list[n - 1], [key]: value };
      return withOwners(f, list);
    });
    setDirty(true);
  };
  const addOwnerToForm = () => {
    setForm((f) => (f ? addOwner(f) : f));
    setDirty(true);
  };
  const removeOwnerFromForm = (n: number) => {
    // Sugestões pendentes do removido e dos seguintes perdem a referência.
    const limparSugestoes = () =>
      setSuggestions((current) =>
        current.filter((item) => {
          const k = ownerNumber(item.scope);
          return k === null || k < n;
        }),
      );
    // Ele ou um seguinte tem documento: o banco remove e renumera tudo numa transação só
    // (t_b3a9ed4f). Antes grava o que estiver pendente, para o banco ver a mesma lista da tela.
    if (form && docs.some((d) => d.owner_index >= n)) {
      // Salvamento automático em andamento ainda grava a lista antiga: esperar ele terminar.
      if (autosave.saving) {
        toast.info("Salvando alterações… tente remover de novo em instantes.");
        return;
      }
      const atual = form;
      void run(async () => {
        if (dirty) await saveCapture(id, atual, cpf, creci);
        await removerProprietarioCaptacao({
          data: { captureId: id, owner: n, total: captureOwners(atual).length },
        });
        limparSugestoes();
        toast.success(`Proprietário ${n} removido com os documentos dele.`);
      });
      return;
    }
    setForm((f) => (f ? removeOwner(f, n) : f));
    limparSugestoes();
    setDirty(true);
  };
  const edit = <K extends "imovel" | "condicoes" | "testemunha_1" | "testemunha_2">(
    scope: K,
    key: keyof NonNullable<CaptureForm[K]>,
    value: string,
  ) => {
    setForm((f) => (f ? { ...f, [scope]: { ...f[scope], [key]: value } } : f));
    setDirty(true);
  };
  const editFicha = (key: keyof FichaCaptacao, value: string) => {
    setForm((f) =>
      f ? { ...f, ficha: { ...(f.ficha ?? fichaCaptacaoVazia()), [key]: value } } : f,
    );
    setDirty(true);
  };
  const updateBroker = (key: "cpf" | "creci", value: string) => {
    if (key === "cpf") setCpf(value);
    else setCreci(value);
    setDirty(true);
  };
  const save = () =>
    run(async () => {
      if (!form) return;
      await saveCapture(id, form, cpf, creci);
      toast.success("Rascunho salvo.");
    });
  const generate = () =>
    run(async () => {
      await gerarPdfAssinatura(editable);
    });
  // `salvar`: grava o formulário antes (só enquanto editável). Depois do envio não salva: o
  // exclusive_save só aceita rascunho/devolvida e apagaria o PDF gerado.
  // `baixar`: false na geração automática (sem clique o navegador pode bloquear o download; o PDF
  // fica salvo na captação e aparece em "Documentos").
  const gerarPdfAssinatura = async (
    salvar: boolean,
    { baixar = true }: { baixar?: boolean } = {},
  ) => {
    if (!capture || !form) return;
    if (dossieMissing) {
      setStep("dossie");
      throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de gerar o contrato.");
    }
    const catalogReady = dossieCatalog(dossieActions).length > 0;
    const saved: CaptureForm = catalogReady ? { ...form, dossie: dossieIds } : form;
    // Contrato é gerado pelo gestor depois do envio; só salva se ainda for editável.
    if (salvar) await saveCapture(id, saved, cpf, creci);
    const { bytes, tw, autoTw } = await montarPdfAssinatura(saved);
    const file = new File([bytes as BlobPart], signaturePdfName(id), {
      type: "application/pdf",
    });
    // PDF para assinatura: SÓ contrato + Plano de Marketing (sem RG, matrícula etc.). É o mesmo
    // arquivo salvo na captação e o que o gestor envia ao Clicksign.
    const geradoPath = await uploadCaptureDocument(id, "gerado", 0, file);
    // Registra quem saiu impresso: o envio pela Clicksign só aceita o PDF com as testemunhas atuais.
    let avisoTw: string | null = null;
    if (autoTw && tw) {
      try {
        await fixarTestemunhasPdf(supabase as unknown as SupabaseClient, id, tw, geradoPath);
      } catch (e) {
        avisoTw = errorMessage(e, "Não foi possível registrar as testemunhas do PDF");
      }
    } else if (tw?.aplica) {
      avisoTw =
        "O PDF saiu com as testemunhas digitadas na captação. Para enviar pela Clicksign, complete as testemunhas automáticas e gere o PDF de novo.";
    }
    setTestemunhas(await testemunhasCaptacao(supabase as unknown as SupabaseClient, id));
    if (baixar) await baixarDocumentosComoPdf([], signaturePdfName(id), bytes);
    toast.success("PDF para assinatura gerado e salvo: contrato + Plano de Marketing.");
    if (avisoTw) toast.warning(avisoTw, { duration: 12000 });
    return avisoTw;
  };
  // t_492f6aaa: "Gerar PDF de novo" da janela de envio. Mesma geração do cartão da tela, sem baixar.
  // Lança se as testemunhas não ficaram registradas no PDF; a janela recarrega a página de qualquer
  // jeito, e a trava real do envio continua no servidor (clicksign-send: 422 "testemunhas:pdf").
  const regerarPdfNaJanela = async () => {
    const avisoTw = await gerarPdfAssinatura(false, { baixar: false });
    if (avisoTw) throw new Error(avisoTw);
  };
  // Monta (sem salvar) o contrato + Plano de Marketing exatamente como sai para assinatura.
  // Usado pela geração do gestor e pela prévia do corretor (t_41c8f65a).
  const montarPdfAssinatura = async (saved: CaptureForm) => {
    if (!capture) throw new Error("Captação indisponível");
    const catalogReady = dossieCatalog(dossieActions).length > 0;
    // Data impressa no contrato = dia em que ele é gerado (calendário de SP).
    // Testemunhas automáticas (t_e8078685), lidas agora: com Clicksign e cadastro completo, o PDF sai
    // com nome e CPF do corretor e do gestor (RG em branco). Senão, as digitadas, como antes.
    const tw = await testemunhasCaptacao(supabase as unknown as SupabaseClient, id);
    setTestemunhas(tw);
    // Captador sem CRECI (t_e75b58c5): bloco corretor = gestor/TL com CRECI; sem ele, não gera
    // (lança com o motivo). Com CRECI: o captador, como antes.
    const bloco = blocoCorretorContrato(tw, { nome: capture.broker_name, cpf, creci });
    const semCreci = !creciReal(creci);
    // Sem CRECI as testemunhas (captador + digitada) são sempre registradas no PDF, com ou sem
    // Clicksign: o banco só aceita o envio com o PDF que tem o corretor do contrato atual.
    // Captador também proprietário (t_77132312): não é testemunha; as duas digitadas, completas, ou
    // não gera (lança com o motivo).
    const motivoProp = bloqueioTestemunhasProprietario(tw);
    if (motivoProp) throw new Error(motivoProp);
    const autoTw = semCreci || !!tw?.captadorProprietario || usarTestemunhasAuto(tw);
    // PDF decidido pela unidade agora (contrato-base com os dados dela ou PDF antigo).
    const source = contractSource(capture, units);
    let bytes = await fillExclusiveTemplate(
      await downloadCaptureTemplate(source.file),
      {
        ...capture,
        form_data: testemunhasParaPdf(saved, tw),
        ...bloco,
      },
      true,
      hojeSaoPaulo(),
      source.unit,
    );
    // Plano de Marketing vai anexado ao final do contrato (mesma assinatura).
    if (catalogReady && selectedDossie(dossieActions, dossieIds).length) {
      const [ano, mes, dia] = hojeSaoPaulo().split("-");
      const dossie = await buildDossiePdf({
        actions: dossieActions,
        selected: dossieIds,
        semanas: saved.plano_semanas,
        totalSemanas: semanasInfo.total,
        // Até 2: "A e B" (igual a antes). 3+: "A, B e mais N" (a lista completa está no contrato).
        ownerNames: [ownerNamesSummary(saved)],
        // Mesmo corretor do contrato (sem CRECI do captador: o gestor/TL com CRECI).
        brokerName: bloco.broker_name,
        brokerCreci: bloco.broker_creci,
        property: {
          tipo: saved.imovel.tipo_imovel,
          endereco: [saved.imovel.endereco, saved.imovel.complemento].filter(Boolean).join(" - "),
          bairro: saved.imovel.bairro,
          municipio: saved.imovel.municipio,
          valor: saved.imovel.valor_imovel,
        },
        company: source.unit?.nome_comercial || undefined,
        issuedOn: `${dia}/${mes}/${ano}`,
      });
      bytes = await appendDossieToContract(bytes, dossie);
    }
    // Imagens do modelo em JPEG ~150 dpi: o gerado fica bem abaixo dos 10 MB da Clicksign.
    bytes = (await compressPdfBytes(bytes, browserImageCodec, GERACAO_CONTRATO)).bytes;
    return { bytes, tw, autoTw };
  };
  // Prévia do corretor (t_41c8f65a): o PDF oficial só é gerado pelo gestor depois do envio (regra
  // do banco), então antes de enviar o corretor confere uma cópia montada no navegador, com a
  // marca "PRÉVIA — NÃO ASSINAR". Nada é salvo nem enviado.
  const [previa, setPrevia] = useState<Uint8Array | null>(null);
  // Sem `run`: a prévia não grava nada, então não recarrega a captação (não mexe em edição aberta).
  const verPrevia = async () => {
    if (!form) return;
    if (dossieMissing) {
      setStep("dossie");
      toast.error("Marque ao menos 1 ação no Plano de Marketing para ver a prévia.");
      return;
    }
    setBusy(true);
    try {
      const catalogReady = dossieCatalog(dossieActions).length > 0;
      const atual: CaptureForm = catalogReady ? { ...form, dossie: dossieIds } : form;
      const { bytes } = await montarPdfAssinatura(atual);
      setPrevia(await marcarPrevia(bytes));
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Não foi possível montar a prévia do contrato"));
    } finally {
      setBusy(false);
    }
  };
  // PDF automático (t_ef7dc621, opção 1 de Denis 03/11/2026): gestor/TL/ADM abre captação normal
  // enviada pelo corretor e sem PDF salvo → gera e salva sozinho, uma vez por captação nesta tela
  // (o ref sobrevive a re-render e ao duplo efeito do StrictMode). Falha: avisa o motivo, fica na
  // "Revisão e envio" com o botão manual e não tenta de novo sozinho (sem loop).
  const pdfAutoTentados = useRef<Set<string>>(new Set());
  const [pdfAutoGerando, setPdfAutoGerando] = useState(false);
  const gerarPdfAuto = deveGerarPdfAuto({
    capture: form ? capture : null,
    routeId: id,
    manager,
    docs,
    dossieLoading,
    busy,
    tentados: pdfAutoTentados.current,
  });
  useEffect(() => {
    if (!gerarPdfAuto || !capture) return;
    pdfAutoTentados.current.add(capture.id);
    setStep("revisao");
    setPdfAutoGerando(true);
    setBusy(true);
    void (async () => {
      try {
        await gerarPdfAssinatura(false, { baixar: false });
      } catch (e: unknown) {
        toast.error(PDF_AUTO_FALHA(errorMessage(e, PDF_FALHA_INESPERADA)), { duration: 12000 });
      }
      // Mesmo com falha (ex.: Plano sem ação), fica na revisão com o botão manual.
      setStep("revisao");
      await reload().catch(() => undefined);
      setPdfAutoGerando(false);
      setBusy(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dispara só pela condição acima
  }, [gerarPdfAuto]);
  // PDF completo (depois da aprovação): contrato ASSINADO + todos os documentos anexados.
  // O Plano de Marketing já está dentro do contrato assinado, então não é repetido.
  const downloadComplete = () =>
    run(async () => {
      // Teto de 9 MB: se passar, nova passada reduzindo a qualidade das imagens até caber.
      const lista = completePdfDocs(docs);
      const urls = await signedDocuments(lista);
      // "Outros documentos" ganham uma folha com a descrição como título (t_33900b4d).
      const juntado = await juntarDocumentosEmPdf(
        urls.map((u, i) => ({
          ...u,
          titulo: lista[i].kind === "outros" ? (lista[i].descricao ?? undefined) : undefined,
        })),
      );
      const fit = await caberNoLimite(juntado, browserImageCodec);
      await baixarDocumentosComoPdf(
        [],
        nomePdfCompletoCaptacao(capture?.form_data, capture?.broker_name),
        fit.bytes,
      );
      if (fit.cabe)
        toast.success(
          `PDF completo baixado (${formatMB(fit.bytes.length)}): contrato assinado + documentos.`,
        );
      else
        toast.warning(
          `PDF completo baixado com ${formatMB(fit.bytes.length)}: mesmo comprimido, ficou acima de 9 MB. Se precisar de arquivo menor, baixe os documentos separados.`,
        );
    });
  const upload = (kind: DocumentKind, owner: number, file: File) =>
    run(async () => {
      await autosave.flush();
      // Substituir: guarda o arquivo antigo para apagar do Storage depois que o novo for registrado
      // (só documentos da ficha; contrato gerado/assinado fica como está).
      const antigo =
        kind !== "assinado" && kind !== "gerado"
          ? docs.find((d) => d.kind === kind && d.owner_index === owner)?.storage_path
          : undefined;
      if (precisaPreparar(file)) toast.info("Convertendo foto…");
      const storagePath = await uploadCaptureDocument(id, kind, owner, file);
      toast.success("Documento anexado");
      if (antigo && antigo !== storagePath)
        void limparArquivoSubstituido({ data: { captureId: id, path: antigo } }).catch(
          () => undefined,
        );
      // Upload manual do assinado (captação normal) leva ao passo 5, igual ao que chega da Clicksign.
      if (kind === "assinado" && !manual) {
        setStep("assinado");
        // Lê a data da última assinatura no log da Clicksign (leitura local, sem serviço externo).
        try {
          const l = await lerDataAssinaturaPdf(
            new Uint8Array(await file.arrayBuffer()),
            hojeSaoPaulo(),
          );
          sugestaoPdf.current = l.ok ? l.data : null;
          setDataPdf({ data: l.ok ? l.data : null, aviso: motivoSemData(l) });
          if (l.ok)
            toast.info(`Data de assinatura lida do PDF: ${formatDateBR(l.data)}. Confira e salve.`);
        } catch {
          sugestaoPdf.current = null;
          setDataPdf({ data: null, aviso: "Não foi possível ler a data do PDF. Informe a data." });
        }
      }
      if (kind === "assinado" || kind === "gerado") return;
      const scope: OwnerScope | "imovel" = owner > 0 ? ownerScope(owner) : "imovel";
      try {
        toast.info("Lendo o documento…");
        // Leitura por IA (mesma das Vendas); se falhar, cai para a leitura local antiga.
        let values: Record<string, string> = {};
        // IA sem crédito/cota: o plano B (leitura local) continua; o aviso só aparece se nada for lido.
        let iaIndisponivel = false;
        if (isAiReadableKind(kind)) {
          const res = await extractCaptureDocument({
            data: { captureId: id, storagePath, kind, scope: owner ? "owner" : "property" },
          }).catch(() => null);
          if (res?.ok) values = res.values;
          else if (res?.aiUnavailable) iaIndisponivel = true;
          else if (res?.timedOut) {
            // A IA passou do tempo-limite: o documento já está anexado; libera a tela.
            toast.info(AI_TIMEOUT_MESSAGE);
            return;
          }
        }
        if (!Object.keys(values).length)
          values = (await suggestFromLocalFile(file, owner ? "owner" : "property")) as Record<
            string,
            string
          >;
        // Igual às Vendas: preenche sozinho só os campos vazios (nunca sobrescreve) e salva.
        const current = formRef.current;
        // Valor do imóvel é sempre digitado pelo corretor; a leitura nunca preenche.
        delete (values as Record<string, unknown>).valor_imovel;
        values = fieldsFromDocument(kind, owner, values);
        if (!Object.keys(values).length || !current) {
          toast.info(
            iaIndisponivel
              ? AI_UNAVAILABLE_MESSAGE
              : "Sem campos legíveis identificados; preencha manualmente.",
          );
          return;
        }
        const pick = (f: CaptureForm) =>
          ((scope === "imovel" ? f.imovel : captureOwners(f)[owner - 1]) ?? {}) as Record<
            string,
            string
          >;
        const before = pick(current);
        const next = applySuggestedFields(current, scope, values);
        const after = pick(next);
        const filled = Object.keys(after).filter((k) => !before[k]?.trim() && after[k]?.trim());
        if (!filled.length) {
          toast.info("Documento lido. Os campos encontrados já estavam preenchidos.");
          return;
        }
        setForm(next);
        await saveCapture(id, next, cpf, creci);
        setDirty(false);
        toast.success(textoDocumentoLido(filled.length, manual));
      } catch {
        toast.info("Leitura indisponível; o documento foi anexado. Preencha manualmente.");
      }
    });
  // Cadastro manual: anexa o contrato já assinado (PDF ou foto) e lê tudo de uma vez com a mesma IA
  // das Vendas. Preenche só os campos vazios; se a leitura falhar, o preenchimento manual continua.
  const uploadSignedContract = (file: File) =>
    run(async () => {
      await autosave.flush();
      if (precisaPreparar(file)) toast.info("Convertendo foto…");
      const storagePath = await uploadCaptureDocument(id, "assinado", 0, file, { manual: true });
      toast.success("Contrato assinado anexado");
      toast.info("Lendo o contrato…");
      const res = await extractSignedContract({ data: { captureId: id, storagePath } }).catch(
        () => null,
      );
      const current = formRef.current;
      // F2 (valendo): a leitura já foi gravada no servidor; vai direto ao envio, que mostra a data lida e as
      // mensagens (caminho feliz no celular: anexar -> Enviar). A avaliação é relida no reload do run().
      if (valendo) setStep("revisao");
      if (!res?.ok || !current) {
        setReading({ ok: false, filled: [] });
        toast.info(
          res && !res.ok && res.timedOut
            ? AI_TIMEOUT_MESSAGE
            : res && !res.ok && res.aiUnavailable
              ? AI_UNAVAILABLE_MESSAGE
              : "Não foi possível ler o contrato. Preencha os dados na conferência.",
        );
        return;
      }
      const { form: next, filled } = applySignedContract(current, res.values);
      setReading({ ok: true, filled });
      if (filled.length) {
        setForm(next);
        await saveCapture(id, next, cpf, creci);
        setDirty(false);
      }
      toast.success(
        filled.length
          ? `Contrato lido • ${filled.length} ${filled.length === 1 ? "campo preenchido" : "campos preenchidos"}. Confira os dados.`
          : "Contrato lido. Os campos encontrados já estavam preenchidos.",
      );
    });
  // F2: nova tentativa de ler modo/avaliação quando a primeira falhou.
  const tentarTelaDeNovo = () =>
    run(async () => {
      const t = await lerTelaAuto(id, orgRef.current);
      setTelaAuto(t);
      if (t === "erro" || t === "erro_valendo") throw new Error(TEXTO_ERRO_TELA_AUTO);
    });
  // F2 (valendo) Enviar: só o id. O banco reavalia, recusa a–d e grava a data da leitura (servidor).
  // Fatia 2 (SPEC t_1877a57d §4 item 1, P2): SEMPRE pede confirmação antes, como o caminho antigo. Cancelar = nada
  // é chamado e nenhum aviso aparece (por isso fica fora do run, que recarrega a tela).
  const enviarValendo = () => {
    if (
      !dossieMissing &&
      !window.confirm(textoConfirmaEnviar(autoValendo(telaAuto) ? telaAuto.avaliacao : null))
    )
      return;
    return run(async () => {
      if (dossieMissing) {
        setStep("dossie");
        throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de continuar.");
      }
      await autosave.flush();
      const r = await enviarAuto(id);
      void avisarTransicao("enviar", id, notifyCaptureTransition, r.status === "aprovada");
      toast.success(r.status === "aprovada" ? TEXTO_APROVADA : TEXTO_ENVIADO_GESTOR_AGUARDA);
    });
  };
  // F2 caso (a): a leitura não tem data; o corretor digita a do documento (vai com selo G7).
  const informarData = (data: string) =>
    run(async () => {
      await autosave.flush();
      await informarDataAuto(id, data);
      toast.success(`Data ${dataBr(data)} registrada.`);
    });
  // F2 "Enviar para o gestor" / "A data está errada": mesmo envio de hoje, marcado como escolha do corretor.
  // mostrada = contrato + versão da leitura fixados quando o corretor abriu "A data está errada" (null = só enviar).
  const enviarGestor = (mostrada: LeituraMostrada | null) =>
    run(async () => {
      if (dossieMissing) {
        setStep("dossie");
        throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de continuar.");
      }
      await autosave.flush();
      // Sem data no payload: com bloqueio vai para 'enviada' (aguarda o gestor); sem bloqueio aprova com selo e a
      // data da leitura gravada pelo banco. Com a avaliação indisponível, o banco manda ao gestor sem aprovar.
      const r = await enviarAoGestorAuto(id, mostrada);
      const aprovada = r.status === "aprovada";
      void avisarTransicao("enviar", id, notifyCaptureTransition, aprovada);
      toast.success(aprovada ? TEXTO_ENVIADO_GESTOR : TEXTO_ENVIADO_GESTOR_AGUARDA);
    });
  // Saída do estado de erro: pedido explícito de análise humana. O banco deixa em 'enviada' e nunca aprova,
  // mesmo que a conferência volte a funcionar antes do toque.
  const encaminharGestor = () =>
    run(async () => {
      if (dossieMissing) {
        setStep("dossie");
        throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de continuar.");
      }
      await autosave.flush();
      const r = await encaminharAoGestorAuto(id);
      void avisarTransicao("enviar", id, notifyCaptureTransition, r.status === "aprovada");
      toast.success(TEXTO_ENVIADO_GESTOR_AGUARDA);
    });
  // PR3b: 'aprovar' saiu (assinou -> aprovada automaticamente). O "Enviar" do cadastro manual já aprova.
  const action = (name: "enviar" | "assinatura" | "devolver") =>
    run(async () => {
      const ask = manual
        ? "Você conferiu os dados lidos do contrato assinado e a data de assinatura? Ao enviar, a captação é aprovada na hora e passa a contar no mês da assinatura."
        : proprioGestor
          ? "Você conferiu os dados e todos os documentos? O PDF para assinatura será gerado em seguida."
          : 'Você conferiu a prévia do contrato + Plano de Marketing e todos os documentos?\n\nSe ainda não viu, clique em Cancelar e use "Ver prévia do contrato + Plano de Marketing", logo acima do botão de envio.';
      // Plano de Marketing obrigatório (mesma regra e navegação da captação normal).
      if (manual && dossieMissing && name === "enviar") {
        setStep("dossie");
        throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de continuar.");
      }
      if (name === "enviar" && !window.confirm(ask)) return;
      // Alteração não salva (ex.: Plano de Marketing marcado) não pode travar o envio: salva antes.
      // Espera o salvamento automático em andamento e grava o que ainda estiver pendente.
      if (name === "enviar") await autosave.flush();
      const statusAntes = capture?.status;
      if (
        name === "devolver" &&
        statusAntes === "aprovada" &&
        !window.confirm(
          "Desfazer a aprovação desta captação? Ela volta ao corretor como devolvida, sai do mapa e do alerta de vencimento e deixa de contar. O contrato assinado fica guardado no histórico.",
        )
      )
        return;
      if (name === "devolver") await transitionCapture(id, "devolver", reason);
      else await transitionCapture(id, name);
      // Aviso (sino + WhatsApp) depois de gravar; falha do aviso nunca desfaz a ação.
      // Cadastro manual: o "Enviar" já aprovou -> aviso aprovada_manual ao líder, co-líderes e admin.
      void avisarTransicao(name, id, notifyCaptureTransition, manual);
      setReason("");
      toast.success("Histórico atualizado");
      // Captação do próprio gestor/TL: não espera ele mesmo revisar — já gera o PDF para
      // assinatura (o banco só aceita o PDF com a captação em 'enviada', por isso vem depois).
      // Se a geração falhar, a captação fica enviada e o cartão "Gerar PDF" continua disponível.
      if (name === "enviar" && proprioGestor) {
        try {
          await gerarPdfAssinatura(false);
          setStep("revisao");
        } catch (e: unknown) {
          toast.error(
            `Captação enviada, mas o PDF para assinatura não foi gerado: ${errorMessage(e, PDF_FALHA_INESPERADA)}. Use "Gerar PDF para assinatura".`,
          );
        }
      }
      if (name === "devolver" && statusAntes === "em_assinatura")
        toast.warning(AVISO_CLICKSIGN, { duration: 10000 });
    });
  const lifecycle = async (name: "excluir" | "arquivar" | "desarquivar") => {
    const ask = {
      excluir: "Excluir este rascunho? Ele deixará de aparecer na lista.",
      arquivar:
        "Arquivar esta captação? Ela sai da lista principal e pode ser desarquivada depois.",
      desarquivar: "Desarquivar esta captação? Ela volta para a lista principal.",
    }[name];
    if (!window.confirm(ask)) return;
    const done = {
      excluir: "Rascunho excluído",
      arquivar: "Captação arquivada",
      desarquivar: "Captação desarquivada",
    }[name];
    if (name !== "excluir")
      return run(async () => {
        await archiveCapture(id, name);
        toast.success(done);
      });
    setBusy(true);
    try {
      await archiveCapture(id, name);
      toast.success(done);
      navigate({ to: "/exclusividades" });
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Ação não concluída"));
      setBusy(false);
    }
  };
  const reabrir = () => {
    if (!window.confirm("Reabrir esta captação? Ela volta para a lista e volta a gerar cobranças."))
      return;
    return run(async () => {
      await reabrirCaptacao(id);
      toast.success("Captação reaberta");
    });
  };
  const withDoc = async (doc: CaptureDocument, fn: (url: string) => void | Promise<void>) => {
    try {
      await fn(await signedDocument(doc));
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Não foi possível acessar o documento"));
    }
  };
  const allDocs = async (print: boolean) => {
    const printWindow = print ? openDocumentPrintWindow() : null;
    if (print && !printWindow) return;
    try {
      // Ordem: contrato (gerado/assinado), depois os documentos anexados.
      const rank = (d: CaptureDocument) =>
        d.kind === "assinado" ? 0 : d.kind === "gerado" ? 1 : 2;
      const list = await signedDocuments([...docs].sort((a, b) => rank(a) - rank(b)));
      if (print && printWindow) printDocumentUrls(list, printWindow);
      else await baixarDocumentosComoPdf(list, `captacao-${id.slice(0, 8)}-documentos.pdf`);
    } catch (e: unknown) {
      printWindow?.close();
      toast.error(errorMessage(e, "Falha ao reunir documentos"));
    }
  };
  // No mesmo escopo, EnvioAutoManual precisa comparar a leitura nova com a que estava
  // em confirmação. Mantenha esse passo montado, mas sem interação durante a releitura.
  const preservarEnvio = editable && valendo && step === "revisao";
  if (loading && !preservarEnvio) return <ListSkeleton rows={5} label="Carregando captação" />;
  if (!capture || !form)
    return (
      <DetailNotFound
        message={DETAIL_NOT_FOUND_MESSAGE.captacao}
        backTo="/exclusividades"
        backLabel="Voltar para exclusividades"
        onRetry={loadFailed ? () => setReloadKey((k) => k + 1) : undefined}
      />
    );
  // A manual exige os mesmos documentos, mas o contrato já veio assinado.
  const manualCheck = manual ? manualPendencies(form, docs) : null;
  // Lista de proprietários e documentos por proprietário calculados uma vez por render (30+).
  const owners = captureOwners(form);
  const docKinds = ownerDocKinds(docs);
  // Plano de Marketing é obrigatório também no manual (mesma regra da captação normal).
  if (manualCheck && dossieMissing) manualCheck.required.push(planoFaltaTexto);
  // F2 (valendo): a data vem da leitura do servidor (ou dos casos a–d da avaliação), não do campo do formulário.
  if (manualCheck && valendo)
    manualCheck.required = manualCheck.required.filter(
      (r) => r !== "Data de assinatura do contrato",
    );
  const missing = manualCheck
    ? [...manualCheck.required]
    : missingRequirements(form, dirty ? docs.filter((d) => d.kind !== "gerado") : docs, cpf, creci);
  if (dossieMissing && !manual) missing.push(planoFaltaTexto);
  if (cpf.trim() && !validCpf(cpf.trim()))
    missing.push("CPF do captador inválido (dígitos verificadores)");
  // Só zeros (ex.: 0000000000) não é CRECI (t_77132312): avisa no campo, não bloqueia (vale "sem CRECI").
  if (creci.trim() && !creciSoZeros(creci) && !validCreci(creci))
    missing.push(
      "CRECI inválido (4 a 50 caracteres, letras, números, espaço, ponto, barra ou hífen)",
    );
  // Bloco "Pendências" e ✓ nos passos (FASE 2 item 19, t_7fcda931): só tela, mesmas listas acima.
  // Manual sem contrato anexado: data, nome, endereço e prazo apontam para o contrato (o leitor
  // preenche ao anexar) e nenhum passo depois dele tem ✓ (t_f5d57861).
  const temContrato = !manual || docs.some((d) => d.kind === "assinado");
  const pendenciasTodas = [
    ...pendenciasPorPasso(missing, manual, { temContrato }).map((p) => ({
      ...p,
      opcional: false,
    })),
    ...(manualCheck
      ? pendenciasPorPasso(manualCheck.optional, true, { temContrato }).map((p) => ({
          ...p,
          opcional: true,
        }))
      : []),
  ];
  // Lista visível (e atalhos) só na edição, como antes; o ✓ do manual usa a lista também em leitura.
  const pendenciasPasso = editable ? pendenciasTodas : [];
  const pendenciasVisiveis = pendenciasPasso.filter((p) =>
    captureSteps.some((c) => c.key === p.passo),
  );
  const faltamDocs = manual
    ? pendenciasPasso.filter((p) => !p.opcional && p.passo === "documentos").length
    : 0;
  const rotuloPasso = (k: string) => captureSteps.find((c) => c.key === k)?.label ?? k;
  const passoOk = (k: string) =>
    editable
      ? manual
        ? // Manual: as opcionais também tiram o ✓ e nada depois do contrato tem ✓ sem ele.
          passoCompleto(k as PassoCaptacao, pendenciasPasso, capture.status, {
            manual: true,
            temContrato,
          })
        : passoCompleto(
            k as PassoCaptacao,
            pendenciasPasso.filter((p) => !p.opcional),
            capture.status,
          )
      : manual && !archived && k !== "revisao"
        ? // Manual em leitura (enviada/aprovada…): Documentos, Conferência e Plano seguem as
          // pendências (opcionais incluídas), não o status (t_f5d57861, devolução 1). Envio = status.
          passoCompleto(k as PassoCaptacao, pendenciasTodas, capture.status, {
            manual: true,
            temContrato,
          })
        : !archived && ["enviada", "em_assinatura", "aprovada"].includes(capture.status);
  const temPendencias =
    pendenciasVisiveis.length > 0 ||
    conflicts.length > 0 ||
    (capture.status === "devolvida" && (!!devolucao || !!cancelamentoCorrigir)) ||
    archived ||
    !!avisoTransferida;
  const pendingSuggestions = suggestions.map((suggestion) => ({
    ...suggestion,
    fields: Object.entries(suggestion.values).filter(([key]) => {
      const n = ownerNumber(suggestion.scope);
      const target = (n ? owners[n - 1] : form.imovel) as Record<string, string> | undefined;
      return !target?.[key]?.trim();
    }),
  }));
  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    required = false,
    /** Campo liberado também no "Corrigir dados" da aprovada (imóvel e proprietários). */
    corrigivel = false,
  ) => (
    <div key={label} className="space-y-1">
      <Label>
        {label}
        {required && !manual ? " *" : ""}
      </Label>
      <Input
        aria-label={label}
        value={value ?? ""}
        maxLength={300}
        disabled={!(corrigivel ? editaDados : editable) || busy}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  );
  // Contrato gerado/assinado baixa com o nome padrão (t_33900b4d); demais, com o nome original.
  const nomeBaixado = (doc: CaptureDocument) =>
    nomeDownloadCaptacao(doc, capture.form_data, capture.broker_name);
  const hasDoc = (kind: DocumentKind, owner: number) =>
    owner > 0
      ? !!docKinds.get(owner)?.has(kind)
      : docs.some((doc) => doc.kind === kind && doc.owner_index === owner);
  const printOne = (doc: CaptureDocument) => {
    const printWindow = openDocumentPrintWindow();
    if (!printWindow) return;
    void signedDocument(doc)
      .then((url) => printDocumentUrls([{ file_name: doc.file_name, url }], printWindow))
      .catch((e: unknown) => {
        printWindow.close();
        toast.error(errorMessage(e, "Não foi possível imprimir o documento"));
      });
  };
  // Remover documento enviado por engano (t_5ab6dad4): o banco confere a permissão de novo.
  const removeDoc = (doc: CaptureDocument, label: string) => {
    if (
      !window.confirm(
        `Remover "${doc.file_name}" de ${label}? O arquivo será apagado e não poderá ser recuperado.`,
      )
    )
      return;
    void run(async () => {
      await removerDocumentoCaptacao({
        data: { captureId: id, kind: doc.kind, owner: doc.owner_index },
      });
      toast.success("Documento removido");
    });
  };
  const docRow = (doc: CaptureDocument, remove?: () => void) => (
    <div
      key={doc.id}
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-2 text-sm"
    >
      <button
        type="button"
        className="min-w-0 flex-1 truncate text-left hover:underline"
        onClick={() => withDoc(doc, (url) => setPreview({ doc, url }))}
      >
        {doc.file_name}
      </button>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          title="Visualizar"
          aria-label={`Visualizar ${doc.file_name}`}
          onClick={() => withDoc(doc, (url) => setPreview({ doc, url }))}
        >
          <Eye className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title="Imprimir"
          aria-label={`Imprimir ${doc.file_name}`}
          onClick={() => printOne(doc)}
        >
          <Printer className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title="Baixar"
          aria-label={`Baixar ${doc.file_name}`}
          onClick={() =>
            downloadDocument(doc, nomeBaixado(doc)).catch((e) =>
              toast.error(errorMessage(e, "Falha ao baixar")),
            )
          }
        >
          <Download className="h-4 w-4" />
        </Button>
        {remove && (
          <Button
            size="sm"
            variant="ghost"
            title="Remover"
            aria-label={`Remover ${doc.file_name}`}
            className="text-destructive hover:text-destructive"
            onClick={remove}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
  // Mesmo visual dos documentos da venda: um cartão por documento, faixa colorida por parte
  // (proprietário = âmbar, imóvel = verde), indicador de obrigatório/dispensado e os arquivos
  // enviados dentro do próprio cartão com Ver/Imprimir/Baixar.
  const fileInput = (
    label: string,
    kind: DocumentKind,
    owner = 0,
    opts: { accent?: string; required?: boolean; dispensa?: string } = {},
  ) => {
    const list = docs.filter((doc) => doc.kind === kind && doc.owner_index === owner);
    const attached = list.at(-1);
    const canUpload =
      !busy &&
      (kind === "assinado"
        ? manual
          ? editable || (manager && capture.status === "enviada")
          : // PR3b: no fluxo normal o assinado entra pela Clicksign ou pelo cartão do gestor (com a data).
            false
        : editable);
    // Remover: mesma regra do banco (exclusive_remove_document) — quem pode enviar, em rascunho ou
    // devolvida; nunca o contrato gerado nem o assinado da captação normal.
    const canRemove =
      canUpload && editable && kind !== "gerado" && !(kind === "assinado" && !manual);
    const acceptPdfOnly = kind === "gerado" || (kind === "assinado" && !manual);
    return (
      <Card key={`${kind}-${owner}`} className={opts.accent ?? ""}>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-medium">
                {label}
                {opts.required ? <span className="ml-1 text-destructive">*</span> : null}
              </div>
              {opts.required && <div className="text-xs text-muted-foreground">Obrigatório</div>}
              {opts.dispensa && (
                <div className="text-xs text-emerald-700 dark:text-emerald-400">
                  {opts.dispensa}
                </div>
              )}
              {!attached && !opts.required && !opts.dispensa && (
                <div className="text-xs text-muted-foreground">Ainda não enviado</div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {attached && <FileCheck2 aria-label="Enviado" className="h-4 w-4 text-emerald-600" />}
              {canUpload && (
                <label
                  className={
                    // F2 (valendo): o anexo do contrato é o 1º toque do caminho feliz no celular -> alvo de 48px.
                    valendo && manual && kind === "assinado"
                      ? "inline-flex min-h-12 min-w-32 cursor-pointer items-center justify-center gap-1 rounded-md border px-4 py-2 text-base hover:bg-muted"
                      : "inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-sm hover:bg-muted"
                  }
                  data-testid={valendo && manual && kind === "assinado" ? "auto-anexar" : undefined}
                >
                  <Upload className="h-4 w-4" /> {attached ? "Substituir" : "Enviar"}
                  <input
                    type="file"
                    accept={acceptPdfOnly ? ".pdf" : ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif"}
                    aria-label={`Enviar ${label}`}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      if (manual && kind === "assinado") uploadSignedContract(file);
                      else upload(kind, owner, file);
                    }}
                  />
                </label>
              )}
            </div>
          </div>
          {list.map((doc) => docRow(doc, canRemove ? () => removeDoc(doc, label) : undefined))}
        </CardContent>
      </Card>
    );
  };
  const ownerDocInput = (label: string, kind: "rg" | "cpf" | "cnh", owner: number) => {
    const temCnh = hasDoc("cnh", owner);
    const temRgCpf = hasDoc("rg", owner) && hasDoc("cpf", owner);
    const dispensa =
      kind !== "cnh" && temCnh
        ? "Dispensado — CNH enviada"
        : kind === "cnh" && temRgCpf
          ? "Dispensado — RG e CPF enviados"
          : undefined;
    return fileInput(label, kind, owner, {
      required: (!manual || editable) && !dispensa && !hasDoc(kind, owner),
      dispensa,
    });
  };
  // Comprovante de residência do proprietário: opcional, nunca trava o envio; a leitura preenche
  // só o endereço desse proprietário, se estiver vazio (t_8e496afb).
  const ownerResidenciaInput = (owner: number) =>
    fileInput("Comprovante de residência (opcional)", "residencia", owner, {});
  // Só o bloco aberto chama estes dois (OwnerBlocks): com 30+ proprietários a tela não monta
  // centenas de campos e envios de documento de uma vez.
  const ownerFields = (n: number) => {
    const owner = owners[n - 1];
    if (!owner) return null;
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {OWNER_FIELDS.map(({ key, label, required }) =>
          field(label, owner[key], (value) => editOwner(n, key, value), required, true),
        )}
      </div>
    );
  };
  const ownerDocs = (n: number) => (
    <div className="space-y-3">
      {ownerDocInput("RG", "rg", n)}
      {ownerDocInput("CPF", "cpf", n)}
      {ownerDocInput("CNH (substitui RG + CPF)", "cnh", n)}
      {ownerResidenciaInput(n)}
    </div>
  );
  // "Outros documentos" (t_33900b4d): certidão, procuração, planta, habite-se… Vários arquivos, cada
  // um com descrição; só o corretor envia/remove enquanto editável. Gestor só vê e baixa.
  const outros = outrosDocumentos(docs);
  const enviarOutro = (file: File) => {
    const erro = descricaoOutroErro(outroDescricao);
    if (erro) {
      toast.error(erro);
      return;
    }
    void run(async () => {
      if (precisaPreparar(file)) toast.info("Convertendo foto…");
      await uploadOutroDocumento(id, file, outroDescricao, (path) =>
        limparArquivoSubstituido({ data: { captureId: id, path } }),
      );
      setOutroDescricao("");
      toast.success("Documento anexado");
    });
  };
  const outrosCard = () => {
    const podeEnviar = podeEnviarOutro({ editable, busy, total: outros.length });
    const podeRemover = podeRemoverOutro({ editable, busy });
    if (!editable && !outros.length) return null;
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Outros documentos (opcional)</CardTitle>
          <p className="text-sm text-muted-foreground">
            {editable
              ? `Certidão, procuração, planta, habite-se… Até ${OUTROS_MAX} arquivos, cada um com uma descrição curta. Entram no PDF completo, depois dos demais documentos.`
              : "Enviados pelo corretor na criação da captação. Entram no PDF completo, depois dos demais documentos."}
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {editable && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[14rem] flex-1 space-y-1">
                <Label htmlFor="outro-descricao">Descrição do documento</Label>
                <Input
                  id="outro-descricao"
                  value={outroDescricao}
                  maxLength={OUTROS_DESCRICAO_MAX}
                  placeholder="Ex.: Certidão de ônus reais"
                  disabled={!podeEnviar}
                  onChange={(e) => setOutroDescricao(e.target.value)}
                />
              </div>
              {podeEnviar ? (
                <label
                  className={`inline-flex items-center gap-1 rounded-md border px-3 py-2 text-sm ${
                    outroDescricao.trim() ? "cursor-pointer hover:bg-muted" : "opacity-50"
                  }`}
                  title={outroDescricao.trim() ? undefined : "Escreva a descrição antes"}
                >
                  <Upload className="h-4 w-4" /> Enviar arquivo
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif"
                    aria-label="Enviar outro documento"
                    className="sr-only"
                    disabled={!outroDescricao.trim()}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) enviarOutro(file);
                    }}
                  />
                </label>
              ) : (
                outros.length >= OUTROS_MAX && (
                  <p className="pb-2 text-xs text-muted-foreground">
                    Limite de {OUTROS_MAX} arquivos. Remova um para enviar outro.
                  </p>
                )
              )}
            </div>
          )}
          {!outros.length && (
            <div className="text-xs text-muted-foreground">Nenhum documento extra enviado.</div>
          )}
          {outros.map((doc) => (
            <div key={doc.id} className="space-y-1">
              <div className="text-sm font-medium">{doc.descricao}</div>
              {docRow(
                doc,
                podeRemover
                  ? () => removeDoc(doc, doc.descricao || "Outros documentos")
                  : undefined,
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    );
  };
  const ownerBlocksCommon = {
    owners,
    docKinds,
    editable,
    busy,
    onAdd: addOwnerToForm,
    onRemove: removeOwnerFromForm,
    removeBlocked: (n: number) => {
      const r = canRemoveOwner(form, docs, n);
      return r.ok ? null : (r.reason ?? "Não é possível remover");
    },
    removeMessage: (n: number) => ownerRemovalMessage(docs, n),
  };
  // Mesma regra do banco (exclusive_archive): contrato gerado ou fora do rascunho → arquivar.
  const validity = captureValidity(capture, hojeSaoPaulo());
  // "Corrigir dados": manda ao banco só o que mudou em imóvel, ficha e proprietários.
  // Conferência e confirmação FORA do run(): cancelar não recarrega nem apaga o que foi digitado.
  const salvarCorrecao = () => {
    if (!form) return;
    const { payload, mudancas, erro } = montarCorrecao(capture.form_data, form);
    if (erro) {
      toast.error(erro);
      return;
    }
    if (!mudancas.length) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    const lista = mudancas.slice(0, 12).map((m) => `• ${textoMudanca(m)}`);
    if (mudancas.length > 12) lista.push(`• e mais ${mudancas.length - 12}`);
    if (!window.confirm(`Salvar a correção? A captação continua aprovada.\n\n${lista.join("\n")}`))
      return;
    return run(async () => {
      const r = await corrigirCaptacaoAprovada(id, payload, capture.updated_at ?? null);
      setCorrigindo(false);
      toast.success(
        `Correção salva (${r.alterados} ${r.alterados === 1 ? "campo" : "campos"}). A captação continua aprovada.`,
      );
      if (r.venda_ativa) toast.warning(AVISO_VENDA_CORRECAO, { duration: 12000 });
    });
  };
  const cancelarCorrecao = () => {
    if (dirty && !window.confirm("Descartar as alterações da correção?")) return;
    setCorrigindo(false);
    void run(async () => undefined); // recarrega os dados gravados
  };
  // Antes da aprovação: confirmação da data (corretor ou gestor). Aprovada: "Corrigir dados" (corrigirData).
  const saveSignedOn = () =>
    run(async () => {
      await confirmarDataAssinatura(id, signedOn, dataPdf?.data ?? null);
      sugestaoPdf.current = undefined;
      toast.success("Data de assinatura atualizada");
    });
  // PR3b (pergunta 11): admin ou gestor da equipe corrige a data da aprovada, com motivo e histórico.
  const corrigirData = (d: string, motivo: string) =>
    run(async () => {
      await corrigirDataAssinatura(id, d, motivo);
      toast.success("Data de assinatura corrigida. A captação passa a contar no mês da nova data.");
    });
  // Contrato que chegou pela Clicksign (sem upload na tela): lê a data do PDF já anexado.
  const lerDataDoAssinado = () =>
    run(async () => {
      if (!currentSigned) return;
      const url = await signedDocument(currentSigned);
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const l = await lerDataAssinaturaPdf(bytes, hojeSaoPaulo());
      sugestaoPdf.current = l.ok ? l.data : null;
      setDataPdf({ data: l.ok ? l.data : null, aviso: motivoSemData(l) });
    });
  // "Virou venda": o banco cria (ou devolve, se já existir) a venda em rascunho; dois cliques ou
  // duas abas caem na mesma venda.
  const virouVenda = async () => {
    if (
      !window.confirm(
        "Abrir uma nova venda com os dados desta captação? O captador entra automaticamente na venda.",
      )
    )
      return;
    setBusy(true);
    try {
      const { criada, venda } = await virarVenda(id);
      toast[criada ? "success" : "info"](
        criada
          ? `Venda #${venda.codigo} criada como rascunho. Complete comprador, valor, data, Mídia e parceria.`
          : `Esta captação já tem a venda #${venda.codigo}. Abrindo a venda existente.`,
      );
      navigate({ to: "/vendas/$id", params: { id: venda.id } });
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Não foi possível abrir a venda"));
      setBusy(false);
    }
  };
  // Rascunho manual pode ser excluído mesmo com o contrato de papel anexado (mesma regra do banco).
  const hasContract =
    capture.status !== "rascunho" ||
    (!manual && docs.some((d) => d.kind === "gerado" || d.kind === "assinado"));
  // Assinado válido (anexado depois do gerado); o assinado antigo de uma devolvida fica só no histórico.
  const signedDoc = currentSigned ?? undefined;
  // Captador informa a data da assinatura antes da aprovação (mesma regra de exclusive_set_signed_on);
  // o gestor já tem o campo no cartão de aprovação.
  // Só com o assinado anexado (t_77132312), mesmo critério do banco (exclusive_tem_assinado_valido):
  // fluxo normal = assinado válido (depois do gerado); manual = qualquer assinado de papel anexado.
  const podeInformarData = podeCaptadorInformarData(
    capture,
    user?.id,
    manager,
    manual ? docs.some((d) => d.kind === "assinado") : !!currentSigned,
  );
  const dicaDataPdf =
    !manual && currentSigned ? (
      <p className="text-xs" data-testid="data-lida-pdf">
        {dataPdf ? (
          dataPdf.data ? (
            <span className="text-emerald-700">
              Data lida do PDF assinado (última assinatura): {formatDateBR(dataPdf.data)}. Confira e
              salve.
            </span>
          ) : (
            <span className="text-amber-800">{dataPdf.aviso}</span>
          )
        ) : (
          <button
            type="button"
            className="font-medium text-primary underline"
            disabled={busy}
            onClick={lerDataDoAssinado}
          >
            Ler a data de assinatura do PDF
          </button>
        )}
      </p>
    ) : null;
  // Passo 4 = revisão, geração e envio. Com o assinado anexado, a aprovação (PDF assinado, data e
  // botão Aprovar) passa para o passo 5 "Documento assinado".
  const approvalStep: CaptureStep = signedStep ? "assinado" : "revisao";
  const lastStep = captureSteps[captureSteps.length - 1].key;
  const gestao = capture.status === "aprovada" && !corrigindoAtivo;
  const reuniao = <ReuniaoProprietario capture={capture} podeRegistrar={!corrigindoAtivo} />;
  const checklist = (
    <ChecklistCorretor
      key={`${capture.id}:${user?.id}:${capture.status}:${archived}`}
      capture={capture}
    />
  );
  const historico = (gestao || step === "revisao" || step === "assinado") && (
    <HistoricoAuditadoCard total={history.length}>
      {history.map((h) => {
        const quando = new Date(h.created_at).toLocaleString("pt-BR", {
          timeZone: "America/Sao_Paulo",
        });
        if (h.action === "transferida") {
          return (
            <div key={h.id} className="border-b py-1" data-testid="historico-transferida">
              Em {quando} · {textoTransferencia(lerTransferencia(h.detail))} ·{" "}
              {autorDoHistorico(h, user?.id)}
            </div>
          );
        }
        if (h.action === "contato_corrigido") {
          return (
            <div key={h.id} className="border-b py-1" data-testid="historico-contato">
              Em {quando} · contato do proprietário corrigido · {autorDoHistorico(h, user?.id)}
              {h.detail ? ` · ${h.detail}` : ""}
            </div>
          );
        }
        if (h.action === "proprietario_removido") {
          return (
            <div key={h.id} className="border-b py-1" data-testid="historico-proprietario-removido">
              Em {quando} · {textoProprietarioRemovido(h.detail)} · {autorDoHistorico(h, user?.id)}
            </div>
          );
        }
        if (h.action === "corrigida") {
          const c = lerCorrecao(h.detail);
          return (
            <div key={h.id} className="border-b py-1" data-testid="historico-corrigida">
              Em {quando} · dados corrigidos (continua aprovada) · {autorDoHistorico(h, user?.id)}
              {c.por ? ` (${c.por})` : ""}
              {c.mudancas.length > 0 && (
                <ul className="mt-1 list-inside list-disc text-muted-foreground">
                  {c.mudancas.map((m, i) => (
                    <li key={i}>{textoMudanca(m)}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        }
        // Aprovação automática (t_2cbd375c, PR3b): o banco grava o captador/quem agiu, mas foi o sistema.
        const autor = autorAprovacaoAutomatica(h.detail) ?? autorDoHistorico(h, user?.id);
        return (
          <div key={h.id} className="border-b py-1">
            Em {quando} · {h.action} · {autor}
            {h.detail ? ` · ${h.detail}` : ""}
          </div>
        );
      })}
    </HistoricoAuditadoCard>
  );
  const acoesDocumentos = (
    <div className="flex flex-wrap gap-2 pt-2">
      <Button
        size="sm"
        variant="outline"
        disabled={docs.length === 0}
        onClick={() => allDocs(true)}
      >
        <Printer className="mr-2 h-4 w-4" />
        Imprimir todos
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={docs.length === 0}
        onClick={() => allDocs(false)}
      >
        <Download className="mr-2 h-4 w-4" />
        Baixar todos (PDF)
      </Button>
    </div>
  );
  const pdfCompleto = canBuildCompletePdf(capture, docs, !!currentSigned) && (
    <Button size="sm" disabled={busy} onClick={downloadComplete}>
      <Download className="mr-1 h-4 w-4" /> Baixar PDF completo (contrato assinado + documentos)
    </Button>
  );
  const desfazer = podeDesfazerAprovada({
    admin: isAdmin,
    status: capture.status,
    archived,
    temVendaAtiva: !!vendaInfo.venda,
  }) && (
    <CartaoDesfazerAprovada
      busy={busy}
      reason={reason}
      onReason={setReason}
      onDesfazer={() => action("devolver")}
    />
  );
  const resumoAssinado = signedStep && (
    <DocumentoAssinadoResumo
      info={signedInfo}
      fileName={signedDoc?.file_name}
      anexadoEm={signedDoc?.created_at}
      aprovada={capture.status === "aprovada"}
    />
  );
  const imovel = imovelSalvo(capture.form_data.imovel);
  const primeiro = primeiroNomeCompleto(capture.form_data.proprietario_1.nome_completo);
  const tituloImovel = [imovel.tipo, imovel.endereco].filter(Boolean).join(" · ");
  const local = [imovel.bairro, imovel.cidade].filter(Boolean).join(" · ");
  const desempenho = (
    <>
      {/* Nota do imóvel também na captação (t_4e14c8ed item 5, aprovado por Denis 13/12): mesmo card do
          Feedback, mesma regra (dono/admin responde T3/T5, gestão da equipe só lê; sem assinatura =
          "Nota disponível depois da assinatura"). Captação encerrada não tem nota. */}
      {!archived && !finalizada && <NotaImovelCard key={capture.id} captureId={capture.id} />}
      {capture.status === "aprovada" && (
        <>
          <AnuncioPortais
            captureId={capture.id}
            imovel={imovel}
            org={orgRef.current!}
            revisao={capture.updated_at}
            arquivada={archived}
          />
          <PlanoChecklist
            captureId={capture.id}
            editable={!archived}
            encerrada={encerradaPelaVenda(vendaInfo.venda)}
          />
          {/* Proposta de compra (t_da0dac53): só com o módulo proposta_compra ligado. */}
          <PropostasCaptacao
            captureId={capture.id}
            podeCriar={vendaInfo.pode_virar && !vendaInfo.venda && !archived}
          />
        </>
      )}
    </>
  );
  const cabecalho = (
    <>
      <Link
        to="/exclusividades"
        className="inline-flex min-h-11 items-center text-sm text-primary underline"
      >
        ← Captações
      </Link>
      <div className="rounded-2xl border bg-gradient-to-br from-primary/10 via-card to-card p-4 shadow-sm sm:p-6">
        <h1 className="break-words text-xl font-semibold tracking-tight sm:text-2xl">
          Captação exclusiva · {captureUnitLabel(capture, units)}
        </h1>
        <div
          data-testid="resumo-imovel"
          className="my-3 space-y-1 text-base [overflow-wrap:anywhere] print:hidden"
        >
          {tituloImovel && <h2 className="text-xl font-semibold">{tituloImovel}</h2>}
          {local && <p>{local}</p>}
          {!tituloImovel && !local && (
            <p className="text-muted-foreground">Imóvel ainda não informado</p>
          )}
          {primeiro && (
            <p>
              Primeiro proprietário: <strong>{primeiro}</strong>
            </p>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {gestao && archived && (
            <span className="mr-2 rounded-full bg-muted px-2 py-1 text-xs font-semibold">
              Arquivada
            </span>
          )}
          {manual && (
            <span
              className="mr-2 rounded-full px-2 py-0.5 text-xs font-medium text-white"
              style={{ background: MANUAL_COLOR }}
            >
              Cadastro manual
            </span>
          )}
          {manual && capture.status === "enviada"
            ? "Aguardando aprovação do gestor"
            : capture.status === "em_assinatura" &&
                clicksignModo.disponivel &&
                !clicksignModo.envelopeAtivo
              ? STATUS_AGUARDANDO_MANUAL
              : capture.status === "enviada" && proprioGestor
                ? "Pronta para assinatura"
                : statusLabels[capture.status]}{" "}
          · Criada em{" "}
          {gestao && capture.created_on_sp
            ? formatDateBR(capture.created_on_sp)
            : capture.created_on_sp}{" "}
          (São Paulo).
        </p>
        {capture.status === "aprovada" && (
          <p
            role="status"
            data-testid="captacao-aprovada-por"
            className="mt-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900"
          >
            {textoAprovacao(history.map((evento) => ({ ...evento, actor_nome: null })))}
          </p>
        )}
        {capture.status === "aprovada" && (
          <VigenciaAprovada validity={validity} signedOn={capture.signed_on} />
        )}
        {/* Reunião de 45 dias (t_c337fc12): só com o módulo avisos_exclusividade ligado. Quem vê a
            captação registra; o banco repete a checagem (exclusive_reuniao_registrar). */}
        {!gestao && reuniao}
        {vendaInfo.venda && <VendaDaCaptacaoAviso venda={vendaInfo.venda} />}
        {finalizada && (
          <p
            role="status"
            data-testid="captacao-finalizada"
            className="mt-2 rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-sm text-slate-900"
          >
            <strong>
              {seloFinalizada(capture.finalizada_motivo, capture.finalizada_descricao)}
            </strong>
            <br />
            Motivo: {rotuloMotivo(capture.finalizada_motivo)}
            {capture.finalizada_descricao ? ` — ${capture.finalizada_descricao}` : ""}
            {capture.finalizada_at
              ? ` · em ${new Date(capture.finalizada_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`
              : ""}
            . Não gera mais cobranças; reabra para voltar a cobrar.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {podeTransf && !corrigindoAtivo && (
            <Button
              size="sm"
              variant="outline"
              data-testid="transferir-captacao"
              disabled={busy}
              onClick={() => setTransferindo(true)}
            >
              <ArrowRightLeft className="mr-1 h-4 w-4" /> Transferir
            </Button>
          )}
          {podeCorrigir && !corrigindoAtivo && (
            <Button
              size="sm"
              variant="outline"
              data-testid="corrigir-dados"
              disabled={busy}
              onClick={() => {
                setCorrigindo(true);
                setStep("dados");
              }}
            >
              <Pencil className="mr-1 h-4 w-4" /> Corrigir dados
            </Button>
          )}
          {vendaInfo.pode_abrir &&
            !vendaInfo.venda &&
            !archived &&
            capture.status === "aprovada" && (
              <Button
                size="sm"
                className={
                  gestao
                    ? "bg-emerald-700 text-white hover:bg-emerald-800"
                    : "bg-emerald-600 text-white hover:bg-emerald-700"
                }
                disabled={busy || corrigindoAtivo}
                onClick={virouVenda}
              >
                <Handshake className="mr-1 h-4 w-4" /> Virou venda
              </Button>
            )}
          {podeFin && !corrigindoAtivo && (
            <Button
              size="sm"
              variant="outline"
              data-testid="finalizar-captacao"
              disabled={busy}
              onClick={() => setFinalizando(true)}
            >
              <CircleCheckBig className="mr-1 h-4 w-4" /> Finalizar captação
            </Button>
          )}
          {!gestao && pdfCompleto}
          {!hasContract ? (
            <Button
              variant="outline"
              size="sm"
              className="border-destructive/40 text-destructive hover:bg-destructive/10"
              disabled={busy}
              onClick={() => lifecycle("excluir")}
            >
              <Trash2 className="mr-1 h-4 w-4" /> Excluir rascunho
            </Button>
          ) : finalizada ? (
            podeReab && (
              <Button
                variant="outline"
                size="sm"
                data-testid="reabrir-captacao"
                disabled={busy}
                onClick={reabrir}
              >
                <ArchiveRestore className="mr-1 h-4 w-4" /> Reabrir captação
              </Button>
            )
          ) : archived ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => lifecycle("desarquivar")}
            >
              <ArchiveRestore className="mr-1 h-4 w-4" /> Desarquivar
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || corrigindoAtivo}
              onClick={() => lifecycle("arquivar")}
            >
              <Archive className="mr-1 h-4 w-4" /> Arquivar
            </Button>
          )}
        </div>
      </div>
    </>
  );
  const avisos = temPendencias && (
    <section
      aria-labelledby="pendencias-titulo"
      data-testid="bloco-pendencias"
      className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
    >
      <h2 id="pendencias-titulo" className="text-sm font-semibold">
        {gestao
          ? "Avisos"
          : faltamDocs === 1
            ? "Falta 1 documento para enviar"
            : faltamDocs > 1
              ? `Faltam ${faltamDocs} documentos para enviar`
              : "Pendências"}
      </h2>
      {conflicts.length > 0 && (
        <div role="alert" className="text-sm">
          <strong>Atenção: já existe captação ativa neste endereço.</strong>
          <ul className="mt-1 list-disc pl-5">
            {conflicts.map((c, i) => (
              <li key={i}>
                {c.broker_name || "—"} · {statusLabels[c.status as Capture["status"]] ?? c.status} ·
                criada em {formatDateBR(c.created_on_sp)}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">{textoConfiraConflito(propriaTexto)}</p>
        </div>
      )}
      {capture.status === "devolvida" && cancelamentoCorrigir && (
        <div role="alert" className="text-sm" data-testid="faixa-cancelado-corrigir">
          <strong>Envio cancelado para correção</strong>: Cancelado por {cancelamentoCorrigir.quem}{" "}
          em {cancelamentoCorrigir.quando}: {cancelamentoCorrigir.motivo}
          <br />
          Corrija os dados e envie de novo ao gestor: ele gera o PDF e envia pela Clicksign.
        </div>
      )}
      {capture.status === "devolvida" && devolucao && !cancelamentoCorrigir && (
        <div role="alert" className="text-sm">
          <strong>Devolvida para ajuste</strong> por {devolucao.quem} em {devolucao.quando}.
          <br />
          Motivo: {devolucao.motivo}
        </div>
      )}
      {archived && !finalizada && (
        <p className="text-sm">
          Captação arquivada: fora da lista principal e sem edição. Desarquive para voltar a usar.
        </p>
      )}
      {avisoTransferida && (
        <p role="status" data-testid="aviso-transferida" className="text-sm">
          {avisoTransferida}
        </p>
      )}
      {pendenciasVisiveis.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="pendencias-lista">
          {pendenciasVisiveis.map((p) => (
            <li key={p.texto} className="flex flex-wrap items-center gap-x-2">
              <span>
                {p.texto}
                {p.opcional ? " (opcional)" : ""}
              </span>
              {step !== p.passo && (
                <button
                  type="button"
                  // Manual no celular: alvo >= 44 px (t_f5d57861); captação normal como antes.
                  className={
                    manual
                      ? "min-h-11 min-w-11 text-left font-medium text-primary underline"
                      : "min-h-8 font-medium text-primary underline"
                  }
                  onClick={() => setStep(p.passo as CaptureStep)}
                >
                  Ir para {rotuloPasso(p.passo)}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  // Proprietários, imóvel, ficha e condições: o mesmo JSX no passo "Dados" e na consulta da gestão.
  // Fora do rascunho/devolvida e sem Corrigir dados ativo, editaDados=false: todos os campos ficam travados.
  const dadosCadastro = (
    <>
      <OwnerBlocks
        {...ownerBlocksCommon}
        badges="fields"
        title="Proprietários (CONTRATANTES)"
        renderBody={ownerFields}
      />
      <Card>
        <CardHeader>
          <CardTitle>Imóvel</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {PROPERTY_FIELDS.map(({ key, label, required }) =>
              key === "valor_imovel" ? (
                <div key={label} className="space-y-1">
                  <Label>
                    {label}
                    {required ? " *" : ""}
                  </Label>
                  <Input
                    aria-label={label}
                    inputMode="numeric"
                    placeholder="R$ 0,00"
                    value={normalizeReais(form.imovel.valor_imovel)}
                    disabled={!editaDados || busy}
                    onChange={(e) => edit("imovel", "valor_imovel", typeReais(e.target.value))}
                  />
                </div>
              ) : key === "tipo_imovel" ? (
                <div key={label} className="space-y-1">
                  <Label>
                    {label}
                    {required && !manual ? " *" : ""}
                  </Label>
                  <Select
                    value={
                      (isTipoImovel(form.imovel.tipo_imovel)
                        ? form.imovel.tipo_imovel
                        : tipoImovelDoTexto(form.imovel.tipo_imovel)) ?? ""
                    }
                    disabled={!editaDados || busy}
                    onValueChange={(v) => edit("imovel", "tipo_imovel", v)}
                  >
                    <SelectTrigger aria-label={label}>
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      {TIPOS_IMOVEL.map((t) => (
                        <SelectItem key={t} value={t}>
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                field(
                  label,
                  form.imovel[key],
                  (v) => edit("imovel", key as PropertyField, v),
                  required,
                  true,
                )
              ),
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Documentos opcionais não dispensam o preenchimento manual dos dados necessários ao
            contrato.
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Ficha do imóvel</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {FICHA_CAPTACAO_CAMPOS.filter(({ key }) =>
              campoVisivel(key, tipoImovelDoTexto(form.imovel.tipo_imovel)),
            ).map(({ key, label, area }) => (
              <div key={key} className="space-y-1">
                <Label>{label}</Label>
                <Input
                  aria-label={label}
                  inputMode={area ? "decimal" : "numeric"}
                  maxLength={20}
                  value={form.ficha?.[key] ?? ""}
                  disabled={!editaDados || busy}
                  onChange={(e) => editFicha(key, e.target.value)}
                />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Mesmos campos do Estudo de Mercado. Quando a captação virar venda, estes dados vão para
            a venda como sugestão; o corretor confirma a área útil lá.
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Condições do contrato</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {TERMS_FIELDS.map(({ key, label }) =>
            field(label, form.condicoes[key], (v) => edit("condicoes", key as TermsField, v), true),
          )}
        </CardContent>
      </Card>
    </>
  );
  const etapas = !gestao && (
    <>
      <nav
        aria-label="Etapas da captação"
        className={`grid grid-cols-2 gap-2 ${captureSteps.length > 4 ? "sm:grid-cols-5" : "sm:grid-cols-4"}`}
      >
        {captureSteps.map((item, index) => (
          <Button
            key={item.key}
            variant={step === item.key ? "default" : "outline"}
            className="h-auto min-h-11 justify-start whitespace-normal text-left"
            aria-current={step === item.key ? "step" : undefined}
            onClick={() => setStep(item.key)}
          >
            {passoOk(item.key) ? (
              <span
                className="mr-2 inline-flex items-center gap-0.5 rounded-full border border-emerald-500 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300"
                data-testid={`passo-ok-${item.key}`}
              >
                <Check className="h-3 w-3" aria-hidden />
                {index + 1}
              </span>
            ) : (
              <span className="mr-2 rounded-full border px-2 py-0.5 text-xs">{index + 1}</span>
            )}
            {item.label}
            {passoOk(item.key) && <span className="sr-only"> (completo)</span>}
          </Button>
        ))}
      </nav>
      {desempenho}
      {avisos}
      {step === "contrato" && manual && (
        <>
          <Card className="border-violet-300 bg-violet-50/60">
            <CardContent className="space-y-1 p-4 text-sm">
              <p className="font-medium">Envie o contrato de exclusividade já assinado</p>
              <p>
                PDF ou foto legível (JPG, PNG ou WEBP, até 16 MB). O sistema lê o contrato e
                preenche proprietário, imóvel, prazo, comissão e data de assinatura; você só confere
                e completa.
              </p>
            </CardContent>
          </Card>
          {fileInput("Contrato assinado (PDF ou foto)", "assinado", 0, {
            required: !signedDoc,
          })}
          {reading && (
            <Card className={reading.ok ? "border-emerald-300" : "border-amber-300"}>
              <CardContent className="space-y-2 p-4 text-sm">
                {!reading.ok ? (
                  <p className="text-amber-900">
                    Não foi possível ler o contrato automaticamente. O contrato ficou anexado;
                    preencha os dados na próxima etapa.
                  </p>
                ) : reading.filled.length ? (
                  <>
                    <p className="font-medium text-emerald-800">
                      O sistema leu {reading.filled.length}{" "}
                      {reading.filled.length === 1 ? "campo" : "campos"} do contrato:
                    </p>
                    <p className="text-muted-foreground">{reading.filled.join(" · ")}</p>
                  </>
                ) : (
                  <p>Contrato lido. Os campos encontrados já estavam preenchidos.</p>
                )}
                <Button size="sm" className="min-h-11" onClick={() => setStep("documentos")}>
                  Próximo: Documentos <ArrowRight className="ml-1 h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          )}
        </>
      )}
      {step === "documentos" && manual && (
        // Celular (390 px): alvos de toque >= 44 px só neste passo do manual; os componentes
        // compartilhados com a captação normal (fileInput, OwnerBlocks, outrosCard) não mudam.
        <div
          className="space-y-5 [&_button]:min-h-11 [&_button]:min-w-11 [&_label:has(input[type=file])]:min-h-11 [&_input:not([type=file])]:min-h-11"
          data-testid="passo-documentos-manual"
        >
          {editable && (
            <Card className="border-violet-300 bg-violet-50/60">
              <CardContent className="p-4 text-sm">
                Anexe a CNH ou o RG e o CPF de cada proprietário. Para o imóvel, anexe a matrícula e
                o IPTU. O comprovante de residência é opcional. Você pode salvar o rascunho e
                completar depois.
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Documentos dos proprietários e do imóvel</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <OwnerBlocks
                {...ownerBlocksCommon}
                badges="docs"
                docsOptional={!editable}
                renderBody={ownerDocs}
              />
              {fileInput("Comprovante de residência (opcional)", "residencia", 0, {})}
              {fileInput("IPTU", "iptu", 0, { required: editable && !hasDoc("iptu", 0) })}
              {fileInput("Matrícula", "matricula", 0, {
                required: editable && !hasDoc("matricula", 0),
              })}
            </CardContent>
          </Card>
          {outrosCard()}
          <div className="flex flex-wrap gap-2">
            <Button className="min-h-11" onClick={() => setStep("dados")}>
              Próximo: Conferência dos dados <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      {step === "documentos" && !manual && (
        <>
          <Card className="border-primary/40 bg-primary/5">
            <CardContent className="space-y-1 p-4 text-sm">
              <p className="font-medium">Comece pelos documentos</p>
              <p>
                Envie RG e CPF ou CNH de cada proprietário, a matrícula e o IPTU do imóvel: sem eles
                não dá para {destinoEnvio(propriaTexto)}. O comprovante de residência é opcional. A
                leitura é local e apresenta sugestões para sua revisão. Também é possível preencher
                tudo manualmente na próxima etapa.
              </p>
              <p className="text-muted-foreground">
                PDF, JPG, PNG ou WEBP de até 16 MB. Os anexos são privados.
              </p>
              {acoesDocumentos}
            </CardContent>
          </Card>
          <OwnerBlocks {...ownerBlocksCommon} badges="docs" renderBody={ownerDocs} />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Documentos do imóvel</CardTitle>
              <p className="text-sm text-muted-foreground">
                Matrícula e IPTU são obrigatórios para {destinoEnvio(propriaTexto)}. O comprovante
                de residência é opcional.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              {fileInput("Matrícula", "matricula", 0, {
                required: !manual && !hasDoc("matricula", 0),
              })}
              {fileInput("IPTU", "iptu", 0, {
                required: !manual && !hasDoc("iptu", 0),
              })}
              {fileInput("Comprovante de residência (opcional)", "residencia", 0, {})}
            </CardContent>
          </Card>
          {outrosCard()}
          {docs.some((d) => d.kind === "gerado" || d.kind === "assinado") && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contrato</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {docs.some((d) => d.kind === "gerado") &&
                  fileInput("Contrato gerado", "gerado", 0, {})}
                {docs.some((d) => d.kind === "assinado") &&
                  fileInput("Contrato assinado", "assinado", 0, {})}
              </CardContent>
            </Card>
          )}
          {editable &&
            pendingSuggestions
              .filter((s) => s.fields.length > 0)
              .map((suggestion) => (
                <Card key={suggestion.scope} className="border-primary/40">
                  <CardHeader>
                    <CardTitle className="text-base">
                      Sugestões da leitura local —{" "}
                      {suggestion.scope === "imovel"
                        ? "imóvel"
                        : `proprietário ${ownerNumber(suggestion.scope) ?? ""}`}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p>
                      A leitura pode errar. Revise antes de aplicar; dados já preenchidos não serão
                      substituídos.
                    </p>
                    <ul className="list-inside list-disc">
                      {suggestion.fields.map(([key, value]) => (
                        <li key={key}>
                          {key.replaceAll("_", " ")}: {value}
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={busy}
                        onClick={() => {
                          setForm(
                            (current) =>
                              current &&
                              applySuggestedFields(current, suggestion.scope, suggestion.values),
                          );
                          setDirty(true);
                          setSuggestions((current) =>
                            current.filter((item) => item.scope !== suggestion.scope),
                          );
                          setStep("dados");
                        }}
                      >
                        Aplicar aos campos vazios e revisar
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          setSuggestions((current) =>
                            current.filter((item) => item.scope !== suggestion.scope),
                          )
                        }
                      >
                        Descartar
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
        </>
      )}
      {step === "dados" && (
        <>
          {corrigindoAtivo && (
            <Card className="border-amber-400 bg-amber-50/70" data-testid="faixa-correcao">
              <CardHeader>
                <CardTitle className="text-base">Corrigindo dados da captação aprovada</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p>
                  Pode corrigir os dados do imóvel, da ficha (área, quartos, suítes, vagas…) e o
                  cadastro dos proprietários. A captação continua aprovada, no mapa e no alerta de
                  vencimento. Cada correção fica no histórico com o valor anterior e o novo.
                </p>
                <p className="text-muted-foreground">
                  Não muda por aqui: {CORRECAO_TRAVADOS.join(", ")}. Para isso, o administrador
                  desfaz a aprovação.
                </p>
                {podeCorrigirDataAssinatura({ manager, status: capture.status, archived }) && (
                  <CartaoCorrigirDataAssinatura
                    atual={capture.signed_on ?? null}
                    hoje={hojeSaoPaulo()}
                    busy={busy}
                    onCorrigirData={corrigirData}
                  />
                )}
                {vendaInfo.venda && (
                  <p
                    role="alert"
                    className="rounded-md border border-orange-300 bg-orange-50 p-2 text-orange-900"
                  >
                    {AVISO_VENDA_CORRECAO}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button disabled={busy || !dirty} onClick={salvarCorrecao}>
                    Salvar correção
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={cancelarCorrecao}>
                    Cancelar
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
          {manual && (
            <Card className="border-violet-300">
              <CardHeader>
                <CardTitle>Contrato já assinado</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="text-muted-foreground">{textoPendenciaManual(propriaTexto)}</p>
                {valendo ? (
                  <p className="text-sm" data-testid="auto-data-lida">
                    {textoDataLida(telaAuto.avaliacao)}
                  </p>
                ) : telaAutoErro ? (
                  <p className="text-sm text-amber-900" data-testid="auto-data-erro">
                    {telaAutoErroValendo ? TEXTO_ERRO_TELA_AUTO_VALENDO : TEXTO_ERRO_TELA_AUTO}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                      <Label htmlFor="manual-signed">Data de assinatura do contrato</Label>
                      <Input
                        id="manual-signed"
                        type="date"
                        className="w-44"
                        max={hojeSaoPaulo()}
                        value={form.data_assinatura ?? ""}
                        disabled={!editable || busy}
                        onChange={(e) => {
                          const v = e.target.value;
                          setForm((f) => (f ? { ...f, data_assinatura: v || undefined } : f));
                          setDirty(true);
                        }}
                      />
                    </div>
                    <p className="pb-2 text-xs text-muted-foreground">
                      Informe a data em que o contrato foi assinado. O prazo da exclusividade e o
                      alerta de vencimento contam a partir desta data.
                    </p>
                  </div>
                )}
                {signedDoc && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => withDoc(signedDoc, (url) => setPreview({ doc: signedDoc, url }))}
                  >
                    <Eye className="mr-1 h-4 w-4" /> Ver contrato assinado
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>Captador</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2">
              {field("CPF do captador", cpf, (v) => updateBroker("cpf", v), true)}
              {field("CRECI do captador", creci, (v) => updateBroker("creci", v))}
              {creciSoZeros(creci) && (
                <p
                  className="text-xs text-amber-700 dark:text-amber-400 sm:col-span-2"
                  data-testid="aviso-creci-zeros"
                >
                  {CRECI_SO_ZEROS_AVISO}. Assim, o contrato sai como captador sem CRECI.
                </p>
              )}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Dados carregados de Meu acesso; preencha aqui se o perfil ainda não estiver
                completo. Com CRECI, o captador assina o contrato como Corretor. Sem CRECI, o
                contrato sai com um gestor ou team leader com CRECI e o captador assina como
                testemunha.
              </p>
            </CardContent>
          </Card>
          {capture.status === "em_assinatura" && !manual && !archived && (
            <p
              role="status"
              data-testid="aviso-contato-enviado"
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              O documento já foi enviado para assinatura: estes campos ficam travados. E-mail ou
              telefone de proprietário errado? Vá em “
              {captureSteps.find((c) => c.key === "revisao")?.label ?? "Revisão e envio"}” →
              Signatários → “Corrigir contato”. Se você não puder trocar na Clicksign, o gestor é
              avisado para corrigir lá.
            </p>
          )}
          {dadosCadastro}
          {testemunhas &&
          !manual &&
          ((testemunhas.modo === "sem_creci" && !creciReal(creci)) ||
            testemunhas.captadorProprietario ||
            testemunhas.aplica) ? (
            <TestemunhasDaCaptacao
              db={supabase as unknown as SupabaseClient}
              captureId={capture.id}
              testemunhas={testemunhas}
              donos={cpfsProprietarios(form as unknown as Record<string, unknown>)}
              status={capture.status}
              archived={archived}
              envelopeAtivo={clicksignModo.envelopeAtivo}
              semCreci={
                (testemunhas.modo === "sem_creci" && !creciReal(creci)) ||
                testemunhas.captadorProprietario === true
              }
              onChange={setTestemunhas}
            />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Testemunhas (opcionais)</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                {(["testemunha_1", "testemunha_2"] as const).map((scope, i) => (
                  <div key={scope} className="space-y-2 rounded border p-3">
                    <h3 className="font-medium">Testemunha {i + 1}</h3>
                    {(["nome", "rg", "cpf"] as const).map((key) =>
                      field(key.toUpperCase(), form[scope][key], (v) => edit(scope, key, v)),
                    )}
                    {field(
                      `E-mail da testemunha ${i + 1} (opcional)`,
                      form[scope].email ?? "",
                      (v) => edit(scope, "email", v),
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !dirty} onClick={save}>
                Salvar alterações
              </Button>
            </div>
          )}
          {corrigindoAtivo && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !dirty} onClick={salvarCorrecao}>
                Salvar correção
              </Button>
              <Button variant="outline" disabled={busy} onClick={cancelarCorrecao}>
                Cancelar
              </Button>
            </div>
          )}
        </>
      )}
      {step === "dossie" && form && (
        <>
          {checklist}
          {manual ? (
            <CaptureDossieStep
              actions={dossieActions}
              selected={dossieIds}
              editable={editable}
              loading={dossieLoading}
              onChange={setDossie}
              semanas={planoSemanas}
              totalSemanas={semanasInfo.total}
              semanasPadrao={semanasInfo.padrao}
              title="Plano de Marketing"
              intro="Obrigatório: confira as ações de marketing combinadas com o proprietário (ao menos 1). As essenciais já vêm marcadas; ajuste o que for preciso. A semana de cada ação é opcional."
              manual
            />
          ) : (
            <CaptureDossieStep
              actions={dossieActions}
              selected={dossieIds}
              editable={editable}
              loading={dossieLoading}
              onChange={setDossie}
              semanas={planoSemanas}
              totalSemanas={semanasInfo.total}
              semanasPadrao={semanasInfo.padrao}
            />
          )}
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !dirty} onClick={save}>
                Salvar alterações
              </Button>
            </div>
          )}
        </>
      )}
      {step === "assinado" && resumoAssinado}
      {step === "revisao" && signedStep && (
        <p
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          Contrato assinado recebido.{" "}
          <button
            type="button"
            className="font-medium text-primary underline"
            onClick={() => setStep("assinado")}
          >
            Ver no passo 5 “Documento assinado”
          </button>
        </p>
      )}
      {(step === "revisao" || step === "assinado") && (
        <>
          {step === "revisao" &&
            manual &&
            manualCheck &&
            !faltamDocs &&
            (capture.status !== "aprovada" || manager) && (
              <Card className="border-violet-300">
                <CardHeader>
                  <CardTitle>Pendências do cadastro manual</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  {manualCheck.required.length > 0 && (
                    <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
                      {editable ? "Obrigatório" : "Pendente"}: {manualCheck.required.join(" · ")}
                    </p>
                  )}
                  {manualCheck.optional.length ? (
                    <ul className="list-inside list-disc text-amber-900">
                      {manualCheck.optional.map((p) => (
                        <li key={p}>Opcional: {p}</li>
                      ))}
                    </ul>
                  ) : !manualCheck.required.length ? (
                    <p className="text-emerald-700">Nenhuma pendência.</p>
                  ) : null}
                </CardContent>
              </Card>
            )}
          {step === "revisao" && !manual && manager && capture.status === "enviada" && (
            <Card>
              <CardHeader>
                <CardTitle>Gerar PDF para assinatura</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>{textoGerarPdfAssinatura(propriaTexto)}</p>
                {dossieCatalog(dossieActions).length > 0 && (
                  <p>
                    {selectedDossie(dossieActions, dossieIds).length
                      ? `O Plano de Marketing com ${selectedDossie(dossieActions, dossieIds).length} ações sai anexado ao final do contrato.`
                      : "O Plano de Marketing é obrigatório: marque ao menos 1 ação antes de gerar o contrato."}{" "}
                    <button
                      type="button"
                      className="font-medium text-primary underline"
                      onClick={() => setStep("dossie")}
                    >
                      Revisar Plano de Marketing
                    </button>
                  </p>
                )}
                {pdfAutoGerando && (
                  <p className="text-primary" data-testid="pdf-auto-gerando">
                    Gerando o PDF para assinatura automaticamente…
                  </p>
                )}
                {docs.some((d) => d.kind === "gerado") && (
                  <p className="text-emerald-700">
                    PDF para assinatura já gerado. Gerar de novo substitui o anterior.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy} onClick={generate}>
                    Gerar PDF para assinatura
                  </Button>
                  <Button variant="outline" onClick={() => setStep("documentos")}>
                    Ver documentos e conferir PDF
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
          {step === "revisao" && editable && (
            <Card>
              <CardHeader>
                <CardTitle>{tituloCartaoEnvio({ proprioGestor, manual })}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {faltamDocs > 0 ? (
                  <p className="text-sm text-amber-800">
                    Anexe os documentos indicados acima para enviar.
                  </p>
                ) : missing.length ? (
                  <p className="text-sm text-amber-800">Pendências: {missing.join(" · ")}</p>
                ) : proprioGestor ? (
                  <div className="space-y-2 text-sm" data-testid="escolha-propria-revisao">
                    <p>
                      Campos e documentos completos. A captação é sua: não passa por outro gestor.
                      Escolha como o contrato vai ser assinado:
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded-md border border-primary bg-primary/5 p-3">
                        <p className="font-medium">{OPCAO_ASSINAR_SISTEMA.titulo}</p>
                        <p className="text-xs text-muted-foreground">
                          {OPCAO_ASSINAR_SISTEMA.texto}
                        </p>
                      </div>
                      <div className="rounded-md border p-3">
                        <p className="font-medium">{OPCAO_JA_ASSINADO.titulo}</p>
                        <p className="text-xs text-muted-foreground">{OPCAO_JA_ASSINADO.texto}</p>
                      </div>
                    </div>
                  </div>
                ) : manual ? (
                  // P1 (Fatia 2): leitura contestada não promete aprovação; a frase da §4 fica no cartão de envio.
                  autoValendo(telaAuto) && leituraContestada(telaAuto.avaliacao) ? null : (
                    <p className="text-sm" data-testid="texto-envio-manual">
                      {valendo ? TEXTO_MANUAL_ENVIO_VALENDO : TEXTO_MANUAL_ENVIO}
                    </p>
                  )
                ) : (
                  <p className="text-sm">
                    Campos e documentos completos. O gestor confere e gera o contrato. Se for
                    assinado pela Clicksign, a captação é aprovada sozinha quando todos assinarem.
                  </p>
                )}
                {dirty && !missing.length && (
                  <p className="text-sm text-amber-800" data-testid="enviar-salva-antes">
                    Há alterações não salvas. Elas serão salvas antes do envio.
                  </p>
                )}
                {!manual && (
                  <div
                    className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm"
                    data-testid="previa-contrato"
                  >
                    <p>
                      Antes de enviar, confira como vai ficar o documento que o proprietário assina:
                      o contrato de exclusividade com os dados preenchidos e o Plano de Marketing no
                      final. É só uma prévia: nada é salvo nem enviado.{" "}
                      {textoPdfOficial(propriaTexto)}
                    </p>
                    <Button
                      variant="outline"
                      className="h-auto w-full whitespace-normal py-2 text-left sm:w-auto"
                      disabled={busy}
                      onClick={() => void verPrevia()}
                      data-testid="ver-previa-contrato"
                    >
                      <Eye className="mr-2 h-4 w-4" />
                      Ver prévia do contrato + Plano de Marketing
                    </Button>
                  </div>
                )}
                {/* Fatia 2 (§6): o envio automático é só do captador (mesma guarda captor_id = auth.uid() da RPC),
                    também na saída de erro: gestor/Adm/MAX abrem a captação, mas não recebem botão de envio. */}
                {(valendo || telaAutoErroValendo) &&
                capture.captor_id !== user?.id ? null : valendo ? (
                  <EnvioAutoManual
                    tela={telaAuto}
                    busy={busy || loading}
                    rotuloEnviar={textoBotaoEnvio({ proprioGestor, manual, dirty })}
                    pendencias={missing.length}
                    faltamDocumentos={faltamDocs > 0}
                    hoje={hojeSaoPaulo()}
                    onEnviar={enviarValendo}
                    onInformarData={informarData}
                    onEnviarGestor={enviarGestor}
                  />
                ) : telaAutoErro ? (
                  <div className="space-y-2" data-testid="auto-erro">
                    <p role="alert" className="text-sm text-amber-900">
                      {telaAutoErroValendo ? TEXTO_ERRO_TELA_AUTO_VALENDO : TEXTO_ERRO_TELA_AUTO}
                    </p>
                    <Button
                      className="h-12 w-full text-base"
                      disabled={busy}
                      onClick={tentarTelaDeNovo}
                    >
                      {BOTAO_TENTAR_DE_NOVO}
                    </Button>
                    {telaAutoErroValendo && <PreviaGestor aguarda />}
                    {telaAutoErroValendo && (
                      // `valendo` confirmado: saída segura. Pedido explícito: o banco deixa em 'enviada', nunca aprova.
                      <Button
                        className="h-12 w-full text-base"
                        variant="outline"
                        disabled={busy || faltamDocs > 0}
                        data-testid="auto-erro-enviar-gestor"
                        onClick={encaminharGestor}
                      >
                        {BOTAO_ENVIAR_GESTOR}
                      </Button>
                    )}
                  </div>
                ) : (
                  <Button
                    className={manual ? "min-h-11" : undefined}
                    disabled={busy || missing.length > 0}
                    onClick={() => action("enviar")}
                  >
                    {textoBotaoEnvio({ proprioGestor, manual, dirty })}
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
          {step === approvalStep && podeInformarData && (
            <Card data-testid="captador-data-assinatura">
              <CardHeader>
                <CardTitle className="text-base">Data de assinatura do contrato</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="captor-signed-on">
                      Informe a data em que o contrato foi assinado
                    </Label>
                    <Input
                      id="captor-signed-on"
                      type="date"
                      className="w-44"
                      min={DATA_ASSINATURA_MIN}
                      max={hojeSaoPaulo()}
                      value={signedOn}
                      onChange={(e) => setSignedOn(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    disabled={busy || !signedOn || signedOn === capture.signed_on}
                    onClick={saveSignedOn}
                  >
                    Salvar data
                  </Button>
                </div>
                {dicaDataPdf}
                <p className="text-xs text-muted-foreground">
                  O prazo da exclusividade e o Plano de Marketing contam a partir desta data. Depois
                  da aprovação, só o gestor corrige.
                </p>
              </CardContent>
            </Card>
          )}
          {/* Envio/acompanhamento pela Clicksign é do passo 4; assinado, o resumo fica no passo 5. */}
          {step === "revisao" &&
            !signedStep &&
            !manual &&
            !archived &&
            ["enviada", "em_assinatura"].includes(capture.status) && (
              <ClicksignEnvio
                captureId={capture.id}
                status={capture.status}
                form={form as unknown as Record<string, unknown> | null}
                hasGerado={docs.some((d) => d.kind === "gerado")}
                dirty={dirty}
                onSent={reload}
                podeManual={manager}
                temAssinado={!!currentSigned}
                onManual={() => action("assinatura")}
                onModo={setClicksignModo}
                testemunhas={testemunhas}
                onTestemunhas={setTestemunhas}
                podeCorrigirContato={capture.captor_id === user?.id || manager}
                ehCaptador={!!user?.id && capture.captor_id === user.id}
                onRegerarPdf={
                  // Mesma permissão do cartão "Gerar PDF para assinatura" (gestor/TL/ADM, enviada).
                  manager && capture.status === "enviada" ? regerarPdfNaJanela : undefined
                }
                // Sem o botão: o aviso diz o próximo passo. Mesma condição do cartão "Conferência
                // do gestor" (com "Devolver").
                podeDevolver={mostraConferenciaGestor({
                  mostraCartao: mostraCartaoGestor({ manager, status: capture.status, manual }),
                  proprioGestor: propriaTexto,
                })}
              />
            )}
          {/* B1 (t_2f8dfddf): assinatura no papel -> o captador ou o gestor anexa o assinado com a data e aprova. */}
          {step === "revisao" &&
            mostraCartaoPapel({
              manual,
              status: capture.status,
              archived,
              envelopeAtivo: clicksignModo.envelopeAtivo,
              captador: capture.captor_id === user?.id,
              gestor: manager,
              temAssinado: !!currentSigned,
            }) && (
              <CartaoAnexarPapel
                hoje={hojeSaoPaulo()}
                // ClicksignEnvio só mostra "Trocar para Clicksign" com contrato gerado.
                saidas={{
                  podeTrocarClicksign:
                    clicksignModo.disponivel && docs.some((d) => d.kind === "gerado"),
                  gestor: manager,
                  // Mesma condição que mostra o cartão "Conferência do gestor" (com "Devolver") logo abaixo.
                  podeDevolver: mostraConferenciaGestor({
                    mostraCartao: mostraCartaoGestor({ manager, status: capture.status, manual }),
                    proprioGestor: propriaTexto,
                  }),
                }}
                onEnviar={async (arquivo, data) => {
                  // O aviso ao líder, co-líderes e admin nasce no banco, na mesma transação (fila do WhatsApp).
                  await anexarAssinadoPapel(id, arquivo, data);
                  toast.success("Contrato assinado anexado. Captação aprovada.");
                  await reload();
                }}
              />
            )}
          {/* PR3b: não há mais aprovação pelo gestor; assinou -> aprovada automaticamente. */}
          {step === approvalStep &&
            !manual &&
            mostraConferenciaGestor({
              mostraCartao: mostraCartaoGestor({ manager, status: capture.status, manual }),
              proprioGestor: propriaTexto,
            }) && (
              <CartaoConferenciaGestor
                status={capture.status}
                busy={busy}
                temAssinado={!!currentSigned}
                dossieMissing={dossieMissing}
                instrucoes={
                  signedStep
                    ? "Contrato assinado recebido. A captação é aprovada automaticamente."
                    : clicksignManualInstructions
                }
                avisoClicksign={AVISO_CLICKSIGN}
                registrarEnvioExterno={
                  !signedStep && capture.status === "enviada" && !clicksignModo.disponivel ? (
                    <Button
                      variant="outline"
                      disabled={busy || !docs.some((d) => d.kind === "gerado")}
                      onClick={() => action("assinatura")}
                    >
                      Registrar envio para assinatura externa
                    </Button>
                  ) : null
                }
                reason={reason}
                onReason={setReason}
                onDevolver={() => action("devolver")}
                onVerPlano={() => setStep("dossie")}
                devolverBloqueado={clicksignModo.devolver}
              />
            )}
          {step === approvalStep && manual && manager && capture.status === "enviada" && (
            <CartaoConferenciaGestor
              status={capture.status}
              busy={busy}
              temAssinado
              dossieMissing={dossieMissing}
              instrucoes="Cadastro manual enviado sem data de assinatura válida. Devolva ao corretor para informar a data: com ela, a captação é aprovada no envio."
              avisoClicksign={AVISO_CLICKSIGN}
              registrarEnvioExterno={null}
              reason={reason}
              onReason={setReason}
              onDevolver={() => action("devolver")}
              onVerPlano={() => setStep("dossie")}
            />
          )}
          {step === approvalStep && desfazer}
          {historico}
        </>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <Button
          variant="outline"
          disabled={step === captureSteps[0].key}
          onClick={() =>
            setStep(
              captureSteps[Math.max(0, captureSteps.findIndex((s) => s.key === step) - 1)].key,
            )
          }
        >
          Voltar
        </Button>
        {editable ? (
          <div className="flex flex-col items-center gap-1" data-testid="captacao-autosave">
            {autosave.error ? (
              <span role="alert" className="text-xs text-destructive">
                Não salvou: {autosave.error}
              </span>
            ) : autosave.bloqueio ? (
              <span role="alert" className="text-xs text-amber-800">
                {autosave.bloqueio}
              </span>
            ) : autosave.saving || dirty ? (
              <AutosaveStatus saving={autosave.saving} dirty={dirty} />
            ) : autosave.saved ? (
              <span className="text-xs text-emerald-700">Salvo</span>
            ) : null}
          </div>
        ) : (
          dirty && <span className="text-xs text-amber-800">Alterações não salvas</span>
        )}
        <Button
          disabled={step === lastStep}
          onClick={() =>
            setStep(
              captureSteps[
                Math.min(captureSteps.length - 1, captureSteps.findIndex((s) => s.key === step) + 1)
              ].key,
            )
          }
        >
          Próximo <ArrowRight className="ml-1 h-4 w-4" />
        </Button>
      </div>
    </>
  );
  const detalhe = (
    <div
      hidden={loading}
      className={
        gestao
          ? "space-y-4 pb-10 [overflow-wrap:anywhere] [&_button:enabled]:min-h-11 [&_button:enabled]:min-w-11 [&_button:not([role=checkbox])]:min-h-11 [&_button:not([role=checkbox])]:h-auto [&_button]:whitespace-normal [&_input]:min-h-11 [&_input]:min-w-0"
          : "space-y-5 pb-10"
      }
    >
      {!loading && cabecalho}
      {gestao ? (
        <>
          {avisos}
          <VisaoGestaoAprovada
            capture={capture}
            docs={docs}
            documentos={
              <>
                {resumoAssinado}
                {[...docs]
                  .sort((a, b) => Number(b.kind === "assinado") - Number(a.kind === "assinado"))
                  .map((doc) => (
                    <div className="space-y-1" key={doc.id}>
                      <p className="text-sm font-medium">
                        {documentLabels[doc.kind]}
                        {doc.owner_index > 0 && ` · Proprietário ${doc.owner_index}`}
                        {doc.kind === "outros" && doc.descricao && ` · ${doc.descricao}`}
                      </p>
                      {docRow(doc)}
                    </div>
                  ))}
                {pdfCompleto}
                {!manual && acoesDocumentos}
              </>
            }
            dados={dadosCadastro}
            desempenho={desempenho}
            reuniao={reuniao}
            checklist={checklist}
            historico={historico}
            desfazer={desfazer}
          />
        </>
      ) : (
        etapas
      )}
      {podeFin && (
        <FinalizarCaptacaoDialog
          captureId={capture.id}
          open={finalizando}
          onOpenChange={setFinalizando}
          onDone={() => {
            void reload().catch(() => undefined);
          }}
        />
      )}
      {podeTransf && (
        <TransferirCaptacaoDialog
          open={transferindo}
          onOpenChange={setTransferindo}
          avulsa={transfAvulsa}
          onDone={() => {
            void reload().catch(() => undefined);
          }}
        />
      )}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="truncate">{preview?.doc.file_name}</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="max-h-[70vh] overflow-auto rounded-md border bg-muted/30">
              {isImageFile(preview.doc.file_name) ? (
                <img
                  src={preview.url}
                  alt={preview.doc.file_name}
                  className="mx-auto max-h-[70vh] max-w-full"
                />
              ) : (
                // Páginas como imagem (t_41c8f65a): PDF embutido em iframe fica em branco no celular.
                <PaginasPdf url={preview.url} nome={preview.doc.file_name} />
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => preview && printOne(preview.doc)}>
              <Printer className="mr-2 h-4 w-4" />
              Imprimir
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                preview &&
                downloadDocument(preview.doc, nomeBaixado(preview.doc)).catch((e) =>
                  toast.error(errorMessage(e, "Falha ao baixar")),
                )
              }
            >
              <Download className="mr-2 h-4 w-4" />
              Baixar
            </Button>
            <Button onClick={() => setPreview(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!previa} onOpenChange={(o) => !o && setPrevia(null)}>
        <DialogContent className="max-w-3xl" data-testid="previa-dialog">
          <DialogHeader>
            <DialogTitle>Prévia: contrato + Plano de Marketing</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Cópia só para conferência, marcada &ldquo;{PREVIA_MARCA}&rdquo;. Se algo estiver errado,
            feche e corrija nos passos da captação. {textoPdfOficial(propriaTexto)}
          </p>
          {previa && (
            <div className="max-h-[65vh] overflow-auto rounded-md border bg-muted/30">
              <PaginasPdf bytes={previa} nome="Prévia do contrato" />
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() =>
                previa &&
                baixarDocumentosComoPdf([], `previa-${signaturePdfName(id)}`, previa).catch((e) =>
                  toast.error(errorMessage(e, "Falha ao baixar")),
                )
              }
            >
              <Download className="mr-2 h-4 w-4" />
              Baixar prévia
            </Button>
            <Button onClick={() => setPrevia(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
  return (
    <>
      {loading && <ListSkeleton rows={5} label="Carregando captação" />}
      {detalhe}
    </>
  );
}

/** Situação da captação pela venda ligada a ela ("Virou venda"). Rascunho não muda a captação. */
function VendaDaCaptacaoAviso({ venda }: { venda: VendaDaCaptacao }) {
  const dias = diasEntre(venda.negociacao_desde, hojeSaoPaulo());
  const link = venda.pode_abrir ? (
    <Link to="/vendas/$id" params={{ id: venda.id }} className="font-semibold underline">
      venda #{venda.codigo}
    </Link>
  ) : (
    <strong>venda #{venda.codigo}</strong>
  );
  if (venda.situacao === "vendida")
    return (
      <p
        data-testid="selo-vendida"
        className="mt-2 rounded-md border border-violet-300 bg-violet-50 px-3 py-2 text-sm text-violet-900"
      >
        <span className="mr-2 rounded-full bg-violet-600 px-2 py-0.5 text-xs font-semibold text-white">
          Vendida
        </span>
        Finalizada pela {link}. A captação saiu do mapa e não cobra mais ações do plano, anúncio nem
        vencimento. O dossiê fica para consulta. Se a venda for cancelada ou distratada, ela volta a
        ficar ativa sozinha.
      </p>
    );
  if (venda.situacao === "em_negociacao")
    return (
      <p className="mt-2 rounded-md border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900">
        <strong>Em negociação</strong> pela {link}
        {venda.negociacao_desde && (
          <>
            {" "}
            (enviada ao gestor em {formatDateBR(venda.negociacao_desde)}, {haQuantosDias(dias)})
          </>
        )}
        . Continua no mapa com pino laranja até a venda ter contrato assinado.
      </p>
    );
  return (
    <p className="mt-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
      Esta captação já virou a {link} (rascunho
      {venda.aberta_por ? ` aberto por ${venda.aberta_por}` : ""}). Ela continua{" "}
      <strong>Ativa</strong> até a venda ser enviada ao gestor. Se a venda for arquivada ou
      cancelada, o botão "Virou venda" volta a funcionar.
    </p>
  );
}

// O checklist é independente do formulário, das pendências e das ações obrigatórias do Plano.
const checklistDb = supabase as unknown as SupabaseClient;

type ItemChecklist = {
  action_id: string;
  label: string;
  sort_order: number;
  done_at: string | null;
  travado: boolean;
};

async function lerChecklist(captureId: string) {
  // A RPC já consolida as ações da captação e as de códigos antigos, inclusive inativas.
  const { data, error } = await checklistDb.rpc("captacao_checklist", { _capture: captureId });
  if (error) throw error;
  const rows = data as ItemChecklist[];
  const doneAt: Record<string, string> = {};
  const actions = rows.map((row): FeedbackAction => {
    if (row.done_at) doneAt[row.action_id] = row.done_at;
    return {
      id: row.action_id,
      list: "checklist",
      category: "Antes da exclusividade",
      label: row.label,
      sort: row.sort_order,
      weight: null,
    };
  });
  return {
    summary: summarizeActions(actions, doneAt, "checklist"),
    locked: rows.some((row) => row.travado),
  };
}

export function ChecklistCorretor({ capture }: { capture: Capture }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof lerChecklist>> | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const readOnly =
    locked || !!data?.locked || !!capture.archived_at || capture.status === "aprovada";
  useEffect(() => {
    if (!capture.id) return;
    let alive = true;
    // Não iniciar a consulta de uma montagem já descartada (inclusive no StrictMode).
    queueMicrotask(async () => {
      if (!alive) return;
      try {
        const current = await lerChecklist(capture.id);
        if (alive) setData(current);
      } catch {
        if (alive) setFailed(true);
      } finally {
        if (alive) setSaving(null);
      }
    });
    return () => {
      alive = false;
    };
  }, [capture.id, retry]);

  const toggle = async (id: string, on: boolean) => {
    if (!capture.id || !data || saving || readOnly) return;
    setSaving(id);
    try {
      const { error } = await checklistDb.rpc("captacao_checklist_marcar", {
        _capture: capture.id,
        _action: id,
        _feito: on,
      });
      if (error?.code === "42501") {
        if (error.message === "Checklist travado: captação ativa") {
          setLocked(true);
          toast.error("Esta captação já está ativa. O checklist não pode mais mudar.");
        } else {
          setData(null);
          toast.error("Você não tem permissão para alterar o checklist.");
        }
      } else if (error) {
        throw error;
      }
    } catch {
      toast.error("Não foi possível salvar o checklist. Tente novamente.");
    }
    // Confirma o estado mesmo se a resposta se perdeu. Não sobrescreve o formulário.
    setRetry((n) => n + 1);
  };

  if (failed)
    return (
      <div role="alert" className="rounded-lg border p-4 text-sm">
        Não foi possível carregar o checklist do corretor.{" "}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() => {
            setFailed(false);
            setData(null);
            setRetry((n) => n + 1);
          }}
        >
          Tentar de novo
        </Button>
      </div>
    );
  if (capture.id && !data)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Carregando checklist…
      </p>
    );
  return (
    <ActionsCard
      title="Checklist do corretor"
      list="checklist"
      summary={data?.summary ?? summarizeActions([], {}, "checklist")}
      saving={saving}
      onToggle={toggle}
      readOnly={readOnly}
      emptyHint={!capture.id ? "Salve o rascunho para marcar o checklist" : undefined}
    />
  );
}
