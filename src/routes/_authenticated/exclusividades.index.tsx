import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import {
  archiveCapture,
  createCapture,
  createManualCapture,
  listCaptures,
  listUnits,
  situacaoVendaLista,
  type SituacaoVendaLista,
} from "@/lib/exclusive-captures-db";
import { diasEntre, haQuantosDias, seloSituacaoCaptacao } from "@/lib/captacao-venda";
import { guardExclusiveRoute } from "@/lib/exclusive-captures-guard";
import {
  captureNextAction,
  captureUnitLabel,
  captureValidity,
  MANUAL_COLOR,
  ownerListSuffix,
  VALIDITY_STYLE,
  validityText,
  type Capture,
  type ExclusiveUnit,
} from "@/lib/exclusive-captures";
import {
  EMPTY_FILTERS,
  filtersActive,
  matchFilters,
  type Filters,
} from "@/lib/exclusive-captures-dashboard";
import { CapturesFilters } from "@/components/exclusividades/CapturesFilters";
import { CaptureSummaryDialog } from "@/components/exclusividades/CaptureSummaryDialog";
import { TransferirCaptacaoDialog } from "@/components/exclusividades/TransferirCaptacaoDialog";
import {
  destinosTransferencia,
  origensDoLote,
  papelPodeTransferir,
} from "@/lib/captacao-transferencia";
import { VigenciaBar } from "@/components/exclusividades/VigenciaBar";
import { errorMessage } from "@/lib/errors";
import { hojeSaoPaulo } from "@/lib/hoje-sao-paulo";
import { noFiltroOrigem, type FiltroOrigem } from "@/lib/captacao-sem-aprovacao";
import { vouchersFotosEnabled } from "@/lib/vouchers-fotos-module";
import {
  alternarCard,
  captacaoMinhaVez,
  contarEtapas,
  contarPainel,
  ETAPAS_CAPTACAO,
  noCard,
  noFiltroEtapa,
  PAINEL_CARDS,
  podeGerirCaptacao,
  type ContextoVez,
  type FiltroEtapa,
  type PainelCardKey,
} from "@/lib/captacoes-painel";
import { DICA_CADASTRO_MANUAL, seloEtapaCaptacao } from "@/lib/captacao-textos-proprio";
import { idsVendidas } from "@/lib/captacao-ativa";
import { InfoDot } from "@/components/dashboard/shared";
import { fetchLedMemberIds } from "@/lib/team";
import { abaDaCaptacao, seloFinalizada, type AbaCaptacoes } from "@/lib/captacao-finalizar";
import { CaptacaoStepper } from "@/components/exclusividades/CaptacaoStepper";
import { useRecarregarAoFocar } from "@/lib/use-recarregar-ao-focar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import {
  Archive,
  ArrowRight,
  CalendarClock,
  Camera,
  CircleCheckBig,
  FileSignature,
  House,
  MapPinned,
  Trash2,
  UserRoundCog,
} from "lucide-react";
import { EmptyState, ListSkeleton, PageHeader } from "@/components/visual/base";
import { Paginacao } from "@/components/visual/Paginacao";
import { paginar, POR_PAGINA_CAPTACAO } from "@/lib/telas-lote1";

/** "Rua X, 268 — Apto 12 · Bairro · Sorocaba/SP" (só o que estiver preenchido). */
function fullAddress(i: Capture["form_data"]["imovel"] | undefined): string {
  const t = (x?: string) => x?.trim() ?? "";
  const rua = [t(i?.endereco), t(i?.complemento)].filter(Boolean).join(" — ");
  const cidade = [t(i?.municipio), t(i?.estado)].filter(Boolean).join("/");
  return [rua, t(i?.bairro), cidade].filter(Boolean).join(" · ");
}

export const Route = createFileRoute("/_authenticated/exclusividades/")({
  head: () => ({ meta: [{ title: "Captações exclusivas" }] }),
  beforeLoad: guardExclusiveRoute,
  component: ExclusiveList,
});

function ExclusiveList() {
  const { user, hasAny } = useAuth();
  const navigate = useNavigate();
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [loading, setLoading] = useState(true);
  const [units, setUnits] = useState<ExclusiveUnit[]>([]);
  const [creating, setCreating] = useState<string | null>(null);
  // Ativas, arquivadas ou finalizadas (t_bea96dd2): a finalizada também tem archived_at, mas fica na aba dela.
  const [aba, setAba] = useState<AbaCaptacoes>("ativas");
  const showArchived = aba !== "ativas";
  const setShowArchived = (v: boolean) => setAba(v ? "arquivadas" : "ativas");
  const [onlyExpiring, setOnlyExpiring] = useState(false);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  // Cartão do painel de contadores selecionado (filtra a lista; clicar de novo limpa).
  const [card, setCard] = useState<PainelCardKey | null>(null);
  // Chips por etapa + "Aguardando minha ação" (t_abf93125). Só tela; a RLS decide o que aparece.
  const [etapa, setEtapa] = useState<FiltroEtapa>("todas");
  // PR3b (SPEC 9.1, pergunta 3): filtro "Cadastro manual" e "Sem data de assinatura". A RLS decide o que aparece.
  const [origem, setOrigem] = useState<FiltroOrigem>("todas");
  const isAdmin = hasAny(["admin", "super_admin"]);
  const isGestor = hasAny(["gestor", "team_leader"]);
  // Liderados (mesma hierarquia de is_lead_of): "Sua vez" do gestor só nas captações da equipe dele.
  const [liderados, setLiderados] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!user?.id || !isGestor || isAdmin) return;
    fetchLedMemberIds(user.id)
      .then(setLiderados)
      .catch(() => undefined);
  }, [user?.id, isGestor, isAdmin]);
  const ctxVez: ContextoVez = { userId: user?.id, admin: isAdmin, gestor: isGestor, liderados };
  // Transferência em lote (t_997545e5): só dono/gestor; o banco confere de novo.
  const podeTransferirLote = papelPodeTransferir(hasAny);
  const [transferindoLote, setTransferindoLote] = useState(false);
  // Nomes atuais dos corretores ativos (o nome do contrato não serve depois de uma transferência).
  const [nomesCorretores, setNomesCorretores] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!transferindoLote) return;
    destinosTransferencia()
      .then((l) => setNomesCorretores(new Map(l.map((d) => [d.id, d.nome]))))
      .catch(() => undefined);
  }, [transferindoLote]);
  const today = hojeSaoPaulo();
  // "Virou venda": selo Em negociação / Vendida por captação (o banco só devolve as que a pessoa vê).
  const [vendas, setVendas] = useState<Map<string, SituacaoVendaLista>>(new Map());
  // PR2b (D8): o cartão "Ativas (valendo)" usa a regra única captacaoAtiva, que precisa saber quais estão vendidas.
  const vendidas = idsVendidas(vendas.values());
  const contagem = contarPainel(captures, today, vendidas);
  const contagemEtapas = contarEtapas(captures, ctxVez);
  const archivedCount = captures.filter((c) => abaDaCaptacao(c) === "arquivadas").length;
  const finalizadasCount = captures.filter((c) => abaDaCaptacao(c) === "finalizadas").length;
  // "Vencendo": exclusividade assinada que vence em até 30 dias ou já venceu (renovar).
  const expiring = (c: Capture) => {
    const v = captureValidity(c, today);
    return !!v && v.daysLeft <= 30;
  };
  const expiringCount = captures.filter((c) => !c.archived_at && expiring(c)).length;
  const visible = captures
    .filter((c) => abaDaCaptacao(c) === aba)
    .filter((c) => showArchived || !onlyExpiring || expiring(c))
    .filter((c) => matchFilters(c, filters, today, units))
    .filter((c) => showArchived || !card || noCard(c, card, today, vendidas))
    .filter((c) => showArchived || noFiltroEtapa(c, etapa, ctxVez))
    .filter((c) => noFiltroOrigem(c, origem))
    .sort((a, b) =>
      onlyExpiring
        ? (captureValidity(a, today)?.daysLeft ?? 0) - (captureValidity(b, today)?.daysLeft ?? 0)
        : 0,
    );
  // Paginação (t_7bd432c2): só a lista é fatiada; KPIs, chips e "Vencendo (N)" seguem contando o total.
  const [pagina, setPagina] = useState(1);
  const chaveFiltro = JSON.stringify([aba, onlyExpiring, filters, card, etapa, origem]);
  useEffect(() => setPagina(1), [chaveFiltro]);
  const pag = paginar(visible, pagina, POR_PAGINA_CAPTACAO);
  const topoLista = useRef<HTMLDivElement>(null);
  const irPara = (p: number) => {
    setPagina(p);
    topoLista.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const [removing, setRemoving] = useState<string | null>(null);
  // Agendar fotos (t_d86ab990): botão só com o módulo ligado; o banco confere imóvel próprio e aprovado.
  const [fotosLigado, setFotosLigado] = useState(false);
  useEffect(() => {
    void vouchersFotosEnabled().then(setFotosLigado);
  }, []);
  const [summary, setSummary] = useState<Capture | null>(null);
  // Só rascunho; se ele já gerou contrato o banco recusa e orienta a arquivar.
  const removeDraft = async (c: Capture) => {
    if (!window.confirm("Excluir este rascunho? Ele deixará de aparecer na lista.")) return;
    setRemoving(c.id);
    try {
      await archiveCapture(c.id, "excluir");
      setCaptures((list) => list.filter((x) => x.id !== c.id));
      toast.success("Rascunho excluído");
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Não foi possível excluir"));
    } finally {
      setRemoving(null);
    }
  };
  const carregar = useCallback(
    (silencioso = false) =>
      Promise.all([listCaptures(), listUnits(), situacaoVendaLista()])
        .then(([list, unitList, vendaMap]) => {
          setCaptures(list);
          setUnits(unitList);
          setVendas(vendaMap);
        })
        .catch((e) => {
          // Recarga ao voltar para a aba: falha silenciosa, a lista anterior continua na tela.
          if (!silencioso) toast.error(errorMessage(e, "Falha ao carregar captações"));
        })
        .finally(() => setLoading(false)),
    [],
  );
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // Página aberta há tempo (ex.: antes da aprovação do gestor): ao voltar para a aba, atualiza.
  useRecarregarAoFocar(() => carregar(true));
  const activeUnits = units.filter((u) => u.ativo);
  const [manualUnit, setManualUnit] = useState("");
  // Cadastro manual: contrato de exclusividade já assinado no papel (captador = usuário logado).
  const create = async (unitId: string, manual = false) => {
    setCreating(manual ? `manual:${unitId}` : unitId);
    try {
      const id = manual ? await createManualCapture(unitId) : await createCapture(unitId);
      navigate({ to: "/exclusividades/$id", params: { id } });
    } catch (e: unknown) {
      toast.error(errorMessage(e, "Falha ao criar captação"));
    } finally {
      setCreating(null);
    }
  };
  return (
    <div className="space-y-5">
      <PageHeader
        icon={House}
        title="Captações exclusivas"
        description="Módulo independente de vendas, relatórios e comissões."
      />
      <Card>
        <CardHeader>
          <CardTitle>Nova captação</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {activeUnits.map((u) => (
            <Button key={u.id} disabled={!!creating} onClick={() => create(u.id)}>
              {creating === u.id ? "Criando…" : u.nome}
            </Button>
          ))}
          {activeUnits.length > 0 && (
            <div className="flex w-full flex-wrap items-center gap-2 border-t pt-3">
              {activeUnits.length > 1 && (
                <select
                  aria-label="Unidade do contrato já assinado"
                  className="h-9 rounded-md border bg-background px-2 text-sm"
                  value={manualUnit}
                  onChange={(e) => setManualUnit(e.target.value)}
                >
                  <option value="">Unidade…</option>
                  {activeUnits.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nome}
                    </option>
                  ))}
                </select>
              )}
              <Button
                variant="outline"
                className="border-violet-300 text-violet-800 hover:bg-violet-50"
                disabled={!!creating || (activeUnits.length > 1 && !manualUnit)}
                onClick={() =>
                  create(activeUnits.length > 1 ? manualUnit : activeUnits[0].id, true)
                }
              >
                <FileSignature className="mr-1 h-4 w-4" />
                {creating?.startsWith("manual:")
                  ? "Criando…"
                  : "Cadastrar exclusividade já assinada"}
              </Button>
              <span className="text-xs text-muted-foreground">{DICA_CADASTRO_MANUAL}</span>
            </div>
          )}
          {!loading && activeUnits.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhuma unidade cadastrada.{" "}
              {hasAny(["admin", "super_admin"]) ? (
                <Link to="/admin/unidades-captacao" className="text-primary underline">
                  Cadastre a primeira unidade
                </Link>
              ) : (
                "Peça ao administrador da imobiliária para cadastrar as unidades."
              )}
            </p>
          )}
        </CardContent>
      </Card>
      {!loading && (
        <div
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5"
          data-testid="painel-contadores"
        >
          {PAINEL_CARDS.map((p) => {
            const ativo = card === p.key;
            const botao = (
              <button
                key={p.key}
                type="button"
                aria-pressed={ativo}
                data-testid={`painel-${p.key}`}
                onClick={() => {
                  setShowArchived(false);
                  setEtapa("todas");
                  setCard((atual) => alternarCard(atual, p.key));
                }}
                className={`w-full rounded-lg border p-3 text-left transition hover:shadow-sm ${p.classe} ${ativo ? "ring-2 ring-current ring-offset-1" : ""}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-sm font-medium ${p.info ? "pr-5" : ""}`}>{p.titulo}</span>
                  <span className="text-2xl font-semibold tabular-nums">{contagem[p.key]}</span>
                </div>
                <p className="mt-1 text-xs opacity-90">{p.frase}</p>
                {ativo && (
                  <p className="mt-1 text-[11px] underline">Filtro aplicado: clique para limpar</p>
                )}
              </button>
            );
            // Explicação (PR2b: "Ativas (valendo)") fica FORA do botão do cartão: botão dentro de botão é inválido.
            if (!p.info) return botao;
            return (
              <div key={p.key} className="relative" data-testid={`painel-${p.key}-caixa`}>
                {botao}
                <InfoDot text={p.info} label={`Sobre ${p.titulo}`} />
              </div>
            );
          })}
        </div>
      )}
      <Card ref={topoLista} className="scroll-mt-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle>
            {aba === "finalizadas"
              ? "Captações finalizadas"
              : aba === "arquivadas"
                ? "Captações arquivadas"
                : "Captações acessíveis"}
          </CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/exclusividades/painel">
                <MapPinned className="mr-1 h-4 w-4" /> Painel e mapa
              </Link>
            </Button>
            {!showArchived && (
              <Button
                variant={onlyExpiring ? "default" : "outline"}
                size="sm"
                onClick={() => setOnlyExpiring((v) => !v)}
              >
                <CalendarClock className="mr-1 h-4 w-4" />
                {onlyExpiring ? "Ver todas" : `Vencendo (${expiringCount})`}
              </Button>
            )}
            {podeTransferirLote && !showArchived && (
              <Button variant="outline" size="sm" onClick={() => setTransferindoLote(true)}>
                <UserRoundCog className="mr-1 h-4 w-4" /> Transferir captações
              </Button>
            )}
            <Button
              variant={aba === "finalizadas" ? "default" : "outline"}
              size="sm"
              data-testid="aba-finalizadas"
              onClick={() => setAba(aba === "finalizadas" ? "ativas" : "finalizadas")}
            >
              <CircleCheckBig className="mr-1 h-4 w-4" />
              {aba === "finalizadas" ? "Voltar para ativas" : `Finalizadas (${finalizadasCount})`}
            </Button>
            <Button
              variant={aba === "arquivadas" ? "default" : "outline"}
              size="sm"
              onClick={() => setShowArchived(aba !== "arquivadas")}
            >
              <Archive className="mr-1 h-4 w-4" />
              {aba === "arquivadas" ? "Voltar para ativas" : `Arquivadas (${archivedCount})`}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 border-b pb-4">
          {!loading && !showArchived && (
            <div className="space-y-1.5" data-testid="chips-etapa">
              <p className="text-xs text-muted-foreground">Filtrar por etapa</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { key: "minha_vez", texto: "★ Aguardando minha ação" },
                    { key: "todas", texto: "Todas" },
                    ...ETAPAS_CAPTACAO.map((e, i) => ({
                      key: e.key,
                      texto: `${i + 1} · ${e.chip}`,
                    })),
                  ] as { key: FiltroEtapa; texto: string }[]
                ).map((chip) => {
                  const ativo = etapa === chip.key;
                  return (
                    <button
                      key={chip.key}
                      type="button"
                      aria-pressed={ativo}
                      data-testid={`chip-etapa-${chip.key}`}
                      onClick={() => {
                        setCard(null);
                        setEtapa((atual) =>
                          atual === chip.key && chip.key !== "todas" ? "todas" : chip.key,
                        );
                      }}
                      className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] transition ${
                        ativo
                          ? "border-primary bg-primary font-semibold text-primary-foreground"
                          : chip.key === "minha_vez"
                            ? "border-orange-400 bg-background text-orange-800 hover:bg-orange-50"
                            : "border-input bg-background hover:bg-muted"
                      }`}
                    >
                      {chip.texto}
                      <span
                        className={`ml-1.5 min-w-[18px] rounded-full px-1.5 text-center text-[11px] tabular-nums ${
                          ativo ? "bg-background text-primary" : "bg-muted text-foreground"
                        }`}
                      >
                        {contagemEtapas[chip.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2" data-testid="filtro-origem">
            {(
              [
                { key: "manual", texto: "Cadastro manual" },
                { key: "sem_data", texto: "Sem data de assinatura" },
              ] as { key: FiltroOrigem; texto: string }[]
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={origem === f.key}
                data-testid={`filtro-origem-${f.key}`}
                onClick={() => setOrigem((a) => (a === f.key ? "todas" : f.key))}
                className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] transition ${
                  origem === f.key
                    ? "border-primary bg-primary font-semibold text-primary-foreground"
                    : "border-input bg-background hover:bg-muted"
                }`}
              >
                {f.texto} (
                {
                  captures.filter((c) => abaDaCaptacao(c) === aba && noFiltroOrigem(c, f.key))
                    .length
                }
                )
              </button>
            ))}
          </div>
          <CapturesFilters
            captures={captures.filter((c) => abaDaCaptacao(c) === aba)}
            value={filters}
            onChange={setFilters}
            showSearch
            units={units}
          />
          {!loading && (
            <p className="text-xs text-muted-foreground" data-testid="total-captacoes">
              {visible.length} captação(ões)
              {filtersActive(filters) ? " com os filtros aplicados" : ""}
              {pag.paginas > 1 ? ` · ${POR_PAGINA_CAPTACAO} por página` : ""}
            </p>
          )}
        </CardContent>
        <CardContent className="grid gap-3 pt-4 md:grid-cols-2">
          {loading ? (
            <div className="md:col-span-2">
              <ListSkeleton rows={4} label="Carregando captações" />
            </div>
          ) : visible.length === 0 ? (
            <EmptyState icon={House} className="md:col-span-2">
              {aba === "finalizadas"
                ? "Nenhuma captação finalizada."
                : showArchived
                  ? "Nenhuma captação arquivada."
                  : onlyExpiring
                    ? "Nenhuma exclusividade vencendo nos próximos 30 dias."
                    : etapa === "minha_vez"
                      ? "Nada aguardando sua ação agora."
                      : filtersActive(filters) || etapa !== "todas"
                        ? "Nenhuma captação com esses filtros."
                        : "Nenhuma captação disponível."}
            </EmptyState>
          ) : (
            pag.itens.map((c) => {
              // Mesma regra de exclusive_is_manager (papel + equipe), não só o papel.
              const manager = podeGerirCaptacao(c, ctxVez);
              const minhaVez = captacaoMinhaVez(c, ctxVez);
              const selo = seloEtapaCaptacao(c, user?.id, isGestor);
              const property = c.form_data.imovel;
              const validity = captureValidity(c, today);
              // "Excluir" fica FORA do link (item 11 t_532125eb): botão dentro de <a> é HTML inválido e,
              // pelo teclado, Enter no botão podia abrir a captação em vez de excluir o rascunho.
              const podeExcluir = c.status === "rascunho" && !c.archived_at;
              const podeFotos =
                fotosLigado &&
                c.status === "aprovada" &&
                !c.archived_at &&
                !!user?.id &&
                (c.captor_id === user.id || c.captador_original_id === user.id);
              return (
                <div
                  key={c.id}
                  className={`min-w-0 rounded-md border transition-colors hover:bg-muted/50 ${minhaVez ? "border-primary/60 ring-1 ring-primary/30" : ""}`}
                  data-testid="captacao-cartao"
                  data-minha-vez={minhaVez ? "sim" : undefined}
                >
                  <Link
                    to="/exclusividades/$id"
                    params={{ id: c.id }}
                    className={`group block min-w-0 rounded-md p-4 focus-visible:outline-2 focus-visible:outline-primary ${podeExcluir ? "pb-2" : ""}`}
                    onClick={(e) => {
                      // Aprovada: abre o resumo da gestão; Ctrl/Cmd+clique continua abrindo a captação.
                      if (c.status !== "aprovada" || e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      setSummary(c);
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-medium">
                          <House className="h-4 w-4 shrink-0 text-primary" />
                          <span className="truncate">
                            {property.endereco || property.tipo_imovel || "Imóvel a identificar"}
                          </span>
                        </div>
                        {fullAddress(property) && (
                          <p className="mt-1 text-sm" title={fullAddress(property)}>
                            {fullAddress(property)}
                          </p>
                        )}
                        <p className="mt-1 truncate text-sm text-muted-foreground">
                          {c.form_data.proprietario_1?.nome_completo || "Proprietário a preencher"}
                          {ownerListSuffix(c.form_data)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                        <span
                          className={`whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-bold ${selo.classe}`}
                          data-testid="selo-etapa"
                        >
                          {selo.texto}
                        </span>
                        {minhaVez && (
                          <span
                            className="whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground"
                            data-testid="selo-sua-vez"
                          >
                            Sua vez
                          </span>
                        )}
                        <ArrowRight className="hidden h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1 sm:block" />
                      </div>
                    </div>
                    <CaptacaoStepper status={c.status} />
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full border px-2 py-0.5">
                        {captureUnitLabel(c, units)}
                      </span>
                      {c.manual && (
                        <span
                          className="rounded-full px-2 py-0.5 font-medium text-white"
                          style={{ background: MANUAL_COLOR }}
                        >
                          Cadastro manual
                        </span>
                      )}
                      {c.status === "rascunho" && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                          Rascunho
                        </span>
                      )}
                      {validity && (
                        <span
                          className={`rounded-full px-2 py-0.5 font-medium ${VALIDITY_STYLE[validity.level]}`}
                        >
                          {validityText(validity)}
                        </span>
                      )}
                      {c.finalizada_at && (
                        <span
                          className="rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-800"
                          data-testid="selo-finalizada"
                        >
                          {seloFinalizada(c.finalizada_motivo, c.finalizada_descricao)}
                        </span>
                      )}
                      {(() => {
                        const v = vendas.get(c.id);
                        const selo = seloSituacaoCaptacao(v?.situacao);
                        if (!v || !selo) return null;
                        const dias =
                          v.situacao === "em_negociacao"
                            ? haQuantosDias(diasEntre(v.negociacao_desde, today))
                            : "";
                        return (
                          <span className={`rounded-full px-2 py-0.5 font-medium ${selo.classe}`}>
                            {selo.texto}
                            {dias ? ` · ${dias}` : ""}
                          </span>
                        );
                      })()}
                      <span className="text-muted-foreground">
                        Criada por {c.broker_name || "—"}
                        {c.captor_id === user?.id ? " (você)" : ""} · {c.created_on_sp}
                      </span>
                    </div>
                    {validity && <VigenciaBar v={validity} compact />}
                    <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2">
                      <p className="text-sm">
                        <span className="text-muted-foreground">Próxima ação: </span>
                        {captureNextAction(c.status, manager, c.manual)}
                      </p>
                    </div>
                  </Link>
                  {podeFotos && (
                    <div className="flex justify-end px-4 pb-3">
                      <Button asChild variant="outline" size="sm" className="shrink-0">
                        <Link
                          to="/agendar-fotos"
                          search={{ captacao: c.id }}
                          data-testid="botao-agendar-fotos"
                        >
                          <Camera className="mr-1 h-4 w-4" aria-hidden /> Agendar fotos
                        </Link>
                      </Button>
                    </div>
                  )}
                  {podeExcluir && (
                    <div className="flex justify-end px-4 pb-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10"
                        disabled={removing === c.id}
                        aria-label="Excluir este rascunho de captação"
                        onClick={() => void removeDraft(c)}
                      >
                        <Trash2 className="mr-1 h-4 w-4" /> Excluir
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
        {!loading && pag.paginas > 1 && (
          <CardContent className="border-t pt-4">
            <Paginacao {...pag} rotulo="captações" onIr={irPara} />
          </CardContent>
        )}
      </Card>
      <CaptureSummaryDialog
        capture={summary}
        today={today}
        onClose={() => setSummary(null)}
        units={units}
      />
      {podeTransferirLote && (
        <TransferirCaptacaoDialog
          open={transferindoLote}
          onOpenChange={setTransferindoLote}
          origens={origensDoLote(
            captures.filter((c) => !c.archived_at),
            nomesCorretores,
          )}
          onDone={() => void carregar(true)}
        />
      )}
    </div>
  );
}
