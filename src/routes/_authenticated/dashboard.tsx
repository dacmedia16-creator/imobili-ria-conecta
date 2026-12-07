import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, ROLE_LABEL } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  LINK_VENDAS_POR_CARTAO,
  painelComecaAberto,
  primeiraMaiuscula,
  type BuscaVendas,
} from "@/lib/dashboard-links-vendas";
import { agruparContagemPorGrupoVenda, type GrupoVenda } from "@/lib/status";
import { fetchLedMemberIds } from "@/lib/team";
import { aplicarDatasRecentes } from "@/lib/dashboard-datas-recentes";
import {
  complementarVendasRecentes,
  type ComplementoVendaRecente,
} from "@/lib/dashboard-vendas-recentes";
import { ListaVendas } from "@/components/vendas/ListaVendas";
import {
  PAPEIS_COLUNA_LIDER,
  mapaLiderPorCorretor,
  vendaEhMinhaVez,
} from "@/lib/vendas-lista-linha";
import {
  aplicarFiltrosEfetivacao,
  aplicarFiltrosParcelas,
  calcularResumo,
  filtrosPadraoFinanceiro,
} from "@/lib/financeiro-dashboard-calc";
import { fetchFinanceiroBundle, type FinanceiroBundle } from "@/lib/financeiro-dashboard-query";
import { intervaloResumoMensal } from "@/lib/dashboard-resumo-mensal";
import {
  compararPeriodos,
  larguraFaixa,
  periodoComparacao,
  textoComparacao,
  type Comparacao,
} from "@/lib/telas-lote3";
import {
  PERIODO_LABEL,
  resolverPeriodo,
  validarPeriodoSearch,
  type PeriodoSearch,
  type PeriodoTipo,
} from "@/lib/dashboard-periodo";
import {
  fetchMovimentacaoPeriodo,
  type MovimentacaoPeriodo,
} from "@/lib/dashboard-movimentacao-query";
import { contarDistratosPeriodo, detalheEncerradas, separarEncerradas } from "@/lib/venda-distrato";
import {
  InfoDot,
  KpiCard,
  MovimentacaoCard,
  ResumoGrupoVendaCards,
} from "@/components/dashboard/shared";
import {
  FileText,
  ClipboardCheck,
  Gavel,
  DollarSign,
  AlertCircle,
  CheckCircle2,
  TrendingUp,
  Target,
  Send,
  Archive,
  Info,
  FileSignature,
  Landmark,
  ChevronRight,
  ArrowRight,
  ChevronLeft,
  CalendarDays,
  CircleDollarSign,
  PiggyBank,
  FilePlus2,
  House,
  UsersRound,
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";
import { NumberTicker } from "@/components/magicui/number-ticker";
import { EXPLICA_QUADRO } from "@/lib/explicacoes-quadros";
import { BorderBeam } from "@/components/magicui/border-beam";
import { BentoCard, BentoGrid } from "@/components/magicui/bento-grid";
import { exclusiveEnabled } from "@/lib/exclusive-captures-db";
import { podeAcessarPainelEquipe } from "@/lib/painel-equipe-calc";
import { BannerInicio } from "@/components/dashboard/BannerInicio";
import { AvisoRemaxOffices } from "@/components/dashboard/AvisoRemaxOffices";
import { InicioLocacao } from "@/components/dashboard/InicioLocacao";
import { ehSoLocacao } from "@/lib/papel-locacao";
import {
  EmptyState,
  ErrorState,
  KpiGridSkeleton,
  ListSkeleton,
  PageHeader,
} from "@/components/visual/base";

const mesAtualISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};
const mesAtualLabel = () =>
  new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

/** As 4 etapas de negócio do funil geral (classificarGrupoVenda, src/lib/status.ts). Rótulos no
 * plural — são cabeçalhos de série/card agregado, não o rótulo de uma venda individual (esse é
 * GRUPO_VENDA_LABEL, em status.ts). Ordem de exibição pedida: preparação → futura → confirmada →
 * encerrada. */
const FUNIL_GRUPOS: { key: GrupoVenda; label: string }[] = [
  { key: "preparacao", label: "Em preparação" },
  { key: "futura", label: "Vendas futuras" },
  { key: "confirmada", label: "Vendas confirmadas" },
  { key: "encerrada", label: "Encerradas sem venda" },
];

// Campos opcionais aqui (diferente de PeriodoSearch, que é o formato JÁ RESOLVIDO e estrito usado
// por resolverPeriodo/validarPeriodoSearch) só pra não obrigar todo `navigate({ to: "/dashboard" })`
// do resto do app a informar periodo/de/ate — a URL sem nenhum search param é um caso normal (1ª
// visita), e cai em "mes_atual" dentro do componente, não aqui.
type DashboardSearch = { periodo?: PeriodoTipo; de?: string | null; ate?: string | null };

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Início — ADM MAX" }] }),
  // Sanitiza search params da URL (periodo/de/ate) pra Movimentação do período (Etapa 2B) — valor
  // desconhecido ou ausente cai com segurança em "mes_atual", nunca propaga lixo pro resto da tela.
  // de/ate só aparecem na URL quando periodo === "personalizado" (chave ausente vira `undefined`,
  // que o router omite da querystring — diferente de `null`, que apareceria como "?de=null").
  validateSearch: (raw: Record<string, unknown>): DashboardSearch => {
    const v = validarPeriodoSearch(raw);
    if (v.periodo !== "personalizado") return { periodo: v.periodo };
    return { periodo: v.periodo, de: v.de ?? undefined, ate: v.ate ?? undefined };
  },
  component: Dashboard,
});

/** Formato de retorno de dashboard_stats() — contagens/somas já agregadas no banco (respeitando o
 * RLS de cada papel, igual às queries diretas de antes), em vez de baixar sales/occurrences
 * inteiras só pra contar no client. */
type DashboardStats = {
  funil: Record<string, number>;
  minhas_vendas: number;
  minhas_pendencias: number;
  meus_contratos_conferir: number;
  meus_assinados: number;
  minha_comissao_prevista: number;
  gestor_aguardando_revisao: number;
  gestor_contratos_conferir: number;
  gestor_ocorrencias_enviar: number;
  gestor_devolvidas: number;
  juridico_aprovadas_gestor: number;
  juridico_em_elaboracao: number;
  juridico_aguardando_assinatura: number;
  juridico_assinados: number;
  fin_ocorrencias_analise: number;
  fin_devolvidas: number;
  occ_pendentes_total: number;
  occ_concluidas_total: number;
  comissao_prevista_total: number;
  comissao_concluida_total: number;
  comissao_parceria_externa_prevista_total: number;
  comissao_parceria_externa_concluida_total: number;
  liquido_imobiliaria_prevista_total: number;
  liquido_imobiliaria_concluida_total: number;
  comissao_por_corretor: Record<string, number>;
};

const RECENTES_COLUMNS =
  "id, status, valor_negociado, imovel_id, codigo_interno, corretor_id, corretor_captador_id, corretor_vendedor_id, modalidade, data_assinatura, updated_at, created_at";

type VendaRecente = {
  id: string;
  status: string;
  valor_negociado: number | null;
  imovel_id: string | null;
  codigo_interno: string | null;
  corretor_id: string;
  corretor_captador_id: string | null;
  corretor_vendedor_id: string | null;
  modalidade: string;
  data_assinatura: string | null;
  updated_at: string;
  created_at: string;
  data_venda: string | null;
  assinada: boolean;
} & ComplementoVendaRecente;

// Papel Locação (t_1fe07126): quem é só Locação vê um Início próprio, sem números nem links de venda.
function Dashboard() {
  const { roles } = useAuth();
  return ehSoLocacao(roles) ? <InicioLocacao /> : <DashboardCompleto />;
}

function DashboardCompleto() {
  const { user, roles, hasAny } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentes, setRecentes] = useState<VendaRecente[]>([]);
  const [profileName, setProfileName] = useState<Record<string, string>>({});
  const [metaCorretor, setMetaCorretor] = useState<{
    meta_comissao: number;
    comissao_realizada: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [teamIds, setTeamIds] = useState<Set<string>>(new Set());
  // Coluna Gestor/Líder das vendas recentes (mesma regra e mesmos papéis da lista de Vendas).
  const [liderIdByCorretor, setLiderIdByCorretor] = useState<Record<string, string>>({});
  const navigate = useNavigate();
  // Mesmo controle de módulo do menu lateral (AppShell): sem o módulo de exclusividades na
  // imobiliária, o atalho não aparece.
  const [exclusiveVisible, setExclusiveVisible] = useState(false);

  useEffect(() => {
    let vivo = true;
    exclusiveEnabled().then((ok) => {
      if (vivo) setExclusiveVisible(ok);
    });
    return () => {
      vivo = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    if (!hasAny(["gestor", "team_leader"])) return;
    fetchLedMemberIds(user.id).then(setTeamIds);
  }, [user, hasAny]);

  useEffect(() => {
    if (!user || !hasAny(PAPEIS_COLUNA_LIDER)) return;
    let vivo = true;
    Promise.all([
      supabase.from("teams").select("id, lider_id"),
      supabase.from("team_members").select("membro_id, team_id"),
      supabase.from("team_co_leaders").select("user_id, team_id"),
    ]).then(([teams, members, coLeaders]) => {
      if (!vivo) return;
      setLiderIdByCorretor(
        mapaLiderPorCorretor(teams.data ?? [], members.data ?? [], coLeaders.data ?? []),
      );
    });
    return () => {
      vivo = false;
    };
  }, [user, hasAny]);

  useEffect(() => {
    if (!user) return;
    (async () => {
      setLoading(true);
      setLoadError(false);
      const [statsRes, recentesRes, profRes, metasRes] = await Promise.all([
        supabase.rpc("dashboard_stats"),
        supabase
          .from("sales")
          .select(RECENTES_COLUMNS)
          .order("updated_at", { ascending: false })
          .limit(8),
        supabase.from("profiles").select("id, nome"),
        supabase.rpc("metas_progresso", { _mes: mesAtualISO() }),
      ]);
      // Erro de carga NUNCA vira zero/lista vazia (item 1 t_8730be75): mostra o erro e "Tentar de novo".
      if (statsRes.error || recentesRes.error) {
        console.error("dashboard:", statsRes.error ?? recentesRes.error);
        setLoadError(true);
        setLoading(false);
        return;
      }
      setStats(statsRes.data as DashboardStats | null);
      const comDatas = (await aplicarDatasRecentes(recentesRes.data ?? [])).map((r) => ({
        ...r,
        // Sem assinatura, data_venda é a criação: passa o instante completo para a lista comparar
        // as duas no mesmo dia civil de São Paulo (o recorte "aaaa-mm-dd" é em UTC e, à noite,
        // viraria "Assinada em" sem assinatura).
        data_venda: r.assinada || r.data_venda === null ? r.data_venda : r.created_at,
      }));
      setRecentes(await complementarVendasRecentes(comDatas));
      const names: Record<string, string> = {};
      for (const p of profRes.data ?? []) names[p.id] = p.nome ?? p.id;
      setProfileName(names);
      const metasData = metasRes.data as {
        corretor: { corretor_id: string; meta_comissao: number; comissao_realizada: number }[];
      } | null;
      setMetaCorretor(metasData?.corretor.find((m) => m.corretor_id === user.id) ?? null);
      setLoading(false);
    })();
  }, [user, reloadKey]);

  const isCorretor =
    hasAny(["corretor"]) &&
    !hasAny(["gestor", "team_leader", "juridico", "financeiro", "admin", "super_admin"]);
  const isGestor = hasAny(["gestor", "team_leader"]);
  const isJuridico = hasAny(["juridico"]);
  const isFinanceiro = hasAny(["financeiro", "admin", "super_admin"]);
  const isAdmin = hasAny(["admin", "super_admin"]);
  const isPerfilFinanceiro = hasAny(["financeiro"]) && !isAdmin;
  const nomeUsuario = (user && profileName[user.id]) || user?.email?.split("@")[0];

  const contagemPorGrupo = agruparContagemPorGrupoVenda(stats?.funil ?? {});
  const funilData = FUNIL_GRUPOS.map(({ key, label }) => ({
    key,
    label,
    total: contagemPorGrupo[key],
  }));
  // Canceladas/arquivadas ("encerrada") não entram no total ativo nem no percentual das vendas
  // ativas — não viraram negócio, não fazem sentido no denominador de "quanto já avançou".
  const totalAtivo =
    contagemPorGrupo.preparacao + contagemPorGrupo.futura + contagemPorGrupo.confirmada;
  const totalGeral = totalAtivo + contagemPorGrupo.encerrada;

  const gestorItens = separarZerados([
    {
      icon: ClipboardCheck,
      label: "Aguardando revisão",
      value: stats?.gestor_aguardando_revisao ?? 0,
      search: LINK_VENDAS_POR_CARTAO.gestor_aguardando_revisao,
      info: "Vendas enviadas pelo corretor, aguardando sua primeira revisão como gestor.",
    },
    {
      icon: FileText,
      label: "Contratos para conferir",
      value: stats?.gestor_contratos_conferir ?? 0,
      info: "Vendas com contrato pronto — conferência do corretor ou já aguardando a sua, como gestor.",
    },
    {
      icon: DollarSign,
      label: "Ocorrências para enviar",
      value: stats?.gestor_ocorrencias_enviar ?? 0,
      info: "Ocorrências financeiras pendentes ou devolvidas, aguardando você enviar (ou reenviar) pro financeiro.",
    },
    {
      icon: AlertCircle,
      label: "Devolvidas",
      value: stats?.gestor_devolvidas ?? 0,
      info: "Vendas que voltaram pra ajuste — devolvidas antes do contrato ou na ocorrência financeira.",
    },
  ]);
  const juridicoItens = separarZerados([
    {
      icon: ClipboardCheck,
      label: "Aprovadas pelo gestor",
      value: stats?.juridico_aprovadas_gestor ?? 0,
      search: LINK_VENDAS_POR_CARTAO.juridico_aprovadas_gestor,
      info: "Vendas aprovadas pelo gestor, prontas pro jurídico começar a elaborar o contrato.",
    },
    {
      icon: Gavel,
      label: "Em elaboração",
      value: stats?.juridico_em_elaboracao ?? 0,
      search: LINK_VENDAS_POR_CARTAO.juridico_em_elaboracao,
      info: "Vendas com contrato em elaboração pelo jurídico agora.",
    },
    {
      icon: FileText,
      label: "Aguardando assinatura",
      value: stats?.juridico_aguardando_assinatura ?? 0,
      search: LINK_VENDAS_POR_CARTAO.juridico_aguardando_assinatura,
      info: "Contratos já elaborados, aguardando assinatura das partes.",
    },
    {
      icon: CheckCircle2,
      label: "Assinados",
      value: stats?.juridico_assinados ?? 0,
      search: LINK_VENDAS_POR_CARTAO.juridico_assinados,
      info: "Vendas com contrato assinado — só a modalidade padrão; Lançamento nunca passa por aqui.",
    },
  ]);
  const financeiroItens = separarZerados([
    {
      icon: DollarSign,
      label: "Ocorrências em análise",
      value: stats?.fin_ocorrencias_analise ?? 0,
      search: LINK_VENDAS_POR_CARTAO.fin_ocorrencias_analise,
      info: "Vendas com status “ocorrência em análise no financeiro” agora — fila atual de trabalho, não é um total do período.",
    },
    {
      icon: AlertCircle,
      label: "Devolvidas por mim",
      value: stats?.fin_devolvidas ?? 0,
      search: LINK_VENDAS_POR_CARTAO.fin_devolvidas,
      info: "Ocorrências que você devolveu pro gestor ajustar antes de seguir.",
    },
    {
      icon: DollarSign,
      label: "Pendentes (total)",
      value: stats?.occ_pendentes_total ?? 0,
      info: "Ocorrências financeiras de qualquer fase que ainda não foram concluídas, somando todas as vendas ativas (cancelada/arquivada não entra).",
    },
    {
      icon: CheckCircle2,
      label: "Ocorrências concluídas",
      value: stats?.occ_concluidas_total ?? 0,
      info: "Ocorrências financeiras já concluídas, de vendas ainda ativas — canceladas ou arquivadas não entram nessa contagem.",
    },
  ]);

  return (
    <div className="space-y-6">
      {/* Banner rotativo da imobiliária (t_75786f5c): some por completo quando não há banner. */}
      <BannerInicio />
      {/* Sem código RE/MAX: aviso discreto só para o admin (t_7faf9125). */}
      <AvisoRemaxOffices isAdmin={isAdmin} userId={user?.id ?? null} />
      {/* "Nova venda" saiu daqui: virou o atalho grande logo abaixo (mesma regra de papel). */}
      <PageHeader
        icon={LayoutDashboard}
        title={
          isAdmin
            ? "Painel administrativo"
            : isPerfilFinanceiro
              ? "Painel financeiro"
              : `Olá, ${nomeUsuario}`
        }
        description={
          isFinanceiro
            ? `Olá, ${nomeUsuario}. Aqui está o que merece sua atenção.`
            : `Perfis: ${roles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}`
        }
      />

      {loading && <KpiGridSkeleton />}

      {loadError && (
        <ErrorState onRetry={() => setReloadKey((k) => k + 1)} retrying={loading}>
          Não foi possível carregar os números do Início. Os contadores abaixo podem estar
          incompletos; toque em "Tentar de novo".
        </ErrorState>
      )}

      {isFinanceiro && <ResumoGestorMes />}

      {/* Corretor — só quem opera como corretor "puro" (sem outros papéis de supervisão) vê essa
          seção; admin/super_admin/gestor/etc que também carregam o papel corretor (ex.: pra
          testes) não têm fila própria de vendas, então não faz sentido mostrar aqui.
          Layout da maquete aprovada por Denis (t_3a48630f / t_39f0783f): destaque com comissão
          prevista + meta do mês, depois os 4 contadores numa linha. Mesmos números de antes
          (dashboard_stats + metas_progresso), só a hierarquia visual mudou. */}
      {isCorretor && (
        <DashSection title="Suas vendas">
          <DestaqueComissaoMeta
            comissaoPrevista={Number(stats?.minha_comissao_prevista ?? 0)}
            meta={metaCorretor}
            carregando={loading}
          />
          <div className="mt-4">
            <KpiGrid>
              <KpiCard
                icon={FileText}
                label="Minhas vendas"
                value={stats?.minhas_vendas ?? 0}
                display={<NumberTicker value={stats?.minhas_vendas ?? 0} />}
                to="/vendas"
                info="Todas as vendas em que você é o corretor responsável, em qualquer status."
              />
              <KpiCard
                icon={AlertCircle}
                label="Pendências (rascunho / devolvidas)"
                value={stats?.minhas_pendencias ?? 0}
                display={<NumberTicker value={stats?.minhas_pendencias ?? 0} />}
                to="/vendas"
                info="Suas vendas em rascunho (ainda não enviadas) ou devolvidas pra ajuste."
              />
              <KpiCard
                icon={FileText}
                label="Contratos para conferir"
                value={stats?.meus_contratos_conferir ?? 0}
                display={<NumberTicker value={stats?.meus_contratos_conferir ?? 0} />}
                to="/vendas"
                info="Suas vendas com contrato pronto, aguardando sua conferência antes de seguir pro gestor."
              />
              <KpiCard
                icon={CheckCircle2}
                label="Contratos assinados"
                value={stats?.meus_assinados ?? 0}
                display={<NumberTicker value={stats?.meus_assinados ?? 0} />}
                to="/vendas"
                info="Suas vendas com contrato assinado — inclui as que já foram pro financeiro (em análise, devolvida ou concluída)."
              />
            </KpiGrid>
          </div>
          {/* VGV do corretor numa linha própria de 3, pra não quebrar a linha dos 4 contadores. */}
          {user && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <ResumoGrupoVendaCards corretorIds={[user.id]} />
            </div>
          )}
        </DashSection>
      )}

      <AtalhosInicio
        novaVenda={hasAny(["corretor", "gestor", "team_leader"])}
        exclusividades={
          exclusiveVisible && hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"])
        }
        equipe={podeAcessarPainelEquipe(roles)}
      />

      {!loading && totalGeral > 0 && (
        <Card className="relative">
          <InfoDot label="O que é este quadro" text={EXPLICA_QUADRO.situacaoVendas} />
          <CardHeader>
            <CardTitle className="text-base">Situação atual das vendas</CardTitle>
          </CardHeader>
          {/* Faixas com número e % (t_d97f306e, item 7): o gráfico de barras achatava os grupos
              pequenos (7 e 23 contra 695). A faixa tem largura mínima visível e o número fica sempre
              escrito ao lado; os números são os mesmos de antes (dashboard_stats). */}
          <CardContent>
            <ul className="space-y-2.5" data-testid="situacao-faixas">
              {funilData.map(({ key, label, total }) => {
                const pct =
                  key !== "encerrada" && totalAtivo > 0
                    ? Math.round((total / totalAtivo) * 100)
                    : null;
                const maior = Math.max(...funilData.map((f) => f.total));
                return (
                  <li key={key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="text-muted-foreground">{label}</span>
                      <span className="font-semibold tabular-nums">
                        {total}{" "}
                        <span className="text-xs font-normal text-muted-foreground">
                          {pct !== null ? `(${pct}% das ativas)` : "(fora do total ativo)"}
                        </span>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <div
                        className={`h-full rounded-full ${key === "encerrada" ? "bg-slate-400" : "bg-primary"}`}
                        style={{ width: `${larguraFaixa(total, maior)}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Movimentação do período — Etapa 2B. Só financeiro/admin/super_admin (mesma regra do
          Painel financeiro logo abaixo). Não depende de `stats`/`loading` do funil: tem seu
          próprio carregamento, porque vem de uma RPC diferente (dashboard_movimentacao_periodo). */}
      {isFinanceiro && <MovimentacaoPeriodoSection />}

      {/* Financeiro — só fila de trabalho (ação agora). Comissão prevista/concluída, líquido da
          imobiliária, VGV consolidado e os demais números fechados da operação moraram aqui até
          essa mudança; migraram pra Visão Executiva ("Comissão em carteira"), que é hoje a fonte
          única desses números consolidados — o financeiro tem acesso a ela (`financeiro` foi
          adicionado ao gate da página junto com essa mudança). O objetivo é o Dashboard mostrar só
          "o que fazer agora", sem duplicar número fechado que já mora em outro lugar. */}
      {isFinanceiro && (
        <CollapsibleSection
          title="Painel financeiro"
          storageKey="dash-open-financeiro"
          badge={badgeParaItens(financeiroItens.comValor, "calm")}
        >
          <KpiGrid>
            {financeiroItens.comValor.map((i) => (
              <KpiCard
                key={i.label}
                icon={i.icon}
                label={i.label}
                value={i.value}
                to="/vendas"
                search={i.search}
                info={i.info}
              />
            ))}
          </KpiGrid>
          <LinhaZerados itens={financeiroItens.zerados} />
          <Button asChild variant="link" size="sm" className="mt-2 h-auto px-0">
            <Link to="/visao-executiva">
              Ver comissão e VGV consolidados
              <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Link>
          </Button>
        </CollapsibleSection>
      )}

      {/* Gestor */}
      {isGestor && (
        <CollapsibleSection
          title="Painel do gestor"
          storageKey="dash-open-gestor"
          badge={badgeParaItens(gestorItens.comValor, "warn")}
        >
          <KpiGrid>
            {gestorItens.comValor.map((i) => (
              <KpiCard
                key={i.label}
                icon={i.icon}
                label={i.label}
                value={i.value}
                to="/vendas"
                search={i.search}
                info={i.info}
              />
            ))}
            <ResumoGrupoVendaCards corretorIds={Array.from(teamIds)} sufixoLabel="da equipe" />
          </KpiGrid>
          <LinhaZerados itens={gestorItens.zerados} />
        </CollapsibleSection>
      )}

      {/* Jurídico */}
      {isJuridico && (
        <CollapsibleSection
          title="Painel do jurídico"
          storageKey="dash-open-juridico"
          badge={badgeParaItens(juridicoItens.comValor, "warn")}
        >
          <KpiGrid>
            {juridicoItens.comValor.map((i) => (
              <KpiCard
                key={i.label}
                icon={i.icon}
                label={i.label}
                value={i.value}
                to="/vendas"
                search={i.search}
                info={i.info}
              />
            ))}
          </KpiGrid>
          <LinhaZerados itens={juridicoItens.zerados} />
        </CollapsibleSection>
      )}

      <Card className="relative">
        <InfoDot label="O que é este quadro" text={EXPLICA_QUADRO.vendasRecentes} />
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Vendas recentes</CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link to="/vendas">Ver todas</Link>
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {loading && recentes.length === 0 && <ListSkeleton rows={3} label="Carregando vendas" />}
          {!loading && !loadError && recentes.length === 0 && (
            <EmptyState icon={FileText}>
              Nenhuma venda ainda. Quando uma venda for registrada, ela aparece aqui.
            </EmptyState>
          )}
          {recentes.length > 0 && (
            <ListaVendas
              vendas={recentes}
              profileName={profileName}
              liderIdByCorretor={liderIdByCorretor}
              mostrarLider={hasAny(PAPEIS_COLUNA_LIDER)}
              ehMinhaVez={(s) => vendaEhMinhaVez(s, { userId: user?.id, hasAny, teamIds })}
              desdeEtapa={(s) => s.desde_etapa}
              assinadaNoHistorico={(s) => s.assinada}
              onAbrir={(id) => navigate({ to: "/vendas/$id", params: { id } })}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const moeda = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const moedaCentavos = (valor: number) =>
  `R$ ${valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Cartão de destaque do corretor (maquete t_3a48630f): comissão prevista grande + meta do mês.
 * Números idênticos aos dos cartões antigos — `minha_comissao_prevista` (dashboard_stats) e a
 * linha do próprio corretor em `metas_progresso(mês atual)`. Sem meta cadastrada, a barra some
 * (como antes) e o cartão mostra só a comissão. */
function DestaqueComissaoMeta({
  comissaoPrevista,
  meta,
  carregando,
}: {
  comissaoPrevista: number;
  meta: { meta_comissao: number; comissao_realizada: number } | null;
  carregando: boolean;
}) {
  const pct =
    meta && meta.meta_comissao > 0
      ? Math.min(100, Math.max(0, (meta.comissao_realizada / meta.meta_comissao) * 100))
      : 0;
  const atingida = !!meta && meta.comissao_realizada >= meta.meta_comissao;
  return (
    <Link
      to="/vendas"
      className="group relative block overflow-hidden rounded-xl border bg-card p-5 shadow-sm outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none sm:p-6"
    >
      <BorderBeam />
      <InfoDot label="O que é este quadro" text={EXPLICA_QUADRO.comissaoPrevista} />
      <TrendingUp
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-4 h-16 w-16 text-primary/10 sm:right-6 sm:h-28 sm:w-28"
      />
      <div className="relative">
        <p className="text-sm text-muted-foreground">Comissão prevista (vendas em andamento)</p>
        <p className="mt-1 text-3xl font-bold tracking-tight text-primary sm:text-4xl">
          {carregando ? (
            "—"
          ) : (
            <NumberTicker value={comissaoPrevista} decimalPlaces={2} format={moedaCentavos} />
          )}
        </p>
        {meta && (
          <div className="mt-5 max-w-3xl">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <span className="flex items-center gap-1.5 font-medium">
                <Target aria-hidden="true" className="h-4 w-4 text-primary" />
                Meta de {mesAtualLabel()}
              </span>
              <span className="text-muted-foreground">
                {moedaCentavos(meta.comissao_realizada)} de {moedaCentavos(meta.meta_comissao)} (
                {Math.round(
                  meta.meta_comissao > 0 ? (meta.comissao_realizada / meta.meta_comissao) * 100 : 0,
                )}
                %)
              </span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={`Meta de ${mesAtualLabel()}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-700 motion-reduce:transition-none ${atingida ? "bg-emerald-500" : "bg-brand-red"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </Link>
  );
}

/** Atalhos grandes do Início (BentoGrid adaptado). Cada atalho só aparece para quem já vê o mesmo
 * item no menu lateral — mesmas regras de papel e de módulo por imobiliária do AppShell; a rota e
 * o banco continuam conferindo o acesso. */
function AtalhosInicio({
  novaVenda,
  exclusividades,
  equipe,
}: {
  novaVenda: boolean;
  exclusividades: boolean;
  equipe: boolean;
}) {
  const total = [novaVenda, exclusividades, equipe].filter(Boolean).length;
  if (total === 0) return null;
  return (
    <section aria-label="Atalhos">
      <BentoGrid count={total}>
        {novaVenda && (
          <BentoCard
            name="Nova venda"
            description="Lançar uma venda em poucos passos"
            Icon={FilePlus2}
            to="/vendas/nova"
          />
        )}
        {exclusividades && (
          <BentoCard
            name="Exclusividades"
            description="Imóveis captados e prazos"
            Icon={House}
            to="/exclusividades"
          />
        )}
        {equipe && (
          <BentoCard
            name="Equipe"
            description="Produção e metas da equipe"
            Icon={UsersRound}
            to="/painel-equipe"
          />
        )}
      </BentoGrid>
    </section>
  );
}

/** Resumo executivo: reaproveita exatamente o bundle, filtros e cálculo da Central Financeira.
 * Assim o Painel do Gestor não cria uma segunda regra para VGV ou previsão líquida. */
function ResumoGestorMes() {
  const [bundle, setBundle] = useState<FinanceiroBundle | null>(null);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [deslocamentoMes, setDeslocamentoMes] = useState<0 | -1>(0);
  const periodo = useMemo(() => intervaloResumoMensal(deslocamentoMes), [deslocamentoMes]);
  const periodoBase = useMemo(() => periodoComparacao(deslocamentoMes), [deslocamentoMes]);

  useEffect(() => {
    let cancelado = false;
    setErro(false);
    fetchFinanceiroBundle()
      .then((dados) => {
        if (!cancelado) setBundle(dados);
      })
      .catch((e: unknown) => {
        console.error("painel-gestor-financeiro:", e);
        if (!cancelado) setErro(true);
      });
    return () => {
      cancelado = true;
    };
  }, [tentativa]);

  // Mesma função para os dois períodos: a comparação usa exatamente a regra do mês mostrado
  // (mesmo pacote, mesmos filtros e o mesmo calcularResumo); só o intervalo de datas muda.
  const resumoDe = (b: FinanceiroBundle, p: { de: string; ate: string; hoje: string }) => {
    const filtros = { ...filtrosPadraoFinanceiro(), dataDe: p.de, dataAte: p.ate };
    return calcularResumo({
      parcelas: aplicarFiltrosParcelas(b.parcelas, filtros),
      comissoes: [],
      efetivadas: aplicarFiltrosEfetivacao(b.efetivadas, filtros),
      divergenciasAbertas: b.divergencias.length,
      hoje: p.hoje,
    });
  };
  const resumo = useMemo(() => (bundle ? resumoDe(bundle, periodo) : null), [bundle, periodo]);
  const anterior = useMemo(
    () => (bundle ? resumoDe(bundle, periodoBase) : null),
    [bundle, periodoBase],
  );
  const comparar = (
    campo: "vgvEfetivado" | "comissaoBruta" | "receitaLiquidaImobiliaria" | "recebidoImobiliaria",
  ) => compararPeriodos(resumo?.[campo], anterior?.[campo]);

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="grid lg:grid-cols-[1.1fr_2fr]">
        <div className="border-b bg-slate-950 p-5 text-white lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-white/60">
            <CalendarDays className="h-4 w-4" />
            {deslocamentoMes === 0 ? "Este mês" : "Mês anterior"}
          </div>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight">
            {primeiraMaiuscula(periodo.label)}
          </h2>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-white/65">
            O essencial da operação em uma leitura. Os detalhes continuam disponíveis no Financeiro.
          </p>
          <p className="mt-2 max-w-sm text-xs leading-relaxed text-white/55">
            {deslocamentoMes === 0
              ? `Setas comparam com ${periodoBase.rotulo}: mesmos dias do mês anterior, mesma regra de cálculo.`
              : `Setas comparam com ${periodoBase.rotulo}, mês inteiro, mesma regra de cálculo.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-white/25 bg-transparent text-white hover:bg-white/10 hover:text-white"
              onClick={() => setDeslocamentoMes((atual) => (atual === 0 ? -1 : 0))}
            >
              {deslocamentoMes === 0 ? (
                <ChevronLeft className="mr-1 h-4 w-4" />
              ) : (
                <CalendarDays className="mr-1 h-4 w-4" />
              )}
              {deslocamentoMes === 0 ? "Mês anterior" : "Mês atual"}
            </Button>
            <Button asChild variant="secondary" size="sm">
              <Link to="/financeiro">
                Abrir financeiro <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-px bg-border lg:grid-cols-4">
          {erro ? (
            <div className="col-span-full bg-card p-4">
              <ErrorState onRetry={() => setTentativa((t) => t + 1)}>
                O resumo mensal não pôde ser carregado. Tente de novo ou consulte a Central
                Financeira.
              </ErrorState>
            </div>
          ) : !resumo ? (
            <div className="col-span-full bg-card p-4">
              <KpiGridSkeleton />
              <span className="sr-only">Carregando resumo mensal…</span>
            </div>
          ) : (
            <>
              <ResumoExecutivoCard
                icon={TrendingUp}
                label="VGV atribuído à REMAX"
                value={moeda(resumo.vgvEfetivado)}
                comparacao={comparar("vgvEfetivado")}
                rotuloComparacao={periodoBase.rotulo}
                hint="VGV proporcional das vendas do mês, sem parceria externa"
              />
              <ResumoExecutivoCard
                icon={CircleDollarSign}
                label="Comissão gerada no mês"
                value={moeda(resumo.comissaoBruta)}
                comparacao={comparar("comissaoBruta")}
                rotuloComparacao={periodoBase.rotulo}
                hint="Vendas efetivadas no mês, com parceria externa descontada"
              />
              <ResumoExecutivoCard
                icon={PiggyBank}
                label="Receita líquida da imobiliária"
                value={moeda(resumo.receitaLiquidaImobiliaria)}
                comparacao={comparar("receitaLiquidaImobiliaria")}
                rotuloComparacao={periodoBase.rotulo}
                hint="O que sobra depois dos repasses internos e das parcerias"
              />
              <ResumoExecutivoCard
                icon={Landmark}
                label="Recebido no mês"
                value={moeda(resumo.recebidoImobiliaria)}
                comparacao={comparar("recebidoImobiliaria")}
                rotuloComparacao={periodoBase.rotulo}
                hint="Dinheiro efetivamente recebido pela REMAX no mês"
              />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function ResumoExecutivoCard({
  icon: Icon,
  label,
  value,
  hint,
  danger = false,
  comparacao,
  rotuloComparacao,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
  danger?: boolean;
  comparacao?: Comparacao;
  rotuloComparacao?: string;
}) {
  return (
    <div className="min-h-36 min-w-0 bg-card p-3 sm:p-4">
      <Icon className={`h-5 w-5 ${danger ? "text-destructive" : "text-muted-foreground"}`} />
      <p className="mt-4 text-xs font-medium text-muted-foreground sm:mt-5">{label}</p>
      <p
        className={`mt-1 break-words text-lg font-semibold tracking-tight tabular-nums sm:text-xl ${danger ? "text-destructive" : ""}`}
      >
        {value}
      </p>
      {comparacao && rotuloComparacao && (
        <SeloComparacao comparacao={comparacao} rotulo={rotuloComparacao} />
      )}
      {hint && <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Seta + % contra o período anterior (t_d97f306e, item 7). Sempre com texto, nunca só cor; sem
 * base confiável mostra "sem comparação". Sobe em verde e cai em âmbar: vermelho fica reservado
 * para atraso e exclusão. */
function SeloComparacao({ comparacao, rotulo }: { comparacao: Comparacao; rotulo: string }) {
  const { curto, longo } = textoComparacao(comparacao, rotulo);
  const tom =
    comparacao.tipo === "variacao"
      ? comparacao.sentido === "sobe"
        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
        : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
      : "bg-muted text-muted-foreground";
  return (
    <p
      className={`mt-1.5 inline-flex max-w-full rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${tom}`}
      title={longo}
      data-testid="kpi-comparacao"
    >
      <span aria-hidden>{curto}</span>
      <span className="sr-only">{longo}</span>
    </p>
  );
}

function DashSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function KpiGrid({ children }: { children: React.ReactNode }) {
  // 2 por linha no celular (t_d97f306e, item 7): antes a primeira tela mostrava só 1 KPI.
  return <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">{children}</div>;
}

type PainelItem = {
  icon: LucideIcon;
  label: string;
  value: number;
  info?: string;
  /** Filtro da lista de Vendas ao tocar no número (item 20); sem filtro quando não bate 1:1. */
  search?: BuscaVendas;
};

/** Separa os KPIs de um painel (gestor/jurídico/financeiro) entre os que têm algo acontecendo e os
 * zerados — os zerados viram uma única linha de texto (LinhaZerados) em vez de um card cada, pra
 * não poluir a tela com "0" repetido. */
function separarZerados(itens: PainelItem[]) {
  return {
    comValor: itens.filter((i) => i.value !== 0),
    zerados: itens.filter((i) => i.value === 0),
  };
}

function LinhaZerados({ itens }: { itens: PainelItem[] }) {
  if (itens.length === 0) return null;
  return (
    <p className="mt-2 border-t border-dashed pt-2 text-xs text-muted-foreground">
      Sem pendência: {itens.map((i) => i.label).join(" · ")}
    </p>
  );
}

/** Badge do cabeçalho do painel — só aparece quando há algo com valor. "warn" (âmbar) pra painéis
 * de fila de trabalho (gestor/jurídico); "calm" (neutro) pro financeiro, onde nem todo item
 * com valor é uma pendência (ex.: ocorrências concluídas). */
function badgeParaItens(comValor: PainelItem[], tone: "warn" | "calm") {
  if (comValor.length === 0) return undefined;
  return {
    label: tone === "warn" ? `${comValor.length} com pendência` : `${comValor.length} ativos`,
    tone,
  };
}

/** Painel recolhível (gestor/jurídico/financeiro). Sem escolha salva, abre sozinho quando há
 * pendência (item 20, t_55ee647c) e fica fechado quando não há; abrir/fechar à mão fica salvo no
 * navegador por seção e passa a valer nas próximas visitas. */
function CollapsibleSection({
  title,
  storageKey,
  badge,
  children,
}: {
  title: string;
  storageKey: string;
  badge?: { label: string; tone: "warn" | "calm" };
  children: React.ReactNode;
}) {
  // Chave nova (v2): a antiga gravava "0" sozinha ao abrir a tela, então não é escolha da pessoa.
  const chave = `${storageKey}:v2`;
  const [escolha, setEscolha] = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(chave),
  );
  const open = painelComecaAberto(escolha, !!badge);
  const setOpen = (fn: (v: boolean) => boolean) => {
    const novo = fn(open) ? "1" : "0";
    window.localStorage.setItem(chave, novo);
    setEscolha(novo);
  };

  return (
    <section>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mb-2 flex min-h-10 max-md:min-h-11 w-full items-center gap-2 text-left"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
        />
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h2>
        {badge && (
          <span
            className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              badge.tone === "warn"
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {badge.label}
          </span>
        )}
      </button>
      {open && children}
    </section>
  );
}

/**
 * "O que aconteceu no período selecionado?" — separado da "Situação atual" (funil acima) de
 * propósito: contam coisas diferentes. O funil é status ATUAL (agora); aqui é MOVIMENTO dentro do
 * período (RPC dashboard_movimentacao_periodo, corrigida em 20260819010000 pra fechar um bug de
 * duplicidade). Cada venda é contada em EXATAMENTE UM dos 4 cards, pelo grupo de negócio do seu
 * status MAIS RECENTE dentro da janela do período — se ela entrou em futura e depois avançou pra
 * confirmada no mesmo período, conta só em confirmada; se foi encerrada, conta só em encerrada. Por
 * isso os 4 cards são mutuamente exclusivos (nenhuma venda em 2 ao mesmo tempo), mas ainda assim não
 * é o mesmo número da "Situação atual" — aqui é "onde cada venda movimentada terminou dentro do
 * período", lá é "onde cada venda está agora", e os dois podem divergir (ex.: uma venda pode ter
 * avançado pra confirmada em julho e continuar confirmada hoje — ela não teve nenhuma transição em
 * agosto, então não aparece na Movimentação de agosto, mas continua contando na Situação atual).
 *
 * "Confirmada" se divide em 2 cards desde 20260819020000: auditoria pedida pelo usuário achou que o
 * card único misturava contrato assinado de verdade (venda padrão) com venda de Lançamento, que por
 * desenho pula direto de rascunho pra ocorrencia_analise_financeiro e NUNCA passa por contrato
 * assinado (parceria com construtora, sem documento/jurídico/contrato). Ver classificarGrupoVenda /
 * chegouAoJuridico em status.ts pro mesmo conceito aplicado noutros lugares do dashboard.
 */
const ERRO_MOVIMENTACAO_PERIODO = "Não foi possível carregar a movimentação do período.";

function MovimentacaoPeriodoSection() {
  const searchBruto = Route.useSearch();
  const navigate = Route.useNavigate();
  // DashboardSearch tem tudo opcional (pra não travar navigate({to:"/dashboard"}) de outras
  // páginas) — aqui, dentro do componente, sempre trabalhamos com o formato resolvido/estrito.
  const search: PeriodoSearch = {
    periodo: searchBruto.periodo ?? "mes_atual",
    de: searchBruto.de ?? null,
    ate: searchBruto.ate ?? null,
  };
  const periodoResolvido = resolverPeriodo(search, new Date());

  const [dado, setDado] = useState<MovimentacaoPeriodo | null>(null);
  // PR4a: distratos dentro das encerradas. Falha de leitura = 0 (o cartão mostra o total, como antes).
  const [distratos, setDistratos] = useState(0);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (periodoResolvido.incompleto) {
      setDado(null);
      setErro(null);
      setCarregando(false);
      return;
    }
    let cancelado = false;
    setCarregando(true);
    setErro(null);
    setDistratos(0);
    fetchMovimentacaoPeriodo(periodoResolvido.inicioUtc, periodoResolvido.fimExclusivoUtc)
      .then((r) => {
        if (!cancelado) setDado(r);
        if (r.encerradasQuantidade > 0) {
          contarDistratosPeriodo(
            async () => {
              const { data, error } = await supabase
                .from("sale_status_history")
                .select("sale_id")
                .eq("para", "cancelada")
                .gte("created_at", periodoResolvido.inicioUtc)
                .lt("created_at", periodoResolvido.fimExclusivoUtc);
              if (error) throw error;
              return (data ?? []).map((h) => h.sale_id);
            },
            (fn, args) => supabase.rpc(fn, args),
          )
            .then((n) => {
              if (!cancelado) setDistratos(n);
            })
            .catch((e: unknown) => console.error("venda_tipo_encerramento:", e));
        }
      })
      .catch((e: unknown) => {
        // A mensagem técnica (erro do Postgres/Supabase) só vai pro console — o usuário só vê a
        // mensagem fixa abaixo, nunca o texto bruto do banco.
        console.error("dashboard_movimentacao_periodo:", e);
        if (!cancelado) setErro(ERRO_MOVIMENTACAO_PERIODO);
      })
      .finally(() => {
        if (!cancelado) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
    // periodoResolvido é recalculado a cada render a partir de `search` — dependendo só dos campos
    // primitivos que realmente mudam o intervalo (em vez do objeto inteiro) evita refetch em
    // renders que não alteraram nada, sem precisar suprimir exhaustive-deps.
  }, [
    periodoResolvido.incompleto,
    periodoResolvido.inicioUtc,
    periodoResolvido.fimExclusivoUtc,
    tentativa,
  ]);

  const mudarPeriodo = (valor: string) => {
    const periodo = valor as PeriodoTipo;
    navigate({
      search: (prev) =>
        periodo === "personalizado"
          ? { periodo, de: prev.de ?? undefined, ate: prev.ate ?? undefined }
          : { periodo },
    });
  };
  const mudarData = (campo: "de" | "ate", valor: string) => {
    navigate({
      search: (prev) => ({ ...prev, periodo: "personalizado", [campo]: valor || undefined }),
    });
  };

  const semDataTotal =
    (dado?.semDataFutura ?? 0) + (dado?.semDataConfirmada ?? 0) + (dado?.semDataEncerrada ?? 0);

  return (
    <Card className="relative">
      <InfoDot label="O que é este quadro" text={EXPLICA_QUADRO.movimentacaoPeriodo} />
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Movimentação do período</CardTitle>
          <p className="text-xs text-muted-foreground">{periodoResolvido.label}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={search.periodo} onValueChange={mudarPeriodo}>
            <SelectTrigger aria-label="Período" className="w-40 shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(PERIODO_LABEL) as PeriodoTipo[]).map((k) => (
                <SelectItem key={k} value={k}>
                  {PERIODO_LABEL[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {search.periodo === "personalizado" && (
            <>
              <label className="space-y-1 text-xs text-muted-foreground">
                <span className="block">De</span>
                <Input
                  type="date"
                  value={search.de ?? ""}
                  onChange={(e) => mudarData("de", e.target.value)}
                  className="w-[9.5rem] text-foreground"
                  aria-label="Data inicial"
                />
              </label>
              <label className="space-y-1 text-xs text-muted-foreground">
                <span className="block">Até</span>
                <Input
                  type="date"
                  value={search.ate ?? ""}
                  onChange={(e) => mudarData("ate", e.target.value)}
                  className="w-[9.5rem] text-foreground"
                  aria-label="Data final"
                />
              </label>
            </>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {periodoResolvido.incompleto ? (
          <p className="text-sm text-muted-foreground">{periodoResolvido.label}</p>
        ) : carregando ? (
          <ListSkeleton rows={3} />
        ) : erro ? (
          <ErrorState onRetry={() => setTentativa((t) => t + 1)}>{erro}</ErrorState>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MovimentacaoCard
                icon={Send}
                label="Terminaram o período em futura"
                quantidade={dado?.futurasQuantidade ?? 0}
                info='Vendas cujo status mais avançado dentro do período foi "venda futura". Cada
                  venda conta uma única vez, pelo status mais recente atingido na janela — não é o
                  total atual da carteira.'
              />
              <MovimentacaoCard
                icon={FileSignature}
                label="Confirmadas por contrato assinado"
                quantidade={dado?.confirmadasContratoQuantidade ?? 0}
                info="Vendas que chegaram a contrato assinado dentro do período — modalidade
                  padrão, com jurídico e contrato. Não inclui vendas de Lançamento, que pulam essa
                  etapa."
              />
              <MovimentacaoCard
                icon={Landmark}
                label="Lançamento enviado ao financeiro"
                quantidade={dado?.confirmadasLancamentoQuantidade ?? 0}
                info="Vendas de Lançamento (parceria com construtora) que avançaram direto pro
                  financeiro no período — por desenho, pulam contrato assinado, então contam à
                  parte das confirmadas por contrato."
              />
              <MovimentacaoCard
                icon={Archive}
                label="Foram encerradas no período"
                quantidade={dado?.encerradasQuantidade ?? 0}
                detalhe={detalheEncerradas(
                  separarEncerradas(dado?.encerradasQuantidade ?? 0, distratos),
                )}
                info="Vendas canceladas ou arquivadas dentro do período. Distrato = venda cancelada
                  depois de assinada; conta dentro das encerradas, sem mudar o total. Não entram no
                  VGV ativo nem no percentual de vendas em andamento — não viraram negócio."
              />
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Cada venda conta uma única vez, pelo status mais recente atingido dentro do período
              selecionado — não é o saldo atual da carteira. Venda de Lançamento nunca passa por
              contrato assinado (vai direto pro financeiro em parceria com a construtora) — por isso
              conta separado das confirmadas por contrato.
            </p>
            {semDataTotal > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {semDataTotal} vendas não possuem marco histórico e não podem ser atribuídas a um
                período.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
