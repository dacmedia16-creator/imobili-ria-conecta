import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useTrocaDoLinkDireto } from "@/lib/use-troca-do-link-direto";
import { storageOrganizationPath } from "@/lib/storage-org";
import {
  erroValorNegociado,
  erroValorNegociadoNoPatch,
  mensagemErroTetoBanco,
} from "@/lib/valor-negociado-trava";
import { useAgencyLetterhead } from "@/lib/agency-letterhead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DescricaoMatricula } from "@/components/vendas/DescricaoMatricula";
import { bankMode, sharedBank } from "@/lib/sale-bank-mode";
import { commissionOverview } from "@/lib/sale-commission-overview";
import { manualRepetePapelAutomatico } from "@/lib/occurrence-commissions";
import { qualificacaoCompleta, listaDocumentos } from "@/lib/sale-qualification";
import { Wizard, type WizardStep } from "@/components/Wizard";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { StatusBadge } from "@/components/StatusBadge";
import { useTiposEncerramento } from "@/hooks/use-tipos-encerramento";
import { SaleFlowStepper } from "@/components/SaleFlowStepper";
import { FinanciadaBadge } from "@/components/FinanciadaBadge";
import { AcoesDaVenda } from "@/components/vendas/AcoesDaVenda";
import { montarAcoesVenda, type AcaoVenda } from "@/lib/venda-acoes";
import { AgingBadge } from "@/components/AgingBadge";
import {
  STATUS_LABEL,
  DOC_TYPES,
  COMISSAO_PAPEIS,
  PARCERIA_TIPOS,
  MIDIA_OPTIONS,
  MIDIA_OCORRENCIA_OBRIGATORIA_MSG,
  MIDIA_OUTRO,
  MIDIA_OUTRO_DETALHE_MAX,
  midiaComDetalhe,
  midiaOutroDetalheValido,
  midiaPreenchida,
  validarProntaParaRevisao,
  enderecoFaltando,
  validarComposicaoPagamento,
  validarDocsAprovadosParaJuridico,
  proximoResponsavel,
  docSatisfazObrigatorio,
  temDocDoTipo,
  partesComExigenciaPessoal,
  chegouAoJuridico,
  parteLabel,
  parteBase,
  parteSortKey,
  CHECKS_NAO_DOCUMENTAIS,
  emailValido,
  totalChecksEmail,
  type SaleStatus,
  type DocParte,
  type Pendencia,
} from "@/lib/status";
import {
  campoDoErroBanco,
  destinoDaPendencia,
  irParaCampo,
  mensagemPendencias,
  ordenarPorPosicao,
  primeiraPendencia,
} from "@/lib/pendencia-navegacao";
import { toast } from "sonner";
import {
  ArrowLeft,
  Upload,
  FileCheck,
  FileX,
  CheckCircle2,
  XCircle,
  Send,
  Gavel,
  DollarSign,
  AlertTriangle,
  RotateCcw,
  Plus,
  Trash2,
  History,
  MessageSquare,
  Eye,
  Printer,
  Download,
  ZoomIn,
  ZoomOut,
  FileText,
  ChevronRight,
  ChevronLeft,
  Copy,
  type LucideIcon,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { canCancelSale, canDeleteSale, cancelSale } from "@/lib/permissions";
import { excluirVenda } from "@/lib/excluir-venda.functions";
import { podeBaixarDocumentosVenda } from "@/lib/document-access";
import { VendaOrigemCaptacao } from "@/components/VendaOrigemCaptacao";
import { buscarResponsaveisDaVenda } from "@/lib/sale-participantes";
import {
  getSaleRoleFlags,
  responsaveisDaVenda,
  isSaleLocked,
  corretorPodeEditar,
  criadorPodeEditar,
  gestorPodeEditar,
  juridicoPodeEditar,
  podeArquivarVenda,
  podeDesarquivarVenda,
  podeEditarVenda,
  comissaoValorExcedido,
  podeVerOcorrencia,
  podeVerResumoCompleto,
  podeEditarOcorrencia,
  podeFinalizarOcorrencia,
} from "@/lib/sale-permissions";
import { fetchLedMemberIds } from "@/lib/team";
import { saleManagementCapabilities } from "@/lib/sale-management-capabilities";
import { CODIGO_INTERNO_ERRO, codigoInternoValido } from "@/lib/codigo-interno";
import { podeVerValorImobiliaria } from "@/lib/comissao-valor-imobiliaria";
import {
  podeSincronizarResumo,
  temEdicaoFinanceiraResumo,
  resumoTemPendencia,
} from "@/lib/resumo-sync-guard";
import {
  recalcImobiliaria as recalcImobiliariaCalc,
  calcularPatchValorNegociado,
  calcularPatchOccValorNegociado,
  podeEditarComissaoNaOcorrencia,
  userIdParaExtra,
  verificarComissoesDesatualizadas,
  comissaoExtraApareceNoTopo,
  extraSemPessoaCadastrada,
} from "@/lib/sale-financial-calc";
import { useRouter } from "@tanstack/react-router";
import { Sparkles, Loader2 } from "lucide-react";
import { KpiGridSkeleton, ListSkeleton } from "@/components/visual/base";
import {
  type Saver,
  useAutosave,
  AutosaveStatus,
  SaleSection,
  FieldGrid,
  Field,
  CurrencyInput,
  money,
  dateBR,
  DocStatusBadge,
} from "@/components/vendas/shared";
import { PartiesStep } from "@/components/vendas/PartiesStep";
import { ClicksignVenda } from "@/components/vendas/ClicksignVenda";
import { LinkAcompanhamentoVenda } from "@/components/vendas/LinkAcompanhamentoVenda";
import {
  AssinaturaManualCard,
  EscolhaAssinaturaVenda,
} from "@/components/vendas/AssinaturaManualVenda";
import {
  clicksignSaleConfig,
  SALE_CLICKSIGN_DISABLED,
  type ClicksignSaleConfig,
} from "@/lib/sale-clicksign";
import {
  modoAssinatura,
  mostrarEnvioManualSimples,
  mostrarEscolhaAssinatura,
  mostrarEscolhaAtalhoGestor,
  podeDevolverDaAssinatura,
  podeMarcarAssinado,
  podeOperarAssinatura,
  podeTrocarParaClicksign,
  rotuloStatusAssinatura,
} from "@/lib/assinatura-manual";
import { EnderecoPartesFields } from "@/components/vendas/EnderecoPartesFields";
import { FichaImovelFields } from "@/components/vendas/FichaImovelFields";
import { SeletorArquivo } from "@/components/vendas/SeletorArquivo";
import {
  sugerirAreas,
  type ExtracaoImovel,
  type FichaVenda,
  type SugestaoAreas,
} from "@/lib/ficha-imovel";
import { PaymentStep } from "@/components/vendas/PaymentStep";
import { DadosPagamentoEquipe } from "@/components/vendas/DadosPagamento";
import { papeisDaEquipe } from "@/lib/dados-pagamento";
import { DocumentsPanel, type DisplayDocument } from "@/components/vendas/DocumentsPanel";
import { LancamentoDetail } from "@/components/vendas/LancamentoDetail";
import { OccurrenceReportBody } from "@/components/vendas/OccurrenceReportBody";
import { ComissaoDivergenciaAviso } from "@/components/vendas/ComissaoDivergenciaAviso";
import {
  TEXTO_ORIGEM_DATA_ASSINATURA,
  TEXTO_SEM_HISTORICO_ASSINATURA,
  camposSalvaveisOcorrencia,
  dataAssinaturaExibida,
  dataAssinaturaOcorrenciaTravada,
  dataAssinaturaParaAlinhar,
} from "@/lib/ocorrencia-data-assinatura";
import { notifySaleComment, notifySaleStatusChange } from "@/lib/sale-notifications.functions";
import {
  mesclarPessoasAtivas,
  precisaEscolherBeneficiario,
  resolverSelecaoBeneficiario,
  SEM_CADASTRO_VALUE,
  valorSelectBeneficiario,
} from "@/lib/lancamento-pessoas";
import type {
  ActivityLogRow,
  BankAccountRow,
  CommentRow,
  CommentRecipientRow,
  CommissionExtraRow,
  DocumentRow,
  Json,
  OccurrenceCommissionRow,
  OccurrencePartnerRow,
  OccurrenceRow,
  PartyRow,
  PaymentRow,
  SaleHistoryRow,
  SaleRow,
  SaleUpdate,
} from "@/lib/database.types";
import { errorMessage, mensagemErro } from "@/lib/errors";
import {
  mensagemFalhasSalvar,
  salvarBlocosIndependentes,
  type PassoSalvar,
} from "@/lib/salvar-ocorrencia-blocos";
import {
  ALVO_PREVISAO_OCORRENCIA,
  mensagemErroFinalizar,
  previsaoEditavelNoResumo,
} from "@/lib/previsao-ocorrencia";
import { PrevisaoNaOcorrenciaAviso } from "@/components/vendas/PrevisaoNaOcorrenciaAviso";
import { participantesInativos, textoAvisoInativos } from "@/lib/participantes-inativos";
import { criarFilaUnicaPorChave } from "@/lib/fila-unica-por-chave";
import { idsValidos } from "@/lib/equipe-lider";
import {
  DETAIL_NOT_FOUND_MESSAGE,
  isDetailRouteId,
  resolveDetailRouteState,
} from "@/lib/detail-route-state";
import { DetailNotFound } from "@/components/DetailNotFound";
import {
  avisoDescricaoCurta,
  avisoMatriculaDivergente,
  avisosPartes,
  extracoesAtivas,
  type ExtracaoDocumento,
} from "@/lib/conferencia-documentos-venda";

type ActivityPayload = {
  tipo?: string;
  motivo?: string;
  de?: string;
  pendencia?: string;
  libera_assinatura?: boolean;
  enviados?: number;
  falhas?: number;
};
type StandardDistribution = {
  calculo_valido: boolean;
  inconsistencias: string[];
  comissao_bruta?: number | null;
  parte_remax?: number | null;
  parceria_externa?: number | null;
  total_distribuido?: number | null;
  diferenca_restante?: number | null;
  liquido_captador?: number | null;
  liquido_vendedor?: number | null;
  /** 'imobiliaria' = indicador sai do valor geral (venda nova); 'corretor' = sai do líquido do lado (venda antiga). */
  regra_indicador?: "corretor" | "imobiliaria" | null;
  saldo_inicial_imobiliaria?: number | null;
  saldo_liquido_imobiliaria?: number | null;
};
type EditableExtra = Partial<CommissionExtraRow> &
  Pick<CommissionExtraRow, "id"> & {
    _new?: boolean;
  };
type EditableCommission = Partial<OccurrenceCommissionRow> &
  Pick<OccurrenceCommissionRow, "id" | "managed_by_sale" | "papel"> & {
    _new?: boolean;
  };
type EditablePartner = Partial<OccurrencePartnerRow> &
  Pick<OccurrencePartnerRow, "id"> & {
    _new?: boolean;
  };
type SalePatch = Record<string, unknown>;
type OccurrencePatch = Record<string, unknown>;

const asDistribution = (value: Json | null): StandardDistribution | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as unknown as StandardDistribution)
    : null;

const asActivityPayload = (value: Json): ActivityPayload =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as ActivityPayload) : {};

export const Route = createFileRoute("/_authenticated/vendas/$id")({
  head: () => ({ meta: [{ title: "Detalhe da venda" }] }),
  component: SaleDetail,
});

/** Tipo de documento pro payload de activity_logs — cobre os poucos que não estão em DOC_TYPES
 * (contrato/contrato assinado são etapas próprias, não um dos tipos do checklist do corretor). */
const TIPO_DOC_EXTRA_LABEL: Record<string, string> = {
  contrato: "Contrato",
  contrato_assinado: "Contrato assinado",
  certidao_juridico: "Certidão (jurídico)",
};
const tipoDocLabel = (tipo?: string | null) =>
  tipo
    ? (DOC_TYPES.find((t) => t.key === tipo)?.label ?? TIPO_DOC_EXTRA_LABEL[tipo] ?? tipo)
    : null;

async function copiarTexto(text: string, rotulo: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${rotulo} copiado(a)`);
  } catch {
    toast.error("Não foi possível copiar; verifique a permissão da área de transferência.");
  }
}

/** Traduz activity_logs.acao + payload num texto de uma linha pro painel de Atividade. Ícone/tom
 * junto porque cada ação tem uma "cor" diferente (upload é neutro, recusa é alerta, etc.). */
function describeAtividade(
  acao: string,
  payload: ActivityPayload | null,
): { icon: LucideIcon; label: string; detail?: string; tone?: "warn" | "ok" } {
  const p = payload ?? {};
  switch (acao) {
    case "sale_viewed":
      return { icon: Eye, label: "Visualizou a venda" };
    case "document_uploaded":
      return { icon: Upload, label: "Enviou documento", detail: tipoDocLabel(p.tipo) ?? undefined };
    case "document_approved":
      return {
        icon: CheckCircle2,
        label: "Aprovou documento",
        detail: tipoDocLabel(p.tipo) ?? undefined,
        tone: "ok",
      };
    case "document_rejected":
      return {
        icon: XCircle,
        label: "Recusou documento",
        detail: [tipoDocLabel(p.tipo), p.motivo].filter(Boolean).join(" — ") || undefined,
        tone: "warn",
      };
    case "document_archived":
      return {
        icon: Trash2,
        label: "Excluiu documento",
        detail: tipoDocLabel(p.tipo) ?? undefined,
      };
    case "document_reused_from_other_party":
      return {
        icon: Copy,
        label: "Reaproveitou documento",
        detail: p.de ? `de ${parteLabel(p.de)}` : undefined,
      };
    case "status_change":
      return { icon: History, label: "Mudou o status da venda" };
    case "occurrence_created":
      return { icon: FileCheck, label: "Criou a ocorrência" };
    case "occurrence_concluded":
      return { icon: CheckCircle2, label: "Concluiu a ocorrência", tone: "ok" };
    case "occurrence_reopened":
      return {
        icon: RotateCcw,
        label: "Reabriu a ocorrência",
        detail: p.motivo || undefined,
        tone: "warn",
      };
    case "contrato_pendencia_atualizada":
      return {
        icon: AlertTriangle,
        label: "Atualizou pendência do contrato",
        detail: p.pendencia || (p.libera_assinatura === false ? "Bloqueia assinatura" : undefined),
      };
    case "whatsapp_notification_result":
      return {
        icon: MessageSquare,
        label: "Notificação por WhatsApp",
        detail: `${p.enviados ?? 0} enviada(s)${p.falhas ? `, ${p.falhas} falhou(aram)` : ""}`,
        tone: p.falhas ? "warn" : "ok",
      };
    default:
      return { icon: History, label: acao };
  }
}

function SaleDetail() {
  const { id } = Route.useParams();
  const { user, hasAny, hasRole, roles } = useAuth();
  const [sale, setSale] = useState<SaleRow | null>(null);
  // E3 (6238): link direto de venda de outra imobiliária da pessoa troca a sessão uma vez e recarrega na venda.
  useTrocaDoLinkDireto(sale);
  // PR4a: "Distrato" no chip quando a venda cancelada já tinha sido assinada (fail-closed: "Cancelada").
  const tiposEncerramento = useTiposEncerramento(sale ? [sale] : null);
  const [parties, setParties] = useState<Record<string, PartyRow>>({});
  const [payment, setPayment] = useState<PaymentRow | null>(null);
  // Uma conta bancária por vendedor/proprietário (parte "vendedor_N"), não mais uma por venda.
  const [banks, setBanks] = useState<Record<string, BankAccountRow>>({});
  const [docs, setDocs] = useState<DisplayDocument[]>([]);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentRecipients, setCommentRecipients] = useState<CommentRecipientRow[]>([]);
  const [history, setHistory] = useState<SaleHistoryRow[]>([]);
  const [activity, setActivity] = useState<ActivityLogRow[]>([]);
  const [activityAuthorNames, setActivityAuthorNames] = useState<Record<string, string>>({});
  const [aceitaFin, setAceitaFin] = useState(false);
  // Ocorrência sem Mídia (trava o envio ao financeiro) — alimenta a faixa amarela.
  // null = a venda ainda não tem ocorrência (vale a Mídia da venda).
  const [occSemMidia, setOccSemMidia] = useState<boolean | null>(null);
  // A venda já tem Ocorrência: a previsão de recebimento passa a ser editada só lá (t_8f18d797).
  const [temOcorrencia, setTemOcorrencia] = useState(false);
  const [occurrenceCommissions, setOccurrenceCommissions] = useState<
    Parameters<typeof commissionOverview>[3]
  >([]);
  // Pedido para a etapa Partes abrir a aba de uma parte (comprador/vendedor) faltante.
  const [partesFoco, setPartesFoco] = useState<{ papel: string; n: number } | null>(null);
  // "Adicionar comprador/vendedor / cônjuge" na etapa Partes leva ao envio de documentos da parte nova.
  const [novaParteDocs, setNovaParteDocs] = useState<{
    tipo: "comprador" | "vendedor";
    n: number;
  } | null>(null);
  // Distribuição financeira da venda (captador/vendedor líquidos, saldo da imobiliária, etc.) —
  // calculada uma única vez no banco por calcular_distribuicao_venda(), fonte de verdade usada
  // tanto no Resumo quanto na Ocorrência (ver migration 20260809030000). Reflete o que está
  // salvo, não o buffer não salvo do Resumo — atualiza de novo assim que o autosave roda.
  const [distribuicao, setDistribuicao] = useState<StandardDistribution | null>(null);
  const [loading, setLoading] = useState(true);
  const [saleLoadError, setSaleLoadError] = useState<{ code?: string; message?: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [mostrarErrosEndereco, setMostrarErrosEndereco] = useState(false);
  const [mostrarErrosFicha, setMostrarErrosFicha] = useState(false);
  const [sugestaoFicha, setSugestaoFicha] = useState<SugestaoAreas | null>(null);
  // Leituras da IA (só documentos ativos) para os avisos de conferência — t_ca148813.
  const [extracoesVenda, setExtracoesVenda] = useState<ExtracaoDocumento[]>([]);
  const [fichaConfirmadaPor, setFichaConfirmadaPor] = useState<string | null>(null);
  const [mostrarErroMidia, setMostrarErroMidia] = useState(false);
  const [approveJuridicoOpen, setApproveJuridicoOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnMotivo, setReturnMotivo] = useState("");
  const [returnTarget, setReturnTarget] = useState<SaleStatus>("devolvida_ajuste");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveMotivo, setArchiveMotivo] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<"arquivada" | "cancelada">("arquivada");
  const [unarchiveOpen, setUnarchiveOpen] = useState(false);
  const [unarchiveMotivo, setUnarchiveMotivo] = useState("");
  const [step, setStep] = useState<string>("documentos");
  const [docParte, setDocParte] = useState<DocParte>("comprador_1");
  const [activeResumoBlock, setActiveResumoBlock] = useState("imovel");

  // Assim que a venda carrega, se ela já estiver na fase de ocorrência/financeiro, abre direto
  // na aba "Ocorrência" em vez de "Documentos" — nessa altura os outros passos já foram
  // preenchidos e não é o que quem está revisando (gestor/financeiro) precisa ver primeiro.
  const initialStepSetRef = useRef(false);
  useEffect(() => {
    if (initialStepSetRef.current || !sale) return;
    initialStepSetRef.current = true;
    const statusEsperandoOcorrencia = [
      "contrato_assinado",
      "ocorrencia_pendente",
      "ocorrencia_analise_financeiro",
      "ocorrencia_devolvida_gestor",
      "ocorrencia_concluida",
    ];
    if (statusEsperandoOcorrencia.includes(sale.status)) setStep("ocorrencia");
  }, [sale]);

  // Buffered Resumo form
  const [formSale, setFormSale] = useState<Partial<SaleRow>>({});
  const [dirtyResumo, setDirtyResumoState] = useState(false);
  const [commissionExtras, setCommissionExtras] = useState<CommissionExtraRow[]>([]);
  const [formExtras, setFormExtras] = useState<EditableExtra[]>([]);
  const [dirtyExtras, setDirtyExtrasState] = useState(false);
  // Espelham dirtyResumo/dirtyExtras num ref, atualizado no mesmo instante do setState (não só no
  // próximo render) — load() precisa ler o valor atual de forma síncrona logo depois de setar false
  // dentro de saveResumo(), antes que o efeito de re-render tenha rodado.
  const dirtyResumoRef = useRef(false);
  const setDirtyResumo = (v: boolean) => {
    dirtyResumoRef.current = v;
    setDirtyResumoState(v);
  };
  const dirtyExtrasRef = useRef(false);
  const setDirtyExtras = (v: boolean) => {
    dirtyExtrasRef.current = v;
    setDirtyExtrasState(v);
  };

  // Per-step savers registered by child editors
  const saversRef = useRef<Record<string, Saver>>({});
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const registerSaver = useCallback((key: string, fn: Saver | null) => {
    if (fn) saversRef.current[key] = fn;
    else delete saversRef.current[key];
  }, []);
  const setStepDirty = useCallback((key: string, v: boolean) => {
    setDirtyMap((m) => (m[key] === v ? m : { ...m, [key]: v }));
  }, []);

  const router = useRouter();
  const [teamIds, setTeamIds] = useState<Set<string>>(new Set());
  const [management, setManagement] = useState({
    saleId: "",
    userId: "",
    ...saleManagementCapabilities(null),
  });
  const [canUploadCertidoes, setCanUploadCertidoes] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [contratoDialogOpen, setContratoDialogOpen] = useState(false);
  const [contratoFile, setContratoFile] = useState<File | null>(null);
  const [contratoUploading, setContratoUploading] = useState(false);
  // Jurídico sinaliza, ao anexar o contrato, se falta algum documento (com descrição livre) e se
  // isso impede o gestor de mandar pra assinatura — os dois são independentes: às vezes falta algo
  // mas não é bloqueante, às vezes é.
  const [contratoFaltaDoc, setContratoFaltaDoc] = useState(false);
  const [contratoFaltaDocDesc, setContratoFaltaDocDesc] = useState("");
  const [contratoLiberaAssinatura, setContratoLiberaAssinatura] = useState(true);
  const [contratoAssinadoDialogOpen, setContratoAssinadoDialogOpen] = useState(false);
  const [contratoAssinadoFile, setContratoAssinadoFile] = useState<File | null>(null);
  const [contratoAssinadoUploading, setContratoAssinadoUploading] = useState(false);
  // Previsão de recebimento da comissão: 2ª/3ª parcela ficam escondidas até o gestor clicar em
  // "Adicionar parcela" (ou já existir valor salvo — aí aparecem sozinhas ao carregar a venda).
  const [showParcela2Recebimento, setShowParcela2Recebimento] = useState(false);
  const [showParcela3Recebimento, setShowParcela3Recebimento] = useState(false);
  const [pendingParcelaRemoval, setPendingParcelaRemoval] = useState<2 | 3 | null>(null);

  useEffect(() => {
    if (!user) return;
    fetchLedMemberIds(user.id).then(setTeamIds);
  }, [user]);

  // Dono da plataforma? Decide qual RPC cancela (platform_cancel_sale x org_admin_cancel_sale, t_3c10bab8).
  // O banco confirma; erro ou dúvida = não.
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    supabase.rpc("is_platform_super_admin").then(({ data, error }) => {
      if (alive) setIsPlatformAdmin(!error && data === true);
    });
    return () => {
      alive = false;
    };
  }, [user]);

  // Busca o(s) líder(es) — líder principal + líder da equipe-mãe (se houver) + líderes auxiliares —
  // do time de um corretor específico. Usada separadamente pro lado captador e pro lado vendedor:
  // como co-listagem entre times é comum, os dois podem ter líderes diferentes (ver comentário mais
  // abaixo, no cálculo de liderOptionsVendedor).
  const buscarLideresDoCorretor = useCallback(
    async (corretorId: string): Promise<{ id: string; nome: string }[]> => {
      const { data: tm } = await supabase
        .from("team_members")
        .select("team_id")
        .eq("membro_id", corretorId)
        .maybeSingle();
      if (!tm) return [];
      const { data: team } = await supabase
        .from("teams")
        .select("lider_id, parent_team_id")
        .eq("id", tm.team_id)
        .maybeSingle();
      if (!team) return [];
      const liderIds = [team.lider_id];
      const teamIdsForCoLideres = [tm.team_id];
      if (team.parent_team_id) {
        const { data: parent } = await supabase
          .from("teams")
          .select("lider_id")
          .eq("id", team.parent_team_id)
          .maybeSingle();
        if (parent?.lider_id) liderIds.push(parent.lider_id);
        teamIdsForCoLideres.push(team.parent_team_id);
      }
      // Líder auxiliar ("braço direito") também entra como opção de Gestor/Team Leader da venda.
      const { data: coLideres } = await supabase
        .from("team_co_leaders")
        .select("user_id")
        .in("team_id", teamIdsForCoLideres);
      (coLideres ?? []).forEach((c) => liderIds.push(c.user_id));
      // Equipe sem líder (t_182cb2f2): lider_id null não entra na busca de perfis.
      const uniqueIds = idsValidos(liderIds);
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, nome")
        .in("id", uniqueIds);
      return (profs ?? []).map((p) => ({ id: p.id, nome: p.nome ?? p.id }));
    },
    [],
  );

  const [lideres, setLideres] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    if (!sale?.corretor_id) return;
    buscarLideresDoCorretor(sale.corretor_id).then(setLideres);
  }, [sale?.corretor_id, buscarLideresDoCorretor]);

  // Líder(es) do time do corretor vendedor — separado de `lideres` (time do captador/dono da venda)
  // porque captador e vendedor podem estar em times diferentes, cada um com seu próprio líder. Usar
  // `liderOptions` (time do captador) também pro lado vendedor fazia o líder do vendedor nunca
  // aparecer quando os dois times divergiam.
  const [lideresVendedor, setLideresVendedor] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    if (!formSale.corretor_vendedor_id) {
      setLideresVendedor([]);
      return;
    }
    buscarLideresDoCorretor(formSale.corretor_vendedor_id).then(setLideresVendedor);
  }, [formSale.corretor_vendedor_id, buscarLideresDoCorretor]);

  // Fallback pra quando o corretor da venda não pertence a nenhum time (`lideres` fica vazio):
  // em vez de travar o campo, oferece todo mundo com papel gestor / todo líder de time cadastrado.
  const [gestoresGerais, setGestoresGerais] = useState<{ id: string; nome: string }[]>([]);
  const [teamLeadersGerais, setTeamLeadersGerais] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    (async () => {
      const { data: gestores } = await supabase.rpc("list_active_gestores");
      setGestoresGerais((gestores ?? []).map((p) => ({ id: p.id, nome: p.nome ?? p.id })));
      const { data: teamLeaders } = await supabase.rpc("list_active_team_leaders");
      setTeamLeadersGerais((teamLeaders ?? []).map((p) => ({ id: p.id, nome: p.nome ?? p.id })));
    })();
  }, []);
  const gestorOptions = lideres.length > 0 ? lideres : gestoresGerais;
  const teamLeaderOptions = lideres.length > 0 ? lideres : teamLeadersGerais;
  // Seletor único por lado (Equipe) que mistura gestor + team leader — quem lidera o captador pode
  // ser de papel diferente de quem lidera o vendedor, daí não fixar um dropdown por papel aqui.
  const liderOptions = useMemo(() => {
    const map = new Map<string, { id: string; nome: string; papel: "gestor" | "team_leader" }>();
    gestorOptions.forEach((l) => map.set(l.id, { ...l, papel: "gestor" }));
    teamLeaderOptions.forEach((l) => {
      if (!map.has(l.id)) map.set(l.id, { ...l, papel: "team_leader" });
    });
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [gestorOptions, teamLeaderOptions]);
  const gestorOptionsVendedor = lideresVendedor.length > 0 ? lideresVendedor : gestoresGerais;
  const teamLeaderOptionsVendedor =
    lideresVendedor.length > 0 ? lideresVendedor : teamLeadersGerais;
  const liderOptionsVendedor = useMemo(() => {
    const map = new Map<string, { id: string; nome: string; papel: "gestor" | "team_leader" }>();
    gestorOptionsVendedor.forEach((l) => map.set(l.id, { ...l, papel: "gestor" }));
    teamLeaderOptionsVendedor.forEach((l) => {
      if (!map.has(l.id)) map.set(l.id, { ...l, papel: "team_leader" });
    });
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [gestorOptionsVendedor, teamLeaderOptionsVendedor]);

  // A função exercida nesta venda não precisa coincidir com o papel global do cadastro. Por isso,
  // corretor, captador, vendedor e gestor podem ser escolhidos entre todos os usuários ativos.
  const [corretorOptions, setCorretorOptions] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase.rpc("list_active_users");
      setCorretorOptions((data ?? []).map((p) => ({ id: p.id, nome: p.nome ?? p.id })));
    })();
  }, []);
  const todosUsuariosComoLideres = useMemo(() => {
    const gestoresIds = new Set(gestoresGerais.map((p) => p.id));
    const teamLeadersIds = new Set(teamLeadersGerais.map((p) => p.id));
    return corretorOptions.map((p) => ({
      ...p,
      // Para extras, o papel define apenas a natureza da comissão nesta venda. Preservamos o papel
      // real quando conhecido; qualquer outro usuário selecionado atua como gestor nesta venda.
      papel: (teamLeadersIds.has(p.id) && !gestoresIds.has(p.id) ? "team_leader" : "gestor") as
        "gestor" | "team_leader",
    }));
  }, [corretorOptions, gestoresGerais, teamLeadersGerais]);
  const liderOptionsTodos = useMemo(() => {
    return [...todosUsuariosComoLideres].sort((a, b) => a.nome.localeCompare(b.nome));
  }, [todosUsuariosComoLideres]);
  // Campo principal "Gestor/Team Leader" do captador/vendedor: só quem é gestor ou lidera equipe.
  // Evita gravar como líder alguém sem equipe (ex.: perfil só admin). Mantém o valor já salvo na
  // venda, mesmo fora da lista, para não apagar registros antigos ao abrir a tela.
  const lideresReais = useMemo(() => {
    const map = new Map<string, { id: string; nome: string }>();
    [...gestoresGerais, ...teamLeadersGerais].forEach((l) => map.set(l.id, l));
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [gestoresGerais, teamLeadersGerais]);
  const opcoesLider = (atualId?: string | null, atualNome?: string | null) => {
    if (!atualId || lideresReais.some((l) => l.id === atualId)) return lideresReais;
    return [...lideresReais, { id: atualId, nome: atualNome ?? atualId }];
  };
  // Indicador: quem indicou o negócio pode ser corretor OU gestor/team leader (achado real — Rodrigo
  // Becchelli e Rafaela Galbi Farrão Fuentes têm cadastro, mas como gestor, não corretor, então não
  // apareciam em corretorOptions) — junta as 3 listas de gente ativa, sem restringir por papel nem
  // por equipe (diferente de Gestor/Team Leader do captador/vendedor, que é só da equipe do lado).
  const indicadorOptions = corretorOptions;

  // Painel de atividade: resolve o nome de quem fez cada ação (activity_logs.autor_id) — só busca
  // os perfis que ainda não tem, pra não refazer a mesma consulta a cada load().
  useEffect(() => {
    const ids = Array.from(
      new Set(
        activity
          .map((a) => a.autor_id)
          .filter((id): id is string => !!id && !activityAuthorNames[id]),
      ),
    );
    if (ids.length === 0) return;
    (async () => {
      const { data: profs } = await supabase.from("profiles").select("id, nome").in("id", ids);
      const next: Record<string, string> = {};
      for (const p of profs ?? []) next[p.id] = p.nome ?? p.id;
      setActivityAuthorNames((m) => ({ ...m, ...next }));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity]);

  const hasLoadedOnceRef = useRef(false);
  const load = useCallback(async () => {
    // Só mostra a tela cheia de "Carregando..." na primeira vez — em recargas depois de uma ação
    // (enviar documento, salvar, etc.) isso desmontava a página inteira e resetava a aba/bloco
    // ativo de cada etapa (Documentos, Resumo, Partes, Pagamento) de volta pro padrão.
    if (!hasLoadedOnceRef.current) setLoading(true);
    // ID malformado: nem consulta o banco. Mesmo estado neutro de "não encontrada ou sem acesso".
    if (!isDetailRouteId(id)) {
      setSale(null);
      setSaleLoadError(null);
      setLoading(false);
      return;
    }
    const [s, p, pay, ba, d, c, cr, h, oc, ce, ac, dist, capability, certidoesCapability] =
      await Promise.all([
        supabase.from("sales").select("*").eq("id", id).maybeSingle(),
        supabase.from("sale_parties").select("*").eq("sale_id", id),
        supabase.from("sale_payment").select("*").eq("sale_id", id).maybeSingle(),
        supabase.from("sale_bank_accounts").select("*").eq("sale_id", id),
        supabase
          .from("sale_documents")
          .select("*")
          .eq("sale_id", id)
          .is("deleted_at", null)
          .order("created_at"),
        supabase
          .from("sale_comments")
          .select("*")
          .eq("sale_id", id)
          .order("created_at", { ascending: false }),
        supabase.from("sale_comment_recipients").select("*").eq("sale_id", id),
        supabase
          .from("sale_status_history")
          .select("*")
          .eq("sale_id", id)
          .order("created_at", { ascending: false }),
        supabase.from("occurrences").select("aceita_financeiro,midia").eq("sale_id", id),
        supabase.from("sale_commission_extras").select("*").eq("sale_id", id).order("created_at"),
        supabase
          .from("activity_logs")
          .select("*")
          .eq("sale_id", id)
          .order("created_at", { ascending: false }),
        supabase.rpc("calcular_distribuicao_venda", { p_sale_id: id }),
        supabase.rpc("sale_management_capabilities", { _sale_id: id }),
        supabase.rpc("can_upload_juridico_certidao", { _sale_id: id }),
      ]);
    // Antes, erro em qualquer uma dessas 10 queries era ignorado silenciosamente — a tela mostrava
    // "sem documentos"/"sem histórico" etc., indistinguível de "realmente não tem nada". Agora pelo
    // menos avisa que algo falhou, em vez de deixar a pessoa achar que os dados sumiram.
    const loadErrors = [
      s.error,
      p.error,
      pay.error,
      ba.error,
      d.error,
      c.error,
      cr.error,
      h.error,
      oc.error,
      ce.error,
      ac.error,
      dist.error,
      capability.error,
    ].filter(Boolean);
    // Venda inexistente, de outra imobiliária ou sem permissão: o RLS devolve zero linhas (as
    // demais consultas vêm vazias ou negadas). Antes a tela ficava presa em "Carregando…" para
    // sempre; agora encerra o carregamento num estado neutro, sem toast que diferencie os casos.
    if (!s.data) {
      if (loadErrors.length > 0) console.error("Venda indisponível:", s.error?.code ?? "sem linha");
      setSale(null);
      setSaleLoadError(s.error ?? null);
      setLoading(false);
      return;
    }
    setSaleLoadError(null);
    if (loadErrors.length > 0) {
      console.error("Falha ao carregar dados da venda:", loadErrors);
      toast.error("Alguns dados da venda não puderam ser carregados. Tente atualizar a página.");
    }
    setSale(s.data);
    setManagement({
      saleId: id,
      userId: user?.id ?? "",
      ...saleManagementCapabilities(capability.error ? null : capability.data),
    });
    setDistribuicao(asDistribution(dist.data));
    // Não sobrescreve o buffer da aba Resumo se ela tiver edição local ainda não salva — load() é
    // chamado por várias ações sem relação com essa aba (upload de contrato, troca de status em
    // outra etapa, etc.), e sobrescrever aqui apagava silenciosamente o que a pessoa estava
    // digitando (e cancelava o autosave, já que ele para assim que dirty vira false).
    if (!dirtyResumoRef.current) setFormSale(s.data ?? {});
    setCommissionExtras(ce.data ?? []);
    if (!dirtyExtrasRef.current) setFormExtras(ce.data ?? []);
    const partyMap: Record<string, PartyRow> = {};
    (p.data ?? []).forEach((row) => {
      partyMap[row.papel] = row;
    });
    setParties(partyMap);
    setPayment(pay.data ?? null);
    const bankMap: Record<string, BankAccountRow> = {};
    (ba.data ?? []).forEach((row) => {
      bankMap[row.parte] = row;
    });
    setBanks(bankMap);
    setDocs((d.data ?? []) as DisplayDocument[]);
    setComments(c.data ?? []);
    setCommentRecipients(cr.data ?? []);
    setHistory(h.data ?? []);
    setCanUploadCertidoes(!certidoesCapability.error && certidoesCapability.data === true);
    setActivity(ac.data ?? []);
    setAceitaFin((oc.data ?? []).some((o) => o.aceita_financeiro));
    setOccSemMidia(oc.data?.length ? oc.data.some((o) => !midiaPreenchida(o.midia)) : null);
    setTemOcorrencia((oc.data?.length ?? 0) > 0);
    setLoading(false);
    // Linhas da Ocorrência para a Divisão de comissão da visão geral: lista as manuais que
    // calcular_distribuicao_venda() já desconta da imobiliária (t_aa20c873). Consulta separada de
    // propósito: se falhar, só essas linhas somem (a diferença volta a aparecer, sem esconder
    // valor), sem afetar aceitaFin/temOcorrencia acima.
    void supabase
      .from("occurrence_commissions")
      .select(
        "papel,nome,valor,managed_by_sale,sale_commission_extra_id,sem_cadastro_confirmado,occurrences!occurrence_commissions_occurrence_id_fkey!inner(sale_id)",
      )
      .eq("occurrences.sale_id", id)
      .then(({ data, error }) => {
        if (error) console.error("Falha ao carregar comissões da Ocorrência:", error.code);
        setOccurrenceCommissions(error ? [] : (data ?? []));
      });
    // Ficha do imóvel: sugestão de área a partir das leituras JÁ gravadas (sem reler nem chamar a
    // IA) e nome de quem confirmou. Falha aqui não impede a tela (só some a sugestão).
    void (async () => {
      const { data: ext } = await supabase
        .from("document_extractions")
        .select(
          "raw_json, sale_documents!document_extractions_document_id_fkey(tipo, parte, deleted_at)",
        )
        .eq("sale_id", id)
        .eq("status", "done");
      // Documento excluído não vale mais (t_ca148813): nem para sugestão nem para os avisos.
      const lidas: ExtracaoDocumento[] = extracoesAtivas(
        (ext ?? []).map((e) => ({
          tipo: e.sale_documents?.tipo ?? "",
          parte: e.sale_documents?.parte ?? "",
          deleted_at: e.sale_documents?.deleted_at ?? null,
          raw: (e.raw_json ?? null) as Record<string, unknown> | null,
        })),
      );
      setExtracoesVenda(lidas);
      const extracoes: ExtracaoImovel[] = lidas.filter(
        (e) => e.tipo === "matricula" || e.tipo === "iptu",
      );
      setSugestaoFicha(
        extracoes.length ? sugerirAreas(extracoes, s.data?.tipo_imovel ?? null) : null,
      );
      const quem = s.data?.area_confirmada_por;
      if (quem) {
        const { data: perfil } = await supabase
          .from("profiles")
          .select("nome")
          .eq("id", quem)
          .maybeSingle();
        setFichaConfirmadaPor(perfil?.nome?.trim() || null);
      } else setFichaConfirmadaPor(null);
    })();
    hasLoadedOnceRef.current = true;
    if (s.data && user && s.data.corretor_id !== user.id) {
      supabase
        .from("activity_logs")
        .insert({ sale_id: id, autor_id: user.id, acao: "sale_viewed" })
        .then(() => {});
    }
  }, [id, user]);

  // ---- Clicksign na venda (só orgs com a integração ligada; falha = desligado) ----
  const [csConfig, setCsConfig] = useState<ClicksignSaleConfig>(SALE_CLICKSIGN_DISABLED);
  const [csSendOpen, setCsSendOpen] = useState(false);
  // Atalho do gestor com Clicksign: "Como vai ser assinado?" num diálogo (t_70ebc484).
  const [atalhoEscolhaOpen, setAtalhoEscolhaOpen] = useState(false);
  const [csTick, setCsTick] = useState(0);
  const csStatus = sale?.status ?? null;
  const csDocsKey = docs
    .filter((d) => d.tipo === "contrato" || d.tipo === "contrato_assinado")
    .map((d) => d.id)
    .join(",");
  useEffect(() => {
    if (!isDetailRouteId(id)) return;
    let alive = true;
    void clicksignSaleConfig(supabase, id).then((c) => {
      if (alive) setCsConfig(c);
    });
    return () => {
      alive = false;
    };
  }, [id, csStatus, csDocsKey, csTick]);
  const recarregarClicksign = useCallback(async () => {
    setCsTick((n) => n + 1);
    await load();
  }, [load]);

  const commentNeedsAttention = useMemo(() => {
    if (!user?.id) return false;
    const commentIdsByMe = new Set(comments.filter((c) => c.autor_id === user.id).map((c) => c.id));
    return commentRecipients.some(
      (recipient) =>
        !recipient.read_at &&
        (recipient.user_id === user.id || commentIdsByMe.has(recipient.comment_id)),
    );
  }, [comments, commentRecipients, user?.id]);

  useEffect(() => {
    const channel = supabase
      .channel(`sale-comment-recipients:${id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "sale_comment_recipients",
          filter: `sale_id=eq.${id}`,
        },
        (payload) => {
          const updated = payload.new as CommentRecipientRow;
          setCommentRecipients((rows) =>
            rows.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)),
          );
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [id]);

  const markCommentsRead = async () => {
    if (!user?.id) return;
    const readAt = new Date().toISOString();
    const [recipientsResult, notificationsResult] = await Promise.all([
      supabase
        .from("sale_comment_recipients")
        .update({ read_at: readAt })
        .eq("sale_id", id)
        .eq("user_id", user.id)
        .is("read_at", null),
      supabase
        .from("notifications")
        .update({ lida: true })
        .eq("sale_id", id)
        .eq("user_id", user.id)
        .eq("tipo", "sale_comment")
        .eq("lida", false),
    ]);
    if (recipientsResult.error || notificationsResult.error) {
      toast.error("Não foi possível registrar a leitura do comentário.");
      return;
    }
    setCommentRecipients((rows) =>
      rows.map((row) =>
        row.user_id === user.id && !row.read_at ? { ...row, read_at: readAt } : row,
      ),
    );
  };

  useEffect(() => {
    load();
  }, [load]);

  // Definida aqui (antes do "return" de carregamento abaixo) porque useAutosave chama hooks
  // (useEffect/useRef) — se ficasse depois do guard de loading, a ordem dos hooks mudaria entre
  // o primeiro render (carregando) e os seguintes, o que quebra as regras dos hooks do React.
  const savingResumoRef = useRef(false);
  const [resumoSaveFailed, setResumoSaveFailed] = useState(false);
  const resumoSyncAllowed = async (patch: SalePatch): Promise<boolean> => {
    // Consulta atual, não a flag de erro em memória: também funciona após reload.
    const [current, occurrence, capability] = await Promise.all([
      supabase.from("sales").select("*").eq("id", id).single(),
      supabase.from("occurrences").select("id,aceita_financeiro").eq("sale_id", id).maybeSingle(),
      supabase.rpc("sale_management_capabilities", { _sale_id: id }),
    ]);
    if (current.error) throw current.error;
    if (occurrence.error) throw occurrence.error;
    if (!current.data) throw new Error("Resumo indisponível");
    if (capability.error) throw capability.error;
    const effective = saleManagementCapabilities(capability.data);
    const saleTeamIds = new Set(teamIds);
    if (effective.teamOwner)
      for (const r of responsaveisDaVenda(current.data, commissionExtras)) saleTeamIds.add(r);
    const canSync = podeSincronizarResumo(
      effective.canManage
        ? roles
        : roles.filter((role) => role !== "gestor" && role !== "team_leader"),
      current.data,
      user?.id,
      saleTeamIds,
      occurrence.data?.aceita_financeiro ?? false,
    );
    if (canSync) return true;
    // Dono em rascunho pode preencher sua venda antes de existir ocorrência (regra do banco).
    const ownerDraft =
      !!user?.id &&
      ((responsaveisDaVenda(current.data, commissionExtras).includes(user.id) &&
        corretorPodeEditar(true, current.data.status)) ||
        criadorPodeEditar(current.data.corretor_id === user.id, current.data.status)) &&
      !isSaleLocked(current.data.status, occurrence.data?.aceita_financeiro ?? false);
    if ((dirtyExtras || temEdicaoFinanceiraResumo(patch)) && !(ownerDraft && !occurrence.data))
      throw { code: "RESUMO_PENDING" };
    for (const side of ["captador", "vendedor"] as const) {
      if (
        !current.data[`indicador_${side}`] &&
        !current.data[`indicador_${side}_id`] &&
        current.data[`valor_comissao_indicador_${side}`] != null &&
        !ownerDraft
      )
        throw { code: "RESUMO_PENDING" };
    }
    if (!occurrence.data) return false; // Não há espelho a sincronizar; não faz escrita financeira.
    const [commissions, extras, partners, distribution] = await Promise.all([
      supabase.from("occurrence_commissions").select("*").eq("occurrence_id", occurrence.data.id),
      supabase.from("sale_commission_extras").select("*").eq("sale_id", id),
      supabase.from("occurrence_partners").select("*").eq("occurrence_id", occurrence.data.id),
      supabase.rpc("calcular_distribuicao_venda", { p_sale_id: id }),
    ]);
    for (const result of [commissions, extras, partners, distribution])
      if (result.error) throw result.error;
    const dist = asDistribution(distribution.data);
    if (
      !commissions.data ||
      !extras.data ||
      !partners.data ||
      !dist ||
      typeof dist.liquido_captador !== "number" ||
      !Number.isFinite(dist.liquido_captador) ||
      typeof dist.liquido_vendedor !== "number" ||
      !Number.isFinite(dist.liquido_vendedor)
    )
      throw new Error("Não foi possível verificar a sincronização");
    if (
      resumoTemPendencia(
        current.data,
        {
          liquido_captador: dist.liquido_captador,
          liquido_vendedor: dist.liquido_vendedor,
        },
        commissions.data,
        extras.data,
        partners.data,
      )
    )
      throw { code: "RESUMO_PENDING" };
    return false; // Leitura consistente permite avançar sem solicitar RPC financeira a esse papel.
  };
  const saveResumo = async (): Promise<boolean> => {
    // Autosave e avanço podem coincidir. Não duplica extras/RPCs nem libera avanço em andamento.
    if (!sale || savingResumoRef.current) return false;
    savingResumoRef.current = true;
    setSaving(true);
    try {
      // Reparação restrita ao salvamento: indicador ou gestor/líder sem nome E sem vínculo não mantém
      // comissão. NULL (não zero) permite à RPC remover somente a linha derivada desse papel.
      const normalizedSale = { ...formSale };
      let normalized = false;
      for (const lado of ["captador", "vendedor"] as const) {
        if (!normalizedSale[`indicador_${lado}`] && !normalizedSale[`indicador_${lado}_id`]) {
          if (
            normalizedSale[`indicador_${lado}`] != null ||
            normalizedSale[`indicador_${lado}_id`] != null ||
            normalizedSale[`valor_comissao_indicador_${lado}`] != null
          ) {
            normalizedSale[`indicador_${lado}`] = null;
            normalizedSale[`indicador_${lado}_id`] = null;
            normalizedSale[`valor_comissao_indicador_${lado}`] = null;
            normalized = true;
          }
        }
        const liderIdKey = `lider_${lado}_id` as const;
        const liderNomeKey = `lider_${lado}_nome` as const;
        const liderValorKey = `valor_comissao_lider_${lado}` as const;
        if (
          !normalizedSale[liderIdKey] &&
          (normalizedSale[liderNomeKey] != null ||
            normalizedSale[liderIdKey] != null ||
            normalizedSale[liderValorKey] != null)
        ) {
          normalizedSale[liderNomeKey] = null;
          normalizedSale[liderIdKey] = null;
          normalizedSale[liderValorKey] = null;
          normalized = true;
        }
      }
      const fields: (keyof SaleRow)[] = [
        "imovel_id",
        "matricula",
        "iptu",
        "imovel_endereco",
        "imovel_cep",
        "imovel_logradouro",
        "imovel_numero",
        "imovel_complemento",
        "imovel_bairro",
        "imovel_cidade",
        "imovel_uf",
        "codigo_interno",
        "imovel_observacoes",
        "observacoes_gerais",
        "tempo_venda_dias",
        "midia",
        "midia_outro_detalhe",
        "corretor_captador",
        "corretor_captador_id",
        "corretor_vendedor",
        "corretor_vendedor_id",
        "parceria_externa_captacao",
        "parceria_externa_venda",
        "indicador_captador",
        "indicador_captador_id",
        "indicador_vendedor",
        "indicador_vendedor_id",
        "valor_anunciado",
        "valor_negociado",
        "percentual_comissao",
        "valor_total_comissao",
        "valor_comissao_captador",
        "valor_comissao_vendedor",
        "valor_comissao_imobiliaria",
        "valor_comissao_lider_captador",
        "valor_comissao_lider_vendedor",
        "valor_comissao_indicador_captador",
        "valor_comissao_indicador_vendedor",
        "percentual_comissao_captador",
        "percentual_comissao_vendedor",
        "percentual_remax",
        "valor_remax",
        "previsao_recebimento_valor",
        "previsao_recebimento_data",
        "previsao_recebimento_forma",
        "previsao_recebimento2_valor",
        "previsao_recebimento2_data",
        "previsao_recebimento2_forma",
        "previsao_recebimento3_valor",
        "previsao_recebimento3_data",
        "previsao_recebimento3_forma",
        "parceria_tipo",
        "parceria_nome",
        "parceria_email",
        "parceria_cpf_cnpj",
        "parceria_percentual",
        "parceria_valor",
        "parceria_banco",
        "parceria_agencia",
        "parceria_conta",
        "parceria_pix",
        "parceria_creci_tipo",
        "parceria_creci",
        "parceria_observacoes",
        "forma_pagamento",
        "negociacao_observacoes",
        "posse_data",
        "posse_observacoes",
        "coordenador_id",
        "team_leader_id",
        "lider_captador_id",
        "lider_captador_nome",
        "lider_vendedor_id",
        "lider_vendedor_nome",
        // Ficha do imóvel (Estudo de Mercado). area_confirmada_por é gravado pelo banco (auth.uid()).
        "tipo_imovel",
        "area_util_m2",
        "area_construida_m2",
        "area_terreno_m2",
        "ano_construcao",
        "quartos",
        "suites",
        "banheiros",
        "vagas",
        "area_origem",
        "area_confirmada_em",
      ];
      const patch: SalePatch = {};
      for (const k of fields) {
        const v = normalizedSale[k];
        const orig = sale?.[k];
        if ((v ?? null) !== (orig ?? null)) patch[k] = v === "" ? null : v;
      }
      // Código interno incompleto não vai ao banco (a CHECK recusaria com 23514 e a mensagem
      // genérica de comissão confundiria). O campo já mostra o erro; o toast tem id fixo para não
      // repetir a cada autosave enquanto a pessoa termina de digitar.
      if (
        "codigo_interno" in patch &&
        !codigoInternoValido(patch.codigo_interno as string | null)
      ) {
        setResumoSaveFailed(true);
        toast.error(CODIGO_INTERNO_ERRO, { id: "codigo-interno-invalido" });
        return false;
      }
      // Trava de valor negociado absurdo (vale também no rascunho). Só confere quando o negociado
      // ou o anunciado muda, para não travar venda antiga em outros campos.
      const erroValor = erroValorNegociadoNoPatch(patch, sale);
      if (erroValor) {
        setResumoSaveFailed(true);
        toast.error(erroValor, { id: "valor-negociado-fora" });
        return false;
      }
      const syncAllowed = await resumoSyncAllowed(patch);
      if (normalized) setFormSale(normalizedSale);
      // `corretor_id` identifica quem criou e continua responsável pelo rascunho. Captador e
      // vendedor são participações comerciais independentes e nunca podem transferir silenciosamente
      // a propriedade nem bloquear o criador durante o preenchimento.
      if (Object.keys(patch).length > 0) {
        const { error } = await supabase
          .from("sales")
          .update(patch as SaleUpdate)
          .eq("id", id);
        if (error) {
          setResumoSaveFailed(true);
          if (error.code === "23505" && error.message?.includes("sales_imovel_id_ativa_key")) {
            toast.error("Já existe outra venda em andamento para esse código de imóvel.");
          } else {
            toast.error(mensagemErroTetoBanco(error) ?? resumoSaveErrorMessage(error));
          }
          return false;
        }
      }
      // Extras resolvidos com id real do banco — usado pra sincronizar com a Ocorrência logo abaixo.
      // Sem isso, um extra recém-criado ainda estaria com o id temporário ("new-...") nesse ponto.
      let resolvedExtras = formExtras;
      if (dirtyExtras && formExtras.some((r) => !r.user_id && !(r.nome ?? "").trim())) {
        setResumoSaveFailed(true);
        toast.error(
          "Há uma participação extra sem pessoa. Escolha a pessoa ou remova a linha antes de salvar.",
        );
        return false;
      }
      const extraSemPessoa = dirtyExtras ? extraSemPessoaCadastrada(formExtras) : null;
      if (extraSemPessoa) {
        // Mesmo critério do CHECK do banco (23514): avisa antes, com o nome da linha.
        setResumoSaveFailed(true);
        toast.error(
          `A parte extra "${(extraSemPessoa.nome ?? "").trim() || "sem nome"}" está como ${COMISSAO_PAPEIS.find((p) => p.key === extraSemPessoa.papel)?.label ?? extraSemPessoa.papel}, mas sem pessoa cadastrada. Escolha a pessoa na lista ou, se for parceiro sem cadastro, mude o papel para "Outro".`,
        );
        return false;
      }
      if (dirtyExtras) {
        const currentIds = new Set(formExtras.filter((r) => !r._new).map((r) => r.id));
        const removed = commissionExtras.filter((r) => !currentIds.has(r.id));
        for (const r of removed) {
          const { error } = await supabase.from("sale_commission_extras").delete().eq("id", r.id);
          if (error) {
            setResumoSaveFailed(true);
            toast.error(resumoSaveErrorMessage(error));
            return false;
          }
        }
        resolvedExtras = [...formExtras];
        for (let i = 0; i < resolvedExtras.length; i++) {
          const r = resolvedExtras[i];
          const data = {
            nome: r.nome || null,
            origem: r.origem,
            papel: r.papel || null,
            percentual: r.percentual ?? null,
            valor: r.valor ?? null,
            user_id: r.user_id ?? null,
            lado: r.lado ?? null,
            creci_tipo: !r.user_id ? (r.creci_tipo ?? null) : null,
            creci: !r.user_id ? (r.creci ?? null) : null,
          };
          if (r._new) {
            const { data: inserted, error } = await supabase
              .from("sale_commission_extras")
              .insert({ sale_id: id, ...data })
              .select("id")
              .single();
            if (error) {
              setResumoSaveFailed(true);
              toast.error(resumoSaveErrorMessage(error));
              return false;
            }
            resolvedExtras[i] = { ...r, id: inserted.id, _new: false };
          } else {
            const { error } = await supabase
              .from("sale_commission_extras")
              .update(data)
              .eq("id", r.id);
            if (error) {
              setResumoSaveFailed(true);
              toast.error(resumoSaveErrorMessage(error));
              return false;
            }
          }
        }
        // Aplica os ids reais no estado IMEDIATAMENTE, não só via load() — load() só reescreve
        // formExtras quando dirtyExtras é false (pra não apagar edição em digitação), e a falha de
        // sincronização abaixo deixa dirtyExtras true de propósito (pra permitir retry). Sem isto, um
        // retry encontraria os mesmos extras ainda com _new=true e id temporário "new-..." e os
        // inseriria de novo — duplicando linha de comissão a cada tentativa.
        setFormExtras(resolvedExtras);
        setCommissionExtras(resolvedExtras as CommissionExtraRow[]);
      }
      // Mesmo sem patch: uma tentativa anterior pode ter salvo sales e falhado na ocorrência,
      // inclusive antes de recarregar a página. Não depender de flag volátil para decidir o sync.
      try {
        if (syncAllowed) {
          await syncOccurrenceCommissions(id);
          await syncOccurrencePartnerFromSale(id, { ...sale, ...normalizedSale });
        }
      } catch (err: unknown) {
        // sales/sale_commission_extras já foram persistidos com sucesso acima (e formExtras/
        // commissionExtras já refletem os ids reais, ver acima) — mas a Ocorrência ficou fora de
        // sincronia. Bloqueia o avanço (flushAllDirty/changeStatus não seguem adiante) em vez de só
        // avisar e deixar passar, já que ranking/relatórios dependem da Ocorrência sincronizada.
        // A próxima tentativa explícita refaz o sync, mesmo com patch vazio após reload.
        // Suspende autosave após falha para não repetir indefinidamente quando extras mudam no load.
        setResumoSaveFailed(true);
        toast.error(
          `Resumo salvo, mas falhou ao sincronizar com a Ocorrência: ${resumoSaveErrorMessage(err)} Tente novamente antes de avançar a venda.`,
        );
        await load();
        return false;
      }
      setDirtyResumo(false);
      setDirtyExtras(false);
      setResumoSaveFailed(false);
      await load();
      return true;
    } catch (err: unknown) {
      setResumoSaveFailed(true);
      toast.error(resumoSaveErrorMessage(err));
      return false;
    } finally {
      savingResumoRef.current = false;
      setSaving(false);
    }
  };
  // Sem "editable &&" aqui de propósito: os campos só ficam dirty se o usuário conseguiu editá-los
  // (inputs desabilitados não disparam onChange), e "editable" só existe depois do guard abaixo.
  useAutosave(
    !resumoSaveFailed && (dirtyResumo || dirtyExtras),
    [formSale, formExtras],
    saveResumo,
  );

  const anyDirtyAnywhere = dirtyResumo || dirtyExtras || Object.values(dirtyMap).some(Boolean);

  // Avisa o navegador (fechar aba, atualizar, digitar outra URL) se ainda tem algo pendente de
  // salvar — o autosave cobre a digitação em si, mas não cobre sair da página no meio do caminho.
  // Precisa ficar antes do guard de loading abaixo: é um hook (useEffect) e a ordem dos hooks não
  // pode mudar entre o primeiro render (carregando) e os seguintes.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (anyDirtyAnywhere) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [anyDirtyAnywhere]);

  const detailState = resolveDetailRouteState({ loading, record: sale, error: saleLoadError });
  if (detailState === "loading" || !sale) {
    if (detailState === "not_found" || detailState === "error")
      return (
        <DetailNotFound
          message={DETAIL_NOT_FOUND_MESSAGE.venda}
          backTo="/vendas"
          backLabel="Voltar para vendas"
          onRetry={
            detailState === "error"
              ? () => {
                  hasLoadedOnceRef.current = false;
                  void load();
                }
              : undefined
          }
        />
      );
    return (
      <div className="space-y-6">
        <KpiGridSkeleton />
        <ListSkeleton rows={5} label="Carregando venda" />
      </div>
    );
  }

  // Venda de Lançamento: sem documentos/jurídico/contrato, tela única em vez do wizard inteiro —
  // ver LancamentoDetail.
  if (sale.modalidade === "lancamento") {
    return (
      <LancamentoDetail
        saleId={id}
        sale={sale}
        parties={parties}
        payment={payment}
        commissionExtras={commissionExtras}
        onChange={load}
      />
    );
  }

  const status = sale.status as SaleStatus;
  const resumoComissao = commissionOverview(
    sale,
    distribuicao,
    commissionExtras,
    occurrenceCommissions,
  );
  const {
    isOwner,
    isFinanceiro,
    isAdminLike,
    isGestor: hasGestorRole,
    isJuridico: hasJuridicoRole,
    cobreGestorEJuridico,
  } = getSaleRoleFlags(roles, responsaveisDaVenda(sale, commissionExtras), user?.id);
  // Administrador e Administrador principal fazem as ações de gestor E de jurídico (t_c6638199 e
  // t_3c10bab8). As de gestor seguem passando por sale_management_capabilities (o banco inclui
  // admin/super_admin); vínculo de equipe (managesOwner/isGestorDaVenda) continua só de quem lidera.
  const hasManagerRole = hasGestorRole || cobreGestorEJuridico;
  const isJuridico = hasJuridicoRole || cobreGestorEJuridico;
  const managementCurrent = management.saleId === id && management.userId === user?.id;
  const isGestor =
    hasManagerRole && managementCurrent && management.canManage && management.canEdit;
  const managesOwner = managementCurrent && management.teamOwner;
  // Assinatura (t_e6f778ac, maquete aprovada 19/10): com a Clicksign ligada, gestor/TL, jurídico e ADM
  // ESCOLHEM entre Clicksign e papel ("Como vai ser assinado?"); sem ela, o "Enviar para assinatura"
  // manual de sempre. Corretor só acompanha. O banco confere tudo de novo.
  const papeisAssinatura = { isGestor, isJuridico, isAdminLike };
  const podeAssinatura = podeOperarAssinatura(papeisAssinatura);
  const escolhaAssinatura = mostrarEscolhaAssinatura(csConfig, status, papeisAssinatura);
  const envioManualSimples = mostrarEnvioManualSimples(csConfig, status, papeisAssinatura);
  const assinaturaManual = modoAssinatura(csConfig, status) === "manual";
  const rotuloAssinatura = rotuloStatusAssinatura(csConfig, status);
  // Atalho do gestor em contrato_conferencia_gestor: com a Clicksign, "Enviar direto para assinatura"
  // pergunta "Como vai ser assinado?" — digital (fluxo da Clicksign, t_2284ea8b) ou papel (Denis
  // 19/10, t_70ebc484). Mesmos papéis de antes (isGestor); o banco confere de novo.
  const clicksignAtalhoGestor = mostrarEscolhaAtalhoGestor(csConfig, status, papeisAssinatura);
  // Dono da venda que também é gestor/team leader: revisar o próprio trabalho seria redundante,
  // então ele pula "enviada_revisao" e manda a venda direto pro jurídico (ver confirmSendForReview).
  const isOwnerGestor = isOwner && isGestor;
  // Quem cadastrou a venda (corretor_id) edita e envia em rascunho/devolvida (Denis 09/10/2026).
  const isCriadorDaVenda = !!user?.id && sale.corretor_id === user.id;
  const podeEnviarRevisao =
    (isOwner || isCriadorDaVenda) && (status === "rascunho" || status === "devolvida_ajuste");
  // Venda do próprio gestor/team leader (é corretor dela ou a cadastrou): ele não aprova os próprios
  // documentos um a um — enviados bastam para ir ao jurídico (Denis 22/10/2026, t_83e2ee96).
  // Venda de OUTRO corretor da equipe continua exigindo cada documento aprovado.
  const docsDoProprioGestor = isGestor && (isOwner || isCriadorDaVenda);
  const gestorDaEquipeRascunho = isGestor && status === "rascunho" && managesOwner;
  const envioDiretoJuridico = isOwnerGestor || gestorDaEquipeRascunho;
  const locked = isSaleLocked(status, aceitaFin);
  const canDelete = canDeleteSale(user?.id, hasAny, sale, teamIds);
  // Arquivar (reunião 08/10/2026): quem vê a venda, antes da assinatura do contrato; admin em
  // qualquer etapa. Cancelar: dono da plataforma e administradores da imobiliária (canCancelSale).
  const canCloseSale = podeArquivarVenda(isAdminLike, status);
  // Desarquivar (Denis 09/10/2026): admin, quem criou a venda ou o gestor/TL que a lidera. Volta
  // para a etapa em que estava ao ser arquivada (history vem do mais recente para o mais antigo).
  const etapaAntesDeArquivar =
    status === "arquivada"
      ? ((history.find((h) => h.para === "arquivada")?.de as SaleStatus | null | undefined) ?? null)
      : null;
  const canUnarchive = podeDesarquivarVenda({
    status,
    etapaAnterior: etapaAntesDeArquivar,
    isAdminLike,
    isCriador: !!user?.id && sale.corretor_id === user.id,
    isGestorDaVenda: hasGestorRole && managesOwner,
  });
  const submitUnarchive = async () => {
    if (!etapaAntesDeArquivar || !unarchiveMotivo.trim()) {
      toast.error("Motivo é obrigatório");
      return;
    }
    await changeStatus(etapaAntesDeArquivar, `Desarquivada: ${unarchiveMotivo.trim()}`);
    setUnarchiveOpen(false);
  };
  const canCancel = canCancelSale(isPlatformAdmin, status, isAdminLike);

  const onConfirmDelete = async () => {
    setDeleting(true);
    try {
      await excluirVenda({ data: { saleId: sale.id } });
      toast.success("Venda excluída");
      setDeleteOpen(false);
      router.navigate({ to: "/vendas" });
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao excluir venda"));
    } finally {
      setDeleting(false);
    }
  };

  // Quem pode editar campos (Resumo/Partes/Pagamento/Docs) segundo o estado atual
  const corretorEdits =
    corretorPodeEditar(isOwner, status) || criadorPodeEditar(isCriadorDaVenda, status);
  const gestorEdits =
    managementCurrent && management.canEdit && gestorPodeEditar(isGestor, status, managesOwner);
  const juridicoEdits = juridicoPodeEditar(isJuridico, status);
  const editable = podeEditarVenda({
    corretorEdits,
    gestorEdits,
    juridicoEdits,
    isFinanceiro,
    isAdminLike,
    locked,
  });
  // Divisão da comissão é trava mais estrita que o resto do Resumo: nunca é o corretor quem edita
  // (nem em rascunho, onde `editable` já é true pra ele por ser dono da venda), só gestor/team leader
  // (e só nos status em que é a vez dele, já refletido em gestorEdits) ou financeiro/admin — mesma
  // regra de can_edit_sale_comissao no banco (enforce_sale_comissao_lock). Sem essa distinção os
  // campos ficavam clicáveis pro corretor mas todo save estourava o erro "Somente o gestor/team
  // leader..." vindo direto do trigger, sem nenhum aviso antes de tentar digitar.
  const editableComissao = editable && (isGestor || isFinanceiro || isAdminLike);
  // Com a Ocorrência criada, o Finalizar confere a previsão DELA; editar a do Resumo gravava só na venda
  // e não chegava lá (t_74830310). Antes da Ocorrência, segue a regra de cima sem mudança.
  const editPrevisaoResumo = previsaoEditavelNoResumo(editableComissao, temOcorrencia);
  const verValorImobiliaria = podeVerValorImobiliaria(roles);
  // Única regra da divisão de comissão: captador + vendedor não pode ultrapassar o valor total da
  // comissão. Fora isso o preenchimento é livre — isso só vira bloqueio na hora de avançar pro
  // jurídico (confirmApproveJuridico), nunca trava a digitação em si.
  const comissaoExcedida = comissaoValorExcedido(
    formSale.valor_total_comissao ?? 0,
    formSale.valor_comissao_captador ?? 0,
    formSale.valor_comissao_vendedor ?? 0,
  );

  // history vem ordenado por created_at desc (ver load()); o primeiro item é a transição que colocou a venda no status atual
  const stageChangedAt = history[0]?.created_at ?? sale.created_at;

  const pendencias = validarProntaParaRevisao(sale, parties, payment, docs);
  // Avisos amarelos (não travam) comparando a venda com o que a IA leu dos documentos — t_ca148813.
  const avisoMatricula = avisoMatriculaDivergente(sale.matricula, extracoesVenda);
  const avisoDescricao = avisoDescricaoCurta(sale.imovel_observacoes, extracoesVenda);
  const avisosDePartes = avisosPartes(extracoesVenda, parties);
  const avisosConferencia: string[] = [
    ...(avisoMatricula
      ? [
          `O nº da matrícula da venda (${avisoMatricula.venda}) é diferente do lido na matrícula enviada (${avisoMatricula.documento}).`,
        ]
      : []),
    ...(avisoDescricao
      ? [
          `A descrição do imóvel tem ${avisoDescricao.venda} caracteres, bem menos que a da matrícula (${avisoDescricao.matricula}). Confira se está completa.`,
        ]
      : []),
    ...avisosDePartes.map((a) => a.mensagem),
  ];
  const blocoAvisosConferencia =
    avisosConferencia.length > 0 ? (
      <div
        className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
        data-aviso="conferencia-documentos"
      >
        <AlertTriangle className="mr-2 inline h-4 w-4" />
        Confira (não impede o envio):
        <ul className="mt-2 list-disc space-y-1 pl-6">
          {avisosConferencia.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </div>
    ) : null;
  // Docs "pessoal" (RG/CPF/Certidão/Comprovante) contam uma vez por comprador/vendedor ativo —
  // os "imovel"/"outros" continuam contando uma vez só, mantendo em sincronia com validarProntaParaRevisao.
  const pessoalObrigatoriosCount = DOC_TYPES.filter(
    (t) => t.obrigatorio && t.grupo === "pessoal",
  ).length;
  const outrosObrigatoriosCount = DOC_TYPES.filter(
    (t) => t.obrigatorio && t.grupo !== "pessoal",
  ).length;
  const totalChecks =
    CHECKS_NAO_DOCUMENTAIS.length +
    totalChecksEmail(sale, parties) +
    pessoalObrigatoriosCount * partesComExigenciaPessoal(parties, docs).length +
    outrosObrigatoriosCount;
  const progress = Math.round(((totalChecks - pendencias.length) / totalChecks) * 100);
  const requiredTypes = DOC_TYPES.map((d) => d.key);
  const docsApproved = requiredTypes.filter((t) =>
    docs.some((d) => d.tipo === t && d.status === "aprovado"),
  ).length;
  // Gestor só manda pro jurídico com todo documento obrigatório já aprovado (não só enviado) —
  // sem isso, ficava aberto aprovar a venda inteira sem ter revisado nenhum documento de fato.
  // Exceção: venda do próprio gestor/TL (docsDoProprioGestor) — enviados bastam.
  const docsPendentesAprovacao = validarDocsAprovadosParaJuridico(
    parties,
    docs,
    docsDoProprioGestor,
  );
  const pendenciasPagamento = validarComposicaoPagamento(sale, payment);

  // ---- Resumo (buffered) save ----
  const updResumo = (patch: Partial<SaleRow>) => {
    setFormSale((f) => ({ ...f, ...patch }));
    setDirtyResumo(true);
    setResumoSaveFailed(false);
  };

  const solicitarRemocaoParcela = (parcela: 2 | 3) => {
    const preenchida =
      parcela === 2
        ? formSale.previsao_recebimento2_valor != null ||
          !!formSale.previsao_recebimento2_data ||
          !!formSale.previsao_recebimento2_forma ||
          formSale.previsao_recebimento3_valor != null ||
          !!formSale.previsao_recebimento3_data ||
          !!formSale.previsao_recebimento3_forma
        : formSale.previsao_recebimento3_valor != null ||
          !!formSale.previsao_recebimento3_data ||
          !!formSale.previsao_recebimento3_forma;
    if (preenchida) setPendingParcelaRemoval(parcela);
    else if (parcela === 2) removerParcela2Recebimento();
    else removerParcela3Recebimento();
  };

  const removerParcela2Recebimento = () => {
    const parcela3Preenchida =
      formSale.previsao_recebimento3_valor != null ||
      !!formSale.previsao_recebimento3_data ||
      !!formSale.previsao_recebimento3_forma;
    if (parcela3Preenchida) {
      // Mantém a sequência das parcelas: a 3ª ocupa o lugar da 2ª antes de a 3ª ser limpa.
      updResumo({
        previsao_recebimento2_valor: formSale.previsao_recebimento3_valor ?? null,
        previsao_recebimento2_data: formSale.previsao_recebimento3_data ?? null,
        previsao_recebimento2_forma: formSale.previsao_recebimento3_forma ?? "",
        previsao_recebimento3_valor: null,
        previsao_recebimento3_data: null,
        previsao_recebimento3_forma: "",
      });
      setShowParcela2Recebimento(true);
      setShowParcela3Recebimento(false);
    } else {
      updResumo({
        previsao_recebimento2_valor: null,
        previsao_recebimento2_data: null,
        previsao_recebimento2_forma: "",
      });
      setShowParcela2Recebimento(false);
      setShowParcela3Recebimento(false);
    }
  };

  const removerParcela3Recebimento = () => {
    updResumo({
      previsao_recebimento3_valor: null,
      previsao_recebimento3_data: null,
      previsao_recebimento3_forma: "",
    });
    setShowParcela3Recebimento(false);
  };

  const setParceriaExternaLado = (lado: "captador" | "vendedor", ativa: boolean) => {
    const sufixo = lado === "captador" ? "captador" : "vendedor";
    updResumo({
      [`parceria_externa_${lado === "captador" ? "captacao" : "venda"}`]: ativa,
      ...(ativa
        ? {
            [`corretor_${sufixo}`]: null,
            [`corretor_${sufixo}_id`]: null,
            [`lider_${sufixo}_nome`]: null,
            [`lider_${sufixo}_id`]: null,
            [`indicador_${sufixo}`]: null,
            [`indicador_${sufixo}_id`]: null,
            [`valor_comissao_${sufixo}`]: null,
            [`valor_comissao_lider_${sufixo}`]: null,
            [`valor_comissao_indicador_${sufixo}`]: null,
          }
        : {}),
    });
    if (ativa) {
      setFormExtras((rows) =>
        rows.filter((r) => r.lado !== lado && r.papel !== `corretor_${sufixo}`),
      );
      setDirtyExtras(true);
      // Os dados da parceria agora ficam dentro do lado externo (bloco Equipe). Ligar a chave já
      // abre os campos com o tipo padrão; o usuário troca para "Outra unidade RE/MAX" se for o caso.
      if (!formSale.parceria_tipo) updResumo({ parceria_tipo: "imobiliaria_externa" });
    } else {
      const outroLadoExterno =
        lado === "captador"
          ? !!formSale.parceria_externa_venda
          : !!formSale.parceria_externa_captacao;
      // Parceria é de um lado só: desligar a chave limpa os dados do parceiro (salvo venda antiga
      // com os dois lados marcados, onde a parceria continua valendo para o outro lado).
      if (!outroLadoExterno) applyParceriaTipo(null);
    }
  };
  const COMISSAO_ROLES = ["captador", "vendedor"] as const;
  type ComissaoRole = (typeof COMISSAO_ROLES)[number];
  // Imobiliária = total menos captador, vendedor e a parceria externa (quando houver — o valor dela
  // sai da fatia da imobiliária, já que é quem paga o parceiro externo). Indicador/líder do
  // captador/vendedor NÃO descontam daqui — a comissão de cada um sai de dentro da fatia do próprio
  // lado (captador ou vendedor), não são uma 3ª fatia do total.
  // "key in patch" em vez de "patch[key] ?? formSale[key]": quando o usuário limpa um campo (R$
  // vazio vira null), o patch traz null de propósito — "??" trataria esse null como "não veio
  // nada" e voltaria pro valor antigo do formSale, fazendo o recálculo ignorar a limpeza.
  // Fórmula em src/lib/sale-financial-calc.ts (testada em sale-financial-calc.test.ts) — wrapper só
  // pra manter a assinatura de 1 argumento já usada em todos os call sites abaixo.
  const recalcImobiliaria = (patch: Record<string, unknown>) =>
    recalcImobiliariaCalc(patch, formSale);
  // Preenchimento livre: o gestor digita só o valor em R$ de cada lado, sem trava contra o outro
  // lado. A única regra ("não pode ultrapassar o total") vira aviso (soma > total) e bloqueia só o
  // avanço da venda pro jurídico (ver comissaoExcedida/confirmApproveJuridico), não a digitação em
  // si. O percentual continua calculado e salvo por baixo dos panos (usado nos relatórios), só não
  // tem mais campo próprio pra editar direto.
  const applyComissaoValor = (role: ComissaoRole, v: number | null) => {
    const total = Number(formSale.valor_total_comissao ?? 0);
    const valor = v;
    const p =
      total > 0 && valor != null
        ? Number(((valor / total) * 100).toFixed(3))
        : (formSale[`percentual_comissao_${role}`] ?? null);
    const patch: SalePatch = {
      [`valor_comissao_${role}`]: valor,
      [`percentual_comissao_${role}`]: p,
    };
    patch.valor_comissao_imobiliaria = recalcImobiliaria(patch);
    updResumo(patch);
  };
  // Parceria externa (imobiliária de fora ou outra unidade RE/MAX): % calculado sobre o VALOR
  // NEGOCIADO (preço de venda) — mesma convenção do % da REMAX, não sobre o valor total da
  // comissão. O valor sai da fatia da imobiliária (recalcImobiliaria), por isso todo lugar que muda
  // parceria_valor também recalcula valor_comissao_imobiliaria.
  const applyParceriaPercentual = (raw: string) => {
    const p = raw ? Number(raw) : null;
    const negociado = Number(formSale.valor_negociado ?? 0);
    const valor = p != null && negociado > 0 ? Number(((p / 100) * negociado).toFixed(2)) : null;
    const patch: SalePatch = { parceria_percentual: p, parceria_valor: valor };
    patch.valor_comissao_imobiliaria = recalcImobiliaria(patch);
    updResumo(patch);
  };
  const applyParceriaValor = (v: number | null) => {
    const negociado = Number(formSale.valor_negociado ?? 0);
    const p =
      v != null && negociado > 0
        ? Number(((v / negociado) * 100).toFixed(3))
        : (formSale.parceria_percentual ?? null);
    const patch: SalePatch = { parceria_valor: v, parceria_percentual: p };
    patch.valor_comissao_imobiliaria = recalcImobiliaria(patch);
    updResumo(patch);
  };
  const applyParceriaTipo = (v: string | null) => {
    if (!v) {
      const patch: SalePatch = {
        parceria_tipo: null,
        parceria_nome: null,
        parceria_email: null,
        parceria_cpf_cnpj: null,
        parceria_percentual: null,
        parceria_valor: null,
        parceria_banco: null,
        parceria_agencia: null,
        parceria_conta: null,
        parceria_pix: null,
        parceria_creci_tipo: null,
        parceria_creci: null,
        parceria_observacoes: null,
      };
      patch.valor_comissao_imobiliaria = recalcImobiliaria(patch);
      updResumo(patch);
      return;
    }
    updResumo({ parceria_tipo: v });
  };
  // Royalty da REMAX: % calculado sobre o VALOR NEGOCIADO (preço de venda), igual à convenção real
  // de mercado (comissão também é cotada como % do valor negociado, ex.: 6% total, 3%/3% por lado)
  // — não sobre o valor total da comissão. O valor em R$ sai da fatia da imobiliária só na hora de
  // mostrar "Valor para a imobiliária" (mesmo tratamento de líder/indicador por lado).
  const applyRemaxPercentual = (raw: string) => {
    const p = raw ? Number(raw) : null;
    const negociado = Number(formSale.valor_negociado ?? 0);
    const valor = p != null && negociado > 0 ? Number(((p / 100) * negociado).toFixed(2)) : null;
    updResumo({ percentual_remax: p, valor_remax: valor });
  };
  const applyRemaxValor = (v: number | null) => {
    const negociado = Number(formSale.valor_negociado ?? 0);
    const p =
      v != null && negociado > 0
        ? Number(((v / negociado) * 100).toFixed(3))
        : (formSale.percentual_remax ?? null);
    updResumo({ valor_remax: v, percentual_remax: p });
  };
  // Único ponto que muda "Valor negociado" — antes o campo só atualizava a si mesmo (onChange direto
  // pra updResumo), deixando comissão/parceria/REMAX presas no valor em reais calculado sobre o preço
  // ANTERIOR sempre que só o negociado mudava sem o gestor tocar em cada percentual de novo.
  // Regra 1 (não muda o comportamento das outras regras de composição): o percentual que o usuário
  // digitou continua o mesmo, só o valor em reais é recalculado em cima do novo negociado — igual à
  // convenção já usada em applyRemax*/applyParceria* (percentual sobre o negociado, não sobre o total
  // da comissão). Capitador/vendedor/indicador/líder nunca são tocados aqui: são valores em reais
  // digitados direto, sem percentual vinculado ao negociado (regras 2/3/6).
  // Aviso embaixo do campo enquanto o valor digitado está fora da faixa (mesma regra do salvar).
  // Só aparece quando o negociado/anunciado foi mexido nesta edição.
  const avisoValorNegociado =
    (formSale.valor_negociado ?? null) !== (sale?.valor_negociado ?? null) ||
    (formSale.valor_anunciado ?? null) !== (sale?.valor_anunciado ?? null)
      ? erroValorNegociado(formSale.valor_negociado, formSale.valor_anunciado)
      : null;
  const applyValorNegociado = (v: number | null) => {
    if (locked) {
      toast.error(
        "A Ocorrência desta venda está concluída ou travada pelo financeiro — reabra antes de alterar o valor negociado. Comissão, parceria e REMAX não são recalculados automaticamente numa venda fechada, pra não mudar valor já pago silenciosamente.",
      );
      return;
    }
    updResumo(calcularPatchValorNegociado(formSale, v));
  };
  // Líquido do captador/vendedor e valor da imobiliária não são mais calculados aqui — vêm de
  // calcular_distribuicao_venda() (RPC, ver `distribuicao` carregado no load() da página), a mesma
  // fonte usada pela aba Ocorrência. Isso evita as duas telas divergirem quando a fórmula mudar.
  const baseParaOrigem = (origem: string) => {
    if (origem === "captador") return Number(formSale.valor_comissao_captador ?? 0);
    if (origem === "vendedor") return Number(formSale.valor_comissao_vendedor ?? 0);
    // "imobiliaria": base BRUTA (saldo inicial, antes de gestor/team leader/outros extras — regra
    // "não calcule percentual sobre saldo já reduzido") — vem de calcular_distribuicao_venda(), a
    // mesma fonte da tela e da Ocorrência. Nunca o campo legado valor_comissao_imobiliaria: ele não
    // considera percentual_remax e ficava divergente do saldo realmente exibido.
    return Number(distribuicao?.saldo_inicial_imobiliaria ?? 0);
  };
  const updExtra = (rowId: string, patch: Partial<EditableExtra>) => {
    setFormExtras((rows) =>
      rows.map((r) => {
        if (r.id !== rowId) return r;
        const merged = { ...r, ...patch };
        // Gestor/Team Leader têm origem obrigatória "imobiliaria" (regra 4) — nunca editável pra
        // captador/vendedor, mesmo que algum patch tente mudar isso.
        if (merged.papel === "gestor" || merged.papel === "team_leader")
          merged.origem = "imobiliaria";
        const base = baseParaOrigem(merged.origem ?? "imobiliaria");
        if ("percentual" in patch) {
          const p = patch.percentual == null ? null : Number(patch.percentual);
          const valor = p != null && base > 0 ? Number(((p / 100) * base).toFixed(2)) : null;
          merged.percentual = p;
          merged.valor = valor;
        } else if ("valor" in patch) {
          const valor = patch.valor;
          const p =
            valor != null && base > 0
              ? Number(((valor / base) * 100).toFixed(3))
              : (merged.percentual ?? null);
          merged.valor = valor;
          merged.percentual = p;
        } else if ("origem" in patch) {
          merged.valor =
            merged.percentual != null && base > 0
              ? Number(((Number(merged.percentual) / 100) * base).toFixed(2))
              : base > 0
                ? merged.valor
                : null;
        }
        return merged;
      }),
    );
    setDirtyExtras(true);
  };
  const addExtra = () => {
    setFormExtras((rows) => [
      ...rows,
      {
        id: `new-${crypto.randomUUID()}`,
        sale_id: id,
        nome: "",
        papel: null,
        origem: "imobiliaria",
        percentual: null,
        valor: null,
        _new: true,
      },
    ]);
    setDirtyExtras(true);
  };
  // Atalho pra "mais um captador/vendedor": mesma linha de sale_commission_extras, só pré-preenchida
  // com o papel certo — origem="imobiliaria" (desconta de "Valor para a imobiliária", não da fatia
  // do corretor principal — o "outro" corretor é pago pelo escritório, não divide o corretor
  // principal), mesmo tratamento de gestor/team leader extra.
  const addCoCorretor = (role: "captador" | "vendedor") => {
    setFormExtras((rows) => [
      ...rows,
      {
        id: `new-${crypto.randomUUID()}`,
        sale_id: id,
        nome: "",
        papel: role === "captador" ? "corretor_captador" : "corretor_vendedor",
        origem: "imobiliaria",
        percentual: null,
        valor: null,
        _new: true,
      },
    ]);
    setDirtyExtras(true);
  };
  // Mesmo atalho, mas pro botão "+ Outro Gestor/Team Leader" da tela Equipe — já entra marcado com o
  // lado (capta separa visualmente por card), mas sem papel definido ainda: só vira 'gestor' ou
  // 'team_leader' quando a pessoa escolhe alguém no Select da linha (ver onValueChange no card).
  const addLiderLado = (lado: "captador" | "vendedor") => {
    setFormExtras((rows) => [
      ...rows,
      {
        id: `new-${crypto.randomUUID()}`,
        sale_id: id,
        nome: "",
        papel: null,
        origem: "imobiliaria",
        percentual: null,
        valor: null,
        lado,
        _new: true,
      },
    ]);
    setDirtyExtras(true);
  };
  const delExtra = (rowId: string) => {
    setFormExtras((rows) => rows.filter((r) => r.id !== rowId));
    setDirtyExtras(true);
  };
  // Garante que nada digitado em qualquer etapa fica pra trás antes de mudar o status (enviar
  // pra outro papel). Sem isso, um campo preenchido mas ainda não salvo — o autosave ainda não
  // tinha disparado, ou a pessoa clicou direto num botão do topo (ex.: "Enviar ao gestor") sem
  // passar pela troca de aba que aciona o save — sumia quando a venda passava adiante.
  const flushAllDirty = async (): Promise<boolean> => {
    // Avanço explícito também reconcilia a ocorrência depois de reload, sem edição nova.
    if (!(await saveResumo())) return false;
    for (const key of Object.keys(dirtyMap)) {
      if (!dirtyMap[key]) continue;
      const fn = saversRef.current[key];
      if (fn) {
        const ok = await fn();
        if (!ok) return false;
      }
    }
    return true;
  };

  // sales.status + sale_status_history + activity_logs são gravados atomicamente dentro do RPC
  // change_sale_status (mesma transação, tudo ou nada) — antes eram 3 chamadas soltas do client, e
  // uma falha no meio (rede caiu) deixava o status mudado sem o registro de auditoria correspondente,
  // sem erro visível pra ninguém. Notificação in-app e WhatsApp continuam fora da transação de
  // propósito (são efeitos colaterais não-críticos, não faz sentido travar a troca de status por eles) —
  // as duas saem juntas de notifySaleStatusChange, que já calcula quem precisa saber (sua vez / toda
  // atualização) e cobre o corretor e o gestor da equipe sem precisar de nenhuma chamada extra aqui.
  const changeStatus = async (next: SaleStatus, motivo?: string) => {
    if (!(await flushAllDirty())) return;
    // Marcar o contrato e preparar a ocorrência precisam ser uma única transação. Antes eram duas
    // RPCs: se a segunda falhasse, a venda ficava presa em contrato_assinado e o erro era descartado.
    const { error } =
      next === "contrato_assinado"
        ? await supabase.rpc("marcar_contrato_assinado_e_criar_ocorrencia", { _sale_id: id })
        : await supabase.rpc("change_sale_status", {
            _sale_id: id,
            _new_status: next,
            _motivo: motivo,
          });
    if (error) {
      // Trava de campo do banco (ex.: Mídia, errcode 23514): leva até o campo em vez de só avisar.
      if (!tratarErroDeCampo(error)) toast.error(mensagemErro(error));
      load(); // reconcilia a tela com o que realmente ficou salvo — a troca é atômica, então nada mudou
      return;
    }
    if (next === "contrato_assinado") {
      // As duas etapas já foram confirmadas atomicamente no banco; notifica apenas o status final.
      notifySaleStatusChange({ data: { saleId: id, status: "ocorrencia_pendente" } }).catch(
        () => {},
      );
    } else {
      notifySaleStatusChange({ data: { saleId: id, status: next, motivo } }).catch(() => {});
    }
    const finalStatus = next === "contrato_assinado" ? "ocorrencia_pendente" : next;
    toast.success(`Status alterado para "${STATUS_LABEL[finalStatus]}"`);
    load();
  };

  // Ocorrência só vai ao financeiro com Mídia preenchida (o banco também trava). Lê o valor já salvo,
  // depois de gravar o que estiver pendente, e leva o gestor de volta à aba Ocorrência se faltar.
  const enviarOcorrenciaFinanceiro = async () => {
    if (!(await flushAllDirty())) return;
    const { data: occMidia } = await supabase
      .from("occurrences")
      .select("midia")
      .eq("sale_id", id)
      .maybeSingle();
    if (occMidia && !midiaPreenchida(occMidia.midia)) {
      void levarAoCampo("occ_midia");
      toast.error(MIDIA_OCORRENCIA_OBRIGATORIA_MSG, {
        description: "Falta preencher Mídia, na etapa Ocorrência. Já abrimos ela para você.",
        duration: 10000,
      });
      return;
    }
    await changeStatus("ocorrencia_analise_financeiro");
  };

  const contratoDocs = docs.filter((d) => d.tipo === "contrato");
  const contratoAssinadoDocs = docs.filter((d) => d.tipo === "contrato_assinado");
  const certidoesJuridicoDocs = docs.filter((d) => d.tipo === "certidao_juridico");

  // Atalho pra abrir o contrato direto do topo da página — sem isso o contrato só existia
  // dentro de Documentos > Outros, e quem recebia a venda de volta (gestor/corretor) tinha
  // que caçar em qual aba/bloco ele tinha sido anexado.
  const abrirContratoRapido = async (doc: DisplayDocument) => {
    const { data, error } = await supabase.storage
      .from("sale-documents")
      .createSignedUrl(doc.storage_path, 300);
    if (error || !data) {
      toast.error("Falha ao gerar link do contrato");
      return;
    }
    window.open(data.signedUrl, "_blank");
  };

  // Pula direto pro bloco "Certidões (Jurídico)" dentro de Documentos — sem isso o jurídico tinha
  // que ir em Documentos e descer até o último bloco pra achar onde subir as certidões.
  const irParaCertidoes = () => {
    setStep("documentos");
    setDocParte("juridico");
    requestAnimationFrame(() => {
      document
        .getElementById("venda-wizard")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const marcarContratoAssinado = async () => {
    if (contratoAssinadoDocs.length === 0) {
      toast.error("Suba o contrato assinado antes de marcar como assinado.");
      return;
    }
    await changeStatus("contrato_assinado");
  };

  const openContratoDialog = () => {
    setContratoFile(null);
    setContratoFaltaDoc(!!sale.contrato_pendencia_descricao);
    setContratoFaltaDocDesc(sale.contrato_pendencia_descricao ?? "");
    setContratoLiberaAssinatura(sale.contrato_libera_assinatura ?? true);
    setContratoDialogOpen(true);
  };

  // Anexar o contrato NÃO envia a venda ao gestor sozinho — o jurídico confere o arquivo
  // e só então clica em "Enviar ao gestor" (botão separado, fora deste dialog). A sinalização de
  // pendência/liberação de assinatura pode ser salva mesmo sem trocar o arquivo (ex.: já tinha
  // contrato anexado e o jurídico só quer atualizar o aviso pro gestor).
  const uploadContrato = async () => {
    if (!contratoFile && contratoDocs.length === 0) {
      toast.error("Selecione o arquivo do contrato.");
      return;
    }
    if (contratoFaltaDoc && !contratoFaltaDocDesc.trim()) {
      toast.error("Descreva o que está faltando.");
      return;
    }
    setContratoUploading(true);
    try {
      if (contratoFile) {
        const ext = contratoFile.name.split(".").pop();
        const path = await storageOrganizationPath(
          `${id}/outros/contrato/${crypto.randomUUID()}.${ext}`,
        );
        const { error: upErr } = await supabase.storage
          .from("sale-documents")
          .upload(path, contratoFile, { upsert: false });
        if (upErr) {
          toast.error(mensagemErro(upErr, "Falha no upload. Tente de novo."));
          return;
        }
        const { error: insErr } = await supabase.from("sale_documents").insert({
          sale_id: id,
          tipo: "contrato",
          parte: "outros",
          storage_path: path,
          file_name: contratoFile.name,
          uploaded_by: user!.id,
          status: "enviado",
        });
        if (insErr) {
          toast.error(mensagemErro(insErr));
          return;
        }
        await supabase.from("activity_logs").insert({
          sale_id: id,
          autor_id: user!.id,
          acao: "document_uploaded",
          payload: { tipo: "contrato", parte: "outros" },
        });
      }
      const pendenciaDesc = contratoFaltaDoc ? contratoFaltaDocDesc.trim() : null;
      // RPC em vez de update direto: gestor e jurídico precisam poder ajustar a pendência/liberação
      // de assinatura em qualquer etapa do contrato (não só em_elaboracao_contrato), e o jurídico
      // não tem permissão geral de editar a venda fora da janela dele — a função faz essa checagem
      // à parte, sem abrir edição geral da venda pra ele.
      const { error: updErr } = await supabase.rpc("update_contrato_pendencia", {
        _sale_id: id,
        _pendencia_descricao: pendenciaDesc ?? "",
        _libera_assinatura: contratoLiberaAssinatura,
      });
      if (updErr) {
        toast.error(mensagemErro(updErr));
        return;
      }
      await supabase.from("activity_logs").insert({
        sale_id: id,
        autor_id: user!.id,
        acao: "contrato_pendencia_atualizada",
        payload: { pendencia: pendenciaDesc, libera_assinatura: contratoLiberaAssinatura },
      });
      toast.success(contratoFile ? "Contrato anexado" : "Informações salvas");
      setContratoDialogOpen(false);
      setContratoFile(null);
      load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao enviar contrato"));
    } finally {
      setContratoUploading(false);
    }
  };
  const enviarContratoAoGestor = async () => {
    if (contratoDocs.length === 0) {
      toast.error("Anexe o contrato antes de enviar ao gestor.");
      return;
    }
    // Se o jurídico já sinalizou a pendência (documento faltando) ao anexar o contrato, isso vale
    // como o aviso — não precisa também travar o envio. A trava de certidão é só pra pegar quem
    // esqueceu de anexar sem avisar nada.
    if (certidoesJuridicoDocs.length === 0 && !sale.contrato_pendencia_descricao) {
      toast.error(
        "Anexe ao menos uma certidão antes de enviar ao gestor (ou sinalize a pendência ao anexar o contrato).",
      );
      return;
    }
    await changeStatus("contrato_conferencia_gestor");
  };

  // Subir o contrato assinado NÃO conclui a etapa sozinho — o gestor confere o arquivo
  // e só então clica em "Marcar contrato assinado" (botão separado, fora deste dialog).
  const uploadContratoAssinado = async () => {
    if (!contratoAssinadoFile) {
      toast.error("Selecione o arquivo do contrato assinado.");
      return;
    }
    setContratoAssinadoUploading(true);
    try {
      const ext = contratoAssinadoFile.name.split(".").pop();
      const path = await storageOrganizationPath(
        `${id}/outros/contrato_assinado/${crypto.randomUUID()}.${ext}`,
      );
      const { error: upErr } = await supabase.storage
        .from("sale-documents")
        .upload(path, contratoAssinadoFile, { upsert: false });
      if (upErr) {
        toast.error(mensagemErro(upErr, "Falha no upload. Tente de novo."));
        return;
      }
      const { error: insErr } = await supabase.from("sale_documents").insert({
        sale_id: id,
        tipo: "contrato_assinado",
        parte: "outros",
        storage_path: path,
        file_name: contratoAssinadoFile.name,
        uploaded_by: user!.id,
        status: "enviado",
      });
      if (insErr) {
        toast.error(mensagemErro(insErr));
        return;
      }
      await supabase.from("activity_logs").insert({
        sale_id: id,
        autor_id: user!.id,
        acao: "document_uploaded",
        payload: { tipo: "contrato_assinado", parte: "outros" },
      });
      toast.success("Contrato assinado anexado");
      setContratoAssinadoDialogOpen(false);
      setContratoAssinadoFile(null);
      load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao enviar contrato assinado"));
    } finally {
      setContratoAssinadoUploading(false);
    }
  };

  const openReturnDialog = (target: SaleStatus) => {
    setReturnTarget(target);
    setReturnMotivo("");
    setReturnOpen(true);
  };
  const submitReturn = async () => {
    if (!returnMotivo.trim()) {
      toast.error("Motivo é obrigatório");
      return;
    }
    await changeStatus(returnTarget, returnMotivo);
    await supabase
      .from("sale_comments")
      .insert({ sale_id: id, autor_id: user!.id, escopo: "revisao", texto: returnMotivo });
    setReturnOpen(false);
  };

  const openArchiveDialog = (target: "arquivada" | "cancelada") => {
    setArchiveTarget(target);
    setArchiveMotivo("");
    setArchiveOpen(true);
  };
  const submitArchive = async () => {
    if (!archiveMotivo.trim()) {
      toast.error("Motivo é obrigatório");
      return;
    }
    if (archiveTarget === "cancelada") {
      // Cancelamento pela RPC própria (plataforma ou administrador da imobiliária; motivo e histórico
      // gravados no banco). A RPC antiga
      // change_sale_status recusa 'cancelada' desde a fase 2f.
      if (!(await flushAllDirty())) return;
      try {
        await cancelSale(id, archiveMotivo.trim(), isPlatformAdmin);
      } catch (err: unknown) {
        toast.error(errorMessage(err, "Falha ao cancelar venda"));
        load();
        return;
      }
      notifySaleStatusChange({
        data: { saleId: id, status: "cancelada", motivo: archiveMotivo.trim() },
      }).catch(() => {});
      toast.success(`Status alterado para "${STATUS_LABEL.cancelada}"`);
      setArchiveOpen(false);
      load();
      return;
    }
    await changeStatus(archiveTarget, archiveMotivo);
    setArchiveOpen(false);
  };
  // ---- Levar ao campo que falta (pedido de Denis 08/10) ----
  // Abre a etapa/bloco/parte onde o campo fica, rola até ele, dá foco e contorna de vermelho.
  // As regras de pendência continuam em status.ts; aqui é só "onde fica" (pendencia-navegacao.ts).
  const levarAoCampo = async (campo: string): Promise<boolean> => {
    const destino = destinoDaPendencia(campo);
    if (!destino) return false;
    setReviewOpen(false);
    setApproveJuridicoOpen(false);
    if (campo === "midia" || campo === "midia_outro") setMostrarErroMidia(true);
    if (campo === "endereco") setMostrarErrosEndereco(true);
    if (campo === "ficha") setMostrarErrosFicha(true);
    // Sair da etapa atual pelo mesmo caminho do wizard: salva o que estiver pendente nela antes
    // (senão o conteúdo da etapa desmonta e uma edição ainda não salva se perderia).
    if (step !== destino.etapa && !(await onBeforeLeave(step))) return false;
    setStep(destino.etapa);
    if (destino.bloco) setActiveResumoBlock(destino.bloco);
    if (destino.etapa === "documentos" && destino.parte) setDocParte(destino.parte as DocParte);
    if (destino.etapa === "partes" && destino.parte)
      setPartesFoco({ papel: destino.parte, n: Date.now() });
    irParaCampo(destino.alvoId);
    return true;
  };
  /** Pendências → abre o primeiro campo e avisa o nome dele, onde fica e o que mais falta. */
  const barrarPorPendencias = (
    lista: Pendencia[],
    verbo: "preencher" | "aprovar" | "enviar" = "preencher",
  ): boolean => {
    const primeira = primeiraPendencia(lista);
    if (!primeira) return false;
    const msg = mensagemPendencias(lista, verbo);
    void levarAoCampo(primeira.pendencia.campo);
    if (msg) toast.error(msg.titulo, { description: msg.descricao, duration: 10000 });
    return true;
  };
  // Erro devolvido pelo banco (gatilhos/RPCs com errcode 23514): se for de um campo conhecido,
  // leva até ele em vez de só mostrar o texto.
  const tratarErroDeCampo = (error: { code?: string; message?: string }): boolean => {
    const campo = campoDoErroBanco(error);
    const destino = campo ? destinoDaPendencia(campo) : null;
    if (!campo || !destino) return false;
    void levarAoCampo(campo);
    toast.error(mensagemErro(error), {
      description: `Falta preencher ${destino.campoLabel}. Já abrimos o campo para você.`,
      duration: 10000,
    });
    return true;
  };
  // O que trava o envio, com o que está digitado agora (o Resumo salva com alguns segundos de atraso).
  const pendenciasAtuais = (): Pendencia[] =>
    validarProntaParaRevisao({ ...sale, ...formSale } as SaleRow, parties, payment, docs);
  /** Item de lista de pendências: clicável quando sabemos onde o campo fica. */
  const pendenciaClicavel = (p: Pendencia) =>
    destinoDaPendencia(p.campo) ? (
      <button
        type="button"
        data-pendencia={p.campo}
        className="text-left underline decoration-dotted underline-offset-2 hover:decoration-solid"
        onClick={() => void levarAoCampo(p.campo)}
      >
        {p.mensagem}
      </button>
    ) : (
      <span>{p.mensagem}</span>
    );
  const attemptSendForReview = () => {
    if (barrarPorPendencias(pendenciasAtuais())) return;
    setReviewOpen(true);
  };
  const confirmSendForReview = async () => {
    if (barrarPorPendencias(pendenciasAtuais())) return;
    // Dono também é gestor/team leader: em vez de ir para "enviada_revisao" (que ele mesmo teria que
    // revisar), já checa aqui o que "Aprovar p/ jurídico" checaria e manda direto pro jurídico.
    if (envioDiretoJuridico) {
      if (barrarPorPendencias(pendenciasPagamento)) return;
      if (barrarPorPendencias(docsPendentesAprovacao, docsDoProprioGestor ? "enviar" : "aprovar"))
        return;
      if (distribuicao && !distribuicao.calculo_valido) {
        toast.error(
          `Não é possível enviar ao jurídico: ${(distribuicao.inconsistencias ?? []).join("; ")}`,
        );
        return;
      }
      setReviewOpen(false);
      await changeStatus("aprovada_gestor");
      return;
    }
    setReviewOpen(false);
    await changeStatus("enviada_revisao");
  };

  const attemptApproveJuridico = () => setApproveJuridicoOpen(true);
  const confirmApproveJuridico = async () => {
    if (barrarPorPendencias(pendenciasPagamento)) return;
    if (barrarPorPendencias(docsPendentesAprovacao, docsDoProprioGestor ? "enviar" : "aprovar"))
      return;
    // Checagem completa (líquidos negativos, indicador/gestor/parceria excedendo, etc.) — o banco
    // bloqueia isso de qualquer forma (trigger em change_sale_status), mas checar aqui primeiro evita
    // a viagem ao servidor e mostra a mensagem específica na hora, sem travar a digitação da Resumo.
    if (distribuicao && !distribuicao.calculo_valido) {
      toast.error(
        `Não é possível enviar ao jurídico: ${(distribuicao.inconsistencias ?? []).join("; ")}`,
      );
      return;
    }
    setApproveJuridicoOpen(false);
    await changeStatus("aprovada_gestor");
  };

  // Wizard: on leaving a step, run its saver if dirty
  const onBeforeLeave = async (from: string): Promise<boolean> => {
    if (from === "resumo") {
      return await saveResumo();
    }
    if (dirtyMap[from]) {
      const fn = saversRef.current[from];
      if (fn) return await fn();
    }
    return true;
  };

  const currentDirty = step === "resumo" ? dirtyResumo || dirtyExtras : !!dirtyMap[step];

  // Atalho do aviso do Resumo: salva o que estiver pendente (mesmo caminho do wizard) e abre o quadro da
  // previsão na etapa 5.
  const irParaPrevisaoOcorrencia = async () => {
    if (step !== "ocorrencia" && !(await onBeforeLeave(step))) return;
    setStep("ocorrencia");
    irParaCampo(ALVO_PREVISAO_OCORRENCIA);
  };

  // "Voltar" também é uma saída da página — sem isso, dado digitado mas ainda não salvo
  // (autosave ainda não disparou) era perdido em silêncio ao clicar aqui.
  const handleVoltar = async () => {
    if (anyDirtyAnywhere) await flushAllDirty();
    if (typeof window !== "undefined" && window.history.length > 1 && document.referrer) {
      window.history.back();
      return;
    }
    router.navigate({ to: "/vendas" });
  };

  const canOccurrence = podeVerOcorrencia(status);
  const canOverview = podeVerResumoCompleto(status);
  const canEditOcorrencia = podeEditarOcorrencia({ isGestor, status, isFinanceiro, isAdminLike });
  // Só financeiro/admin/super admin finalizam a ocorrência — gestor pode editar a tabela de
  // comissão e mandar pro financeiro, mas não pode fechar a ocorrência sozinho, sem revisão.
  const canFinalizarOcorrencia = podeFinalizarOcorrencia(isFinanceiro, isAdminLike);
  const steps: WizardStep[] = [
    {
      key: "documentos",
      label: "1. Documentos",
      content: (
        <>
          {/* "Virou venda": origem e documentos da captação (apontados, sem cópia). */}
          <VendaOrigemCaptacao
            saleId={id}
            captureId={(sale as { exclusive_capture_id?: string | null }).exclusive_capture_id}
          />
          <DocumentsPanel
            saleId={id}
            saleStatus={status}
            docs={docs}
            parties={parties}
            editable={editable}
            canModerate={
              isGestor || (isJuridico && !["enviada_revisao", "devolvida_ajuste"].includes(status))
            }
            canUseAi={isOwner}
            canManageContratos={isGestor || isJuridico || isFinanceiro}
            canUploadCertidoes={isJuridico && canUploadCertidoes}
            canManageCertidaoDrafts={isJuridico ? canUploadCertidoes : isGestor || isFinanceiro}
            canDownloadAll={podeBaixarDocumentosVenda({ podeVisualizar: true, status })}
            onChange={load}
            activeParte={docParte}
            onActiveParteChange={setDocParte}
            pedidoNovaParte={novaParteDocs}
            onPedidoNovaParteAtendido={() => setNovaParteDocs(null)}
          />
        </>
      ),
    },
    {
      key: "resumo",
      label: "2. Resumo",
      content: (
        // print:hidden — formulário de edição, não um relatório (o resumo pra imprimir é o modal
        // "Visão geral da venda", que já tem os mesmos dados num layout próprio pra impressão).
        <div className="space-y-4 print:hidden">
          {editable &&
            (resumoSaveFailed ? (
              <div role="alert" className="text-sm text-destructive">
                Salvamento/sincronização pendente. O salvamento automático está pausado.
                <Button variant="link" onClick={saveResumo} disabled={saving}>
                  Tentar salvar novamente
                </Button>
              </div>
            ) : (
              <AutosaveStatus saving={saving} dirty={dirtyResumo || dirtyExtras} />
            ))}
          <Wizard
            steps={[
              {
                key: "imovel",
                label: "Imóvel",
                content: (
                  <>
                    <SaleSection title="Imóvel">
                      <FieldGrid>
                        <Field id="campo-venda-imovel" label="ID do imóvel">
                          <Input
                            value={formSale.imovel_id ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ imovel_id: e.target.value })}
                          />
                        </Field>
                        <Field id="campo-venda-matricula" label="Matrícula">
                          <Input
                            value={formSale.matricula ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ matricula: e.target.value })}
                          />
                          {(() => {
                            const a = avisoMatriculaDivergente(formSale.matricula, extracoesVenda);
                            return a ? (
                              <p
                                className="mt-1 flex items-start gap-1.5 text-xs text-amber-700"
                                data-aviso="matricula-divergente"
                              >
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                Diferente do nº lido na matrícula enviada ({a.documento}). Confira.
                              </p>
                            ) : null;
                          })()}
                        </Field>
                        <Field label="IPTU">
                          <Input
                            value={formSale.iptu ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ iptu: e.target.value })}
                          />
                        </Field>
                        <Field label="Endereço do imóvel" colSpan={2}>
                          <Input
                            value={formSale.imovel_endereco ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ imovel_endereco: e.target.value })}
                          />
                        </Field>
                        <EnderecoPartesFields
                          value={formSale}
                          disabled={!editable}
                          onChange={(patch) => updResumo(patch)}
                          faltando={
                            mostrarErrosEndereco
                              ? enderecoFaltando(formSale as unknown as Record<string, unknown>)
                              : []
                          }
                        />
                        <FichaImovelFields
                          value={formSale as FichaVenda}
                          disabled={!editable}
                          onChange={(patch) => updResumo(patch as Partial<SaleRow>)}
                          sugestao={sugestaoFicha}
                          mostrarErros={mostrarErrosFicha}
                          confirmadaPorNome={fichaConfirmadaPor}
                        />
                        {/* "Código interno" saiu da tela (Denis, reunião 05/11: "não existe"). A
                            coluna sales.codigo_interno continua no banco e os valores antigos
                            seguem nos rótulos/relatórios. */}
                        <Field label="Tempo de venda (dias)">
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            value={formSale.tempo_venda_dias ?? ""}
                            disabled={!editable}
                            onChange={(e) =>
                              updResumo({
                                tempo_venda_dias: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            placeholder="Ex: 45"
                          />
                        </Field>
                        <Field
                          id="campo-venda-midia"
                          label="Mídia"
                          required
                          invalid={mostrarErroMidia && !midiaPreenchida(formSale.midia)}
                          errorText="Obrigatório para enviar a venda."
                        >
                          <Select
                            value={formSale.midia ?? "none"}
                            onValueChange={(v) =>
                              // Saiu de "Outro": o "Qual?" deixa de valer e é limpo junto.
                              updResumo(
                                v === MIDIA_OUTRO
                                  ? { midia: v }
                                  : { midia: v === "none" ? null : v, midia_outro_detalhe: null },
                              )
                            }
                            disabled={!editable}
                          >
                            <SelectTrigger
                              id="campo-midia-venda"
                              className={
                                mostrarErroMidia && !midiaPreenchida(formSale.midia)
                                  ? "border-destructive ring-1 ring-destructive/30"
                                  : undefined
                              }
                            >
                              <SelectValue placeholder="Selecione o canal" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">—</SelectItem>
                              {MIDIA_OPTIONS.map((m) => (
                                <SelectItem key={m.key} value={m.key}>
                                  {m.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        {formSale.midia === MIDIA_OUTRO && (
                          <Field
                            id="campo-venda-midia-outro"
                            label="Qual? (de onde veio o cliente)"
                            required
                            invalid={
                              mostrarErroMidia &&
                              !midiaOutroDetalheValido(formSale.midia_outro_detalhe)
                            }
                            errorText="Obrigatório para enviar a venda (pelo menos 3 letras)."
                          >
                            <Input
                              id="campo-midia-outro-venda"
                              value={formSale.midia_outro_detalhe ?? ""}
                              maxLength={MIDIA_OUTRO_DETALHE_MAX}
                              disabled={!editable}
                              onChange={(e) =>
                                updResumo({ midia_outro_detalhe: e.target.value || null })
                              }
                              placeholder="Ex.: Feirão, panfleto, cliente antigo"
                            />
                          </Field>
                        )}
                        <Field label="Descrição do imóvel (matrícula)" colSpan={2}>
                          <DescricaoMatricula
                            saleId={sale.id}
                            value={formSale.imovel_observacoes ?? null}
                            origem={sale.imovel_observacoes_origem}
                            editable={editable}
                            canCorrect={isJuridico || roles.includes("admin")}
                            onChange={(value) => updResumo({ imovel_observacoes: value })}
                            onSaved={load}
                          />
                        </Field>
                        <Field label="Observações gerais" colSpan={2}>
                          <Textarea
                            value={formSale.observacoes_gerais ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ observacoes_gerais: e.target.value })}
                          />
                        </Field>
                      </FieldGrid>
                    </SaleSection>
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("equipe")}
                      >
                        Próximo bloco <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </>
                ),
              },
              {
                key: "equipe",
                label: "Equipe",
                content: (
                  <>
                    <SaleSection title="Equipe">
                      {(() => {
                        // Corretor selecionado antes e depois marcado inativo (some de corretorOptions,
                        // que só lista ativos) — sem isso o Select ficava em branco e o Input de fallback
                        // não aparecia (só aparecia quando corretor_captador_id era vazio), escondendo o
                        // nome que continua salvo certinho no banco.
                        const captadorForaDaLista =
                          !!formSale.corretor_captador_id &&
                          !corretorOptions.some((o) => o.id === formSale.corretor_captador_id);
                        const vendedorForaDaLista =
                          !!formSale.corretor_vendedor_id &&
                          !corretorOptions.some((o) => o.id === formSale.corretor_vendedor_id);
                        const indicadorCaptadorForaDaLista =
                          !!formSale.indicador_captador_id &&
                          !indicadorOptions.some((o) => o.id === formSale.indicador_captador_id);
                        const indicadorVendedorForaDaLista =
                          !!formSale.indicador_vendedor_id &&
                          !indicadorOptions.some((o) => o.id === formSale.indicador_vendedor_id);
                        const outrosCaptadores = formExtras.filter(
                          (r) => r.papel === "corretor_captador",
                        );
                        const outrosVendedores = formExtras.filter(
                          (r) => r.papel === "corretor_vendedor",
                        );
                        const outrosLideresCaptador = formExtras.filter(
                          (r) =>
                            (r.papel === "gestor" ||
                              r.papel === "team_leader" ||
                              r.papel === null) &&
                            r.lado === "captador",
                        );
                        const outrosLideresVendedor = formExtras.filter(
                          (r) =>
                            (r.papel === "gestor" ||
                              r.papel === "team_leader" ||
                              r.papel === null) &&
                            r.lado === "vendedor",
                        );
                        const captacaoExterna = !!formSale.parceria_externa_captacao;
                        const vendaExterna = !!formSale.parceria_externa_venda;
                        const parceriaCampos = (
                          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50/60 p-3 dark:bg-amber-950/20">
                            <p className="mb-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                              Dados da parceria
                            </p>
                            <FieldGrid>
                              <Field label="Tipo de parceria">
                                <Select
                                  value={formSale.parceria_tipo ?? "imobiliaria_externa"}
                                  onValueChange={(v) => updResumo({ parceria_tipo: v })}
                                  disabled={!editable}
                                >
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {PARCERIA_TIPOS.map((t) => (
                                      <SelectItem key={t.key} value={t.key}>
                                        {t.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </Field>
                              {formSale.parceria_tipo && (
                                <>
                                  <Field label="Corretor(a) / Imobiliária parceira">
                                    <Input
                                      value={formSale.parceria_nome ?? ""}
                                      disabled={!editable}
                                      onChange={(e) => updResumo({ parceria_nome: e.target.value })}
                                    />
                                  </Field>
                                  <Field
                                    id="campo-venda-parceria_email"
                                    label="E-mail do parceiro"
                                    required
                                    invalid={
                                      !!formSale.parceria_email?.trim() &&
                                      !emailValido(formSale.parceria_email)
                                    }
                                    errorText="E-mail inválido"
                                    hint="Obrigatório: sem ele a venda não vai para revisão e o parceiro não pode assinar pela Clicksign."
                                  >
                                    <Input
                                      type="email"
                                      spellCheck={false}
                                      value={formSale.parceria_email ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_email: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="CPF/CNPJ">
                                    <Input
                                      value={formSale.parceria_cpf_cnpj ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_cpf_cnpj: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="Tipo de CRECI">
                                    <Select
                                      value={formSale.parceria_creci_tipo ?? "none"}
                                      disabled={!editable}
                                      onValueChange={(v) =>
                                        updResumo({ parceria_creci_tipo: v === "none" ? null : v })
                                      }
                                    >
                                      <SelectTrigger aria-label="Tipo de CRECI da parceria">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="none">Não informado</SelectItem>
                                        <SelectItem value="F">CRECI F (pessoa física)</SelectItem>
                                        <SelectItem value="J">CRECI J (pessoa jurídica)</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </Field>
                                  <Field label="Número do CRECI">
                                    <Input
                                      value={formSale.parceria_creci ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_creci: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="% Comissão">
                                    <Input
                                      type="number"
                                      step="0.001"
                                      value={formSale.parceria_percentual ?? ""}
                                      disabled={!editable}
                                      onChange={(e) => applyParceriaPercentual(e.target.value)}
                                    />
                                  </Field>
                                  <Field label="Valor da comissão (R$)">
                                    <CurrencyInput
                                      value={formSale.parceria_valor}
                                      disabled={!editable}
                                      onChange={applyParceriaValor}
                                    />
                                  </Field>
                                  <Field label="Banco">
                                    <Input
                                      value={formSale.parceria_banco ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_banco: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="Agência">
                                    <Input
                                      value={formSale.parceria_agencia ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_agencia: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="Conta">
                                    <Input
                                      value={formSale.parceria_conta ?? ""}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updResumo({ parceria_conta: e.target.value })
                                      }
                                    />
                                  </Field>
                                  <Field label="PIX">
                                    <Input
                                      value={formSale.parceria_pix ?? ""}
                                      disabled={!editable}
                                      onChange={(e) => updResumo({ parceria_pix: e.target.value })}
                                    />
                                  </Field>
                                </>
                              )}
                            </FieldGrid>
                            {formSale.parceria_tipo && (
                              <div className="mt-3">
                                <Field label="Observações da parceria">
                                  <Textarea
                                    aria-label="Observações da parceria"
                                    rows={3}
                                    maxLength={2000}
                                    value={formSale.parceria_observacoes ?? ""}
                                    disabled={!editable}
                                    onChange={(e) =>
                                      updResumo({ parceria_observacoes: e.target.value || null })
                                    }
                                  />
                                </Field>
                              </div>
                            )}
                          </div>
                        );
                        const parceriaSemLado =
                          !!formSale.parceria_tipo && !captacaoExterna && !vendaExterna;
                        return (
                          <div className="mb-4 grid gap-4 sm:grid-cols-2">
                            <div
                              className="rounded-lg border border-t-4 p-4"
                              style={{ borderTopColor: "var(--color-chart-1)" }}
                            >
                              <div
                                className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide"
                                style={{ color: "var(--color-chart-1)" }}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ background: "var(--color-chart-1)" }}
                                />
                                Corretores captadores
                              </div>
                              <Field label="Corretor captador">
                                <div className="flex flex-wrap items-center gap-2">
                                  {/* Só conta cadastrada e ativa — captador é sempre gente interna (regra: só
                            Parceria Externa pode ficar sem vínculo). A opção "Digitar nome" foi removida
                            de propósito; "foraDaLista" preserva o nome de quem já foi selecionado e depois
                            ficou inativo, sem permitir um NOVO vínculo manual. */}
                                  <Select
                                    value={formSale.corretor_captador_id || ""}
                                    onValueChange={(v) => {
                                      if (v === "none") {
                                        updResumo({
                                          corretor_captador_id: null,
                                          corretor_captador: null,
                                        });
                                        applyComissaoValor("captador", null);
                                        return;
                                      }
                                      const c = corretorOptions.find((o) => o.id === v);
                                      updResumo({
                                        corretor_captador_id: v || null,
                                        corretor_captador: c ? c.nome : null,
                                      });
                                    }}
                                    disabled={!editable || captacaoExterna}
                                  >
                                    <SelectTrigger className="w-56">
                                      <SelectValue placeholder="Selecione o corretor cadastrado" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {formSale.corretor_captador_id && (
                                        <SelectItem value="none">— (remover)</SelectItem>
                                      )}
                                      {captadorForaDaLista && formSale.corretor_captador_id && (
                                        <SelectItem value={formSale.corretor_captador_id}>
                                          {formSale.corretor_captador} (inativo)
                                        </SelectItem>
                                      )}
                                      {corretorOptions.map((c) => (
                                        <SelectItem key={c.id} value={c.id}>
                                          {c.nome}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </Field>
                              {outrosCaptadores.length > 0 && (
                                <div className="mt-3 space-y-2">
                                  {outrosCaptadores.map((r) => {
                                    const foraDaLista =
                                      !!r.user_id &&
                                      !corretorOptions.some((o) => o.id === r.user_id);
                                    return (
                                      <div key={r.id} className="flex flex-wrap items-center gap-2">
                                        <Select
                                          value={r.user_id || ""}
                                          onValueChange={(v) => {
                                            const c = corretorOptions.find((o) => o.id === v);
                                            updExtra(r.id, {
                                              user_id: v || null,
                                              nome: c ? c.nome : null,
                                            });
                                          }}
                                          disabled={!editable || captacaoExterna}
                                        >
                                          <SelectTrigger aria-label="Corretor" className="w-56">
                                            <SelectValue placeholder="Selecione o corretor cadastrado" />
                                          </SelectTrigger>
                                          <SelectContent>
                                            {foraDaLista && r.user_id && (
                                              <SelectItem value={r.user_id}>
                                                {r.nome} (inativo)
                                              </SelectItem>
                                            )}
                                            {corretorOptions.map((c) => (
                                              <SelectItem key={c.id} value={c.id}>
                                                {c.nome}
                                              </SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                        {editable && (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => delExtra(r.id)}
                                          >
                                            Remover
                                          </Button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {editable && !captacaoExterna && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="mt-3"
                                  onClick={() => addCoCorretor("captador")}
                                >
                                  <Plus className="mr-1 h-4 w-4" />
                                  Outro captador
                                </Button>
                              )}
                              {liderOptionsTodos.length > 0 && (
                                <div className="mt-4 border-t pt-3">
                                  <Field label="Gestor/Team Leader do captador">
                                    <Select
                                      value={formSale.lider_captador_id || "none"}
                                      onValueChange={(v) => {
                                        const l = opcoesLider(
                                          formSale.lider_captador_id,
                                          formSale.lider_captador_nome,
                                        ).find((o) => o.id === v);
                                        updResumo({
                                          lider_captador_id: v === "none" ? null : v,
                                          lider_captador_nome: l ? l.nome : null,
                                        });
                                      }}
                                      disabled={!editable || captacaoExterna}
                                    >
                                      <SelectTrigger className="w-56">
                                        <SelectValue placeholder="Selecione" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="none">—</SelectItem>
                                        <SelectGroup>
                                          <SelectLabel>Gestores e líderes de equipe</SelectLabel>
                                          {opcoesLider(
                                            formSale.lider_captador_id,
                                            formSale.lider_captador_nome,
                                          ).map((l) => (
                                            <SelectItem key={l.id} value={l.id}>
                                              {l.nome}
                                            </SelectItem>
                                          ))}
                                        </SelectGroup>
                                      </SelectContent>
                                    </Select>
                                  </Field>
                                  {outrosLideresCaptador.length > 0 && (
                                    <div className="mt-3 space-y-2">
                                      {outrosLideresCaptador.map((r) => (
                                        <div
                                          key={r.id}
                                          className="flex flex-wrap items-center gap-2"
                                        >
                                          <Select
                                            value={r.user_id || ""}
                                            onValueChange={(v) => {
                                              const l = liderOptionsTodos.find((o) => o.id === v);
                                              updExtra(r.id, {
                                                user_id: v || null,
                                                nome: l ? l.nome : null,
                                                papel: l ? l.papel : r.papel,
                                              });
                                            }}
                                            disabled={!editable || captacaoExterna}
                                          >
                                            <SelectTrigger
                                              aria-label="Gestor/Team Leader"
                                              className="w-56"
                                            >
                                              <SelectValue placeholder="Selecione" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectGroup>
                                                <SelectLabel>Usuários ativos</SelectLabel>
                                                {liderOptionsTodos.map((l) => (
                                                  <SelectItem key={l.id} value={l.id}>
                                                    {l.nome}
                                                  </SelectItem>
                                                ))}
                                              </SelectGroup>
                                            </SelectContent>
                                          </Select>
                                          {editable && (
                                            <Button
                                              variant="ghost"
                                              size="sm"
                                              onClick={() => delExtra(r.id)}
                                            >
                                              Remover
                                            </Button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {editable && !captacaoExterna && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="mt-3"
                                      onClick={() => addLiderLado("captador")}
                                    >
                                      <Plus className="mr-1 h-4 w-4" />
                                      Outro Gestor/Team Leader
                                    </Button>
                                  )}
                                </div>
                              )}
                              <div className="mt-4 border-t pt-3">
                                <Field label="Indicador do captador">
                                  <Select
                                    value={formSale.indicador_captador_id || ""}
                                    onValueChange={(v) => {
                                      if (v === "none") {
                                        updResumo({
                                          indicador_captador_id: null,
                                          indicador_captador: null,
                                          valor_comissao_indicador_captador: null,
                                        });
                                        return;
                                      }
                                      const c = indicadorOptions.find((o) => o.id === v);
                                      updResumo({
                                        indicador_captador_id: v || null,
                                        indicador_captador: c ? c.nome : null,
                                      });
                                    }}
                                    disabled={!editable || captacaoExterna}
                                  >
                                    <SelectTrigger className="w-56">
                                      <SelectValue placeholder="Selecione (opcional)" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {formSale.indicador_captador_id && (
                                        <SelectItem value="none">— (remover)</SelectItem>
                                      )}
                                      {indicadorCaptadorForaDaLista &&
                                        formSale.indicador_captador_id && (
                                          <SelectItem value={formSale.indicador_captador_id}>
                                            {formSale.indicador_captador} (inativo)
                                          </SelectItem>
                                        )}
                                      {indicadorOptions.map((c) => (
                                        <SelectItem key={c.id} value={c.id}>
                                          {c.nome}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </Field>
                              </div>
                              <div className="mt-6 flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-3">
                                <div>
                                  <Label htmlFor="parceria-externa-captacao">
                                    Parceria externa na captação
                                  </Label>
                                  <p className="text-xs text-muted-foreground">
                                    Outra imobiliária ou outra unidade RE/MAX fez este lado. Os
                                    dados do parceiro aparecem aqui.
                                  </p>
                                </div>
                                <Switch
                                  id="parceria-externa-captacao"
                                  checked={captacaoExterna}
                                  disabled={!editable || (!captacaoExterna && vendaExterna)}
                                  onCheckedChange={(v) => setParceriaExternaLado("captador", v)}
                                />
                              </div>
                              {!captacaoExterna && vendaExterna && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  Indisponível: a parceria externa já está no lado da venda.
                                </p>
                              )}
                              {captacaoExterna && parceriaCampos}
                            </div>
                            <div
                              className="rounded-lg border border-t-4 p-4"
                              style={{ borderTopColor: "var(--color-chart-4)" }}
                            >
                              <div
                                className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide"
                                style={{ color: "var(--color-chart-4)" }}
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ background: "var(--color-chart-4)" }}
                                />
                                Corretores vendedores
                              </div>
                              <Field label="Corretor vendedor">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Select
                                    value={formSale.corretor_vendedor_id || ""}
                                    onValueChange={(v) => {
                                      if (v === "none") {
                                        updResumo({
                                          corretor_vendedor_id: null,
                                          corretor_vendedor: null,
                                        });
                                        applyComissaoValor("vendedor", null);
                                        return;
                                      }
                                      const c = corretorOptions.find((o) => o.id === v);
                                      updResumo({
                                        corretor_vendedor_id: v || null,
                                        corretor_vendedor: c ? c.nome : null,
                                      });
                                    }}
                                    disabled={!editable || vendaExterna}
                                  >
                                    <SelectTrigger className="w-56">
                                      <SelectValue placeholder="Selecione o corretor cadastrado" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {formSale.corretor_vendedor_id && (
                                        <SelectItem value="none">— (remover)</SelectItem>
                                      )}
                                      {vendedorForaDaLista && formSale.corretor_vendedor_id && (
                                        <SelectItem value={formSale.corretor_vendedor_id}>
                                          {formSale.corretor_vendedor} (inativo)
                                        </SelectItem>
                                      )}
                                      {corretorOptions.map((c) => (
                                        <SelectItem key={c.id} value={c.id}>
                                          {c.nome}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                              </Field>
                              {outrosVendedores.length > 0 && (
                                <div className="mt-3 space-y-2">
                                  {outrosVendedores.map((r) => {
                                    const foraDaLista =
                                      !!r.user_id &&
                                      !corretorOptions.some((o) => o.id === r.user_id);
                                    return (
                                      <div key={r.id} className="flex flex-wrap items-center gap-2">
                                        <Select
                                          value={r.user_id || ""}
                                          onValueChange={(v) => {
                                            const c = corretorOptions.find((o) => o.id === v);
                                            updExtra(r.id, {
                                              user_id: v || null,
                                              nome: c ? c.nome : null,
                                            });
                                          }}
                                          disabled={!editable || vendaExterna}
                                        >
                                          <SelectTrigger aria-label="Corretor" className="w-56">
                                            <SelectValue placeholder="Selecione o corretor cadastrado" />
                                          </SelectTrigger>
                                          <SelectContent>
                                            {foraDaLista && r.user_id && (
                                              <SelectItem value={r.user_id}>
                                                {r.nome} (inativo)
                                              </SelectItem>
                                            )}
                                            {corretorOptions.map((c) => (
                                              <SelectItem key={c.id} value={c.id}>
                                                {c.nome}
                                              </SelectItem>
                                            ))}
                                          </SelectContent>
                                        </Select>
                                        {editable && (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => delExtra(r.id)}
                                          >
                                            Remover
                                          </Button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {editable && !vendaExterna && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="mt-3"
                                  onClick={() => addCoCorretor("vendedor")}
                                >
                                  <Plus className="mr-1 h-4 w-4" />
                                  Outro vendedor
                                </Button>
                              )}
                              {liderOptionsTodos.length > 0 && (
                                <div className="mt-4 border-t pt-3">
                                  <Field label="Gestor/Team Leader do vendedor">
                                    <Select
                                      value={formSale.lider_vendedor_id || "none"}
                                      onValueChange={(v) => {
                                        const l = opcoesLider(
                                          formSale.lider_vendedor_id,
                                          formSale.lider_vendedor_nome,
                                        ).find((o) => o.id === v);
                                        updResumo({
                                          lider_vendedor_id: v === "none" ? null : v,
                                          lider_vendedor_nome: l ? l.nome : null,
                                        });
                                      }}
                                      disabled={!editable || vendaExterna}
                                    >
                                      <SelectTrigger className="w-56">
                                        <SelectValue placeholder="Selecione" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="none">—</SelectItem>
                                        <SelectGroup>
                                          <SelectLabel>Gestores e líderes de equipe</SelectLabel>
                                          {opcoesLider(
                                            formSale.lider_vendedor_id,
                                            formSale.lider_vendedor_nome,
                                          ).map((l) => (
                                            <SelectItem key={l.id} value={l.id}>
                                              {l.nome}
                                            </SelectItem>
                                          ))}
                                        </SelectGroup>
                                      </SelectContent>
                                    </Select>
                                  </Field>
                                  {outrosLideresVendedor.length > 0 && (
                                    <div className="mt-3 space-y-2">
                                      {outrosLideresVendedor.map((r) => (
                                        <div
                                          key={r.id}
                                          className="flex flex-wrap items-center gap-2"
                                        >
                                          <Select
                                            value={r.user_id || ""}
                                            onValueChange={(v) => {
                                              const l = liderOptionsTodos.find((o) => o.id === v);
                                              updExtra(r.id, {
                                                user_id: v || null,
                                                nome: l ? l.nome : null,
                                                papel: l ? l.papel : r.papel,
                                              });
                                            }}
                                            disabled={!editable || vendaExterna}
                                          >
                                            <SelectTrigger
                                              aria-label="Gestor/Team Leader"
                                              className="w-56"
                                            >
                                              <SelectValue placeholder="Selecione" />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectGroup>
                                                <SelectLabel>Usuários ativos</SelectLabel>
                                                {liderOptionsTodos.map((l) => (
                                                  <SelectItem key={l.id} value={l.id}>
                                                    {l.nome}
                                                  </SelectItem>
                                                ))}
                                              </SelectGroup>
                                            </SelectContent>
                                          </Select>
                                          {editable && (
                                            <Button
                                              variant="ghost"
                                              size="sm"
                                              onClick={() => delExtra(r.id)}
                                            >
                                              Remover
                                            </Button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {editable && !vendaExterna && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="mt-3"
                                      onClick={() => addLiderLado("vendedor")}
                                    >
                                      <Plus className="mr-1 h-4 w-4" />
                                      Outro Gestor/Team Leader
                                    </Button>
                                  )}
                                </div>
                              )}
                              <div className="mt-4 border-t pt-3">
                                <Field label="Indicador do vendedor">
                                  <Select
                                    value={formSale.indicador_vendedor_id || ""}
                                    onValueChange={(v) => {
                                      if (v === "none") {
                                        updResumo({
                                          indicador_vendedor_id: null,
                                          indicador_vendedor: null,
                                          valor_comissao_indicador_vendedor: null,
                                        });
                                        return;
                                      }
                                      const c = indicadorOptions.find((o) => o.id === v);
                                      updResumo({
                                        indicador_vendedor_id: v || null,
                                        indicador_vendedor: c ? c.nome : null,
                                      });
                                    }}
                                    disabled={!editable || vendaExterna}
                                  >
                                    <SelectTrigger className="w-56">
                                      <SelectValue placeholder="Selecione (opcional)" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {formSale.indicador_vendedor_id && (
                                        <SelectItem value="none">— (remover)</SelectItem>
                                      )}
                                      {indicadorVendedorForaDaLista &&
                                        formSale.indicador_vendedor_id && (
                                          <SelectItem value={formSale.indicador_vendedor_id}>
                                            {formSale.indicador_vendedor} (inativo)
                                          </SelectItem>
                                        )}
                                      {indicadorOptions.map((c) => (
                                        <SelectItem key={c.id} value={c.id}>
                                          {c.nome}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </Field>
                              </div>
                              <div className="mt-6 flex items-center justify-between gap-3 rounded-md border bg-muted/30 p-3">
                                <div>
                                  <Label htmlFor="parceria-externa-venda">
                                    Parceria externa na venda
                                  </Label>
                                  <p className="text-xs text-muted-foreground">
                                    Outra imobiliária ou outra unidade RE/MAX fez este lado. Os
                                    dados do parceiro aparecem aqui.
                                  </p>
                                </div>
                                <Switch
                                  id="parceria-externa-venda"
                                  checked={vendaExterna}
                                  disabled={!editable || (!vendaExterna && captacaoExterna)}
                                  onCheckedChange={(v) => setParceriaExternaLado("vendedor", v)}
                                />
                              </div>
                              {!vendaExterna && captacaoExterna && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  Indisponível: a parceria externa já está no lado da captação.
                                </p>
                              )}
                              {vendaExterna && parceriaCampos}
                            </div>
                            {parceriaSemLado && (
                              <div className="sm:col-span-2">
                                <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                                  Esta venda tem parceria externa registrada sem lado definido.
                                  Ligue a parceria no lado correto (captação ou venda).
                                </p>
                                {parceriaCampos}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                      {/* Dados para pagamento da equipe (t_a4ef3b48): lê a equipe SALVA no banco;
                          quem tem acesso à venda preenche o bloco de qualquer pessoa da equipe e o
                          cadastro só o dono altera (t_19cd1fc1, garantido pela RPC). */}
                      {user?.id && (
                        <DadosPagamentoEquipe
                          saleId={sale.id}
                          userId={user.id}
                          podeAlterar={
                            !["arquivada", "cancelada", "ocorrencia_concluida"].includes(
                              sale.status,
                            )
                          }
                          equipeKey={[
                            sale.corretor_captador_id,
                            sale.corretor_vendedor_id,
                            sale.lider_captador_id,
                            sale.lider_vendedor_id,
                            sale.indicador_captador_id,
                            sale.indicador_vendedor_id,
                            ...commissionExtras.map((e) => e.user_id),
                          ].join("|")}
                          papeis={papeisDaEquipe(sale, commissionExtras)}
                        />
                      )}
                    </SaleSection>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("imovel")}
                      >
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Voltar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("valores")}
                      >
                        Próximo bloco <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </>
                ),
              },
              {
                key: "valores",
                label: "Valores e negociação",
                content: (
                  <>
                    <SaleSection title="Valores e negociação">
                      <FieldGrid>
                        <Field label="Valor anunciado (R$)">
                          <CurrencyInput
                            value={formSale.valor_anunciado}
                            disabled={!editable}
                            onChange={(v) => updResumo({ valor_anunciado: v })}
                          />
                        </Field>
                        <Field
                          id="campo-venda-valor_negociado"
                          label="Valor negociado (R$)"
                          invalid={avisoValorNegociado !== null}
                          errorText={avisoValorNegociado ?? undefined}
                        >
                          <CurrencyInput
                            value={formSale.valor_negociado}
                            disabled={!editable}
                            onChange={applyValorNegociado}
                          />
                        </Field>
                        <Field label="% Comissão (referência)">
                          <Input
                            type="number"
                            step="0.000001"
                            value={formSale.percentual_comissao ?? ""}
                            disabled
                          />
                        </Field>
                        <Field id="campo-venda-comissao" label="Valor total da comissão (R$)">
                          <CurrencyInput
                            value={formSale.valor_total_comissao}
                            disabled={!editable}
                            onChange={(v) => {
                              const neg = Number(formSale.valor_negociado ?? 0);
                              const patch: SalePatch = { valor_total_comissao: v };
                              if (v != null && neg > 0)
                                patch.percentual_comissao = Number(((v / neg) * 100).toFixed(6));
                              else patch.percentual_comissao = null;
                              patch.valor_comissao_imobiliaria = recalcImobiliaria(patch);
                              updResumo(patch);
                            }}
                          />
                        </Field>
                        <Field label="Forma de pagamento" colSpan={2}>
                          <Input
                            placeholder="Ex.: na assinatura, na entrada ou na liberação do financiamento"
                            value={formSale.forma_pagamento ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ forma_pagamento: e.target.value })}
                          />
                        </Field>
                        <Field label="Observações" colSpan={2}>
                          <Textarea
                            value={formSale.negociacao_observacoes ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ negociacao_observacoes: e.target.value })}
                          />
                        </Field>
                      </FieldGrid>
                    </SaleSection>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("equipe")}
                      >
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Voltar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("comissao")}
                      >
                        Próximo bloco <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </>
                ),
              },
              {
                key: "comissao",
                label: "Divisão da comissão",
                content: (
                  <>
                    <SaleSection title="Divisão da comissão (revisão do gestor)">
                      {(() => {
                        const total = Number(formSale.valor_total_comissao ?? 0);
                        const soma =
                          Number(formSale.valor_comissao_captador ?? 0) +
                          Number(formSale.valor_comissao_vendedor ?? 0);
                        const excedido = total > 0 && soma > total + 0.01;
                        return excedido ? (
                          <div className="mb-4 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                            <AlertTriangle className="mr-2 inline h-4 w-4" />A soma das comissões
                            (R$ {soma.toFixed(2)}) ultrapassa o valor total da comissão (R${" "}
                            {total.toFixed(2)}).
                          </div>
                        ) : null;
                      })()}
                      {/* Inconsistências detectadas pela RPC no que já está salvo (não reflete edição em andamento) */}
                      {!dirtyResumo &&
                        !dirtyExtras &&
                        distribuicao &&
                        !distribuicao.calculo_valido && (
                          <div className="mb-4 space-y-1 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
                            <p className="flex items-center font-medium">
                              <AlertTriangle className="mr-2 inline h-4 w-4" />
                              Divisão da comissão com inconsistências:
                            </p>
                            <ul className="ml-6 list-disc">
                              {(distribuicao.inconsistencias ?? []).map(
                                (msg: string, i: number) => (
                                  <li key={i}>{msg}</li>
                                ),
                              )}
                            </ul>
                          </div>
                        )}
                      <FieldGrid>
                        <Field label="% da REMAX (sobre o valor negociado)">
                          <Input
                            type="number"
                            step="0.001"
                            value={formSale.percentual_remax ?? ""}
                            disabled={!editableComissao}
                            onChange={(e) => applyRemaxPercentual(e.target.value)}
                          />
                        </Field>
                        <Field label="Valor da REMAX (R$)">
                          <CurrencyInput
                            value={formSale.valor_remax}
                            disabled={!editableComissao}
                            onChange={applyRemaxValor}
                          />
                        </Field>
                        {/* Cada lado da operação tem sua própria coluna. Assim, participantes adicionais
                  aparecem junto de quem representam, em vez de virarem uma lista solta no rodapé. */}
                        <div className="space-y-4">
                          {/* Lado em parceria externa: o parceiro recebe direto, fora da conta da
                            imobiliária. Só esconde os campos; o valor salvo não muda. */}
                          {formSale.parceria_externa_captacao ? (
                            <AvisoLadoParceria lado="captador" nome={formSale.parceria_nome} />
                          ) : (
                            <Field
                              label={`Comissão corretor captador${formSale.corretor_captador ? ` — ${formSale.corretor_captador}` : ""} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_captador}
                                disabled={!editableComissao}
                                onChange={(v) => applyComissaoValor("captador", v)}
                              />
                            </Field>
                          )}
                          {formExtras
                            .filter((r) => r.papel === "corretor_captador")
                            .map((r) => (
                              <Field
                                key={r.id}
                                label={`Comissão corretor captador — ${r.nome || "Selecione na Equipe"} (R$)`}
                              >
                                <CurrencyInput
                                  value={r.valor}
                                  disabled={!editableComissao}
                                  onChange={(v) => updExtra(r.id, { valor: v })}
                                />
                              </Field>
                            ))}
                          {formSale.lider_captador_id && (
                            <Field
                              label={`Comissão Gestor/Team Leader do captador — ${formSale.lider_captador_nome ?? ""} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_lider_captador}
                                disabled={!editableComissao}
                                onChange={(v) => updResumo({ valor_comissao_lider_captador: v })}
                              />
                            </Field>
                          )}
                          {formExtras
                            .filter(
                              (r) =>
                                (r.papel === "gestor" || r.papel === "team_leader") &&
                                r.lado === "captador",
                            )
                            .map((r) => (
                              <Field
                                key={r.id}
                                label={`Comissão ${r.papel === "gestor" ? "Gestor" : "Team Leader"} do captador — ${r.nome || "Selecione na Equipe"} (R$)`}
                              >
                                <CurrencyInput
                                  value={r.valor}
                                  disabled={!editableComissao}
                                  onChange={(v) => updExtra(r.id, { valor: v })}
                                />
                              </Field>
                            ))}
                          {formSale.indicador_captador && (
                            <Field
                              label={`Comissão indicador do captador — ${formSale.indicador_captador} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_indicador_captador}
                                disabled={!editableComissao}
                                onChange={(v) =>
                                  updResumo({ valor_comissao_indicador_captador: v })
                                }
                              />
                              {formSale.regra_indicador === "imobiliaria" && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  O indicador sai do valor geral (saldo da imobiliária), não do
                                  corretor.
                                </p>
                              )}
                            </Field>
                          )}
                          {!formSale.parceria_externa_captacao && (
                            <Field label="Líquido do captador (R$)">
                              <CurrencyInput
                                value={distribuicao?.liquido_captador ?? null}
                                disabled
                                onChange={() => {}}
                              />
                            </Field>
                          )}
                        </div>
                        <div className="space-y-4">
                          {formSale.parceria_externa_venda ? (
                            <AvisoLadoParceria lado="vendedor" nome={formSale.parceria_nome} />
                          ) : (
                            <Field
                              label={`Comissão corretor vendedor${formSale.corretor_vendedor ? ` — ${formSale.corretor_vendedor}` : ""} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_vendedor}
                                disabled={!editableComissao}
                                onChange={(v) => applyComissaoValor("vendedor", v)}
                              />
                            </Field>
                          )}
                          {formExtras
                            .filter((r) => r.papel === "corretor_vendedor")
                            .map((r) => (
                              <Field
                                key={r.id}
                                label={`Comissão corretor vendedor — ${r.nome || "Selecione na Equipe"} (R$)`}
                              >
                                <CurrencyInput
                                  value={r.valor}
                                  disabled={!editableComissao}
                                  onChange={(v) => updExtra(r.id, { valor: v })}
                                />
                              </Field>
                            ))}
                          {formSale.lider_vendedor_id && (
                            <Field
                              label={`Comissão Gestor/Team Leader do vendedor — ${formSale.lider_vendedor_nome ?? ""} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_lider_vendedor}
                                disabled={!editableComissao}
                                onChange={(v) => updResumo({ valor_comissao_lider_vendedor: v })}
                              />
                            </Field>
                          )}
                          {formExtras
                            .filter(
                              (r) =>
                                (r.papel === "gestor" || r.papel === "team_leader") &&
                                r.lado === "vendedor",
                            )
                            .map((r) => (
                              <Field
                                key={r.id}
                                label={`Comissão ${r.papel === "gestor" ? "Gestor" : "Team Leader"} do vendedor — ${r.nome || "Selecione na Equipe"} (R$)`}
                              >
                                <CurrencyInput
                                  value={r.valor}
                                  disabled={!editableComissao}
                                  onChange={(v) => updExtra(r.id, { valor: v })}
                                />
                              </Field>
                            ))}
                          {formSale.indicador_vendedor && (
                            <Field
                              label={`Comissão indicador do vendedor — ${formSale.indicador_vendedor} (R$)`}
                            >
                              <CurrencyInput
                                value={formSale.valor_comissao_indicador_vendedor}
                                disabled={!editableComissao}
                                onChange={(v) =>
                                  updResumo({ valor_comissao_indicador_vendedor: v })
                                }
                              />
                              {formSale.regra_indicador === "imobiliaria" && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  O indicador sai do valor geral (saldo da imobiliária), não do
                                  corretor.
                                </p>
                              )}
                            </Field>
                          )}
                          {!formSale.parceria_externa_venda && (
                            <Field label="Líquido do vendedor (R$)">
                              <CurrencyInput
                                value={distribuicao?.liquido_vendedor ?? null}
                                disabled
                                onChange={() => {}}
                              />
                            </Field>
                          )}
                        </div>
                        {/* Só broker (Administrador principal), admin e financeiro veem o que
                            fica pra imobiliária (Denis 06/11). Só a tela: o cálculo segue igual. */}
                        {verValorImobiliaria && (
                          <Field label="Valor para a imobiliária (R$)" colSpan={2}>
                            <CurrencyInput
                              value={distribuicao?.saldo_liquido_imobiliaria ?? null}
                              disabled
                              onChange={() => {}}
                            />
                          </Field>
                        )}
                        {(dirtyResumo || dirtyExtras) && (
                          <p className="col-span-full text-xs text-muted-foreground">
                            {verValorImobiliaria
                              ? "Líquidos e valor da imobiliária recalculam depois que as alterações forem salvas."
                              : "Líquidos recalculam depois que as alterações forem salvas."}
                          </p>
                        )}
                      </FieldGrid>
                      <div className="mt-4 border-t pt-4">
                        {temOcorrencia && (
                          <PrevisaoNaOcorrenciaAviso
                            onIrParaOcorrencia={
                              canOccurrence ? () => void irParaPrevisaoOcorrencia() : undefined
                            }
                          />
                        )}
                        <p className="mb-3 text-xs text-muted-foreground">
                          Previsão de recebimento da comissão — se for parcelada, adicione quantas
                          parcelas precisar. Vira a previsão de recebimento na Ocorrência quando ela
                          for criada (financeiro pode ajustar lá).
                          {formSale.parceria_valor != null && (
                            <>
                              {" "}
                              Digite só a <b>fatia própria da imobiliária</b>, sem a parte da
                              parceria — {formSale.parceria_nome || "o parceiro"} cobra a fatia dele
                              (R${" "}
                              {Number(formSale.parceria_valor).toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                              })}
                              ) direto, nunca passa por essa conta.
                            </>
                          )}
                        </p>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                          <Field label="1ª parcela — valor (R$)">
                            <CurrencyInput
                              value={formSale.previsao_recebimento_valor}
                              disabled={!editPrevisaoResumo}
                              onChange={(v) => updResumo({ previsao_recebimento_valor: v })}
                            />
                          </Field>
                          <Field label="1ª parcela — data">
                            <Input
                              type="date"
                              value={formSale.previsao_recebimento_data ?? ""}
                              disabled={!editPrevisaoResumo}
                              onChange={(e) =>
                                updResumo({ previsao_recebimento_data: e.target.value || null })
                              }
                            />
                          </Field>
                          <Field label="1ª parcela — forma de pagamento">
                            <Input
                              value={formSale.previsao_recebimento_forma ?? ""}
                              placeholder="PIX, TED, boleto…"
                              disabled={!editPrevisaoResumo}
                              onChange={(e) =>
                                updResumo({ previsao_recebimento_forma: e.target.value })
                              }
                            />
                          </Field>
                        </div>
                        {(showParcela2Recebimento ||
                          formSale.previsao_recebimento2_valor != null ||
                          formSale.previsao_recebimento2_data ||
                          formSale.previsao_recebimento2_forma) && (
                          <div className="mt-3">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                              <Field label="2ª parcela — valor (R$)">
                                <CurrencyInput
                                  value={formSale.previsao_recebimento2_valor}
                                  disabled={!editPrevisaoResumo}
                                  onChange={(v) => updResumo({ previsao_recebimento2_valor: v })}
                                />
                              </Field>
                              <Field label="2ª parcela — data">
                                <Input
                                  type="date"
                                  value={formSale.previsao_recebimento2_data ?? ""}
                                  disabled={!editPrevisaoResumo}
                                  onChange={(e) =>
                                    updResumo({
                                      previsao_recebimento2_data: e.target.value || null,
                                    })
                                  }
                                />
                              </Field>
                              <Field label="2ª parcela — forma de pagamento">
                                <Input
                                  value={formSale.previsao_recebimento2_forma ?? ""}
                                  placeholder="PIX, TED, boleto…"
                                  disabled={!editPrevisaoResumo}
                                  onChange={(e) =>
                                    updResumo({ previsao_recebimento2_forma: e.target.value })
                                  }
                                />
                              </Field>
                            </div>
                            {editPrevisaoResumo && (
                              <div className="mt-2 flex justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="text-muted-foreground hover:text-destructive"
                                  onClick={() => solicitarRemocaoParcela(2)}
                                >
                                  <XCircle className="mr-1 h-4 w-4" />
                                  Remover 2ª parcela
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                        {(showParcela3Recebimento ||
                          formSale.previsao_recebimento3_valor != null ||
                          formSale.previsao_recebimento3_data ||
                          formSale.previsao_recebimento3_forma) && (
                          <div className="mt-3">
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                              <Field label="3ª parcela — valor (R$)">
                                <CurrencyInput
                                  value={formSale.previsao_recebimento3_valor}
                                  disabled={!editPrevisaoResumo}
                                  onChange={(v) => updResumo({ previsao_recebimento3_valor: v })}
                                />
                              </Field>
                              <Field label="3ª parcela — data">
                                <Input
                                  type="date"
                                  value={formSale.previsao_recebimento3_data ?? ""}
                                  disabled={!editPrevisaoResumo}
                                  onChange={(e) =>
                                    updResumo({
                                      previsao_recebimento3_data: e.target.value || null,
                                    })
                                  }
                                />
                              </Field>
                              <Field label="3ª parcela — forma de pagamento">
                                <Input
                                  value={formSale.previsao_recebimento3_forma ?? ""}
                                  placeholder="PIX, TED, boleto…"
                                  disabled={!editPrevisaoResumo}
                                  onChange={(e) =>
                                    updResumo({ previsao_recebimento3_forma: e.target.value })
                                  }
                                />
                              </Field>
                            </div>
                            {editPrevisaoResumo && (
                              <div className="mt-2 flex justify-end">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="text-muted-foreground hover:text-destructive"
                                  onClick={() => solicitarRemocaoParcela(3)}
                                >
                                  <XCircle className="mr-1 h-4 w-4" />
                                  Remover 3ª parcela
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                        {editPrevisaoResumo &&
                          !showParcela2Recebimento &&
                          formSale.previsao_recebimento2_valor == null &&
                          !formSale.previsao_recebimento2_data &&
                          !formSale.previsao_recebimento2_forma && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-2"
                              onClick={() => setShowParcela2Recebimento(true)}
                            >
                              <Plus className="mr-1 h-4 w-4" />
                              Adicionar parcela
                            </Button>
                          )}
                        {editPrevisaoResumo &&
                          (showParcela2Recebimento ||
                            formSale.previsao_recebimento2_valor != null ||
                            formSale.previsao_recebimento2_data ||
                            formSale.previsao_recebimento2_forma) &&
                          !showParcela3Recebimento &&
                          formSale.previsao_recebimento3_valor == null &&
                          !formSale.previsao_recebimento3_data &&
                          !formSale.previsao_recebimento3_forma && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-2"
                              onClick={() => setShowParcela3Recebimento(true)}
                            >
                              <Plus className="mr-1 h-4 w-4" />
                              Adicionar parcela
                            </Button>
                          )}
                      </div>
                      <div className="mt-4 border-t pt-4">
                        <div className="mb-3 flex items-center justify-between">
                          <p className="text-xs text-muted-foreground">
                            Partes extras da divisão — classifique quem é a pessoa e de qual fatia
                            (imobiliária, captador ou vendedor) o valor sai.
                          </p>
                          {editableComissao && (
                            <Button size="sm" variant="outline" onClick={addExtra}>
                              <Plus className="mr-1 h-4 w-4" />
                              Adicionar parte
                            </Button>
                          )}
                        </div>
                        {formExtras.filter((r) => !comissaoExtraApareceNoTopo(r)).length === 0 && (
                          <p className="text-sm text-muted-foreground">
                            Nenhuma parte extra adicionada.
                          </p>
                        )}
                        <div className="space-y-2">
                          {formExtras
                            .filter((r) => !comissaoExtraApareceNoTopo(r))
                            .map((r) => {
                              return (
                                <div
                                  key={r.id}
                                  className="grid grid-cols-1 gap-2 rounded-md border p-3 md:grid-cols-6"
                                >
                                  <Field label="Nome">
                                    <Input
                                      value={r.nome ?? ""}
                                      disabled={!editableComissao}
                                      onChange={(e) => updExtra(r.id, { nome: e.target.value })}
                                    />
                                  </Field>
                                  <Field label="Papel">
                                    <Select
                                      value={r.papel ?? "none"}
                                      onValueChange={(v) => {
                                        const patch: Partial<EditableExtra> = {
                                          papel: v === "none" ? null : v,
                                        };
                                        if (v === "corretor_captador") patch.origem = "captador";
                                        if (v === "corretor_vendedor") patch.origem = "vendedor";
                                        updExtra(r.id, patch);
                                      }}
                                      disabled={!editableComissao}
                                    >
                                      <SelectTrigger>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="none">—</SelectItem>
                                        <SelectItem value="corretor_captador">
                                          Corretor captador
                                        </SelectItem>
                                        <SelectItem value="corretor_vendedor">
                                          Corretor vendedor
                                        </SelectItem>
                                        <SelectItem value="gestor">Gestor</SelectItem>
                                        <SelectItem value="team_leader">Team Leader</SelectItem>
                                        <SelectItem value="outro">Outro</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </Field>
                                  {r.papel === "gestor" || r.papel === "team_leader" ? (
                                    <Field label="Lado">
                                      <Select
                                        value={r.lado ?? "none"}
                                        onValueChange={(v) =>
                                          updExtra(r.id, {
                                            lado: v === "none" ? null : v,
                                            origem: "imobiliaria",
                                          })
                                        }
                                        disabled={!editableComissao}
                                      >
                                        <SelectTrigger>
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="none">Sem lado — revisar</SelectItem>
                                          <SelectItem value="captador">Captador</SelectItem>
                                          <SelectItem value="vendedor">Vendedor</SelectItem>
                                        </SelectContent>
                                      </Select>
                                    </Field>
                                  ) : (
                                    <Field label="Origem">
                                      <Select
                                        value={r.origem}
                                        onValueChange={(v) => updExtra(r.id, { origem: v })}
                                        disabled={!editableComissao}
                                      >
                                        <SelectTrigger>
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="imobiliaria">Imobiliária</SelectItem>
                                          <SelectItem value="captador">Captador</SelectItem>
                                          <SelectItem value="vendedor">Vendedor</SelectItem>
                                        </SelectContent>
                                      </Select>
                                    </Field>
                                  )}
                                  <Field label="% (sobre a origem)">
                                    <Input
                                      type="number"
                                      step="0.001"
                                      value={r.percentual ?? ""}
                                      disabled={!editableComissao}
                                      onChange={(e) =>
                                        updExtra(r.id, {
                                          percentual: e.target.value
                                            ? Number(e.target.value)
                                            : null,
                                        })
                                      }
                                    />
                                  </Field>
                                  <Field label="Valor (R$)">
                                    <CurrencyInput
                                      value={r.valor}
                                      disabled={!editableComissao}
                                      onChange={(v) => updExtra(r.id, { valor: v })}
                                    />
                                  </Field>
                                  {!r.user_id && (
                                    <>
                                      <Field label="Tipo de CRECI (parceiro sem cadastro)">
                                        <Select
                                          value={r.creci_tipo ?? "none"}
                                          disabled={!editableComissao}
                                          onValueChange={(v) =>
                                            updExtra(r.id, { creci_tipo: v === "none" ? null : v })
                                          }
                                        >
                                          <SelectTrigger>
                                            <SelectValue />
                                          </SelectTrigger>
                                          <SelectContent>
                                            <SelectItem value="none">Não informado</SelectItem>
                                            <SelectItem value="F">CRECI F</SelectItem>
                                            <SelectItem value="J">CRECI J</SelectItem>
                                          </SelectContent>
                                        </Select>
                                      </Field>
                                      <Field label="Número do CRECI">
                                        <Input
                                          value={r.creci ?? ""}
                                          disabled={!editableComissao}
                                          onChange={(e) =>
                                            updExtra(r.id, { creci: e.target.value })
                                          }
                                        />
                                      </Field>
                                    </>
                                  )}
                                  {editableComissao && (
                                    <div className="flex items-end">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => delExtra(r.id)}
                                      >
                                        Remover
                                      </Button>
                                    </div>
                                  )}
                                  {(r.papel === "gestor" || r.papel === "team_leader") &&
                                    !r.lado && (
                                      <p className="col-span-full rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                                        Registro antigo sem lado definido. Revise, escolha o lado
                                        correto ou remova esta comissão antes de avançar.
                                      </p>
                                    )}
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    </SaleSection>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("valores")}
                      >
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Voltar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("posse")}
                      >
                        Próximo bloco <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </>
                ),
              },
              {
                key: "posse",
                label: "Posse",
                content: (
                  <>
                    <SaleSection title="Posse">
                      <FieldGrid>
                        <Field label="Data de entrega da posse">
                          <Input
                            type="date"
                            value={formSale.posse_data ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ posse_data: e.target.value || null })}
                          />
                        </Field>
                        <Field label="Observações" colSpan={2}>
                          <Textarea
                            value={formSale.posse_observacoes ?? ""}
                            disabled={!editable}
                            onChange={(e) => updResumo({ posse_observacoes: e.target.value })}
                          />
                        </Field>
                      </FieldGrid>
                    </SaleSection>
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActiveResumoBlock("comissao")}
                      >
                        <ChevronLeft className="mr-1 h-3.5 w-3.5" /> Voltar
                      </Button>
                    </div>
                  </>
                ),
              },
            ]}
            current={activeResumoBlock}
            onChange={setActiveResumoBlock}
            hideNav
          />
        </div>
      ),
    },
    {
      key: "partes",
      label: "3. Partes",
      content: (
        <PartiesStep
          saleId={id}
          parties={parties}
          banks={banks}
          bankModeFlag={sale.contas_vendedores_individuais}
          editable={editable}
          onSaved={load}
          registerSaver={(fn) => registerSaver("partes", fn)}
          onDirtyChange={(d) => setStepDirty("partes", d)}
          foco={partesFoco}
          onAdicionarParte={async (tipo) => {
            // Salva o que estiver pendente em Partes antes de trocar de etapa (mesmo caminho do wizard).
            if (!(await onBeforeLeave("partes"))) return;
            setStep("documentos");
            setNovaParteDocs({ tipo, n: Date.now() });
          }}
        />
      ),
    },
    {
      key: "pagamento",
      label: "4. Pagamento",
      content: (
        <PaymentStep
          saleId={id}
          payment={payment}
          valorNegociado={formSale.valor_negociado ?? null}
          editable={editable}
          onSaved={load}
          registerSaver={(fn) => registerSaver("pagamento", fn)}
          onDirtyChange={(d) => setStepDirty("pagamento", d)}
        />
      ),
    },
    {
      key: "ocorrencia",
      label: "5. Ocorrência",
      disabled: !canOccurrence,
      content: (
        <OccurrencePanel
          saleId={id}
          sale={sale}
          payment={payment}
          parties={parties}
          commissionExtras={commissionExtras}
          distribuicao={distribuicao}
          canEdit={canEditOcorrencia}
          onChange={load}
          registerSaver={(fn) => registerSaver("ocorrencia", fn)}
          onDirtyChange={(d) => setStepDirty("ocorrencia", d)}
        />
      ),
    },
    {
      key: "revisao",
      label: "6. Revisão",
      disabled: !canOccurrence,
      content: (
        <OccurrenceReviewPanel
          saleId={id}
          sale={sale}
          parties={parties}
          distribuicao={distribuicao}
          canEdit={canFinalizarOcorrencia}
          onChange={load}
        />
      ),
    },
  ];

  // Ação de avançar a venda para o próximo responsável — mesma ação do topo da página, só que
  // repetida no rodapé da última etapa do wizard, no lugar do "Próximo" (que ali não faz nada).
  // Statuses com mais de uma ação de avanço igualmente válida ficam de fora (o usuário escolhe lá em cima).
  const primaryAction: {
    label: string;
    icon: typeof Send;
    onClick: () => void;
    disabled?: boolean;
  } | null =
    podeEnviarRevisao || gestorDaEquipeRascunho
      ? {
          label: envioDiretoJuridico ? "Enviar ao jurídico" : "Enviar ao gestor",
          icon: Send,
          onClick: attemptSendForReview,
        }
      : isGestor && status === "enviada_revisao"
        ? { label: "Aprovar p/ jurídico", icon: CheckCircle2, onClick: attemptApproveJuridico }
        : isJuridico && status === "aprovada_gestor"
          ? {
              label: "Iniciar contrato",
              icon: Gavel,
              onClick: () => changeStatus("em_elaboracao_contrato"),
            }
          : isJuridico && status === "em_elaboracao_contrato" && contratoDocs.length === 0
            ? { label: "Anexar contrato", icon: Upload, onClick: openContratoDialog }
            : isJuridico && status === "em_elaboracao_contrato" && contratoDocs.length > 0
              ? { label: "Enviar ao gestor", icon: Send, onClick: enviarContratoAoGestor }
              : (isOwner || isAdminLike) && status === "contrato_conferencia_corretor"
                ? {
                    label: "Dar OK no contrato",
                    icon: CheckCircle2,
                    onClick: () => changeStatus("contrato_ok_corretor"),
                  }
                : // Com a Clicksign ligada a escolha fica no cartão "Como vai ser assinado?".
                  envioManualSimples
                  ? {
                      label: "Enviar para assinatura",
                      icon: Send,
                      onClick: () => changeStatus("aguardando_assinatura"),
                      disabled: sale.contrato_libera_assinatura === false,
                    }
                  : podeAssinatura && assinaturaManual && contratoAssinadoDocs.length === 0
                    ? {
                        label: "Subir contrato assinado",
                        icon: Upload,
                        onClick: () => {
                          setContratoAssinadoFile(null);
                          setContratoAssinadoDialogOpen(true);
                        },
                      }
                    : podeMarcarAssinado(papeisAssinatura) &&
                        status === "aguardando_assinatura" &&
                        contratoAssinadoDocs.length > 0
                      ? {
                          label: "Marcar contrato assinado",
                          icon: FileCheck,
                          onClick: marcarContratoAssinado,
                        }
                      : isGestor &&
                          (status === "ocorrencia_pendente" ||
                            status === "ocorrencia_devolvida_gestor")
                        ? {
                            label: "Enviar ocorrência ao financeiro",
                            icon: DollarSign,
                            onClick: enviarOcorrenciaFinanceiro,
                          }
                        : null;

  // Barra do topo (FASE 2 item 18, t_7fcda931): 1 botão principal + "Devolver" + menu "Mais".
  // Mesmas condições de antes (só reorganiza); o banco confere tudo de novo em cada ação.
  const acoesTopo = montarAcoesVenda({
    status,
    isGestor,
    isJuridico,
    isFinanceiro,
    isOwner,
    isAdminLike,
    podeEnviarRevisao,
    gestorDaEquipeRascunho,
    envioDiretoJuridico,
    canUploadCertidoes,
    contratoDocs: contratoDocs.length,
    certidoesJuridicoDocs: certidoesJuridicoDocs.length,
    contratoPendenciaDescricao: sale.contrato_pendencia_descricao,
    assinaturaBloqueadaJuridico: sale.contrato_libera_assinatura === false,
    clicksignAtalhoGestor,
    envioManualSimples,
    assinaturaManual,
    contratoAssinadoDocs: contratoAssinadoDocs.length,
    canCloseSale,
    canUnarchive,
    etapaAntesDeArquivar,
    canCancel,
    canDelete,
  });
  const abrirContratoAssinado = () => {
    setContratoAssinadoFile(null);
    setContratoAssinadoDialogOpen(true);
  };
  const executarAcaoTopo = (a: AcaoVenda) => {
    switch (a.id) {
      case "enviar_revisao":
        return attemptSendForReview();
      case "aprovar_juridico":
        return attemptApproveJuridico();
      case "iniciar_contrato":
        return void changeStatus("em_elaboracao_contrato");
      case "subir_certidoes":
        return irParaCertidoes();
      case "anexar_contrato":
      case "substituir_contrato":
        return openContratoDialog();
      case "enviar_contrato_gestor":
        return void enviarContratoAoGestor();
      case "enviar_corretor_conferir":
        return void changeStatus("contrato_conferencia_corretor");
      case "enviar_direto_assinatura":
        return clicksignAtalhoGestor
          ? setAtalhoEscolhaOpen(true)
          : void changeStatus("aguardando_assinatura");
      case "dar_ok_contrato":
        return void changeStatus("contrato_ok_corretor");
      case "enviar_assinatura":
        return void changeStatus("aguardando_assinatura");
      case "subir_contrato_assinado":
      case "substituir_contrato_assinado":
        return abrirContratoAssinado();
      case "marcar_contrato_assinado":
        return void marcarContratoAssinado();
      case "criar_ocorrencia":
        return void changeStatus("ocorrencia_pendente");
      case "enviar_ocorrencia_financeiro":
        return void enviarOcorrenciaFinanceiro();
      case "desfazer_contrato_assinado":
        return openReturnDialog("aguardando_assinatura");
      case "arquivar":
        return openArchiveDialog("arquivada");
      case "desarquivar":
        setUnarchiveMotivo("");
        return setUnarchiveOpen(true);
      case "cancelar_venda":
        return openArchiveDialog("cancelada");
      case "excluir_venda":
        return setDeleteOpen(true);
      case "devolver_corretor":
      case "devolver_gestor":
      case "devolver_juridico":
        return a.alvo ? openReturnDialog(a.alvo as SaleStatus) : undefined;
    }
  };

  // Faixa amarela: venda aberta sem Mídia. Com ocorrência criada, a trava passa a ser a Mídia da
  // ocorrência (é ela que o banco confere ao enviar ao financeiro); antes disso, a Mídia da venda.
  const vendaAberta = !["ocorrencia_concluida", "arquivada", "cancelada"].includes(status);
  // t_1223bf29: participante salvo que saiu da lista de ativos (inativo ou conta de teste). Mesmos campos da trava
  // do banco que barra o envio ao Financeiro; o aviso aparece antes, enquanto ainda dá para trocar.
  const avisoInativos = vendaAberta
    ? textoAvisoInativos(
        participantesInativos(sale, new Set(corretorOptions.map((o) => o.id)), commissionExtras),
      )
    : null;
  // "Outro" sem o "Qual?" só avisa enquanto a venda não saiu do rascunho (a regra não é retroativa).
  const faltaMidiaOutro =
    ["rascunho", "devolvida_ajuste"].includes(status) &&
    formSale.midia === MIDIA_OUTRO &&
    !midiaOutroDetalheValido(formSale.midia_outro_detalhe);
  const faixaMidia: "midia" | "occ_midia" | "midia_outro" | null = !vendaAberta
    ? null
    : occSemMidia === null
      ? midiaPreenchida(formSale.midia)
        ? faltaMidiaOutro
          ? "midia_outro"
          : null
        : "midia"
      : occSemMidia && canOccurrence
        ? "occ_midia"
        : null;

  return (
    <div className="space-y-6">
      {!editable && (
        <div role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          {isJuridico && canUploadCertidoes
            ? "Somente leitura dos dados da venda; o Jurídico pode incluir certidões em Documentos."
            : "Somente leitura: você não tem capacidade de edição nesta venda ou nesta etapa."}
        </div>
      )}
      <div className="flex items-center gap-2 print:hidden">
        <Button variant="ghost" size="sm" onClick={handleVoltar}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Voltar
        </Button>
      </div>

      {avisoInativos && (
        <div
          role="alert"
          data-testid="faixa-participante-inativo"
          className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 print:hidden dark:bg-amber-950 dark:text-amber-200"
        >
          <AlertTriangle className="mr-2 inline h-4 w-4" />
          <b>Pessoa inativa na venda.</b> {avisoInativos}
        </div>
      )}

      {faixaMidia && (
        <div
          role="alert"
          data-testid="faixa-midia"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 print:hidden dark:bg-amber-950 dark:text-amber-200"
        >
          <span>
            <AlertTriangle className="mr-2 inline h-4 w-4" />
            {faixaMidia === "midia_outro" ? (
              <>
                <b>Mídia &quot;Outro&quot;: falta dizer de onde veio o cliente (campo Qual?).</b>{" "}
                Sem isso, a venda não poderá avançar.
              </>
            ) : (
              <>
                <b>Falta preencher a Mídia{faixaMidia === "occ_midia" ? " na Ocorrência" : ""}.</b>{" "}
                Sem ela, a venda não poderá avançar.
              </>
            )}
          </span>
          <Button size="sm" onClick={() => void levarAoCampo(faixaMidia)}>
            Preencher agora
          </Button>
        </div>
      )}

      {isJuridico &&
        contratoDocs.length > 0 &&
        [
          "contrato_conferencia_gestor",
          "contrato_conferencia_corretor",
          "contrato_ok_corretor",
          "aguardando_assinatura",
        ].includes(status) && (
          <div className="flex justify-end print:hidden">
            {/* Versão para revisão (antes de assinar) + pendência. O contrato ASSINADO no papel sobe
                em "Subir contrato assinado", só na assinatura manual (Denis 19/10, t_70ebc484). */}
            <Button
              size="sm"
              variant="outline"
              onClick={openContratoDialog}
              title="Troca a versão do contrato para revisão e atualiza a pendência de documento"
            >
              <AlertTriangle className="mr-2 h-4 w-4" />
              Substituir versão do contrato
            </Button>
          </div>
        )}

      {sale.contrato_libera_assinatura === false &&
        [
          "contrato_conferencia_gestor",
          "contrato_conferencia_corretor",
          "contrato_ok_corretor",
          "aguardando_assinatura",
        ].includes(status) && (
          <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 print:hidden dark:bg-amber-950 dark:text-amber-200">
            <AlertTriangle className="mr-2 inline h-4 w-4" />
            <b>Jurídico sinalizou pendência de documento — assinatura bloqueada:</b>{" "}
            {sale.contrato_pendencia_descricao || "sem descrição."}
          </div>
        )}

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border bg-gradient-to-br from-primary/10 via-card to-card p-4 shadow-sm sm:p-6 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-words text-xl font-semibold tracking-tight sm:text-2xl">
              {sale.imovel_id || sale.codigo_interno || `Venda #${sale.id.slice(0, 8)}`}
            </h1>
            <StatusBadge
              status={status}
              label={rotuloAssinatura}
              tipoEncerramento={tiposEncerramento[sale.id]}
            />
            <FinanciadaBadge
              tipo={payment?.tipo_pagamento}
              banco={payment?.financiamento_banco}
              correspondente={payment?.financiamento_correspondente}
              obaCredito={payment?.oba_credito}
              className="text-xs"
            />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Criada em {new Date(sale.created_at).toLocaleDateString("pt-BR")}
          </p>
        </div>
        <AcoesDaVenda acoes={acoesTopo} onAcao={executarAcaoTopo} />
      </div>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir esta venda?</AlertDialogTitle>
            <AlertDialogDescription>
              <b>{sale.imovel_id || sale.codigo_interno || `Venda #${sale.id.slice(0, 8)}`}</b> será
              excluída permanentemente. Todos os documentos, partes, pagamentos, comentários e
              ocorrências relacionados serão removidos. Essa ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={onConfirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Excluindo…" : "Excluir venda"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div className="flex flex-wrap justify-end gap-2 print:hidden">
        {canOverview && (
          <Button variant="outline" size="sm" onClick={() => setOverviewOpen(true)}>
            <FileText className="mr-2 h-4 w-4" />
            Visão geral completa
          </Button>
        )}
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm">
              <History className="mr-2 h-4 w-4" />
              Histórico
            </Button>
          </SheetTrigger>
          <SheetContent className="w-full overflow-y-auto sm:max-w-md">
            <SheetHeader>
              <SheetTitle>Histórico de status</SheetTitle>
            </SheetHeader>
            <div className="mt-4 space-y-2">
              {history.length === 0 && (
                <p className="text-sm text-muted-foreground">Sem alterações registradas.</p>
              )}
              {history.map((h) => (
                <div key={h.id} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-muted-foreground">
                        {h.de ? STATUS_LABEL[h.de as SaleStatus] : "—"}
                      </span>
                      {" → "}
                      <span className="font-medium">{STATUS_LABEL[h.para as SaleStatus]}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      Mudou em {new Date(h.created_at).toLocaleString("pt-BR")}
                    </span>
                  </div>
                  {h.motivo && <p className="mt-1 text-muted-foreground">{h.motivo}</p>}
                </div>
              ))}
            </div>
          </SheetContent>
        </Sheet>
        <Sheet
          open={commentsOpen}
          onOpenChange={(open) => {
            setCommentsOpen(open);
            if (open) void markCommentsRead();
          }}
        >
          <SheetTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={
                commentNeedsAttention
                  ? "border-primary text-primary hover:bg-primary/10 hover:text-primary"
                  : undefined
              }
            >
              <MessageSquare className="mr-2 h-4 w-4" />
              Comentários{comments.length > 0 ? ` (${comments.length})` : ""}
            </Button>
          </SheetTrigger>
          <SheetContent className="w-full overflow-y-auto sm:max-w-md">
            <SheetHeader className="sr-only">
              <SheetTitle>Comentários</SheetTitle>
            </SheetHeader>
            <div className="mt-4">
              <CommentsPanel saleId={id} comments={comments} onAdd={load} />
            </div>
          </SheetContent>
        </Sheet>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="sm">
              <Eye className="mr-2 h-4 w-4" />
              Atividade
            </Button>
          </SheetTrigger>
          <SheetContent className="w-full overflow-y-auto sm:max-w-md">
            <SheetHeader>
              <SheetTitle>Atividade</SheetTitle>
              <SheetDescription>
                Quem fez o quê nessa venda, mais recente primeiro.
              </SheetDescription>
            </SheetHeader>
            <div className="mt-4 space-y-2">
              {activity.length === 0 && (
                <p className="text-sm text-muted-foreground">Sem atividade registrada.</p>
              )}
              {activity.map((a) => {
                const {
                  icon: Icon,
                  label,
                  detail,
                  tone,
                } = describeAtividade(a.acao, asActivityPayload(a.payload));
                return (
                  <div key={a.id} className="flex items-start gap-3 rounded-md border p-3 text-sm">
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${tone === "warn" ? "text-amber-600 dark:text-amber-400" : tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{label}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          Registrado em {new Date(a.created_at).toLocaleString("pt-BR")}
                        </span>
                      </div>
                      {detail && <p className="mt-0.5 text-muted-foreground">{detail}</p>}
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {a.autor_id ? (activityAuthorNames[a.autor_id] ?? "…") : "Sistema"}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </SheetContent>
        </Sheet>
      </div>

      <Dialog open={overviewOpen} onOpenChange={setOverviewOpen}>
        {/* print:static + print:overflow-visible + print:max-h-none: sem isso a impressão só saía
            com o pedaço visível no momento do clique (max-h-[85vh] overflow-y-auto corta o resto do
            conteúdo fora da rolagem, e position:fixed mantém só aquele recorte na página impressa). */}
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto print:static print:max-h-none print:w-auto print:max-w-none print:translate-x-0 print:translate-y-0 print:overflow-visible print:shadow-none">
          <DialogHeader>
            <DialogTitle>Visão geral da venda</DialogTitle>
            <DialogDescription>
              {sale.imovel_id || sale.codigo_interno || `Venda #${sale.id.slice(0, 8)}`} •{" "}
              {STATUS_LABEL[status]}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <ReviewGroup title="Imóvel">
              <ReviewItem label="Imóvel" value={sale.imovel_id || sale.codigo_interno} />
              {/* Campo saiu do formulário; só mostra aqui o valor antigo, se houver. */}
              {sale.codigo_interno && (
                <ReviewItem label="Código interno" value={sale.codigo_interno} />
              )}
              <ReviewItem label="Matrícula" value={sale.matricula} />
              <ReviewItem label="IPTU" value={sale.iptu} />
              <ReviewItem label="Endereço" value={sale.imovel_endereco} />
              <ReviewItem
                label="Bairro / cidade"
                value={[sale.imovel_bairro, sale.imovel_cidade].filter(Boolean).join(" – ") || null}
              />
              <ReviewItem
                label="Tempo de venda"
                value={sale.tempo_venda_dias != null ? `${sale.tempo_venda_dias} dias` : null}
              />
              <ReviewItem
                label="Mídia"
                value={midiaComDetalhe(sale.midia, sale.midia_outro_detalhe)}
              />
              <ReviewItem label="Descrição do imóvel (matrícula)" value={sale.imovel_observacoes} />
              <ReviewItem label="Observações gerais" value={sale.observacoes_gerais} />
            </ReviewGroup>

            <ReviewGroup title="Equipe">
              <ReviewItem label="Corretor captador" value={sale.corretor_captador} />
              <ReviewItem label="Gestor/Team Leader do captador" value={sale.lider_captador_nome} />
              <ReviewItem label="Corretor vendedor" value={sale.corretor_vendedor} />
              <ReviewItem label="Gestor/Team Leader do vendedor" value={sale.lider_vendedor_nome} />
              <ReviewItem label="Indicador do captador" value={sale.indicador_captador} />
              <ReviewItem label="Indicador do vendedor" value={sale.indicador_vendedor} />
              <ReviewItem
                label="Gestor (comissão)"
                value={gestorOptions.find((l) => l.id === sale.coordenador_id)?.nome}
              />
              <ReviewItem
                label="Team Leader (comissão)"
                value={teamLeaderOptions.find((l) => l.id === sale.team_leader_id)?.nome}
              />
            </ReviewGroup>

            <ReviewGroup title="Valores e negociação">
              <ReviewItem label="Valor anunciado" value={money(sale.valor_anunciado)} />
              <ReviewItem label="Valor negociado" value={money(sale.valor_negociado)} />
              <ReviewItem
                label="% Comissão"
                value={sale.percentual_comissao != null ? `${sale.percentual_comissao}%` : null}
              />
              <ReviewItem
                label="Valor total da comissão"
                value={money(sale.valor_total_comissao)}
              />
              <ReviewItem label="Forma de pagamento" value={sale.forma_pagamento} />
              <ReviewItem label="Observações" value={sale.negociacao_observacoes} />
            </ReviewGroup>

            <ReviewGroup title="Divisão de comissão">
              {resumoComissao.lines.map((line, i) => (
                <ReviewItem
                  key={`${line.label}-${i}`}
                  label={line.label}
                  value={`${line.percent.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% — ${money(line.value)}`}
                />
              ))}
              <ReviewItem
                label="Total distribuído"
                value={money(resumoComissao.total - resumoComissao.difference)}
              />
              <ReviewItem label="Comissão bruta (100%)" value={money(resumoComissao.total)} />
              {Math.abs(resumoComissao.difference) > 0.01 && (
                <p className="font-semibold text-destructive">
                  Diferença não distribuída: {money(resumoComissao.difference)}. Confira a divisão
                  antes de finalizar.
                </p>
              )}
              {(sale.percentual_remax != null || sale.valor_remax != null) && (
                <ReviewItem
                  label="Base REMAX (informativa; já distribuída nas linhas acima)"
                  value={`${sale.percentual_remax ?? "—"}% do valor negociado — ${money(distribuicao?.parte_remax ?? sale.valor_remax)}`}
                />
              )}
              {([1, 2, 3] as const).map((n) => {
                const suf = n === 1 ? "" : n;
                const valor = sale[`previsao_recebimento${suf}_valor`];
                const data = sale[`previsao_recebimento${suf}_data`];
                const forma = sale[`previsao_recebimento${suf}_forma`];
                if (valor == null && !data && !forma) return null;
                return (
                  <ReviewItem
                    key={n}
                    label={`Previsão de recebimento — ${n}ª parcela`}
                    value={`${money(valor)}${data ? ` — previsto para ${dateBR(data)}` : ""}${forma ? ` — ${forma}` : ""}`}
                  />
                );
              })}
              {sale.previsao_recebimento_valor == null &&
                sale.previsao_recebimento2_valor == null &&
                sale.previsao_recebimento3_valor == null && (
                  <ReviewItem label="Previsão de recebimento" value={null} />
                )}
            </ReviewGroup>

            <ReviewGroup title="Parceria externa">
              {sale.parceria_tipo ? (
                <>
                  <ReviewItem
                    label="Tipo"
                    value={
                      PARCERIA_TIPOS.find((t) => t.key === sale.parceria_tipo)?.label ??
                      sale.parceria_tipo
                    }
                  />
                  <ReviewItem
                    label="Corretor(a) / Imobiliária parceira"
                    value={sale.parceria_nome}
                  />
                  <ReviewItem label="CPF/CNPJ" value={sale.parceria_cpf_cnpj} />
                  <ReviewItem
                    label="CRECI da parceria"
                    value={
                      sale.parceria_creci
                        ? `CRECI ${sale.parceria_creci_tipo ?? ""} ${sale.parceria_creci}`
                        : null
                    }
                  />
                  <ReviewItem
                    label="% Comissão"
                    value={sale.parceria_percentual != null ? `${sale.parceria_percentual}%` : null}
                  />
                  <ReviewItem label="Valor da comissão" value={money(sale.parceria_valor)} />
                  <ReviewItem label="Banco" value={sale.parceria_banco} />
                  <ReviewItem label="Agência" value={sale.parceria_agencia} />
                  <ReviewItem label="Conta" value={sale.parceria_conta} />
                  <ReviewItem label="PIX" value={sale.parceria_pix} />
                </>
              ) : (
                <ReviewItem label="Sem parceria externa" value={null} />
              )}
            </ReviewGroup>

            <ReviewGroup title="Posse">
              <ReviewItem label="Data de entrega da posse" value={dateBR(sale.posse_data)} />
              <ReviewItem label="Observações" value={sale.posse_observacoes} />
            </ReviewGroup>

            <ReviewGroup title="Partes (qualificação para o contrato)">
              <div className="mb-2 print:hidden">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!qualificacaoCompleta(parties)}
                  onClick={() =>
                    copiarTexto(qualificacaoCompleta(parties), "Qualificação completa")
                  }
                >
                  <Copy className="mr-2 h-4 w-4" />
                  Copiar qualificação completa
                </Button>
              </div>
              {qualificacaoCompleta(parties) && (
                <p className="whitespace-pre-wrap text-xs">{qualificacaoCompleta(parties)}</p>
              )}
              {partiesComNome(parties).map((papel, i, arr) => {
                const p = parties[papel];
                return (
                  <div key={papel} className={i < arr.length - 1 ? "border-b pb-2 mb-2" : ""}>
                    <div className="mb-1 font-medium">
                      {parteLabel(papel)} — {p.nome}
                    </div>
                    {p.tipo_pessoa === "juridica" && (
                      <>
                        <ReviewItem label="Razão social" value={p.razao_social} />
                        <ReviewItem label="CNPJ" value={p.cnpj} />
                      </>
                    )}
                    <ReviewItem label="CPF" value={p.cpf_cnpj} />
                    <ReviewItem label="RG" value={p.rg} />
                    <ReviewItem label="Profissão" value={p.profissao} />
                    <ReviewItem label="E-mail" value={p.email} />
                    <ReviewItem label="Telefone" value={p.telefone} />
                    <ReviewItem label="Endereço" value={p.endereco} />
                    <ReviewItem label="Regime de casamento" value={p.regime_casamento} />
                  </div>
                );
              })}
              {partiesComNome(parties).length === 0 && (
                <ReviewItem label="Nenhuma parte preenchida" value={null} />
              )}
            </ReviewGroup>

            <ReviewGroup title="Pagamento">
              <ReviewItem
                label="Entrada"
                value={
                  [money(payment?.entrada_valor), payment?.entrada_data]
                    .filter(Boolean)
                    .join(" — ") || null
                }
              />
              <ReviewItem
                label="Parcela 1"
                value={
                  [money(payment?.parcela1_valor), payment?.parcela1_data]
                    .filter(Boolean)
                    .join(" — ") || null
                }
              />
              <ReviewItem
                label="Parcela 2"
                value={
                  [money(payment?.parcela2_valor), payment?.parcela2_data]
                    .filter(Boolean)
                    .join(" — ") || null
                }
              />
              <ReviewItem
                label="Pagamento final"
                value={
                  [money(payment?.pagamento_final_valor), payment?.pagamento_final_data]
                    .filter(Boolean)
                    .join(" — ") || null
                }
              />
              <ReviewItem label="FGTS" value={payment?.fgts ? money(payment?.fgts_valor) : "Não"} />
              <ReviewItem
                label="Tipo de pagamento"
                value={
                  payment
                    ? payment.tipo_pagamento === "financiamento"
                      ? "Financiamento"
                      : payment.tipo_pagamento === "consorcio"
                        ? "Consórcio"
                        : "Vista"
                    : null
                }
              />
              {payment?.tipo_pagamento === "financiamento" && (
                <>
                  <ReviewItem
                    label="Financiamento"
                    value={`${money(payment?.financiamento_valor)}${payment?.financiamento_banco ? ` — ${payment.financiamento_banco}` : ""}`}
                  />
                  <ReviewItem
                    label="Correspondente bancário"
                    value={payment?.financiamento_correspondente}
                  />
                  <ReviewItem label="Oba Crédito" value={payment?.oba_credito ? "Sim" : "Não"} />
                  <ReviewItem
                    label="Previsão da liberação do crédito"
                    value={dateBR(payment?.financiamento_previsao)}
                  />
                </>
              )}
              {payment?.tipo_pagamento === "consorcio" && (
                <>
                  <ReviewItem
                    label="Valor da carta de consórcio"
                    value={money(payment?.consorcio_valor)}
                  />
                  <ReviewItem
                    label="Consórcio"
                    value={
                      [
                        payment?.consorcio_nome,
                        payment?.consorcio_grupo && `Grupo ${payment.consorcio_grupo}`,
                        payment?.consorcio_cota && `Cota ${payment.consorcio_cota}`,
                      ]
                        .filter(Boolean)
                        .join(" — ") || null
                    }
                  />
                </>
              )}
              <ReviewItem label="Observações" value={payment?.observacoes} />
            </ReviewGroup>

            <ReviewGroup title="Dados bancários de recebimento">
              {bankMode(sale.contas_vendedores_individuais, banks) === "unica" ? (
                <div>
                  <div className="mb-1 font-medium">Conta única da venda</div>
                  <ReviewItem label="Titular" value={sharedBank(banks)?.titular} />
                  <ReviewItem label="Banco" value={sharedBank(banks)?.banco} />
                  <ReviewItem label="Agência" value={sharedBank(banks)?.agencia} />
                  <ReviewItem label="Conta" value={sharedBank(banks)?.conta} />
                  <ReviewItem label="PIX" value={sharedBank(banks)?.pix} />
                </div>
              ) : (
                Object.keys(parties)
                  .filter((p) => p.startsWith("vendedor_"))
                  .sort((a, b) => parteSortKey(a)[1] - parteSortKey(b)[1])
                  .map((papel) => {
                    const b = banks[papel];
                    return (
                      <div key={papel} className="mb-2 border-b pb-2">
                        <div className="mb-1 font-medium">{parteLabel(papel)}</div>
                        <ReviewItem label="Titular" value={b?.titular} />
                        <ReviewItem label="Banco" value={b?.banco} />
                        <ReviewItem label="Agência" value={b?.agencia} />
                        <ReviewItem label="Conta" value={b?.conta} />
                        <ReviewItem label="PIX" value={b?.pix} />
                      </div>
                    );
                  })
              )}
            </ReviewGroup>

            <ReviewGroup title="Documentos">
              <div className="mb-2 print:hidden">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!docs.length}
                  onClick={() =>
                    copiarTexto(
                      listaDocumentos(docs, (tipo) => tipoDocLabel(tipo) ?? tipo, parteLabel),
                      "Lista de documentos",
                    )
                  }
                >
                  <Copy className="mr-2 h-4 w-4" />
                  Copiar lista de documentos
                </Button>
              </div>
              {docs.length === 0 && <ReviewItem label="Nenhum documento enviado" value={null} />}
              {docs.map((d) => (
                <ReviewItem
                  key={d.id}
                  label={d.file_name}
                  value={<DocStatusBadge status={d.status} />}
                />
              ))}
            </ReviewGroup>

            <ReviewGroup title="Histórico">
              {history.length === 0 && (
                <ReviewItem label="Sem alterações registradas" value={null} />
              )}
              {history.map((h) => (
                <ReviewItem
                  key={h.id}
                  label={`${h.de ? STATUS_LABEL[h.de as SaleStatus] : "—"} → ${STATUS_LABEL[h.para as SaleStatus]}`}
                  value={`Mudou em ${new Date(h.created_at).toLocaleString("pt-BR")}`}
                />
              ))}
            </ReviewGroup>
          </div>
          <DialogFooter className="print:hidden">
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="mr-2 h-4 w-4" />
              Imprimir
            </Button>
            <Button onClick={() => setOverviewOpen(false)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card className="print:hidden">
        <CardContent className="space-y-3 p-4">
          <SaleFlowStepper status={status} />
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-primary/5 p-3 text-sm">
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                Próxima etapa
              </div>
              <div className="font-medium">
                {assinaturaManual
                  ? "Aguardando assinatura manual (papel) e upload do contrato assinado"
                  : proximoResponsavel(status).titulo}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground">
              <span>
                Responsável:{" "}
                <span className="font-medium text-foreground">
                  {proximoResponsavel(status).papel}
                </span>
              </span>
              <AgingBadge since={stageChangedAt} prefixo="Nesta etapa" />
            </div>
          </div>
          {(contratoDocs.length > 0 || contratoAssinadoDocs.length > 0) &&
            status !== "ocorrencia_concluida" && (
              <div className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-2.5 text-xs">
                {contratoAssinadoDocs.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <FileCheck className="h-3.5 w-3.5 shrink-0 text-primary" />{" "}
                      <span className="shrink-0">Contrato assinado:</span>{" "}
                      <b
                        className="truncate text-foreground"
                        title={contratoAssinadoDocs[contratoAssinadoDocs.length - 1].file_name}
                      >
                        {contratoAssinadoDocs[contratoAssinadoDocs.length - 1].file_name}
                      </b>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0"
                      onClick={() =>
                        abrirContratoRapido(contratoAssinadoDocs[contratoAssinadoDocs.length - 1])
                      }
                    >
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      Ver / baixar
                    </Button>
                  </div>
                )}
                {contratoDocs.length > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <FileCheck className="h-3.5 w-3.5 shrink-0 text-primary" />{" "}
                      <span className="shrink-0">Contrato (versão para revisão):</span>{" "}
                      <b
                        className="truncate text-foreground"
                        title={contratoDocs[contratoDocs.length - 1].file_name}
                      >
                        {contratoDocs[contratoDocs.length - 1].file_name}
                      </b>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0"
                      onClick={() => abrirContratoRapido(contratoDocs[contratoDocs.length - 1])}
                    >
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      Ver / baixar
                    </Button>
                  </div>
                )}
                {certidoesJuridicoDocs.length > 0 && (
                  <div className="space-y-1 border-t border-primary/20 pt-1.5">
                    <div className="text-muted-foreground">Certidões (Jurídico):</div>
                    {certidoesJuridicoDocs.map((d) => (
                      <div key={d.id} className="flex items-center justify-between gap-2 pl-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <FileCheck className="h-3.5 w-3.5 shrink-0 text-primary" />{" "}
                          <b
                            className="truncate text-foreground"
                            title={d.descricao || d.file_name}
                          >
                            {d.descricao || d.file_name}
                          </b>
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 shrink-0"
                          onClick={() => abrirContratoRapido(d)}
                        >
                          <Eye className="mr-1.5 h-3.5 w-3.5" />
                          Ver / baixar
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          {escolhaAssinatura && (
            <EscolhaAssinaturaVenda
              bloqueado={sale.contrato_libera_assinatura === false}
              contratoNome={csConfig.enabled ? (csConfig.contrato?.file_name ?? null) : null}
              ultimoPasso={
                podeMarcarAssinado(papeisAssinatura)
                  ? undefined
                  : "o gestor, team leader ou ADM marca como assinado"
              }
              onClicksign={() => setCsSendOpen(true)}
              onManual={() => changeStatus("aguardando_assinatura", "Assinatura manual (papel)")}
            />
          )}
          <Dialog open={atalhoEscolhaOpen} onOpenChange={setAtalhoEscolhaOpen}>
            <DialogContent className="max-h-[90vh] max-w-2xl grid-cols-[minmax(0,1fr)] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Enviar direto para assinatura</DialogTitle>
                <DialogDescription>
                  Pula a conferência do corretor. Escolha como o contrato vai ser assinado.
                </DialogDescription>
              </DialogHeader>
              {clicksignAtalhoGestor && (
                <EscolhaAssinaturaVenda
                  bloqueado={sale.contrato_libera_assinatura === false}
                  contratoNome={csConfig.enabled ? (csConfig.contrato?.file_name ?? null) : null}
                  tituloClicksign="Assinatura digital (Clicksign)"
                  tituloManual="Manual (papel)"
                  onClicksign={() => {
                    setAtalhoEscolhaOpen(false);
                    setCsSendOpen(true);
                  }}
                  onManual={async () => {
                    await changeStatus("aguardando_assinatura", "Assinatura manual (papel)");
                    setAtalhoEscolhaOpen(false);
                  }}
                />
              )}
            </DialogContent>
          </Dialog>
          {assinaturaManual && (
            <AssinaturaManualCard
              podeOperar={podeAssinatura}
              podeMarcar={podeMarcarAssinado(papeisAssinatura)}
              podeDevolver={podeDevolverDaAssinatura(papeisAssinatura)}
              podeTrocarParaClicksign={podeTrocarParaClicksign(
                csConfig,
                status,
                papeisAssinatura,
                contratoAssinadoDocs.length > 0,
              )}
              assinadoNome={
                contratoAssinadoDocs[contratoAssinadoDocs.length - 1]?.file_name ?? null
              }
              onSubir={() => {
                setContratoAssinadoFile(null);
                setContratoAssinadoDialogOpen(true);
              }}
              onMarcar={() => void marcarContratoAssinado()}
              onTrocarParaClicksign={() => setCsSendOpen(true)}
              onDevolver={() => openReturnDialog("em_elaboracao_contrato")}
            />
          )}
          {csConfig.enabled &&
            [
              ...(clicksignAtalhoGestor ? ["contrato_conferencia_gestor"] : []),
              "contrato_ok_corretor",
              "aguardando_assinatura",
              "contrato_assinado",
              "ocorrencia_pendente",
            ].includes(status) && (
              <ClicksignVenda
                db={supabase}
                saleId={sale.id}
                status={status}
                config={csConfig}
                parties={Object.values(parties)}
                sendOpen={csSendOpen}
                onSendOpenChange={setCsSendOpen}
                onIrParaParte={(parte) => void levarAoCampo(`email_${parte}`)}
                signedDoc={contratoAssinadoDocs[contratoAssinadoDocs.length - 1] ?? null}
                onOpenSignedDoc={() =>
                  void abrirContratoRapido(contratoAssinadoDocs[contratoAssinadoDocs.length - 1])
                }
                onChanged={recarregarClicksign}
              />
            )}
          {locked && (
            <div className="rounded-md border border-emerald-300 bg-emerald-50 p-2 text-xs text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              🔒 <b>Venda travada pelo Financeiro.</b> Corretor, gestor e jurídico ficam em modo
              leitura. Somente Financeiro, Administrador ou Administrador principal podem reabrir
              edições.
            </div>
          )}
          {!editable && isOwner && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              Esta venda está travada para edição enquanto está em <b>{STATUS_LABEL[status]}</b>.
            </div>
          )}
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Progresso do checklist</span>
            <span className="font-medium">
              {progress}% • Documentos aprovados: {docsApproved}/{requiredTypes.length}
            </span>
          </div>
          <Progress value={progress} />
          {pendencias.length > 0 && isOwner && (
            <div className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <div className="mb-1 font-medium">Pendências para envio:</div>
              <ul className="list-inside list-disc space-y-0.5" data-testid="pendencias-envio">
                {/* Todas, na ordem em que aparecem na tela; clicar leva ao campo. */}
                {[
                  ...ordenarPorPosicao(pendencias).map((x) => x.pendencia),
                  ...pendencias.filter((p) => !destinoDaPendencia(p.campo)),
                ].map((p) => (
                  <li key={p.campo}>{pendenciaClicavel(p)}</li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <LinkAcompanhamentoVenda
        saleId={sale.id}
        compradores={partiesComNome(parties)
          .filter((p) => p.startsWith("comprador_"))
          .map((p) => parties[p].nome ?? "")}
        vendedores={partiesComNome(parties)
          .filter((p) => p.startsWith("vendedor_"))
          .map((p) => parties[p].nome ?? "")}
      />

      {status === "ocorrencia_concluida" ? (
        <SaleReport
          sale={sale}
          parties={parties}
          payment={payment}
          docs={docs}
          history={history}
          canReopen={isFinanceiro}
          onReopened={load}
          distribuicao={distribuicao}
        />
      ) : (
        <div id="venda-wizard">
          <Wizard
            steps={steps}
            current={step}
            onChange={setStep}
            dirty={currentDirty}
            onBeforeLeave={onBeforeLeave}
            lastStepAction={
              primaryAction && (
                <Button onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
                  <primaryAction.icon className="mr-2 h-4 w-4" />
                  {primaryAction.label}
                </Button>
              )
            }
          />
        </div>
      )}

      {saving && (
        <p className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground shadow">
          Salvando…
        </p>
      )}

      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {envioDiretoJuridico
                ? "Conferência antes de enviar ao jurídico"
                : "Conferência antes de enviar"}
            </DialogTitle>
            <DialogDescription>
              {envioDiretoJuridico
                ? "Você é gestor/team leader responsável por esta venda — revise antes de encaminhar direto ao jurídico."
                : "Revise o que foi preenchido antes de enviar para o gestor."}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[28rem] space-y-4 overflow-y-auto text-sm">
            {pendencias.length === 0 ? (
              <div className="rounded-md bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <CheckCircle2 className="mr-2 inline h-4 w-4" />
                {envioDiretoJuridico
                  ? "Venda pronta para enviar ao jurídico."
                  : "Venda pronta para revisão."}
              </div>
            ) : (
              <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mr-2 inline h-4 w-4" />
                {pendencias.length} pendência(s). Corrija antes de enviar.
                <ul className="mt-2 space-y-1 pl-2">
                  {pendencias.map((p) => (
                    <li key={p.campo} className="flex items-start gap-2">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                      {pendenciaClicavel(p)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {blocoAvisosConferencia}

            {envioDiretoJuridico && docsPendentesAprovacao.length > 0 && (
              <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mr-2 inline h-4 w-4" />
                {docsDoProprioGestor
                  ? `${docsPendentesAprovacao.length} documento(s) obrigatório(s) faltando ou recusado(s). Envie-os na etapa Documentos antes de enviar ao jurídico.`
                  : `${docsPendentesAprovacao.length} documento(s) ainda não aprovado(s). Aprove-os na etapa Documentos antes de enviar ao jurídico.`}
                <ul className="mt-2 space-y-1 pl-2">
                  {docsPendentesAprovacao.map((p) => (
                    <li key={p.campo} className="flex items-start gap-2">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                      {pendenciaClicavel(p)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {envioDiretoJuridico && comissaoExcedida && (
              <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mr-2 inline h-4 w-4" />A soma da comissão do captador (
                {money(formSale.valor_comissao_captador)}) e do vendedor (
                {money(formSale.valor_comissao_vendedor)}) ultrapassa o valor total da comissão (
                {money(formSale.valor_total_comissao)}). Ajuste na Divisão da comissão antes de
                enviar ao jurídico.
              </div>
            )}

            {envioDiretoJuridico && distribuicao && !distribuicao.calculo_valido && (
              <div className="rounded-md bg-destructive/10 p-3 text-destructive">
                <p className="flex items-center font-medium">
                  <AlertTriangle className="mr-2 inline h-4 w-4" />
                  Divisão da comissão com inconsistências — ajuste antes de enviar ao jurídico:
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-6">
                  {(distribuicao.inconsistencias ?? []).map((msg: string, i: number) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3">
              <ReviewGroup title="Imóvel">
                <ReviewItem label="Imóvel" value={sale.imovel_id || sale.codigo_interno} />
                <ReviewItem label="Matrícula" value={sale.matricula} />
              </ReviewGroup>

              <ReviewGroup title="Valores e negociação">
                <ReviewItem label="Valor anunciado" value={money(sale.valor_anunciado)} />
                <ReviewItem label="Valor negociado" value={money(sale.valor_negociado)} />
                <ReviewItem
                  label="% Comissão"
                  value={sale.percentual_comissao != null ? `${sale.percentual_comissao}%` : null}
                />
                <ReviewItem
                  label="Valor total da comissão"
                  value={money(sale.valor_total_comissao)}
                />
              </ReviewGroup>

              <ReviewGroup title="Parceria externa">
                {sale.parceria_tipo ? (
                  <>
                    <ReviewItem
                      label="Tipo"
                      value={
                        PARCERIA_TIPOS.find((t) => t.key === sale.parceria_tipo)?.label ??
                        sale.parceria_tipo
                      }
                    />
                    <ReviewItem
                      label="Corretor(a) / Imobiliária parceira"
                      value={sale.parceria_nome}
                    />
                    <ReviewItem label="Valor da comissão" value={money(sale.parceria_valor)} />
                  </>
                ) : (
                  <ReviewItem label="Sem parceria externa" value={null} />
                )}
              </ReviewGroup>

              <ReviewGroup title="Partes">
                {partiesComNome(parties).map((papel) => (
                  <ReviewItem key={papel} label={parteLabel(papel)} value={parties[papel]?.nome} />
                ))}
                {partiesComNome(parties).length === 0 && (
                  <ReviewItem label="Nenhuma parte preenchida" value={null} />
                )}
              </ReviewGroup>

              <ReviewGroup title="Pagamento">
                <ReviewItem label="Entrada" value={money(payment?.entrada_valor)} />
                <ReviewItem
                  label="Financiamento"
                  value={
                    payment?.financiamento
                      ? `${money(payment?.financiamento_valor)}${payment?.financiamento_banco ? ` — ${payment.financiamento_banco}` : ""}`
                      : "Não"
                  }
                />
              </ReviewGroup>

              <ReviewGroup title="Documentos">
                {envioDiretoJuridico && !docsDoProprioGestor ? (
                  <ReviewItem label="Aprovados" value={`${docsApproved}/${requiredTypes.length}`} />
                ) : (
                  <ReviewItem label="Anexados" value={`${docs.length}`} />
                )}
              </ReviewGroup>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReviewOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={confirmSendForReview}
              disabled={
                pendencias.length > 0 ||
                (envioDiretoJuridico &&
                  (docsPendentesAprovacao.length > 0 ||
                    comissaoExcedida ||
                    (!!distribuicao && !distribuicao.calculo_valido)))
              }
            >
              {envioDiretoJuridico ? "Confirmar e enviar ao jurídico" : "Confirmar envio"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={approveJuridicoOpen} onOpenChange={setApproveJuridicoOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Conferência antes de enviar ao jurídico</DialogTitle>
            <DialogDescription>
              Revise o que o corretor preencheu antes de aprovar e mandar pro jurídico.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[28rem] space-y-4 overflow-y-auto text-sm">
            {docsPendentesAprovacao.length === 0 ? (
              <div className="rounded-md bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <CheckCircle2 className="mr-2 inline h-4 w-4" />
                {docsDoProprioGestor
                  ? "Todos os documentos obrigatórios foram enviados."
                  : "Todos os documentos obrigatórios estão aprovados."}
              </div>
            ) : (
              <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mr-2 inline h-4 w-4" />
                {docsDoProprioGestor
                  ? `${docsPendentesAprovacao.length} documento(s) obrigatório(s) faltando ou recusado(s). Envie-os na etapa Documentos antes de enviar ao jurídico.`
                  : `${docsPendentesAprovacao.length} documento(s) ainda não aprovado(s). Aprove-os na etapa Documentos antes de enviar ao jurídico.`}
                <ul className="mt-2 space-y-1 pl-2">
                  {docsPendentesAprovacao.map((p) => (
                    <li key={p.campo} className="flex items-start gap-2">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                      {pendenciaClicavel(p)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {blocoAvisosConferencia}

            {comissaoExcedida && (
              <div className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                <AlertTriangle className="mr-2 inline h-4 w-4" />A soma da comissão do captador (
                {money(formSale.valor_comissao_captador)}) e do vendedor (
                {money(formSale.valor_comissao_vendedor)}) ultrapassa o valor total da comissão (
                {money(formSale.valor_total_comissao)}). Ajuste na Divisão da comissão antes de
                enviar ao jurídico.
              </div>
            )}

            {distribuicao && !distribuicao.calculo_valido && (
              <div className="rounded-md bg-destructive/10 p-3 text-destructive">
                <p className="flex items-center font-medium">
                  <AlertTriangle className="mr-2 inline h-4 w-4" />
                  Divisão da comissão com inconsistências — ajuste antes de enviar ao jurídico:
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-6">
                  {(distribuicao.inconsistencias ?? []).map((msg: string, i: number) => (
                    <li key={i}>{msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3">
              <ReviewGroup title="Imóvel">
                <ReviewItem label="Imóvel" value={sale.imovel_id || sale.codigo_interno} />
                <ReviewItem label="Matrícula" value={sale.matricula} />
              </ReviewGroup>

              <ReviewGroup title="Valores e negociação">
                <ReviewItem label="Valor anunciado" value={money(sale.valor_anunciado)} />
                <ReviewItem label="Valor negociado" value={money(sale.valor_negociado)} />
                <ReviewItem
                  label="% Comissão"
                  value={sale.percentual_comissao != null ? `${sale.percentual_comissao}%` : null}
                />
                <ReviewItem
                  label="Valor total da comissão"
                  value={money(sale.valor_total_comissao)}
                />
              </ReviewGroup>

              <ReviewGroup title="Parceria externa">
                {sale.parceria_tipo ? (
                  <>
                    <ReviewItem
                      label="Tipo"
                      value={
                        PARCERIA_TIPOS.find((t) => t.key === sale.parceria_tipo)?.label ??
                        sale.parceria_tipo
                      }
                    />
                    <ReviewItem
                      label="Corretor(a) / Imobiliária parceira"
                      value={sale.parceria_nome}
                    />
                    <ReviewItem label="Valor da comissão" value={money(sale.parceria_valor)} />
                  </>
                ) : (
                  <ReviewItem label="Sem parceria externa" value={null} />
                )}
              </ReviewGroup>

              <ReviewGroup title="Partes">
                {partiesComNome(parties).map((papel) => (
                  <ReviewItem key={papel} label={parteLabel(papel)} value={parties[papel]?.nome} />
                ))}
              </ReviewGroup>

              <ReviewGroup title="Pagamento">
                <ReviewItem label="Entrada" value={money(payment?.entrada_valor)} />
                <ReviewItem
                  label="Financiamento"
                  value={
                    payment?.financiamento
                      ? `${money(payment?.financiamento_valor)}${payment?.financiamento_banco ? ` — ${payment.financiamento_banco}` : ""}`
                      : "Não"
                  }
                />
              </ReviewGroup>

              <ReviewGroup title="Documentos">
                <ReviewItem label="Aprovados" value={`${docsApproved}/${requiredTypes.length}`} />
              </ReviewGroup>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setApproveJuridicoOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={confirmApproveJuridico}
              disabled={
                docsPendentesAprovacao.length > 0 ||
                comissaoExcedida ||
                (!!distribuicao && !distribuicao.calculo_valido)
              }
            >
              Confirmar e enviar ao jurídico
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={returnOpen} onOpenChange={setReturnOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Devolver venda para ajuste</DialogTitle>
            <DialogDescription>Descreva o motivo. O corretor será notificado.</DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Motivo da devolução"
            placeholder="Motivo da devolução (obrigatório)"
            value={returnMotivo}
            onChange={(e) => setReturnMotivo(e.target.value)}
            rows={4}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReturnOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={submitReturn} disabled={!returnMotivo.trim()}>
              Devolver
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={unarchiveOpen} onOpenChange={setUnarchiveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desarquivar venda</DialogTitle>
            <DialogDescription>
              A venda volta para a etapa em que estava antes de ser arquivada
              {etapaAntesDeArquivar ? ` (${STATUS_LABEL[etapaAntesDeArquivar]})` : ""}. Descreva o
              motivo; isso fica registrado no histórico da venda.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Motivo do desarquivamento"
            placeholder="Motivo (obrigatório)"
            value={unarchiveMotivo}
            onChange={(e) => setUnarchiveMotivo(e.target.value)}
            rows={4}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUnarchiveOpen(false)}>
              Voltar
            </Button>
            <Button onClick={submitUnarchive} disabled={!unarchiveMotivo.trim()}>
              Desarquivar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {archiveTarget === "arquivada" ? "Arquivar venda" : "Cancelar venda"}
            </DialogTitle>
            <DialogDescription>
              Descreva o motivo. Isso fica registrado no histórico da venda.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Motivo"
            placeholder="Motivo (obrigatório)"
            value={archiveMotivo}
            onChange={(e) => setArchiveMotivo(e.target.value)}
            rows={4}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setArchiveOpen(false)}>
              Voltar
            </Button>
            <Button
              variant={archiveTarget === "cancelada" ? "destructive" : "default"}
              onClick={submitArchive}
              disabled={!archiveMotivo.trim()}
            >
              {archiveTarget === "arquivada" ? "Arquivar" : "Cancelar venda"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={contratoDialogOpen}
        onOpenChange={(o) => {
          if (!contratoUploading) setContratoDialogOpen(o);
        }}
      >
        {/* grid-cols-[minmax(0,1fr)]: sem isso um nome de PDF longo alargava a coluna do grid e a
            caixa "já anexado(s)" vazava à direita do modal (print de Denis 19/10, t_70ebc484). */}
        <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {contratoDocs.length > 0 ? "Substituir versão do contrato" : "Anexar contrato"}
            </DialogTitle>
            <DialogDescription>
              {status === "em_elaboracao_contrato"
                ? 'Envie o arquivo do contrato (PDF, DOC ou DOCX). Depois de anexar, confira o arquivo e use o botão "Enviar ao gestor" quando estiver pronto.'
                : "Versão do contrato para revisão, antes de assinar (PDF, DOC ou DOCX). Aqui você também atualiza a pendência de documento. Salvar não envia para assinatura nem muda a etapa da venda."}
            </DialogDescription>
          </DialogHeader>

          {status !== "em_elaboracao_contrato" && (
            <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
              Contrato já assinado no papel? Ele vai em <b>“Subir contrato assinado”</b>, que
              aparece quando a venda está na assinatura manual.
            </p>
          )}

          {contratoDocs.length > 0 && (
            <div className="min-w-0 rounded-md border bg-muted/40 p-3 text-sm">
              <div className="mb-1 font-medium">Contrato(s) já anexado(s):</div>
              <ul className="space-y-1 text-muted-foreground">
                {contratoDocs.map((d) => (
                  <li key={d.id} className="flex min-w-0 items-start gap-2">
                    <FileCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{d.file_name}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 text-xs">
                Selecionar um novo arquivo abaixo substitui a versão atual.
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label>
              Arquivo do contrato{" "}
              {contratoDocs.length === 0 && <span className="text-destructive">*</span>}
            </Label>
            <SeletorArquivo
              arquivo={contratoFile}
              onChange={setContratoFile}
              ariaLabel="Arquivo do contrato"
              accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={contratoUploading}
            />
          </div>

          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-center gap-2">
              <Switch
                aria-label="Está faltando algum documento?"
                checked={contratoFaltaDoc}
                onCheckedChange={setContratoFaltaDoc}
                disabled={contratoUploading}
              />
              <Label
                className="cursor-pointer"
                onClick={() => !contratoUploading && setContratoFaltaDoc((v) => !v)}
              >
                Está faltando algum documento?
              </Label>
            </div>
            {contratoFaltaDoc && (
              <Textarea
                aria-label="Descreva o que está faltando"
                placeholder="Descreva o que está faltando"
                value={contratoFaltaDocDesc}
                onChange={(e) => setContratoFaltaDocDesc(e.target.value)}
                disabled={contratoUploading}
                rows={3}
              />
            )}
            <div className="flex items-center gap-2 border-t pt-3">
              <Switch
                aria-label="Libera o gestor a enviar para assinatura"
                checked={contratoLiberaAssinatura}
                onCheckedChange={setContratoLiberaAssinatura}
                disabled={contratoUploading}
              />
              <Label
                className="cursor-pointer"
                onClick={() => !contratoUploading && setContratoLiberaAssinatura((v) => !v)}
              >
                Libera o gestor a enviar para assinatura
              </Label>
            </div>
            {!contratoLiberaAssinatura && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                Enquanto isso estiver desmarcado, o gestor não vai conseguir mandar o contrato para
                assinatura.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setContratoDialogOpen(false)}
              disabled={contratoUploading}
            >
              Cancelar
            </Button>
            <Button
              onClick={uploadContrato}
              disabled={contratoUploading || (!contratoFile && contratoDocs.length === 0)}
            >
              {contratoUploading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />
                  Enviando…
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" />
                  {contratoDocs.length === 0
                    ? "Anexar contrato"
                    : contratoFile
                      ? "Substituir versão"
                      : "Salvar"}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={contratoAssinadoDialogOpen}
        onOpenChange={(o) => {
          if (!contratoAssinadoUploading) setContratoAssinadoDialogOpen(o);
        }}
      >
        <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Subir contrato assinado</DialogTitle>
            <DialogDescription>
              {podeMarcarAssinado(papeisAssinatura)
                ? 'Envie o arquivo do contrato assinado (PDF, DOC ou DOCX). Depois de subir, confira o arquivo e use o botão "Marcar contrato assinado" quando estiver pronto.'
                : "Envie o arquivo do contrato assinado (PDF, DOC ou DOCX). Depois de subir, o gestor, team leader ou ADM confere e marca a venda como assinada."}
            </DialogDescription>
          </DialogHeader>

          {contratoAssinadoDocs.length > 0 && (
            <div className="min-w-0 rounded-md border bg-muted/40 p-3 text-sm">
              <div className="mb-1 font-medium">Contrato(s) assinado(s) já anexado(s):</div>
              <ul className="space-y-1 text-muted-foreground">
                {contratoAssinadoDocs.map((d) => (
                  <li key={d.id} className="flex min-w-0 items-start gap-2">
                    <FileCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{d.file_name}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 text-xs">
                Selecionar um novo arquivo abaixo substitui a versão atual.
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label>
              Arquivo do contrato assinado{" "}
              {contratoAssinadoDocs.length === 0 && <span className="text-destructive">*</span>}
            </Label>
            <SeletorArquivo
              arquivo={contratoAssinadoFile}
              onChange={setContratoAssinadoFile}
              ariaLabel="Arquivo do contrato assinado"
              accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={contratoAssinadoUploading}
            />
          </div>

          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setContratoAssinadoDialogOpen(false)}
              disabled={contratoAssinadoUploading}
            >
              Cancelar
            </Button>
            <Button
              onClick={uploadContratoAssinado}
              disabled={contratoAssinadoUploading || !contratoAssinadoFile}
            >
              {contratoAssinadoUploading ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin motion-reduce:animate-none" />
                  Enviando…
                </>
              ) : (
                <>
                  <Upload className="mr-2 h-4 w-4" />
                  Subir contrato assinado
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={pendingParcelaRemoval !== null}
        onOpenChange={(open) => !open && setPendingParcelaRemoval(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover {pendingParcelaRemoval}ª parcela?</AlertDialogTitle>
            <AlertDialogDescription>
              Os dados preenchidos desta parcela serão limpos da venda e o salvamento automático
              poderá registrar essa alteração.
              {pendingParcelaRemoval === 2 &&
              (formSale.previsao_recebimento3_valor != null ||
                formSale.previsao_recebimento3_data ||
                formSale.previsao_recebimento3_forma)
                ? " A 3ª parcela ocupará o lugar da 2ª."
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingParcelaRemoval === 2) removerParcela2Recebimento();
                if (pendingParcelaRemoval === 3) removerParcela3Recebimento();
                setPendingParcelaRemoval(null);
              }}
            >
              Remover parcela
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Papéis de comprador_N/vendedor_N com nome preenchido, em ordem — usado nos resumos/diálogos de conferência. */
function partiesComNome(parties: Record<string, PartyRow>): string[] {
  return Object.keys(parties)
    .filter((p) => /^(vendedor|comprador)_\d+$/.test(p) && parties[p]?.nome)
    .sort((a, b) => {
      const ka = parteSortKey(a),
        kb = parteSortKey(b);
      return ka[0] - kb[0] || ka[1] - kb[1];
    });
}

// Substitui "Comissão corretor X" e "Líquido do X" na Divisão da comissão quando aquele lado é
// parceria externa: o parceiro recebe direto, fora da conta da imobiliária. Só apresentação.
function AvisoLadoParceria({
  lado,
  nome,
}: {
  lado: "captador" | "vendedor";
  nome: string | null | undefined;
}) {
  return (
    <p role="note" className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
      Lado {lado}: parceria com <b>{nome?.trim() || "o parceiro"}</b>. O parceiro recebe a parte
      dele direto, fora desta conta.
    </p>
  );
}

function ReviewGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h3>
      <div className="space-y-1 rounded-md border p-2">{children}</div>
    </div>
  );
}
function ReviewItem({ label, value }: { label: string; value: React.ReactNode }) {
  // Só string dá pra copiar (valores em badge/JSX, tipo status de documento, ficam de fora).
  const copiable = typeof value === "string" && value.trim().length > 0;
  const copy = async () => {
    if (!copiable) return;
    await navigator.clipboard.writeText(value as string);
    toast.success(`"${label}" copiado`);
  };
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span
        role={copiable ? "button" : undefined}
        title={copiable ? "Clique para copiar" : undefined}
        onClick={copy}
        className={`text-right font-medium ${copiable ? "cursor-pointer inline-flex items-center gap-1 hover:text-primary" : ""}`}
      >
        {value ?? <span className="text-muted-foreground">—</span>}
        {copiable && <Copy className="h-3 w-3 shrink-0 opacity-50" />}
      </span>
    </div>
  );
}

/** Tela de revisão da ocorrência (pré-finalização) — mesmo layout de relatório do SaleReport, com ação para confirmar e finalizar. */
function OccurrenceReviewPanel({
  saleId,
  sale,
  parties,
  distribuicao,
  canEdit,
  onChange,
}: {
  saleId: string;
  sale: SaleRow;
  parties: Record<string, PartyRow>;
  distribuicao: StandardDistribution | null;
  canEdit: boolean;
  onChange: () => void;
}) {
  const { hasAny } = useAuth();
  const [occ, setOcc] = useState<OccurrenceRow | null>(null);
  const [commissions, setCommissions] = useState<OccurrenceCommissionRow[]>([]);
  const [partners, setPartners] = useState<OccurrencePartnerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [finalizing, setFinalizing] = useState(false);
  const letterhead = useAgencyLetterhead(sale.organization_id);
  const [confirmExcedidoOpen, setConfirmExcedidoOpen] = useState(false);
  const [excedidoMotivo, setExcedidoMotivo] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const { data: o } = await supabase
      .from("occurrences")
      .select("*")
      .eq("sale_id", saleId)
      .maybeSingle();
    setOcc(o);
    if (o) {
      const [c, p] = await Promise.all([
        supabase
          .from("occurrence_commissions")
          .select("*")
          .eq("occurrence_id", o.id)
          .order("created_at"),
        supabase
          .from("occurrence_partners")
          .select("*")
          .eq("occurrence_id", o.id)
          .order("created_at"),
      ]);
      setCommissions(c.data ?? []);
      setPartners(p.data ?? []);
    }
    setLoading(false);
  }, [saleId]);
  useEffect(() => {
    load();
  }, [load]);

  const concluida = occ?.status === "concluida";
  const somaComissoes = commissions.reduce((s, c) => s + Number(c.valor ?? 0), 0);
  const total = Number(occ?.valor_comissao ?? 0);
  const excedido = total > 0 && somaComissoes > total + 0.01;

  const doFinalizar = async (motivoExcedido?: string) => {
    if (!occ) return;
    setFinalizing(true);
    try {
      // t_1223bf29: uma chamada só, tudo ou nada (ocorrência + venda + histórico + log numa transação, com a RLS de
      // quem clicou). Antes eram 4 gravações soltas: se a venda fosse barrada, a ocorrência ficava concluída e o
      // botão sumia. Agora, em erro, nada é gravado e o botão continua.
      const { error } = await supabase.rpc("finalizar_ocorrencia", {
        p_sale_id: saleId,
        p_justificativa: motivoExcedido ?? null,
      });
      if (error) {
        // Recusa pela previsão (23514): mostra soma das parcelas × comissão e onde corrigir.
        const m = mensagemErroFinalizar(error);
        toast.error(
          m.titulo,
          m.descricao ? { description: m.descricao, duration: 15000 } : undefined,
        );
        return;
      }
      toast.success("Ocorrência finalizada");
      onChange();
      await load();
    } finally {
      setFinalizing(false);
    }
  };
  const finalizar = async () => {
    if (!occ) return;
    // Checagem completa (líquidos negativos, indicador/gestor/parceria excedendo, etc.) — o banco
    // bloqueia isso de qualquer forma (trigger em occurrences), sem exceção nem justificativa
    // possível (diferente do aviso de "excedido" logo abaixo, que já permitia prosseguir com motivo).
    if (distribuicao && !distribuicao.calculo_valido) {
      toast.error(
        `Não é possível concluir a Ocorrência: ${(distribuicao.inconsistencias ?? []).join("; ")}`,
      );
      return;
    }
    if (excedido) {
      setExcedidoMotivo("");
      setConfirmExcedidoOpen(true);
      return;
    }
    await doFinalizar();
  };

  if (loading) return <p className="text-sm text-muted-foreground">Carregando revisão…</p>;
  if (!occ)
    return (
      <p className="text-sm text-muted-foreground">
        Preencha e salve a etapa "Ocorrência" antes de revisar.
      </p>
    );

  return (
    <div className="space-y-4">
      <ComissaoDivergenciaAviso
        sale={sale}
        occ={occ}
        visivel={hasAny(["financeiro", "admin", "super_admin"])}
      />
      <div className="print:border print:border-foreground/30 print:p-4">
        <div className="mb-3 flex items-center justify-between border-b pb-2">
          <div>
            <div className="text-sm font-bold">
              {letterhead?.letterhead?.name ?? letterhead?.error ?? "Identificando imobiliária…"}
            </div>
            {letterhead?.letterhead?.creci && (
              <div className="text-xs text-muted-foreground">{letterhead.letterhead.creci}</div>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="print:hidden"
            onClick={() => window.print()}
            disabled={!letterhead?.letterhead}
          >
            Imprimir
          </Button>
        </div>

        <OccurrenceReportBody
          sale={sale}
          occ={occ}
          commissions={commissions}
          partners={partners}
          parties={parties}
          distribuicao={distribuicao}
        />
      </div>

      {excedido && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200 print:hidden">
          Soma das comissões (R$ {somaComissoes.toFixed(2)}) excede a comissão total (R${" "}
          {total.toFixed(2)}).
        </div>
      )}

      {distribuicao && !distribuicao.calculo_valido && (
        <div className="space-y-1 rounded-md bg-destructive/10 p-3 text-sm text-destructive print:hidden">
          <p className="flex items-center font-medium">
            <AlertTriangle className="mr-2 inline h-4 w-4" />
            Divisão da comissão com inconsistências — ajuste na Resumo antes de concluir:
          </p>
          <ul className="ml-6 list-disc">
            {(distribuicao.inconsistencias ?? []).map((msg: string, i: number) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex justify-end print:hidden">
        {concluida ? (
          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Ocorrência finalizada.
          </p>
        ) : canEdit ? (
          <Button
            onClick={finalizar}
            disabled={finalizing || (!!distribuicao && !distribuicao.calculo_valido)}
          >
            <CheckCircle2 className="mr-2 h-4 w-4" />
            Confirmar e finalizar ocorrência
          </Button>
        ) : null}
      </div>

      <AlertDialog open={confirmExcedidoOpen} onOpenChange={setConfirmExcedidoOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Comissões excedem o total?</AlertDialogTitle>
            <AlertDialogDescription>
              Soma das comissões (R$ {somaComissoes.toFixed(2)}) excede a comissão total (R${" "}
              {total.toFixed(2)}). Para finalizar mesmo assim, explique o motivo — isso fica
              registrado no histórico da venda.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1">
            <Label htmlFor="excedido-motivo">Justificativa (obrigatória)</Label>
            <Textarea
              id="excedido-motivo"
              maxLength={2000}
              value={excedidoMotivo}
              onChange={(e) => setExcedidoMotivo(e.target.value)}
              placeholder="Ex.: bônus extra combinado com o gestor, ajuste retroativo, etc."
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={finalizing}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={finalizing || !excedidoMotivo.trim()}
              onClick={(e) => {
                e.preventDefault();
                setConfirmExcedidoOpen(false);
                doFinalizar(excedidoMotivo.trim());
              }}
            >
              Continuar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Relatório oficial "Ocorrência de compra e venda" — réplica digital do formulário em papel usado pela imobiliária, exibido em vez do wizard de etapas quando a venda está concluída. */
function SaleReport({
  sale,
  parties,
  payment,
  docs,
  history,
  canReopen,
  onReopened,
  distribuicao,
}: {
  sale: SaleRow;
  parties: Record<string, PartyRow>;
  payment: PaymentRow | null;
  docs: DisplayDocument[];
  history: SaleHistoryRow[];
  canReopen: boolean;
  onReopened: () => void;
  distribuicao: StandardDistribution | null;
}) {
  const { user } = useAuth();
  const [occ, setOcc] = useState<OccurrenceRow | null>(null);
  const [commissions, setCommissions] = useState<OccurrenceCommissionRow[]>([]);
  const [partners, setPartners] = useState<OccurrencePartnerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [reopening, setReopening] = useState(false);
  const letterhead = useAgencyLetterhead(sale.organization_id);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenMotivo, setReopenMotivo] = useState("");

  const baixarDocumentoRelatorio = async (doc: DisplayDocument) => {
    const { data, error } = await supabase.storage
      .from("sale-documents")
      .createSignedUrl(doc.storage_path, 300, { download: doc.file_name });
    if (error || !data?.signedUrl) {
      toast.error("Falha ao preparar o download");
      return;
    }
    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.download = doc.file_name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const imprimirDocumentoRelatorio = async (doc: DisplayDocument) => {
    const printWindow = window.open("", "_blank", "noopener,noreferrer");
    if (!printWindow) {
      toast.error("Permita pop-ups para imprimir");
      return;
    }
    const { data, error } = await supabase.storage
      .from("sale-documents")
      .createSignedUrl(doc.storage_path, 300);
    if (error || !data?.signedUrl) {
      printWindow.close();
      toast.error("Falha ao preparar a impressão");
      return;
    }
    const image = /\.(jpe?g|png|gif|webp|bmp)$/i.test(doc.file_name);
    const safeName = String(doc.file_name).replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[char] ?? char,
    );
    printWindow.document.write(`<!doctype html><html><head><title>${safeName}</title><style>
      html,body{margin:0;height:100%;font-family:sans-serif} img{display:block;max-width:100%;max-height:100vh;margin:auto;object-fit:contain}
      iframe{width:100%;height:100vh;border:0}@media print{h1{display:none}}
    </style></head><body><h1>${safeName}</h1>${
      image
        ? `<img src="${data.signedUrl}" alt="${safeName}">`
        : `<iframe src="${data.signedUrl}" title="${safeName}"></iframe>`
    }</body></html>`);
    printWindow.document.close();
    printWindow.onload = () => {
      printWindow.focus();
      setTimeout(() => printWindow.print(), 400);
    };
  };

  const openReopenDialog = () => {
    setReopenMotivo("");
    setReopenOpen(true);
  };
  const reopen = async () => {
    if (!occ) return;
    const motivo = reopenMotivo.trim();
    if (!motivo) {
      toast.error("Justificativa é obrigatória");
      return;
    }
    setReopening(true);
    try {
      const { error: e0 } = await supabase
        .from("occurrences")
        .update({
          status: "pendente",
          aceita_financeiro: false,
          aceita_financeiro_em: null,
          aceita_financeiro_por: null,
          reopen_reason: motivo,
          reopened_at: new Date().toISOString(),
          reopened_by: user!.id,
        })
        .eq("id", occ.id);
      if (e0) {
        toast.error(mensagemErro(e0));
        return;
      }
      const { error: e1 } = await supabase
        .from("sales")
        .update({ status: "ocorrencia_pendente" })
        .eq("id", sale.id);
      if (e1) {
        toast.error(mensagemErro(e1));
        return;
      }
      await supabase.from("sale_status_history").insert({
        sale_id: sale.id,
        de: "ocorrencia_concluida",
        para: "ocorrencia_pendente",
        autor_id: user!.id,
        motivo: `Reaberta: ${motivo}`,
      });
      await supabase.from("activity_logs").insert({
        sale_id: sale.id,
        autor_id: user!.id,
        acao: "occurrence_reopened",
        payload: { motivo },
      });
      // Não passa por notifySaleStatusChange de propósito: reabertura é uma ação corretiva rara
      // (só financeiro/admin fazem), não faz parte da esteira normal de "sua vez"/"toda atualização"
      // coberta por proximoResponsavelRoles, e decidimos não expandir o alcance do WhatsApp pra esse
      // caso agora. Só o corretor é avisado (sino), e não duplica se ele mesmo tiver reaberto.
      // Avisa os corretores participantes (não quem só cadastrou a venda).
      const destinatarios = (await buscarResponsaveisDaVenda(sale.id)).filter(
        (uid) => uid !== user?.id,
      );
      if (destinatarios.length > 0) {
        await supabase.from("notifications").insert(
          destinatarios.map((uid) => ({
            user_id: uid,
            sale_id: sale.id,
            tipo: "occurrence_reopened",
            titulo: "Ocorrência reaberta",
            mensagem: motivo,
          })),
        );
      }
      toast.success("Ocorrência reaberta");
      setReopenOpen(false);
      onReopened();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao reabrir ocorrência"));
    } finally {
      setReopening(false);
    }
  };

  useEffect(() => {
    (async () => {
      const { data: o } = await supabase
        .from("occurrences")
        .select("*")
        .eq("sale_id", sale.id)
        .maybeSingle();
      setOcc(o);
      if (o) {
        const [c, p] = await Promise.all([
          supabase
            .from("occurrence_commissions")
            .select("*")
            .eq("occurrence_id", o.id)
            .order("created_at"),
          supabase
            .from("occurrence_partners")
            .select("*")
            .eq("occurrence_id", o.id)
            .order("created_at"),
        ]);
        setCommissions(c.data ?? []);
        setPartners(p.data ?? []);
      }
      setLoading(false);
    })();
  }, [sale.id]);

  if (loading) return <p className="text-sm text-muted-foreground">Carregando relatório…</p>;

  return (
    <div className="space-y-6">
      <div className="print:border print:border-foreground/30 print:p-4">
        <div className="mb-3 flex items-center justify-between border-b pb-2">
          <div>
            <div className="text-sm font-bold">
              {letterhead?.letterhead?.name ?? letterhead?.error ?? "Identificando imobiliária…"}
            </div>
            {letterhead?.letterhead?.creci && (
              <div className="text-xs text-muted-foreground">{letterhead.letterhead.creci}</div>
            )}
          </div>
          <div className="flex gap-2 print:hidden">
            {canReopen && occ && (
              <Button variant="outline" size="sm" onClick={openReopenDialog} disabled={reopening}>
                <RotateCcw className="mr-2 h-4 w-4" />
                Reabrir ocorrência
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.print()}
              disabled={!letterhead?.letterhead}
            >
              Imprimir
            </Button>
          </div>
        </div>

        <OccurrenceReportBody
          sale={sale}
          occ={occ}
          commissions={commissions}
          partners={partners}
          parties={parties}
          distribuicao={distribuicao}
        />
      </div>

      <div className="space-y-4 print:hidden">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Informações internas (não impressas)
        </h2>
        <SaleSection title="Documentos">
          <div className="space-y-1">
            {docs.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum documento anexado.</p>
            )}
            {docs.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between rounded-md border p-2 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">{d.file_name}</span>
                <div className="ml-2 flex shrink-0 items-center gap-1">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs ${d.status === "aprovado" ? "bg-emerald-100 text-emerald-900" : d.status === "recusado" ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground"}`}
                  >
                    {d.status}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Baixar ${d.file_name}`}
                    title="Baixar"
                    onClick={() => baixarDocumentoRelatorio(d)}
                  >
                    <Download className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Imprimir ${d.file_name}`}
                    title="Imprimir"
                    onClick={() => imprimirDocumentoRelatorio(d)}
                  >
                    <Printer className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </SaleSection>

        <SaleSection title="Histórico">
          <div className="space-y-2">
            {history.length === 0 && (
              <p className="text-sm text-muted-foreground">Sem alterações registradas.</p>
            )}
            {history.map((h) => (
              <div
                key={h.id}
                className="flex items-center justify-between rounded-md border p-2 text-sm"
              >
                <span>
                  {h.de ? STATUS_LABEL[h.de as SaleStatus] : "—"} →{" "}
                  <span className="font-medium">{STATUS_LABEL[h.para as SaleStatus]}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  Mudou em {new Date(h.created_at).toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </div>
        </SaleSection>
      </div>

      <Dialog
        open={reopenOpen}
        onOpenChange={(o) => {
          if (!reopening) setReopenOpen(o);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reabrir ocorrência</DialogTitle>
            <DialogDescription>
              Descreva a justificativa. O corretor será notificado.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Justificativa"
            placeholder="Justificativa (obrigatória)"
            value={reopenMotivo}
            onChange={(e) => setReopenMotivo(e.target.value)}
            rows={4}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReopenOpen(false)} disabled={reopening}>
              Cancelar
            </Button>
            <Button onClick={reopen} disabled={reopening || !reopenMotivo.trim()}>
              Reabrir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CommentsPanel({
  saleId,
  comments,
  onAdd,
}: {
  saleId: string;
  comments: CommentRow[];
  onAdd: () => void;
}) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [escopo, setEscopo] = useState("revisao");
  const add = async () => {
    if (!text.trim()) return;
    const texto = text.trim();
    const { data: comment, error } = await supabase
      .from("sale_comments")
      .insert({ sale_id: saleId, autor_id: user!.id, escopo, texto })
      .select("id")
      .single();
    if (error) toast.error(mensagemErro(error));
    else {
      setText("");
      if (comment) {
        // Sem await: o comentário já está salvo; o aviso segue em segundo plano e uma falha
        // nele não pode travar nem quebrar a tela.
        notifySaleComment({
          data: { saleId, commentId: comment.id, texto },
        }).catch(() => {});
      }
      onAdd();
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Comentários</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2">
          <Select value={escopo} onValueChange={setEscopo}>
            <SelectTrigger aria-label="Visibilidade do comentário" className="md:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="revisao">Revisão</SelectItem>
              <SelectItem value="juridico">Jurídico</SelectItem>
              <SelectItem value="interno">Interno</SelectItem>
            </SelectContent>
          </Select>
          <Textarea
            aria-label="Escreva um comentário"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Escreva um comentário…"
          />
          <Button onClick={add} className="self-start">
            Adicionar
          </Button>
        </div>
        <div className="space-y-2">
          {comments.length === 0 && (
            <p className="text-sm text-muted-foreground">Sem comentários.</p>
          )}
          {comments.map((c) => (
            <div key={c.id} className="rounded-md border p-3 text-sm">
              <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <span className="uppercase">{c.escopo}</span>
                <span>Comentado em {new Date(c.created_at).toLocaleString("pt-BR")}</span>
              </div>
              <p>{c.texto}</p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Sempre que a Resumo é salva (captador/vendedor/indicador/partes extras), joga esses valores
 * direto na ocorrência já criada — sem isso, o que foi preenchido lá só aparecia na Ocorrência
 * depois de alguém clicar manualmente em "Puxar da revisão do gestor". Se a ocorrência ainda não
 * existe, não faz nada (ela nasce com esses dados quando for criada).
 *
 * A sincronização em si (insert/update/delete) roda inteira dentro da RPC sync_occurrence_commissions
 * no banco (transacional — ver migration 20260809000000) em vez de várias chamadas soltas daqui:
 * client-side isso nunca apagava a linha de quem foi removido no Resumo (outro captador/vendedor,
 * indicador, líder), deixando a pessoa presa em relatórios e recebendo comissão mesmo depois de
 * removida. Lança o erro em vez de engolir — quem chama decide como mostrar pro usuário.
 */
// Único ponto do front que chama a RPC. Single-flight por venda: cliques repetidos, autosave e o
// botão "Puxar da revisão do gestor" nunca rodam em paralelo para a mesma venda (em 27/11, 8
// chamadas simultâneas disputaram o lock e estouraram o timeout — 57014). Ver fila-unica-por-chave.
const syncOccurrenceCommissionsFila = criarFilaUnicaPorChave(async (saleId: string) => {
  const { error } = await supabase.rpc("sync_occurrence_commissions", { _sale_id: saleId });
  if (error) throw error;
});
async function syncOccurrenceCommissions(saleId: string) {
  await syncOccurrenceCommissionsFila(saleId);
}

// Apenas este fluxo: não amplia errorMessage global nem expõe message/details/hint do banco.
function resumoSaveErrorMessage(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  switch (code) {
    case "RESUMO_PENDING":
      return "Há edição ou pendência de comissão. Solicite ao gestor/financeiro autorizado que revise e sincronize o Resumo antes de avançar.";
    case "23514":
      return "Dados de comissão incompatíveis. Revise os participantes e seus vínculos (23514).";
    case "23503":
      return "Um vínculo não está disponível. Atualize a página e revise os participantes (23503).";
    case "42501":
      return "Sem permissão para concluir esta operação. Solicite a revisão de um responsável (42501).";
    case "23505":
      return "Há um registro conflitante. Atualize a página antes de tentar novamente (23505).";
    default:
      return "Não foi possível concluir a operação. Verifique a conexão e, se persistir, solicite suporte.";
  }
}

/**
 * Mesma lógica do syncOccurrenceCommissions, mas para a parceria externa (imobiliária externa ou
 * outra unidade RE/MAX) sinalizada na Resumo — a linha em occurrence_partners marcada com
 * from_sale=true é a que fica em sincronia; banco/agência/conta preenchidos depois pelo financeiro
 * não são tocados aqui. Se a parceria for removida na Resumo, a linha sincronizada é apagada.
 */
async function syncOccurrencePartnerFromSale(saleId: string, sale: Partial<SaleRow>) {
  const { data: occ, error: occError } = await supabase
    .from("occurrences")
    .select("id")
    .eq("sale_id", saleId)
    .maybeSingle();
  if (occError) throw occError;
  if (!occ) return;

  const { data: existing, error: selectError } = await supabase
    .from("occurrence_partners")
    .select("*")
    .eq("occurrence_id", occ.id)
    .eq("from_sale", true);
  if (selectError) throw selectError;
  const row = (existing ?? [])[0];

  if (!sale.parceria_tipo) {
    if (row) {
      const { error } = await supabase.from("occurrence_partners").delete().eq("id", row.id);
      if (error) throw error;
    }
    return;
  }

  const data = {
    tipo: sale.parceria_tipo,
    nome: sale.parceria_nome ?? null,
    email: sale.parceria_email?.trim() || null,
    cpf_cnpj: sale.parceria_cpf_cnpj ?? null,
    creci_tipo: sale.parceria_creci_tipo ?? null,
    creci: sale.parceria_creci ?? null,
    percentual: sale.parceria_percentual ?? null,
    valor: sale.parceria_valor ?? null,
  };
  if (row) {
    // Banco/agência/conta/pix NÃO entram aqui de propósito — uma vez que a ocorrência existe,
    // esses campos passam a ser do financeiro, e ressincronizar a cada save da Resumo sobrescreveria
    // o que ele já preencheu.
    if (
      row.tipo !== data.tipo ||
      row.nome !== data.nome ||
      (row.email ?? null) !== data.email ||
      row.cpf_cnpj !== data.cpf_cnpj ||
      row.creci_tipo !== data.creci_tipo ||
      row.creci !== data.creci ||
      Number(row.percentual ?? 0) !== Number(data.percentual ?? 0) ||
      Number(row.valor ?? 0) !== Number(data.valor ?? 0)
    ) {
      const { error } = await supabase.from("occurrence_partners").update(data).eq("id", row.id);
      if (error) throw error;
    }
  } else {
    const { error } = await supabase.from("occurrence_partners").insert({
      occurrence_id: occ.id,
      from_sale: true,
      ...data,
      banco: sale.parceria_banco ?? null,
      agencia: sale.parceria_agencia ?? null,
      conta: sale.parceria_conta ?? null,
      pix: sale.parceria_pix ?? null,
    });
    if (error) throw error;
  }
}

const PREVISAO_RECEBIMENTO_FIELDS = new Set([
  "prev_recebimento_valor",
  "prev_recebimento_data",
  "prev_recebimento_forma",
  "prev_recebimento2_valor",
  "prev_recebimento2_data",
  "prev_recebimento2_forma",
  "prev_recebimento3_valor",
  "prev_recebimento3_data",
  "prev_recebimento3_forma",
]);

// -------- Occurrence step (buffered) --------
function OccurrencePanel({
  saleId,
  sale,
  payment,
  parties,
  commissionExtras,
  distribuicao,
  canEdit,
  onChange,
  registerSaver,
  onDirtyChange,
}: {
  saleId: string;
  sale: SaleRow;
  payment: PaymentRow | null;
  parties: Record<string, PartyRow>;
  commissionExtras: CommissionExtraRow[];
  distribuicao: StandardDistribution | null;
  canEdit: boolean;
  onChange: () => void;
  registerSaver: (fn: Saver | null) => void;
  onDirtyChange: (d: boolean) => void;
}) {
  const { user, hasAny, roles } = useAuth();
  const [occ, setOcc] = useState<OccurrenceRow | null>(null);
  const [formOcc, setFormOcc] = useState<Partial<OccurrenceRow>>({});
  const [dirtyOcc, setDirtyOcc] = useState(false);
  const [mostrarErrosFinanceiros, setMostrarErrosFinanceiros] = useState(false);
  const [commissions, setCommissions] = useState<OccurrenceCommissionRow[]>([]);
  const [formComms, setFormComms] = useState<EditableCommission[]>([]);
  const [dirtyComms, setDirtyComms] = useState(false);
  // Pessoas selecionáveis pro campo "Nome" de cada linha de comissão — mesmo padrão de
  // LancamentoDetail.tsx (3 RPCs combinadas). Antes desta correção, "Nome" aqui era só texto livre:
  // depois que a venda sai de rascunho/devolvida_ajuste (LancamentoDetail vira somente leitura),
  // essa era a ÚNICA tela que ainda editava occurrence_commissions — e não tinha como vincular uma
  // linha a um perfil real, só reescrever o texto. Uma linha criada sem cadastro (ex.: alguém
  // digitou o nome errado sem selecionar da lista) ficava permanentemente sem dono possível de
  // corrigir pela interface.
  const [pessoasAtivas, setPessoasAtivas] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    (async () => {
      const [{ data: corretores }, { data: gestores }, { data: teamLeaders }] = await Promise.all([
        supabase.rpc("list_active_corretores"),
        supabase.rpc("list_active_gestores"),
        supabase.rpc("list_active_team_leaders"),
      ]);
      const norm = (rows: { id: string; nome: string | null }[] | null) =>
        (rows ?? []).map((p) => ({ id: p.id, nome: p.nome ?? p.id }));
      setPessoasAtivas(mesclarPessoasAtivas(norm(corretores), norm(gestores), norm(teamLeaders)));
    })();
  }, []);
  const [partners, setPartners] = useState<OccurrencePartnerRow[]>([]);
  const [formPartners, setFormPartners] = useState<EditablePartner[]>([]);
  const [dirtyPartners, setDirtyPartners] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenMotivo, setReopenMotivo] = useState("");
  const [reopening, setReopening] = useState(false);
  const [saving, setSaving] = useState(false);

  const anyDirty = dirtyOcc || dirtyComms || dirtyPartners;
  const concluida = occ?.status === "concluida";
  const canWrite = canEdit && !concluida;
  useEffect(() => {
    onDirtyChange(anyDirty);
  }, [anyDirty, onDirtyChange]);

  // Espelham dirtyOcc/dirtyComms/dirtyPartners em refs — load() precisa ler o valor mais atual sem
  // depender do ciclo de re-render (usado pra não sobrescrever um buffer que ainda está dirty).
  const dirtyOccRef = useRef(false);
  useEffect(() => {
    dirtyOccRef.current = dirtyOcc;
  }, [dirtyOcc]);
  const dirtyCommsRef = useRef(false);
  useEffect(() => {
    dirtyCommsRef.current = dirtyComms;
  }, [dirtyComms]);
  const dirtyPartnersRef = useRef(false);
  useEffect(() => {
    dirtyPartnersRef.current = dirtyPartners;
  }, [dirtyPartners]);

  // Data oficial da venda (último contrato_assinado em SP) — exibida no campo travado da venda padrão.
  // Se a consulta falhar, fica null e o campo mostra a data já gravada na ocorrência.
  const [dataAssinaturaOficial, setDataAssinaturaOficial] = useState<string | null>(null);
  const dataAssinaturaTravada = dataAssinaturaOcorrenciaTravada(sale.modalidade);

  const load = useCallback(async () => {
    const [{ data: o }, oficial] = await Promise.all([
      supabase.from("occurrences").select("*").eq("sale_id", saleId).maybeSingle(),
      supabase.rpc("data_assinatura_oficial", { _sale_id: saleId }),
    ]);
    setDataAssinaturaOficial(
      !oficial.error && typeof oficial.data === "string" ? oficial.data : null,
    );
    setOcc(o);
    // Não sobrescreve um buffer com edição local ainda não salva: load() roda tanto no mount quanto
    // depois de qualquer save (que já limpa o dirty antes de chamar load(), ver save() abaixo) quanto
    // pelo watcher de mudanças na Resumo logo adiante — sem essa trava, digitar aqui enquanto esse
    // watcher dispara (por causa de uma mudança em OUTRA aba) apagava o que a pessoa estava editando.
    if (!dirtyOccRef.current) setFormOcc(o ?? {});
    if (o) {
      const [c, p] = await Promise.all([
        supabase
          .from("occurrence_commissions")
          .select("*")
          .eq("occurrence_id", o.id)
          .order("created_at"),
        supabase
          .from("occurrence_partners")
          .select("*")
          .eq("occurrence_id", o.id)
          .order("created_at"),
      ]);
      setCommissions(c.data ?? []);
      if (!dirtyCommsRef.current) setFormComms(c.data ?? []);
      setPartners(p.data ?? []);
      if (!dirtyPartnersRef.current) setFormPartners(p.data ?? []);
    }
    setLoading(false);
  }, [saleId]);
  useEffect(() => {
    load();
  }, [load]);

  // Sempre que a Resumo salva captador/vendedor/indicador/partes extras, o valor já é
  // sincronizado direto no banco (ver syncOccurrenceCommissions) — aqui só recarrega essa
  // tela pra refletir o que já foi salvo, sem precisar de F5 nem clicar em "Puxar".
  // Não recarrega se houver edição não salva em qualquer um dos três buffers, pra não apagar o
  // que o usuário estava digitando (load() em si também está protegido, mas nem chega a rodar).
  useEffect(() => {
    if (dirtyOcc || dirtyComms || dirtyPartners) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sale.corretor_captador,
    sale.corretor_vendedor,
    sale.valor_comissao_captador,
    sale.valor_comissao_vendedor,
    sale.valor_comissao_indicador_captador,
    sale.valor_comissao_indicador_vendedor,
    sale.indicador_captador,
    sale.indicador_vendedor,
    sale.valor_comissao_lider_captador,
    sale.valor_comissao_lider_vendedor,
    sale.lider_captador_nome,
    sale.lider_vendedor_nome,
    commissionExtras,
  ]);

  // Toda a criação (occurrences + comissões líquidas via sync_occurrence_commissions + parceria + log)
  // roda dentro de uma única RPC transacional — nunca monta linha de comissão na mão aqui (isso já
  // causou um bug real: bruto de sales.valor_comissao_captador/vendedor sendo gravado em
  // occurrence_commissions em vez do líquido, restaurando a dupla contagem que a RPC de sync existe
  // pra evitar). Uma falha em qualquer etapa desfaz tudo — nunca fica "meio criada".
  const createOcc = async () => {
    const { error } = await supabase.rpc("criar_ocorrencia_completa", { p_sale_id: saleId });
    if (error) {
      toast.error(mensagemErro(error));
      return;
    }
    toast.success("Ocorrência criada");
    onChange();
    load();
  };

  const updOcc = (patch: Partial<OccurrenceRow>) => {
    if (Object.keys(patch).some((key) => PREVISAO_RECEBIMENTO_FIELDS.has(key))) {
      setMostrarErrosFinanceiros(true);
    }
    setFormOcc((f) => ({ ...f, ...patch }));
    setDirtyOcc(true);
  };
  // Mesmo problema do Resumo: só atualizar valor_negociado deixava valor_comissao preso no valor em
  // reais calculado sobre o negociado ANTERIOR. Percentual continua o mesmo (regra 1), só o valor em
  // reais recalcula. Ocorrência concluída já trava o campo (disabled={!canWrite} abaixo), mas o guard
  // aqui também cobre qualquer outro caminho que chame isso sem passar pela UI.
  const avisoValorOcc =
    formOcc &&
    ((formOcc.valor_negociado ?? null) !== (occ?.valor_negociado ?? null) ||
      (formOcc.valor_anunciado ?? null) !== (occ?.valor_anunciado ?? null))
      ? erroValorNegociado(formOcc.valor_negociado, formOcc.valor_anunciado)
      : null;
  const applyOccValorNegociado = (v: number | null) => {
    if (!canWrite) {
      toast.error("Ocorrência concluída ou travada — reabra antes de alterar o valor negociado.");
      return;
    }
    updOcc(calcularPatchOccValorNegociado(formOcc as never, v));
  };

  const updComm = (id: string, patch: Partial<EditableCommission>) => {
    setFormComms((rows) =>
      rows.map((r) => {
        if (r.id !== id) return r;
        const total = Number(formOcc?.valor_comissao ?? 0);
        const merged = { ...r, ...patch };
        if (total > 0) {
          if ("percentual" in patch && patch.percentual != null) {
            merged.valor = Number(((Number(patch.percentual) / 100) * total).toFixed(2));
          } else if ("valor" in patch && patch.valor != null) {
            merged.percentual = Number(((Number(patch.valor) / total) * 100).toFixed(3));
          }
        }
        return merged;
      }),
    );
    setDirtyComms(true);
  };
  const addCommission = () => {
    // managed_by_sale: false — linha criada à mão pelo financeiro, sync_occurrence_commissions nunca
    // deve sobrescrever/apagar ela (só linhas geradas a partir da Resumo/sale_commission_extras têm
    // managed_by_sale: true, ver pullFromSaleSplit abaixo).
    setFormComms((rows) => [
      ...rows,
      {
        id: `new-${crypto.randomUUID()}`,
        occurrence_id: occ?.id,
        papel: "corretor_vendedor",
        nome: null,
        percentual: null,
        valor: null,
        user_id: null,
        sem_cadastro_confirmado: false,
        managed_by_sale: false,
        _new: true,
      },
    ]);
    setDirtyComms(true);
  };
  // Traz captador/vendedor/indicador/líder/extras com os valores já definidos na revisão do gestor
  // (aba Resumo), útil para ocorrências criadas antes desse pré-preenchimento existir ou quando a
  // revisão mudou depois. Chama sync_occurrence_commissions() (mesma RPC usada em todo save() da
  // Resumo) em vez de reconstruir a distribuição aqui em JS — reconstruir na mão já causou um bug
  // real: usava sales.valor_comissao_captador/vendedor BRUTO em vez do líquido (bruto menos
  // indicador/extras daquele lado), restaurando a dupla contagem que a RPC existe pra evitar. Grava
  // direto no banco (não fica num buffer local esperando "Salvar") — managed_by_sale já protege
  // qualquer linha manual de ser tocada por esse sync.
  // Trava de envio: enquanto a sincronização está em andamento o botão fica desabilitado e cliques
  // extras são ignorados (o ref cobre o duplo clique antes do re-render).
  const pullingRef = useRef(false);
  const [pulling, setPulling] = useState(false);
  const pullFromSaleSplit = async () => {
    if (pullingRef.current) return;
    pullingRef.current = true;
    setPulling(true);
    try {
      try {
        await syncOccurrenceCommissions(saleId);
      } catch (error) {
        toast.error(mensagemErro(error));
        return;
      }
      toast.success("Comissões sincronizadas com a revisão do gestor.");
      await load();
    } finally {
      pullingRef.current = false;
      setPulling(false);
    }
  };
  const delCommission = (id: string) => {
    setFormComms((rows) => rows.filter((r) => r.id !== id));
    setDirtyComms(true);
  };

  // Traz financiamento/valor já preenchidos pelo corretor na etapa "Forma de pagamento",
  // útil quando esses dados mudaram depois da criação da ocorrência.
  const pullFinanciamento = () => {
    updOcc({
      financiamento: payment?.financiamento ?? false,
      financiamento_valor: payment?.financiamento_valor ?? null,
      financiamento_banco: payment?.financiamento_banco ?? null,
      financiamento_correspondente: payment?.financiamento_correspondente ?? null,
      financiamento_previsao: payment?.financiamento_previsao ?? null,
      oba_credito: payment?.oba_credito ?? false,
    });
    toast.success(
      "Financiamento, valor, banco, correspondente, previsão e Oba Crédito puxados do pagamento — confira e salve.",
    );
  };

  // Lógica pura (testável sem montar o componente) em src/lib/sale-financial-calc.ts. Só considera
  // linhas GERENCIADAS (managed_by_sale=true) — uma linha manual do financeiro com o mesmo papel
  // nunca é usada pra decidir se está sincronizado.
  const comissoesDesatualizadas = useMemo(() => {
    if (!occ) return false;
    return verificarComissoesDesatualizadas({ sale, distribuicao, commissions, commissionExtras });
  }, [occ, sale, commissions, commissionExtras, distribuicao]);

  const financiamentoDesatualizado =
    !!occ &&
    (Boolean(occ.financiamento) !== Boolean(payment?.financiamento) ||
      Number(occ.financiamento_valor ?? 0) !== Number(payment?.financiamento_valor ?? 0) ||
      (occ.financiamento_banco ?? "") !== (payment?.financiamento_banco ?? "") ||
      (occ.financiamento_correspondente ?? "") !== (payment?.financiamento_correspondente ?? "") ||
      (occ.financiamento_previsao ?? "") !== (payment?.financiamento_previsao ?? "") ||
      Boolean(occ.oba_credito) !== Boolean(payment?.oba_credito));

  const updPartner = (id: string, patch: Partial<EditablePartner>) => {
    setFormPartners((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setDirtyPartners(true);
  };
  const addPartner = () => {
    setFormPartners((rows) => [
      ...rows,
      { id: `new-${crypto.randomUUID()}`, occurrence_id: occ?.id, nome: "", _new: true },
    ]);
    setDirtyPartners(true);
  };
  const delPartner = (id: string) => {
    setFormPartners((rows) => rows.filter((r) => r.id !== id));
    setDirtyPartners(true);
  };
  // Traz a parceria externa (imobiliária externa ou outra unidade RE/MAX) já sinalizada na Resumo —
  // útil para ocorrências criadas antes desse pré-preenchimento existir ou quando a Resumo mudou depois.
  const pullPartnerFromSale = () => {
    if (!sale.parceria_tipo) {
      toast.error("Nenhuma parceria externa sinalizada na Resumo.");
      return;
    }
    const data = {
      tipo: sale.parceria_tipo,
      nome: sale.parceria_nome ?? null,
      cpf_cnpj: sale.parceria_cpf_cnpj ?? null,
      creci_tipo: sale.parceria_creci_tipo ?? null,
      creci: sale.parceria_creci ?? null,
      percentual: sale.parceria_percentual ?? null,
      valor: sale.parceria_valor ?? null,
      from_sale: true,
    };
    setFormPartners((rows) => {
      const idx = rows.findIndex((r) => r.from_sale);
      // Banco/agência/conta/pix só entram quando a linha ainda nem existia (nada do financeiro
      // pra preservar) — num pull repetido numa linha já existente, ficam como estão.
      if (idx >= 0) return rows.map((r, i) => (i === idx ? { ...r, ...data } : r));
      return [
        ...rows,
        {
          id: `new-${crypto.randomUUID()}`,
          occurrence_id: occ?.id,
          banco: sale.parceria_banco ?? null,
          agencia: sale.parceria_agencia ?? null,
          conta: sale.parceria_conta ?? null,
          pix: sale.parceria_pix ?? null,
          ...data,
          _new: true,
        },
      ];
    });
    setDirtyPartners(true);
    toast.success("Parceria da Resumo aplicada — confira e salve.");
  };
  const parceriaDesatualizada = useMemo(() => {
    if (!occ || !sale.parceria_tipo) return false;
    const row = partners.find((r) => r.from_sale);
    if (!row) return true;
    return (
      row.tipo !== sale.parceria_tipo ||
      (row.nome ?? "") !== (sale.parceria_nome ?? "") ||
      (row.cpf_cnpj ?? "") !== (sale.parceria_cpf_cnpj ?? "") ||
      (row.creci_tipo ?? "") !== (sale.parceria_creci_tipo ?? "") ||
      (row.creci ?? "") !== (sale.parceria_creci ?? "") ||
      Math.abs(Number(row.percentual ?? 0) - Number(sale.parceria_percentual ?? 0)) > 0.001 ||
      Math.abs(Number(row.valor ?? 0) - Number(sale.parceria_valor ?? 0)) > 0.01
    );
  }, [occ, sale, partners]);

  const save = useCallback(async (): Promise<boolean> => {
    if (!occ) return false;
    setSaving(true);
    try {
      // Cada bloco salva de forma independente: um erro nos dados da Ocorrência (ex.: previsão
      // incompleta) não pode impedir que uma linha de comissão removida no × seja apagada (t_99648bc1).
      const passos: PassoSalvar[] = [];
      if (dirtyOcc)
        passos.push({
          bloco: "ocorrencia",
          executar: async () => {
            // Na venda padrão a data de assinatura é somente leitura (vem do histórico): o valor do
            // formulário nunca entra no update; só a data oficial pode ser gravada (alinhamento abaixo).
            const fields = camposSalvaveisOcorrencia<keyof OccurrenceRow>(
              [
                "codigo_imovel",
                "tempo_venda_dias",
                "data_assinatura",
                "midia",
                "nota_fiscal_obrigatoria",
                "valor_anunciado",
                "valor_negociado",
                "percentual_comissao",
                "valor_comissao",
                "financiamento",
                "financiamento_valor",
                "financiamento_banco",
                "financiamento_correspondente",
                "financiamento_previsao",
                "oba_credito",
                "prev_recebimento_valor",
                "prev_recebimento_data",
                "prev_recebimento_forma",
                "prev_recebimento2_valor",
                "prev_recebimento2_data",
                "prev_recebimento2_forma",
                "prev_recebimento3_valor",
                "prev_recebimento3_data",
                "prev_recebimento3_forma",
                "observacoes",
              ],
              sale.modalidade,
            );
            const patch: OccurrencePatch = {};
            for (const k of fields)
              if ((formOcc?.[k] ?? null) !== (occ?.[k] ?? null))
                patch[k] = formOcc[k] === "" ? null : formOcc[k];
            // Venda padrão: grava a data oficial quando divergir (Financeiro/Relatórios leem o campo).
            // Se a consulta da data oficial falhou (null), não mexe no campo. Lançamento: inalterado.
            const dataAlinhada = dataAssinaturaParaAlinhar(
              sale.modalidade,
              dataAssinaturaOficial,
              occ?.data_assinatura,
            );
            if (dataAlinhada) patch.data_assinatura = dataAlinhada;
            const erroValorOcc = erroValorNegociadoNoPatch(patch, occ ?? {});
            if (erroValorOcc) return erroValorOcc;
            if (Object.keys(patch).length) {
              const { error } = await supabase
                .from("occurrences")
                .update(patch as Partial<OccurrenceRow>)
                .eq("id", occ.id);
              if (error) return mensagemErro(error);
            }
            return null;
          },
        });
      if (dirtyComms)
        passos.push({
          bloco: "comissoes",
          executar: async () => {
            const semEscolha = formComms.find(precisaEscolherBeneficiario);
            if (semEscolha) {
              return 'Escolha uma pessoa cadastrada ou marque explicitamente "Sem cadastro / parceiro externo" antes de salvar a comissão.';
            }
            const currentIds = new Set(formComms.filter((r) => !r._new).map((r) => r.id));
            const removed = commissions.filter(
              (r) => podeEditarComissaoNaOcorrencia(r) && !currentIds.has(r.id),
            );
            for (const r of removed) {
              const { error } = await supabase
                .from("occurrence_commissions")
                .delete()
                .eq("id", r.id);
              if (error) return mensagemErro(error);
            }
            for (const r of formComms) {
              // Uma linha automática é somente um espelho da revisão do gestor. Mesmo que um buffer
              // antigo tente enviá-la, nunca grava alterações pela Ocorrência; a fonte oficial é sales.
              if (!r._new && !podeEditarComissaoNaOcorrencia(r)) continue;
              const data = {
                papel: r.papel,
                nome: r.nome ?? null,
                percentual: r.percentual ?? null,
                valor: r.valor ?? null,
                user_id: r.user_id ?? null,
                sem_cadastro_confirmado: !!r.sem_cadastro_confirmado,
                creci_tipo: r.sem_cadastro_confirmado ? (r.creci_tipo ?? null) : null,
                creci: r.sem_cadastro_confirmado ? (r.creci ?? null) : null,
              };
              // managed_by_sale só é gravado na criação — nunca muda o "dono" de uma linha já existente
              // por uma edição feita aqui (evita que uma linha manual vire "gerenciada" só por ter sido
              // reeditada na tela, ou vice-versa).
              const { error } = r._new
                ? await supabase.from("occurrence_commissions").insert({
                    occurrence_id: occ.id,
                    managed_by_sale: r.managed_by_sale ?? false,
                    ...data,
                  })
                : await supabase.from("occurrence_commissions").update(data).eq("id", r.id);
              if (error) return mensagemErro(error);
            }
            return null;
          },
        });
      if (dirtyPartners)
        passos.push({
          bloco: "parcerias",
          executar: async () => {
            const currentIds = new Set(formPartners.filter((r) => !r._new).map((r) => r.id));
            const removed = partners.filter((r) => !currentIds.has(r.id));
            for (const r of removed) {
              const { error } = await supabase.from("occurrence_partners").delete().eq("id", r.id);
              if (error) return mensagemErro(error);
            }
            for (const r of formPartners) {
              const data = {
                nome: r.nome ?? null,
                email: r.email?.trim() || null,
                cpf_cnpj: r.cpf_cnpj ?? null,
                creci_tipo: r.creci_tipo ?? null,
                creci: r.creci ?? null,
                percentual: r.percentual ?? null,
                valor: r.valor ?? null,
                banco: r.banco ?? null,
                agencia: r.agencia ?? null,
                conta: r.conta ?? null,
                pix: r.pix ?? null,
              };
              const { error } = r._new
                ? await supabase
                    .from("occurrence_partners")
                    .insert({ occurrence_id: occ.id, ...data })
                : await supabase.from("occurrence_partners").update(data).eq("id", r.id);
              if (error) return mensagemErro(error);
            }
            return null;
          },
        });
      const { salvos, falhas } = await salvarBlocosIndependentes(passos);
      // Limpa os refs de dirty já aqui (síncrono), antes do load() logo abaixo — senão load() ainda
      // enxergaria os buffers como dirty (o useEffect que espelha dirty*->ref só roda no próximo
      // render) e pularia a sincronização com o que acabou de ser salvo. Só limpa o bloco que
      // de fato foi salvo: o que falhou continua na tela para a pessoa corrigir.
      if (salvos.includes("ocorrencia")) {
        dirtyOccRef.current = false;
        setDirtyOcc(false);
      }
      if (salvos.includes("comissoes")) {
        dirtyCommsRef.current = false;
        setDirtyComms(false);
      }
      if (salvos.includes("parcerias")) {
        dirtyPartnersRef.current = false;
        setDirtyPartners(false);
      }
      if (salvos.length || falhas.length) await load();
      const msgFalha = mensagemFalhasSalvar(falhas, salvos);
      if (msgFalha) {
        toast.error(msgFalha, { id: "salvar-ocorrencia" });
        return false;
      }
      setMostrarErrosFinanceiros(false);
      return true;
    } finally {
      setSaving(false);
    }
  }, [
    occ,
    dirtyOcc,
    dirtyComms,
    dirtyPartners,
    formOcc,
    formComms,
    formPartners,
    commissions,
    partners,
    load,
    sale.modalidade,
    dataAssinaturaOficial,
  ]);

  useEffect(() => {
    registerSaver(save);
    return () => registerSaver(null);
  }, [save, registerSaver]);
  useAutosave(canWrite && anyDirty, [formOcc, formComms, formPartners], save);

  const somaComissoes = formComms.reduce((s, c) => s + Number(c.valor ?? 0), 0);
  const total = Number(formOcc?.valor_comissao ?? 0);
  const excedido = total > 0 && somaComissoes > total + 0.01;
  // Só informativo (não é uma linha de comissão paga a alguém) — vem de calcular_distribuicao_venda()
  // (mesma RPC usada na Resumo), não recalculado aqui pra não divergir entre as duas telas.
  const valorImobiliaria = Number(distribuicao?.saldo_liquido_imobiliaria ?? 0);
  const verValorImobiliaria = podeVerValorImobiliaria(roles);

  const canFinLock = hasAny(["financeiro", "admin", "super_admin"]);
  // Travar (aceitar) só faz sentido depois que a ocorrência de fato chegou ao financeiro —
  // travar antes disso congela o trabalho do gestor no meio sem ele nem saber. Destravar
  // continua liberado sempre, já que voltar atrás é a direção segura.
  const podeTravar =
    canFinLock && ["ocorrencia_analise_financeiro", "ocorrencia_concluida"].includes(sale.status);

  const toggleAceite = async () => {
    if (!occ) return;
    if (!canFinLock) {
      toast.error("Somente financeiro, administrador ou administrador principal");
      return;
    }
    if (!occ.aceita_financeiro && !podeTravar) {
      toast.error(
        "Só dá pra travar depois que a ocorrência estiver em análise do financeiro (ou já concluída).",
      );
      return;
    }
    const novo = !occ.aceita_financeiro;
    // Só trava (aceita) exige a divisão consistente — destravar é sempre seguro, nunca bloqueado.
    // O banco bloqueia isso de qualquer forma (trigger em occurrences); checar aqui só evita a
    // viagem ao servidor e mostra a mensagem específica na hora.
    if (novo && distribuicao && !distribuicao.calculo_valido) {
      toast.error(
        `Não é possível travar a Ocorrência: ${(distribuicao.inconsistencias ?? []).join("; ")}`,
      );
      return;
    }
    const patch: Partial<OccurrenceRow> = novo
      ? {
          aceita_financeiro: true,
          aceita_financeiro_em: new Date().toISOString(),
          aceita_financeiro_por: user!.id,
        }
      : { aceita_financeiro: false, aceita_financeiro_em: null, aceita_financeiro_por: null };
    const { error } = await supabase.from("occurrences").update(patch).eq("id", occ.id);
    if (error) {
      toast.error(mensagemErro(error));
      return;
    }
    await supabase.from("activity_logs").insert({
      sale_id: saleId,
      autor_id: user!.id,
      acao: novo ? "occurrence_locked" : "occurrence_unlocked",
    });
    toast.success(novo ? "Ocorrência travada para edição" : "Edição liberada");
    onChange();
  };

  const openReopenDialog = () => {
    if (!canFinLock) {
      toast.error("Somente financeiro, administrador ou administrador principal podem reabrir");
      return;
    }
    setReopenMotivo("");
    setReopenOpen(true);
  };
  const reopen = async () => {
    if (!occ) return;
    const motivo = reopenMotivo.trim();
    if (!motivo) {
      toast.error("Justificativa é obrigatória");
      return;
    }
    setReopening(true);
    try {
      const { error: e0 } = await supabase
        .from("occurrences")
        .update({
          status: "pendente",
          aceita_financeiro: false,
          aceita_financeiro_em: null,
          aceita_financeiro_por: null,
          reopen_reason: motivo,
          reopened_at: new Date().toISOString(),
          reopened_by: user!.id,
        })
        .eq("id", occ.id);
      if (e0) {
        toast.error(mensagemErro(e0));
        return;
      }
      const { error: e1 } = await supabase
        .from("sales")
        .update({ status: "ocorrencia_pendente" })
        .eq("id", saleId);
      if (e1) {
        toast.error(mensagemErro(e1));
        return;
      }
      await supabase.from("sale_status_history").insert({
        sale_id: saleId,
        de: "ocorrencia_concluida",
        para: "ocorrencia_pendente",
        autor_id: user!.id,
        motivo: `Reaberta: ${motivo}`,
      });
      await supabase.from("activity_logs").insert({
        sale_id: saleId,
        autor_id: user!.id,
        acao: "occurrence_reopened",
        payload: { motivo },
      });
      // Não passa por notifySaleStatusChange de propósito — ver mesmo comentário na outra ocorrência
      // desse bloco (reabertura é ação corretiva rara, fora da esteira normal de sua vez/toda atualização).
      // Avisa os corretores participantes (não quem só cadastrou a venda).
      const destinatarios = (await buscarResponsaveisDaVenda(saleId)).filter(
        (uid) => uid !== user?.id,
      );
      if (destinatarios.length > 0) {
        await supabase.from("notifications").insert(
          destinatarios.map((uid) => ({
            user_id: uid,
            sale_id: saleId,
            tipo: "occurrence_reopened",
            titulo: "Ocorrência reaberta",
            mensagem: motivo,
          })),
        );
      }
      toast.success("Ocorrência reaberta");
      setReopenOpen(false);
      onChange();
      load();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao reabrir ocorrência"));
    } finally {
      setReopening(false);
    }
  };

  const previsoesFinanceiras = [
    {
      numero: 1,
      valor: formOcc.prev_recebimento_valor,
      data: formOcc.prev_recebimento_data,
      forma: formOcc.prev_recebimento_forma,
    },
    {
      numero: 2,
      valor: formOcc.prev_recebimento2_valor,
      data: formOcc.prev_recebimento2_data,
      forma: formOcc.prev_recebimento2_forma,
    },
    {
      numero: 3,
      valor: formOcc.prev_recebimento3_valor,
      data: formOcc.prev_recebimento3_data,
      forma: formOcc.prev_recebimento3_forma,
    },
  ];
  const erroParcela = (numero: number) => {
    if (!mostrarErrosFinanceiros) return undefined;
    const index = numero - 1;
    const parcela = previsoesFinanceiras[index];
    const preenchida =
      parcela.valor != null || parcela.data != null || String(parcela.forma ?? "").trim() !== "";
    if (!preenchida) return undefined;
    const anteriorVazia = previsoesFinanceiras
      .slice(0, index)
      .some(
        (anterior) =>
          anterior.valor == null &&
          anterior.data == null &&
          String(anterior.forma ?? "").trim() === "",
      );
    const faltantes: string[] = [];
    if (parcela.data == null || parcela.data === "") faltantes.push("data");
    if (parcela.valor == null || Number(parcela.valor) <= 0) faltantes.push("valor maior que zero");
    if (String(parcela.forma ?? "").trim() === "") faltantes.push("forma de recebimento");
    if (anteriorVazia) faltantes.unshift("preencha a parcela anterior");
    return faltantes.length > 0 ? `Complete esta parcela: ${faltantes.join(", ")}.` : undefined;
  };
  const errosPrevisao = previsoesFinanceiras
    .map((parcela) => erroParcela(parcela.numero))
    .filter((mensagem): mensagem is string => Boolean(mensagem));

  if (loading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  if (!occ) {
    return (
      <Card>
        <CardContent className="space-y-3 p-6 text-center">
          <p className="text-sm text-muted-foreground">
            Nenhuma ocorrência criada para esta venda.
          </p>
          {canEdit && (
            <Button onClick={createOcc}>
              <Plus className="mr-2 h-4 w-4" />
              Criar ocorrência a partir dos dados da venda
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4 print:hidden">
      {canWrite && <AutosaveStatus saving={saving} dirty={anyDirty} />}
      <ComissaoDivergenciaAviso sale={sale} occ={occ} visivel={canFinLock} />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Ocorrência de compra e venda</CardTitle>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${concluida ? "bg-emerald-100 text-emerald-900" : "bg-orange-100 text-orange-900"}`}
          >
            {concluida ? "Concluída" : "Pendente"}
          </span>
        </CardHeader>
        <CardContent>
          <FieldGrid>
            <Field label="Código do imóvel">
              <Input
                value={formOcc.codigo_imovel ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ codigo_imovel: e.target.value })}
              />
            </Field>
            <Field label="Tempo de venda (dias)">
              <Input
                type="number"
                min="0"
                step="1"
                value={formOcc.tempo_venda_dias ?? ""}
                disabled={!canWrite}
                onChange={(e) =>
                  updOcc({ tempo_venda_dias: e.target.value ? Number(e.target.value) : null })
                }
                placeholder="Ex: 45"
              />
            </Field>
            {dataAssinaturaTravada ? (
              <Field label="Data de assinatura">
                <Input
                  type="date"
                  data-testid="ocorrencia-data-assinatura-oficial"
                  value={dataAssinaturaExibida(dataAssinaturaOficial, occ?.data_assinatura)}
                  readOnly
                  disabled
                  aria-readonly="true"
                />
                <p className="mt-1 text-xs text-muted-foreground">
                  {dataAssinaturaOficial
                    ? TEXTO_ORIGEM_DATA_ASSINATURA
                    : TEXTO_SEM_HISTORICO_ASSINATURA}
                </p>
              </Field>
            ) : (
              <Field label="Data de assinatura">
                <Input
                  type="date"
                  value={formOcc.data_assinatura ?? ""}
                  disabled={!canWrite}
                  onChange={(e) => updOcc({ data_assinatura: e.target.value || null })}
                />
              </Field>
            )}
            <Field
              id="campo-ocorrencia-midia"
              label="Mídia"
              required
              invalid={!concluida && !midiaPreenchida(formOcc.midia)}
              errorText="Obrigatório para enviar a ocorrência ao financeiro."
            >
              <Select
                value={formOcc.midia ?? "none"}
                onValueChange={(v) => updOcc({ midia: v === "none" ? null : v })}
                disabled={!canWrite}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o canal" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">—</SelectItem>
                  {MIDIA_OPTIONS.map((m) => (
                    <SelectItem key={m.key} value={m.key}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Nota fiscal obrigatória">
              <div className="flex items-center gap-2">
                <Switch
                  aria-label="Nota fiscal obrigatória"
                  checked={!!formOcc.nota_fiscal_obrigatoria}
                  onCheckedChange={(v) => updOcc({ nota_fiscal_obrigatoria: v })}
                  disabled={!canWrite}
                />
                <span className="text-sm text-muted-foreground">
                  {formOcc.nota_fiscal_obrigatoria ? "Sim" : "Não"}
                </span>
              </div>
            </Field>
            <Field label="Valor anunciado">
              <CurrencyInput
                value={formOcc.valor_anunciado}
                disabled={!canWrite}
                onChange={(v) => updOcc({ valor_anunciado: v })}
              />
            </Field>
            <Field
              label="Valor negociado"
              invalid={avisoValorOcc !== null}
              errorText={avisoValorOcc ?? undefined}
            >
              <CurrencyInput
                value={formOcc.valor_negociado}
                disabled={!canWrite}
                onChange={applyOccValorNegociado}
              />
            </Field>
            <Field label="% Comissão (referência)">
              <Input
                type="number"
                step="0.000001"
                value={formOcc.percentual_comissao ?? ""}
                disabled
              />
            </Field>
            <Field label="Valor da comissão (total)">
              <CurrencyInput
                value={formOcc.valor_comissao}
                disabled={!canWrite}
                onChange={(v) => {
                  const neg = Number(formOcc.valor_negociado ?? 0);
                  const patch: Partial<OccurrenceRow> = { valor_comissao: v };
                  if (v != null && neg > 0)
                    patch.percentual_comissao = Number(((v / neg) * 100).toFixed(6));
                  else patch.percentual_comissao = null;
                  updOcc(patch);
                }}
              />
            </Field>
          </FieldGrid>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Vendedor e Comprador</CardTitle>
        </CardHeader>
        <CardContent>
          {partiesComNome(parties).length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma parte preenchida.</p>
          ) : (
            <div className="space-y-3">
              {partiesComNome(parties).map((papel) => {
                const p = parties[papel];
                return (
                  <ReviewGroup key={papel} title={`${parteLabel(papel)} — ${p.nome}`}>
                    {p.tipo_pessoa === "juridica" && (
                      <>
                        <ReviewItem label="Razão social" value={p.razao_social} />
                        <ReviewItem label="CNPJ" value={p.cnpj} />
                      </>
                    )}
                    <ReviewItem label="CPF" value={p.cpf_cnpj} />
                    <ReviewItem label="RG" value={p.rg} />
                    <ReviewItem label="E-mail" value={p.email} />
                    <ReviewItem label="Telefone" value={p.telefone} />
                  </ReviewGroup>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Financiamento</CardTitle>
          {canWrite && (
            <Button size="sm" variant="outline" onClick={pullFinanciamento}>
              Puxar do pagamento
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {financiamentoDesatualizado && (
            <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />O financiamento mudou na etapa
              Pagamento depois da última sincronização. Clique em "Puxar do pagamento" para
              atualizar.
            </div>
          )}
          <FieldGrid>
            <Field label="Tem financiamento?">
              <div className="flex items-center gap-2">
                <Switch
                  aria-label="Tem financiamento?"
                  checked={!!formOcc.financiamento}
                  onCheckedChange={(v) => updOcc({ financiamento: v })}
                  disabled={!canWrite}
                />
                <span className="text-sm text-muted-foreground">
                  {formOcc.financiamento ? "Sim" : "Não"}
                </span>
              </div>
            </Field>
            <Field label="Valor financiado">
              <CurrencyInput
                value={formOcc.financiamento_valor}
                disabled={!canWrite || !formOcc.financiamento}
                onChange={(v) => updOcc({ financiamento_valor: v })}
              />
            </Field>
            <Field label="Banco">
              <Input
                value={formOcc.financiamento_banco ?? ""}
                disabled={!canWrite || !formOcc.financiamento}
                onChange={(e) => updOcc({ financiamento_banco: e.target.value })}
              />
            </Field>
            <Field label="Correspondente bancário">
              <Input
                value={formOcc.financiamento_correspondente ?? ""}
                disabled={!canWrite || !formOcc.financiamento}
                onChange={(e) => updOcc({ financiamento_correspondente: e.target.value })}
              />
            </Field>
            <Field label="Previsão de liberação">
              <Input
                type="date"
                value={formOcc.financiamento_previsao ?? ""}
                disabled={!canWrite || !formOcc.financiamento}
                onChange={(e) => updOcc({ financiamento_previsao: e.target.value || null })}
              />
            </Field>
            <Field label="Oba Crédito">
              <div className="flex items-center gap-2">
                <Switch
                  aria-label="Oba Crédito"
                  checked={!!formOcc.oba_credito}
                  onCheckedChange={(v) => updOcc({ oba_credito: v })}
                  disabled={!canWrite || !formOcc.financiamento}
                />
                <span className="text-sm text-muted-foreground">
                  {formOcc.oba_credito ? "Sim" : "Não"}
                </span>
              </div>
            </Field>
          </FieldGrid>
        </CardContent>
      </Card>

      <Card id={ALVO_PREVISAO_OCORRENCIA}>
        <CardHeader>
          <CardTitle className="text-base">Previsão de recebimento da comissão</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {errosPrevisao.length > 0 && (
            <div
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
              role="alert"
            >
              <b>Previsão incompleta.</b> Preencha os campos destacados antes de continuar.
            </div>
          )}
          {sale.parceria_valor != null && (
            <p className="-mt-2 text-xs text-muted-foreground">
              Digite só a <b>fatia própria da imobiliária</b>, sem a parte da parceria —{" "}
              {sale.parceria_nome || "o parceiro"} cobra a fatia dele (R${" "}
              {Number(sale.parceria_valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })})
              direto, nunca passa por essa conta.
            </p>
          )}
          <FieldGrid>
            <Field
              label="1ª parcela — valor"
              invalid={Boolean(erroParcela(1))}
              errorText={erroParcela(1)}
            >
              <CurrencyInput
                value={formOcc.prev_recebimento_valor}
                disabled={!canWrite}
                onChange={(v) => updOcc({ prev_recebimento_valor: v })}
              />
            </Field>
            <Field
              label="1ª parcela — data"
              invalid={Boolean(erroParcela(1))}
              errorText={erroParcela(1)}
            >
              <Input
                type="date"
                value={formOcc.prev_recebimento_data ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento_data: e.target.value || null })}
              />
            </Field>
            <Field
              label="1ª parcela — forma de pagamento"
              colSpan={2}
              invalid={Boolean(erroParcela(1))}
              errorText={erroParcela(1)}
            >
              <Input
                value={formOcc.prev_recebimento_forma ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento_forma: e.target.value })}
                placeholder="PIX, TED, boleto…"
              />
            </Field>
          </FieldGrid>
          <FieldGrid>
            <Field
              label="2ª parcela — valor"
              invalid={Boolean(erroParcela(2))}
              errorText={erroParcela(2)}
            >
              <CurrencyInput
                value={formOcc.prev_recebimento2_valor}
                disabled={!canWrite}
                onChange={(v) => updOcc({ prev_recebimento2_valor: v })}
              />
            </Field>
            <Field
              label="2ª parcela — data"
              invalid={Boolean(erroParcela(2))}
              errorText={erroParcela(2)}
            >
              <Input
                type="date"
                value={formOcc.prev_recebimento2_data ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento2_data: e.target.value || null })}
              />
            </Field>
            <Field
              label="2ª parcela — forma de pagamento"
              colSpan={2}
              invalid={Boolean(erroParcela(2))}
              errorText={erroParcela(2)}
            >
              <Input
                value={formOcc.prev_recebimento2_forma ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento2_forma: e.target.value })}
                placeholder="PIX, TED, boleto…"
              />
            </Field>
          </FieldGrid>
          <FieldGrid>
            <Field
              label="3ª parcela — valor"
              invalid={Boolean(erroParcela(3))}
              errorText={erroParcela(3)}
            >
              <CurrencyInput
                value={formOcc.prev_recebimento3_valor}
                disabled={!canWrite}
                onChange={(v) => updOcc({ prev_recebimento3_valor: v })}
              />
            </Field>
            <Field
              label="3ª parcela — data"
              invalid={Boolean(erroParcela(3))}
              errorText={erroParcela(3)}
            >
              <Input
                type="date"
                value={formOcc.prev_recebimento3_data ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento3_data: e.target.value || null })}
              />
            </Field>
            <Field
              label="3ª parcela — forma de pagamento"
              colSpan={2}
              invalid={Boolean(erroParcela(3))}
              errorText={erroParcela(3)}
            >
              <Input
                value={formOcc.prev_recebimento3_forma ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ prev_recebimento3_forma: e.target.value })}
                placeholder="PIX, TED, boleto…"
              />
            </Field>
          </FieldGrid>
          <FieldGrid>
            <Field label="Observações" colSpan={2}>
              <Textarea
                value={formOcc.observacoes ?? ""}
                disabled={!canWrite}
                onChange={(e) => updOcc({ observacoes: e.target.value })}
              />
            </Field>
          </FieldGrid>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Divisão de comissão</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Total: R$ {total.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} · Distribuído:
              R$ {somaComissoes.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
              {verValorImobiliaria && (
                <>
                  {" "}
                  · Imobiliária: R${" "}
                  {valorImobiliaria.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </>
              )}
            </p>
          </div>
          {canWrite && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={pullFromSaleSplit}
                disabled={pulling}
                aria-busy={pulling}
              >
                {pulling && (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin motion-reduce:animate-none" />
                )}
                {pulling ? "Sincronizando…" : "Puxar da revisão do gestor"}
              </Button>
              <Button size="sm" variant="outline" onClick={addCommission}>
                <Plus className="mr-1 h-4 w-4" />
                Adicionar
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-2">
          {comissoesDesatualizadas && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />A divisão de comissão mudou na
              Resumo depois da última sincronização. Clique em "Puxar da revisão do gestor" para
              atualizar.
            </div>
          )}
          {excedido && (
            <div className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              <AlertTriangle className="mr-2 inline h-4 w-4" />A soma das comissões (R${" "}
              {somaComissoes.toFixed(2)}) ultrapassa o valor total (R$ {total.toFixed(2)}).
            </div>
          )}
          {formComms.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma comissão adicionada.</p>
          )}
          {formComms.map((c) => (
            <div
              key={c.id}
              className="grid grid-cols-1 items-end gap-2 rounded-md border p-3 md:grid-cols-12"
            >
              <div className="md:col-span-3">
                <Label className="mb-1 block text-xs text-muted-foreground">Papel</Label>
                <Select
                  value={c.papel}
                  onValueChange={(v) => updComm(c.id, { papel: v })}
                  disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                >
                  <SelectTrigger aria-label="Papel">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {COMISSAO_PAPEIS.map((p) => (
                      <SelectItem key={p.key} value={p.key}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="md:col-span-4 space-y-1">
                <Label className="mb-1 block text-xs text-muted-foreground">Nome</Label>
                {(() => {
                  const foraDaLista = !!c.user_id && !pessoasAtivas.some((p) => p.id === c.user_id);
                  return (
                    <Select
                      value={valorSelectBeneficiario(c)}
                      disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                      onValueChange={(v) =>
                        updComm(c.id, resolverSelecaoBeneficiario(v, pessoasAtivas, c.nome ?? null))
                      }
                    >
                      <SelectTrigger aria-label="Beneficiário">
                        <SelectValue placeholder="Selecione uma pessoa" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SEM_CADASTRO_VALUE}>
                          Sem cadastro / parceiro externo (digitar nome)
                        </SelectItem>
                        {foraDaLista && (
                          <SelectItem value={c.user_id!}>{c.nome} (inativo)</SelectItem>
                        )}
                        {pessoasAtivas.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  );
                })()}
                <Input
                  aria-label="Nome do beneficiário"
                  value={c.nome ?? ""}
                  disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c) || !!c.user_id}
                  placeholder={c.user_id ? undefined : "Nome de quem não tem cadastro"}
                  onChange={(e) => updComm(c.id, { nome: e.target.value })}
                />
              </div>
              <div className="md:col-span-2">
                <Label className="mb-1 block text-xs text-muted-foreground">%</Label>
                <Input
                  aria-label="Percentual"
                  type="number"
                  step="0.001"
                  value={c.percentual ?? ""}
                  onChange={(e) =>
                    updComm(c.id, { percentual: e.target.value ? Number(e.target.value) : null })
                  }
                  disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                />
              </div>
              <div className="md:col-span-2">
                <Label className="mb-1 block text-xs text-muted-foreground">Valor (R$)</Label>
                <CurrencyInput
                  value={c.valor}
                  onChange={(v) => updComm(c.id, { valor: v })}
                  disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                />
              </div>
              {canWrite && podeEditarComissaoNaOcorrencia(c) && (
                <div className="md:col-span-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => delCommission(c.id)}
                    className="w-full"
                    aria-label="Remover esta linha de comissão"
                    title="Remover linha"
                  >
                    ×
                  </Button>
                </div>
              )}
              {(c.sem_cadastro_confirmado || (!c.user_id && (c.creci || c.creci_tipo))) && (
                <div className="md:col-span-12 grid gap-2 md:grid-cols-2">
                  <Field label="Tipo de CRECI do corretor parceiro">
                    <Select
                      value={c.creci_tipo ?? "none"}
                      disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                      onValueChange={(v) => updComm(c.id, { creci_tipo: v === "none" ? null : v })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Não informado</SelectItem>
                        <SelectItem value="F">CRECI F</SelectItem>
                        <SelectItem value="J">CRECI J</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field label="Número do CRECI do corretor parceiro">
                    <Input
                      value={c.creci ?? ""}
                      disabled={!canWrite || !podeEditarComissaoNaOcorrencia(c)}
                      onChange={(e) => updComm(c.id, { creci: e.target.value })}
                    />
                  </Field>
                </div>
              )}
              {c.managed_by_sale && (
                <p className="text-xs text-muted-foreground md:col-span-12">
                  Valor automático da revisão do gestor. Para alterar, edite a divisão da comissão
                  na aba Resumo.
                </p>
              )}
              {manualRepetePapelAutomatico(formComms, c) && (
                <p
                  role="alert"
                  className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 md:col-span-12 dark:bg-amber-950 dark:text-amber-200"
                >
                  <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                  Este papel já tem a linha automática da revisão do gestor. O valor desta linha
                  manual é pago a mais e sai da parte da imobiliária. Para corrigir o valor desse
                  papel, remova esta linha e ajuste a divisão da comissão na aba Resumo.
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Parcerias</CardTitle>
          {canWrite && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={pullPartnerFromSale}>
                Puxar da Resumo
              </Button>
              <Button size="sm" variant="outline" onClick={addPartner}>
                <Plus className="mr-1 h-4 w-4" />
                Adicionar parceria
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="space-y-2">
          {parceriaDesatualizada && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />A parceria externa mudou na
              Resumo depois da última sincronização. Clique em "Puxar da Resumo" para atualizar.
            </div>
          )}
          {formPartners.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma parceria adicionada.</p>
          )}
          {formPartners.map((p) => (
            <div key={p.id} className="grid grid-cols-1 gap-2 rounded-md border p-3 md:grid-cols-4">
              {p.tipo && (
                <p className="text-xs font-medium text-muted-foreground md:col-span-4">
                  {PARCERIA_TIPOS.find((t) => t.key === p.tipo)?.label ?? p.tipo}
                  {p.from_sale && " · sinalizado na Resumo"}
                </p>
              )}
              <Field label="Corretor/Imobiliária">
                <Input
                  value={p.nome ?? ""}
                  onChange={(e) => updPartner(p.id, { nome: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              <Field
                label="E-mail"
                invalid={!!p.email?.trim() && !emailValido(p.email)}
                errorText="E-mail inválido"
              >
                <Input
                  type="email"
                  spellCheck={false}
                  value={p.email ?? ""}
                  onChange={(e) => updPartner(p.id, { email: e.target.value })}
                  disabled={!canWrite || !!p.from_sale}
                />
              </Field>
              <Field label="CPF/CNPJ">
                <Input
                  value={p.cpf_cnpj ?? ""}
                  onChange={(e) => updPartner(p.id, { cpf_cnpj: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              <Field label="%">
                <Input
                  type="number"
                  step="0.001"
                  value={p.percentual ?? ""}
                  onChange={(e) =>
                    updPartner(p.id, { percentual: e.target.value ? Number(e.target.value) : null })
                  }
                  disabled={!canWrite}
                />
              </Field>
              <Field label="Valor">
                <CurrencyInput
                  value={p.valor}
                  onChange={(v) => updPartner(p.id, { valor: v })}
                  disabled={!canWrite}
                />
              </Field>
              <Field label="Banco">
                <Input
                  value={p.banco ?? ""}
                  onChange={(e) => updPartner(p.id, { banco: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              <Field label="Agência">
                <Input
                  value={p.agencia ?? ""}
                  onChange={(e) => updPartner(p.id, { agencia: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              <Field label="Conta">
                <Input
                  value={p.conta ?? ""}
                  onChange={(e) => updPartner(p.id, { conta: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              <Field label="PIX">
                <Input
                  value={p.pix ?? ""}
                  onChange={(e) => updPartner(p.id, { pix: e.target.value })}
                  disabled={!canWrite}
                />
              </Field>
              {canWrite && (
                <div className="flex items-end">
                  <Button variant="ghost" size="sm" onClick={() => delPartner(p.id)}>
                    Remover
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="flex flex-wrap justify-end gap-2">
        {canFinLock && (
          <Button
            variant={occ.aceita_financeiro ? "outline" : "default"}
            onClick={toggleAceite}
            disabled={!occ.aceita_financeiro && !podeTravar}
            title={
              !occ.aceita_financeiro && !podeTravar
                ? "Só dá pra travar depois que a ocorrência estiver em análise do financeiro"
                : undefined
            }
          >
            {occ.aceita_financeiro ? "Liberar edições" : "Aceitar e travar (Financeiro)"}
          </Button>
        )}
        {canFinLock && concluida && (
          <Button variant="outline" onClick={openReopenDialog}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Reabrir ocorrência
          </Button>
        )}
      </div>

      <Dialog
        open={reopenOpen}
        onOpenChange={(o) => {
          if (!reopening) setReopenOpen(o);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reabrir ocorrência</DialogTitle>
            <DialogDescription>
              Descreva a justificativa. O corretor será notificado.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Justificativa"
            placeholder="Justificativa (obrigatória)"
            value={reopenMotivo}
            onChange={(e) => setReopenMotivo(e.target.value)}
            rows={4}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setReopenOpen(false)} disabled={reopening}>
              Cancelar
            </Button>
            <Button onClick={reopen} disabled={reopening || !reopenMotivo.trim()}>
              Reabrir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {typeof document !== "undefined"
        ? createPortal(
            <div className="hidden print:block print:p-4">
              <div className="mb-3 border border-foreground/30 bg-foreground/5 py-2 text-center text-base font-bold uppercase tracking-wide">
                Ocorrência de compra e venda
              </div>
              <OccurrenceReportBody
                sale={sale}
                occ={occ}
                commissions={commissions}
                partners={partners}
                parties={parties}
                distribuicao={distribuicao}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
