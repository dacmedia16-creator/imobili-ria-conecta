import { createFileRoute, Link } from "@tanstack/react-router";
import { anyOf, requireRoles } from "@/lib/route-access";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { InfoDot, KpiCard, comissaoChartConfig } from "@/components/dashboard/shared";
import {
  EmptyState,
  ErrorState,
  KpiGridSkeleton,
  ListSkeleton,
  PageHeader,
} from "@/components/visual/base";
import {
  Banknote,
  Percent,
  Building2,
  PiggyBank,
  CheckCircle2,
  ClipboardList,
  ArrowLeft,
  ArrowUpRight,
  TrendingUp,
  Landmark,
  Info,
  type LucideIcon,
} from "lucide-react";
import { mesAnteriorRange, mesAtualRange, mesRange } from "@/lib/producao-por-pessoa-filters";
import {
  intervaloInicialDesempenho,
  intervaloValido,
  periodoDesempenhoLabel,
  type IntervaloDesempenho,
} from "@/lib/desempenho-periodo";
import {
  podeAlternarVisaoDesempenho,
  visaoInicialDesempenho,
  type VisaoDesempenho,
} from "@/lib/desempenho-visao";
import { formatBRL } from "@/lib/formato-moeda";
import { RankingClubesPainel } from "@/components/ranking/RankingClubes";
import { BlocoVisitas } from "@/components/desempenho/BlocoVisitas";
import {
  ID_SEM_EQUIPE,
  INFO_PREMIO_LANCAMENTO,
  linhaRankingEquipe,
  type RankingEquipeRpc,
} from "@/lib/desempenho-ranking-equipes";
import {
  comissaoComoCorretorPorPessoa,
  NOTA_MINHA_PRODUCAO,
  ROTULO_COMISSAO_MINHA_PRODUCAO,
  type LinhaRankingProprio,
} from "@/lib/desempenho-minha-producao";

export const Route = createFileRoute("/_authenticated/visao-executiva")({
  head: () => ({ meta: [{ title: "Desempenho" }] }),
  beforeLoad: ({ context }) =>
    requireRoles(
      context.auth,
      anyOf("admin", "super_admin", "financeiro", "gestor", "team_leader"),
    ),
  component: VisaoExecutiva,
});

type Alerta = { n: number; max_dias?: number };
type VisaoExecutivaStats = {
  tempo_por_etapa: Record<string, number>;
  alertas: {
    assinatura_pendente: Alerta;
    financeiro_parado: Alerta;
    contrato_parado: Alerta;
    retrabalho: Alerta;
  };
  ranking_corretor: {
    corretor_id: string;
    vendas_fechadas: number;
    tempo_medio_dias: number | null;
    taxa_devolucao: number;
    comissao: number;
    gestao_lancamento?: boolean;
    corretora_lancamento?: boolean;
  }[];
  ranking_equipe: RankingEquipeRpc[];
  /** Indicadores da operação (não por pessoa) — mesmo mês selecionado no ranking. */
  resumo_operacional: {
    vgv: number;
    comissao_bruta_operacao: number;
    parceria_externa: number;
    parte_unidade: number;
    receita_liquida_imobiliaria: number;
    quantidade_vendas: number;
    quantidade_captacoes: number;
  };
  evolucao_mensal: { mes: string; vendas_fechadas: number; comissao: number }[];
  /** Só vem preenchido pro super-admin da plataforma — a RPC devolve null pra qualquer outro. */
  whatsapp: { eventos: number; enviados: number; falhas: number; eventos_com_falha: number } | null;
};

/** Subconjunto de dashboard_stats() (mesma RPC que o Dashboard usa) com os números consolidados
 * que migraram pra cá — "Comissão em carteira", por status da ocorrência, sem janela de tempo
 * (diferente do "Resumo da operação" acima, que respeita o mês selecionado). */
type ComissaoPorStatusStats = {
  comissao_prevista_total: number;
  comissao_concluida_total: number;
  comissao_parceria_externa_prevista_total: number;
  comissao_parceria_externa_concluida_total: number;
  liquido_imobiliaria_prevista_total: number;
  liquido_imobiliaria_concluida_total: number;
  comissao_por_corretor: Record<string, number>;
};

/** Mesmo agrupamento macro do funil em dashboard.tsx — "encerrada" (cancelada/arquivada) fica
 * de fora aqui porque tempo-até-cancelar não é um gargalo acionável. */
const STAGE_LABELS: Record<string, string> = {
  inicio: "Rascunho / devolvida",
  aprovacao: "Em aprovação",
  juridico: "Jurídico / contrato",
  concluida: "Pós-venda / ocorrência",
};
const STAGE_ORDER = ["inicio", "aprovacao", "juridico", "concluida"];

const money = (v: number) => formatBRL(v);
const mesAtualISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

const mesInicial = () => mesAtualISO().slice(0, 7);

type MetaProgressoRow = {
  corretor_id?: string;
  team_id?: string;
  meta_comissao: number;
  comissao_realizada: number;
};
type MetaProgresso = { corretor: MetaProgressoRow[]; equipe: MetaProgressoRow[] };
type ResumoDesempenho = {
  vgv_proprio: number;
  comissao_propria: number;
  parte_unidade: number;
  receita_liquida_imobiliaria: number;
  quantidade_vendas: number;
};
type RankingPeriodo = {
  ranking_corretor: VisaoExecutivaStats["ranking_corretor"];
  ranking_equipe: VisaoExecutivaStats["ranking_equipe"];
  quantidade_captacoes: number;
};
type ContextoPeriodo = Pick<
  VisaoExecutivaStats,
  "tempo_por_etapa" | "evolucao_mensal" | "whatsapp"
>;
const mesLabel = (m: string) => {
  const [ano, mes] = m.split("-");
  return new Date(Number(ano), Number(mes) - 1, 1)
    .toLocaleDateString("pt-BR", { month: "short", year: "2-digit" })
    .replace(".", "");
};

const evoChartConfig = {
  vendas_fechadas: { label: "Vendas fechadas", color: "var(--color-chart-1)" },
  comissao: { label: "Comissão", color: "var(--color-chart-4)" },
} satisfies ChartConfig;

/** Uma venda que compõe a comissão de uma pessoa (ou equipe) no período, usando a mesma fonte
 * canônica do ranking para manter detalhe e total consistentes. */
type DetalheLinha = {
  sale_id: string;
  codigo_interno: string | null;
  imovel_id: string | null;
  modalidade: string;
  valor_negociado: number;
  valor_comissao: number;
  fechado_em: string;
  corretor_id: string;
};
/** O que foi clicado no ranking — decide qual filtro passar pra RPC de detalhe. */
type DetalheSelecao =
  | { tipo: "corretor"; id: string; nome: string }
  | { tipo: "equipe"; teamId: string | null; nome: string };

function VisaoExecutiva() {
  const { user, hasAny, roles, loading: authLoading, platformAdmin } = useAuth();
  // `financeiro` foi adicionado aqui junto com a migração dos cards de comissão/VGV consolidados
  // do Dashboard pra esta página — sem isso, esse papel perderia acesso aos próprios números.
  const allowed = hasAny(["admin", "super_admin", "financeiro", "gestor", "team_leader"]);
  const ehLider = hasAny(["gestor", "team_leader"]);
  const [temEquipe, setTemEquipe] = useState<boolean | null>(null);
  const podeAlternarVisao = podeAlternarVisaoDesempenho(roles, temEquipe);
  const [visaoEscolhida, setVisaoEscolhida] = useState<VisaoDesempenho | null>(null);
  const visao = visaoEscolhida ?? visaoInicialDesempenho(roles, temEquipe);
  const usaConsolidadoEmpresa = podeAlternarVisao && visao === "empresa";
  // Bloco "Saúde do WhatsApp": só o super-admin da PLATAFORMA (t_44d957b1); a RPC repete a regra.
  const isSuperAdmin = platformAdmin;
  const [stats, setStats] = useState<VisaoExecutivaStats | null>(null);
  const [operacaoRemax, setOperacaoRemax] = useState<ResumoDesempenho>({
    vgv_proprio: 0,
    comissao_propria: 0,
    parte_unidade: 0,
    receita_liquida_imobiliaria: 0,
    quantidade_vendas: 0,
  });
  const [comissaoStats, setComissaoStats] = useState<ComissaoPorStatusStats | null>(null);
  const [profileName, setProfileName] = useState<Record<string, string>>({});
  const [metas, setMetas] = useState<MetaProgresso>({ corretor: [], equipe: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [carregouUmaVez, setCarregouUmaVez] = useState(false);
  const [detalheSel, setDetalheSel] = useState<DetalheSelecao | null>(null);
  const [periodo, setPeriodo] = useState<IntervaloDesempenho>(intervaloInicialDesempenho);
  const mes = periodo.de.slice(0, 7) || mesInicial();
  const [buscaComissao, setBuscaComissao] = useState("");
  const [comissaoComoCorretor, setComissaoComoCorretor] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!ehLider || !user?.id) {
      setTemEquipe(false);
      return;
    }

    let ativo = true;
    (async () => {
      setTemEquipe(null);
      const [liderRes, coLiderRes] = await Promise.all([
        supabase.from("teams").select("id").eq("lider_id", user.id).limit(1),
        supabase.from("team_co_leaders").select("team_id").eq("user_id", user.id).limit(1),
      ]);
      if (!ativo) return;
      if (liderRes.error || coLiderRes.error) {
        console.error(
          "Não foi possível verificar a equipe do usuário",
          liderRes.error ?? coLiderRes.error,
        );
        // Em falha de leitura, preserva o comportamento anterior em vez de retirar acesso válido.
        setTemEquipe(true);
        return;
      }
      setTemEquipe((liderRes.data?.length ?? 0) > 0 || (coLiderRes.data?.length ?? 0) > 0);
    })();

    return () => {
      ativo = false;
    };
  }, [ehLider, user?.id]);

  useEffect(() => {
    if (!podeAlternarVisao) setVisaoEscolhida(null);
  }, [podeAlternarVisao]);

  useEffect(() => setDetalheSel(null), [visao]);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    (async () => {
      setLoading(true);
      if (!intervaloValido(periodo)) {
        setLoading(false);
        return;
      }
      const [
        contextoRes,
        profRes,
        metasRes,
        carteiraRes,
        operacaoRes,
        rankingRes,
        rankingPessoalRes,
      ] = await Promise.all([
        supabase.rpc(
          (podeAlternarVisao
            ? usaConsolidadoEmpresa
              ? "desempenho_empresa_contexto_periodo"
              : "desempenho_equipe_contexto_periodo"
            : "desempenho_contexto_periodo") as never,
          { _de: periodo.de, _ate: periodo.ate } as never,
        ),
        supabase.from("profiles").select("id, nome"),
        supabase.rpc(
          (podeAlternarVisao
            ? usaConsolidadoEmpresa
              ? "desempenho_empresa_metas_periodo"
              : "desempenho_equipe_metas_periodo"
            : "metas_progresso_periodo") as never,
          { _de: periodo.de, _ate: periodo.ate } as never,
        ),
        supabase.rpc(
          (podeAlternarVisao
            ? usaConsolidadoEmpresa
              ? "desempenho_empresa_carteira_periodo"
              : "desempenho_equipe_carteira_periodo"
            : "comissoes_carteira_periodo") as never,
          { _de: periodo.de, _ate: periodo.ate } as never,
        ),
        supabase.rpc(
          (podeAlternarVisao
            ? usaConsolidadoEmpresa
              ? "desempenho_empresa_resumo_periodo"
              : "desempenho_equipe_resumo_periodo"
            : "resumo_desempenho_periodo") as never,
          {
            _de: periodo.de,
            _ate: periodo.ate,
          } as never,
        ),
        supabase.rpc(
          (podeAlternarVisao
            ? usaConsolidadoEmpresa
              ? "desempenho_empresa_ranking_periodo"
              : "desempenho_equipe_ranking_periodo"
            : "desempenho_ranking_periodo") as never,
          {
            _de: periodo.de,
            _ate: periodo.ate,
          } as never,
        ),
        supabase.rpc(
          "desempenho_ranking_corretor_proprio_periodo" as never,
          {
            _de: periodo.de,
            _ate: periodo.ate,
          } as never,
        ),
      ]);
      // Erro de carga NUNCA vira zero (item 1 t_8730be75): mostra o erro e "Tentar de novo".
      const falha = [
        contextoRes,
        profRes,
        metasRes,
        carteiraRes,
        operacaoRes,
        rankingRes,
        rankingPessoalRes,
      ].find((r) => r.error);
      if (falha) {
        console.error("visao-executiva:", falha.error);
        setLoadError(true);
        setLoading(false);
        return;
      }
      setLoadError(false);
      const resumoCorreto = operacaoRes.data as unknown as ResumoDesempenho | null;
      const rankingPeriodo = rankingRes.data as unknown as RankingPeriodo | null;
      const contexto = contextoRes.data as unknown as ContextoPeriodo | null;
      setStats(
        contexto && rankingPeriodo
          ? {
              ...contexto,
              alertas: {
                assinatura_pendente: { n: 0 },
                financeiro_parado: { n: 0 },
                contrato_parado: { n: 0 },
                retrabalho: { n: 0 },
              },
              ranking_corretor: usaConsolidadoEmpresa
                ? rankingPeriodo.ranking_corretor
                : ((rankingPessoalRes.data ??
                    []) as unknown as VisaoExecutivaStats["ranking_corretor"]),
              ranking_equipe: rankingPeriodo.ranking_equipe,
              resumo_operacional: {
                vgv: 0,
                comissao_bruta_operacao: 0,
                parceria_externa: 0,
                parte_unidade: 0,
                receita_liquida_imobiliaria: 0,
                quantidade_vendas: 0,
                quantidade_captacoes: rankingPeriodo.quantidade_captacoes,
              },
            }
          : null,
      );
      const names: Record<string, string> = {};
      for (const p of profRes.data ?? []) names[p.id] = p.nome ?? p.id;
      setProfileName(names);
      setMetas((metasRes.data as unknown as MetaProgresso) ?? { corretor: [], equipe: [] });
      setComissaoStats((carteiraRes.data as unknown as ComissaoPorStatusStats) ?? null);
      // Parte de cada pessoa como corretora (captação/venda própria). Desde o D1 (t_19dc1a2c) o ranking soma
      // todos os papéis em `comissao`; a parte de corretor vem em `comissao_como_corretor`.
      setComissaoComoCorretor(
        comissaoComoCorretorPorPessoa(
          rankingPessoalRes.data as unknown as LinhaRankingProprio[] | null,
        ),
      );
      setOperacaoRemax(
        (operacaoRes.data as unknown as ResumoDesempenho) ?? {
          vgv_proprio: 0,
          comissao_propria: 0,
          parte_unidade: 0,
          receita_liquida_imobiliaria: 0,
          quantidade_vendas: 0,
        },
      );
      setCarregouUmaVez(true);
      setLoading(false);
    })();
  }, [allowed, periodo, podeAlternarVisao, usaConsolidadoEmpresa, reloadKey]);

  // Esqueleto só na PRIMEIRA carga (item 8 t_8730be75): trocar a data não desmonta a tela,
  // o campo mantém o foco e a aba do ranking não volta para a primeira.
  if (authLoading || (loading && !carregouUmaVez) || (ehLider && temEquipe === null)) {
    return (
      <div className="space-y-6">
        <PageHeader icon={TrendingUp} title="Desempenho" />
        <KpiGridSkeleton />
        <ListSkeleton rows={4} />
      </div>
    );
  }

  if (!allowed) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Esta área é restrita a lideranças, administradores e ao financeiro.
        </CardContent>
      </Card>
    );
  }

  if (loadError) {
    return (
      <div className="space-y-6">
        <PageHeader icon={TrendingUp} title="Desempenho" />
        <ErrorState onRetry={() => setReloadKey((k) => k + 1)}>
          Não foi possível carregar o desempenho do período. Os números não foram exibidos para não
          mostrar valores errados.
        </ErrorState>
      </div>
    );
  }

  const etapas = STAGE_ORDER.filter((k) => stats?.tempo_por_etapa?.[k] != null).map((k) => ({
    key: k,
    label: STAGE_LABELS[k],
    dias: stats!.tempo_por_etapa[k],
  }));
  const maxDias = Math.max(1, ...etapas.map((e) => e.dias));
  const gargalo =
    etapas.length > 1 ? etapas.reduce((max, e) => (e.dias > max.dias ? e : max), etapas[0]) : null;

  // Busca ignora maiúsculas e acentos ("virginia" encontra "Virgínia").
  const normalizarBusca = (t: string) =>
    t
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const termoBuscaComissao = normalizarBusca(buscaComissao);
  const comissaoFiltrada = Object.entries(comissaoStats?.comissao_por_corretor ?? {})
    .filter(
      ([cid]) =>
        !termoBuscaComissao || normalizarBusca(profileName[cid] ?? "").includes(termoBuscaComissao),
    )
    .sort(([, a], [, b]) => Number(b) - Number(a));

  return (
    <div className="space-y-6">
      <PageHeader
        icon={TrendingUp}
        title="Desempenho"
        description="Indicadores e rankings por período, usando as regras financeiras oficiais da operação e excluindo parcerias externas dos totais da REMAX."
      />

      {podeAlternarVisao && (
        <Tabs value={visao} onValueChange={(value) => setVisaoEscolhida(value as VisaoDesempenho)}>
          <TabsList aria-label="Visão de desempenho">
            <TabsTrigger value="equipe">Minha equipe</TabsTrigger>
            <TabsTrigger value="empresa">Empresa</TabsTrigger>
          </TabsList>
        </Tabs>
      )}

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setPeriodo(mesAtualRange())}>
              Mês atual
            </Button>
            <Button type="button" variant="outline" onClick={() => setPeriodo(mesAnteriorRange())}>
              Mês anterior
            </Button>
          </div>
          <div>
            <Label className="mb-1 block text-xs text-muted-foreground">Selecionar mês</Label>
            <Input
              aria-label="Selecionar mês"
              type="month"
              value={mes}
              onChange={(e) => e.target.value && setPeriodo(mesRange(e.target.value))}
              className="w-[10.5rem]"
            />
          </div>
          <div>
            <Label className="mb-1 block text-xs text-muted-foreground">Data inicial</Label>
            <Input
              aria-label="Data inicial"
              type="date"
              value={periodo.de}
              max={periodo.ate}
              onChange={(e) => setPeriodo((atual) => ({ ...atual, de: e.target.value }))}
              className="w-[10.5rem]"
            />
          </div>
          <div>
            <Label className="mb-1 block text-xs text-muted-foreground">Data final</Label>
            <Input
              aria-label="Data final"
              type="date"
              value={periodo.ate}
              min={periodo.de}
              onChange={(e) => setPeriodo((atual) => ({ ...atual, ate: e.target.value }))}
              className="w-[10.5rem]"
            />
          </div>
        </CardContent>
      </Card>

      {!intervaloValido(periodo) && (
        <p role="alert" className="text-sm text-destructive">
          A data final deve ser igual ou posterior à data inicial.
        </p>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {visao === "equipe" ? "Resumo da minha equipe" : "Resumo da operação"} —{" "}
          {periodoDesempenhoLabel(periodo)}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <ResumoCard
            icon={Banknote}
            label="VGV atribuído à REMAX"
            valor={money(operacaoRemax.vgv_proprio)}
            info="VGV proporcional à comissão que ficou com a REMAX, já excluindo parceria externa."
          />
          <ResumoCard
            icon={Percent}
            label="Comissão gerada pela REMAX"
            valor={money(operacaoRemax.comissao_propria)}
            info="Comissão da operação depois de excluir a parceria externa."
          />
          {!podeAlternarVisao && (
            <>
              <ResumoCard
                icon={Building2}
                label="Comissão destinada à unidade"
                valor={money(operacaoRemax.parte_unidade)}
                info="O que sobra da comissão bruta pra unidade depois de descontar a parceria externa e a comissão de captador/vendedor — ainda antes de descontar gestores, Team Leaders e extras."
              />
              <ResumoCard
                icon={PiggyBank}
                label="Receita líquida da imobiliária"
                valor={money(operacaoRemax.receita_liquida_imobiliaria)}
                info="Parte da unidade menos o que foi pago a gestores/Team Leaders e extras atribuídos à imobiliária — o que sobra de fato pra casa nas vendas fechadas no período."
              />
            </>
          )}
          <ResumoCard
            icon={CheckCircle2}
            label="Quantidade de vendas"
            valor={String(operacaoRemax.quantidade_vendas)}
            info={`Número de vendas comerciais válidas em ${periodoDesempenhoLabel(periodo)}: contrato assinado na modalidade padrão ou entrada no Financeiro para Lançamento.`}
          />
          <ResumoCard
            icon={ClipboardList}
            label="Quantidade de captações"
            valor={String(stats?.resumo_operacional?.quantidade_captacoes ?? 0)}
            info={`Número de vendas cadastradas (captadas) em ${periodoDesempenhoLabel(periodo)}, entre as ainda ativas — grupo diferente de 'Quantidade de vendas' (que é sobre fechamento, não cadastro).`}
          />
        </div>
      </section>

      {/* PR4b (SPEC t_9394be96 item 6): comprovadas × declaradas, lado a lado e sem soma. O escopo (imobiliária ou
          equipe que lidera) vem da RPC; o corretor não vê o bloco. */}
      <BlocoVisitas
        roles={roles}
        de={periodo.de}
        ate={periodo.ate}
        periodoLabel={periodoDesempenhoLabel(periodo)}
      />

      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Comissões em carteira — {periodoDesempenhoLabel(periodo)}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            icon={TrendingUp}
            label="Comissão de vendas em andamento"
            value={money(comissaoStats?.comissao_prevista_total ?? 0)}
            info="Soma da comissão das ocorrências ainda não concluídas, já descontando a parte de parceiro externo sem cadastro no sistema — essa parte nunca é receita da imobiliária."
          />
          <KpiCard
            icon={TrendingUp}
            label="Comissão de vendas concluídas"
            value={money(comissaoStats?.comissao_concluida_total ?? 0)}
            info="Mesma regra da comissão prevista (desconta parceria externa), mas só das ocorrências já concluídas."
          />
          {!podeAlternarVisao && (
            <>
              <KpiCard
                icon={Landmark}
                label="Líquido da imobiliária em andamento"
                value={money(comissaoStats?.liquido_imobiliaria_prevista_total ?? 0)}
                info="Comissão das ocorrências ainda não concluídas, descontando TUDO que já foi pago: parte de corretores/gestores/team leaders internos (soma de 'Comissão por corretor' abaixo) e parceria externa. Só sobra o que não foi atribuído a ninguém nomeado — o que fica de fato com a casa."
              />
              <KpiCard
                icon={Landmark}
                label="Líquido da imobiliária concluído"
                value={money(comissaoStats?.liquido_imobiliaria_concluida_total ?? 0)}
                info="Mesma regra do líquido previsto (desconta todos os beneficiários internos + parceria externa), mas só das ocorrências já concluídas."
              />
            </>
          )}
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Todos os valores desta tela consideram o período selecionado. Em "Comissões em carteira",
          prevista e concluída representam o status atual das vendas que entraram no Financeiro
          dentro desse intervalo.
        </p>
        {((comissaoStats?.comissao_prevista_total ?? 0) > 0 ||
          (comissaoStats?.comissao_concluida_total ?? 0) > 0) && (
          <Card className="mt-3">
            <CardHeader>
              <CardTitle className="text-base">Comissão: prevista x concluída</CardTitle>
            </CardHeader>
            <CardContent>
              <ChartContainer config={comissaoChartConfig} className="aspect-auto h-[140px] w-full">
                <BarChart
                  data={[
                    {
                      prevista: comissaoStats?.comissao_prevista_total ?? 0,
                      concluida: comissaoStats?.comissao_concluida_total ?? 0,
                    },
                  ]}
                  layout="vertical"
                  margin={{ left: 12 }}
                >
                  <CartesianGrid horizontal={false} strokeDasharray="3 3" />
                  <XAxis
                    type="number"
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `R$ ${Number(v).toLocaleString("pt-BR")}`}
                  />
                  <YAxis type="category" hide />
                  <ChartTooltip
                    content={<ChartTooltipContent formatter={(value) => money(Number(value))} />}
                  />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="prevista" fill="var(--color-prevista)" radius={4} />
                  <Bar dataKey="concluida" fill="var(--color-concluida)" radius={4} />
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>
        )}
        {((comissaoStats?.comissao_parceria_externa_prevista_total ?? 0) > 0 ||
          (comissaoStats?.comissao_parceria_externa_concluida_total ?? 0) > 0) && (
          <Card className="mt-3">
            <CardHeader>
              <CardTitle className="text-base">Parceria externa (controle à parte)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
              <p>
                Prevista: {money(comissaoStats?.comissao_parceria_externa_prevista_total ?? 0)}
                {" · "}Concluída:{" "}
                {money(comissaoStats?.comissao_parceria_externa_concluida_total ?? 0)}
              </p>
              <p>
                Comissão de parceiro(s) externo(s) confirmado(s) (sem cadastro no sistema) — já
                descontada de "Comissão prevista"/"Comissão concluída" acima, nunca é receita da
                imobiliária.
              </p>
            </CardContent>
          </Card>
        )}
        {Object.keys(comissaoStats?.comissao_por_corretor ?? {}).length > 0 && (
          <Card className="mt-3">
            <CardHeader>
              <CardTitle className="text-base">Comissão por corretor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <Input
                aria-label="Pesquisar por nome"
                placeholder="Pesquisar por nome…"
                value={buscaComissao}
                onChange={(e) => setBuscaComissao(e.target.value)}
                className="mb-2 sm:max-w-xs"
              />
              {comissaoFiltrada.length === 0 && (
                <p className="py-2 text-muted-foreground">Nenhum nome encontrado.</p>
              )}
              {comissaoFiltrada.length > 0 && (
                <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(5.5rem,auto))] gap-x-3 px-2 pb-1 text-xs text-muted-foreground">
                  <span>Nome</span>
                  <span className="text-right">Como corretor</span>
                  <span className="text-right">Como equipe</span>
                  <span className="text-right">Total</span>
                </div>
              )}
              {comissaoFiltrada.map(([cid, valor]) => {
                const total = Number(valor);
                const comoCorretor = comissaoComoCorretor[cid] ?? 0;
                const comoEquipe = Math.max(total - comoCorretor, 0);
                return (
                  <div
                    key={cid}
                    className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(5.5rem,auto))] items-center gap-x-3 rounded-md border p-2"
                  >
                    <span className="truncate">{profileName[cid] ?? `${cid.slice(0, 8)}…`}</span>
                    <span className="text-right">{money(comoCorretor)}</span>
                    <span className="text-right">{money(comoEquipe)}</span>
                    <span className="text-right font-medium">{money(total)}</span>
                  </div>
                );
              })}
              <p className="pt-1 text-xs text-muted-foreground">
                Como corretor: captação e venda próprias. Como equipe: líder, gestor e coordenação
                de lançamento. Total: soma das duas.
              </p>
            </CardContent>
          </Card>
        )}
        {(!podeAlternarVisao || visao === "empresa") && (
          <Card className="mt-3" data-testid="secao-ranking-clubes">
            <CardHeader>
              <CardTitle className="text-base">Ranking e Clubes</CardTitle>
              <p className="text-xs text-muted-foreground">
                Empresa toda, corretores e times. Período próprio (não segue o filtro do topo).
              </p>
            </CardHeader>
            <CardContent>
              <RankingClubesPainel modo="gestor" userId={user?.id} />
            </CardContent>
          </Card>
        )}
      </section>

      {isSuperAdmin && stats?.whatsapp && stats.whatsapp.eventos > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Saúde do WhatsApp — {periodoDesempenhoLabel(periodo)}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-4 sm:grid-cols-4">
            <div>
              <div className="text-2xl font-bold">
                {Math.round(
                  (100 * stats.whatsapp.enviados) /
                    Math.max(1, stats.whatsapp.enviados + stats.whatsapp.falhas),
                )}
                %
              </div>
              <p className="text-xs text-muted-foreground">Taxa de entrega</p>
            </div>
            <div>
              <div className="text-2xl font-bold">{stats.whatsapp.enviados}</div>
              <p className="text-xs text-muted-foreground">Mensagens entregues</p>
            </div>
            <div>
              <div
                className={`text-2xl font-bold ${stats.whatsapp.falhas > 0 ? "text-destructive" : ""}`}
              >
                {stats.whatsapp.falhas}
              </div>
              <p className="text-xs text-muted-foreground">Falharam</p>
            </div>
            <div>
              <div
                className={`text-2xl font-bold ${stats.whatsapp.eventos_com_falha > 0 ? "text-destructive" : ""}`}
              >
                {stats.whatsapp.eventos_com_falha}
              </div>
              <p className="text-xs text-muted-foreground">Mudanças de status com falha</p>
            </div>
          </CardContent>
        </Card>
      )}

      {etapas.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Tempo médio por etapa — {periodoDesempenhoLabel(periodo)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {etapas.map((e) => (
              <div
                key={e.key}
                className="grid grid-cols-[150px_1fr_70px] items-center gap-3 sm:grid-cols-[190px_1fr_80px]"
              >
                <span className="text-sm font-medium">
                  {e.label}
                  {gargalo?.key === e.key && (
                    <span className="ml-2 text-[10px] font-bold uppercase tracking-wide text-amber-700">
                      Gargalo
                    </span>
                  )}
                </span>
                <div className="h-5 overflow-hidden rounded-md bg-muted">
                  <div
                    className="h-full rounded-md"
                    style={{
                      width: `${Math.max(6, (e.dias / maxDias) * 100)}%`,
                      background: gargalo?.key === e.key ? "#d97706" : "var(--color-chart-1)",
                    }}
                  />
                </div>
                <span className="text-right text-sm font-semibold">
                  {e.dias.toFixed(1)}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">dias</span>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <Card>
          {detalheSel ? (
            <DetalheComissao
              selecao={detalheSel}
              onVoltar={() => setDetalheSel(null)}
              profileName={profileName}
              periodo={periodo}
            />
          ) : (
            <>
              <CardHeader>
                <CardTitle className="text-base">
                  Ranking — {periodoDesempenhoLabel(periodo)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs
                  defaultValue={podeAlternarVisao && visao === "empresa" ? "equipe" : "corretor"}
                >
                  <TabsList className="mb-3">
                    {(!podeAlternarVisao || visao === "equipe") && (
                      <TabsTrigger value="corretor">Por corretor</TabsTrigger>
                    )}
                    {(!podeAlternarVisao || visao === "empresa") && (
                      <TabsTrigger value="equipe">Por equipe</TabsTrigger>
                    )}
                    <TabsTrigger value="total">Total geral</TabsTrigger>
                  </TabsList>
                  <TabsContent value="total">
                    <RankingTotalGeral
                      totais={comissaoStats?.comissao_por_corretor ?? {}}
                      comoCorretor={comissaoComoCorretor}
                      profileName={profileName}
                    />
                  </TabsContent>
                  {(!podeAlternarVisao || visao === "equipe") && (
                    <TabsContent value="corretor">
                      <RankingTable
                        rows={(stats?.ranking_corretor ?? []).map((r) => {
                          const meta =
                            metas.corretor.find((m) => m.corretor_id === r.corretor_id) ?? null;
                          return {
                            id: r.corretor_id,
                            nome: `${profileName[r.corretor_id] ?? `${r.corretor_id.slice(0, 8)}…`}${r.gestao_lancamento ? ` — ${r.corretora_lancamento ? "Corretora / " : ""}Gestão de lançamentos` : ""}`,
                            vendas: r.vendas_fechadas,
                            comissao: r.comissao,
                            meta: meta?.meta_comissao ?? null,
                            metaRealizado: meta?.comissao_realizada ?? 0,
                          };
                        })}
                        rotuloComissao={ROTULO_COMISSAO_MINHA_PRODUCAO}
                        nota={NOTA_MINHA_PRODUCAO}
                        onSelect={(row) =>
                          setDetalheSel({ tipo: "corretor", id: row.id, nome: row.nome })
                        }
                      />
                    </TabsContent>
                  )}
                  {(!podeAlternarVisao || visao === "empresa") && (
                    <TabsContent value="equipe">
                      <RankingTable
                        rows={(stats?.ranking_equipe ?? []).map((r) => {
                          const linha = linhaRankingEquipe(r);
                          const meta =
                            linha.tipo === "equipe"
                              ? (metas.equipe.find((m) => m.team_id === r.team_id) ?? null)
                              : null;
                          return {
                            id: linha.id,
                            nome: linha.nome,
                            vendas: r.vendas_fechadas,
                            comissao: r.comissao,
                            meta: meta?.meta_comissao ?? null,
                            metaRealizado: meta?.comissao_realizada ?? 0,
                            info: linha.info,
                            fixoNoFim: linha.tipo !== "equipe",
                            selecionavel: linha.tipo !== "coordenacao_lancamento",
                          };
                        })}
                        rotuloComissao="Comissão da equipe (soma dos membros)"
                        infoComissao={INFO_PREMIO_LANCAMENTO}
                        nota="Soma do que cada membro ganhou nas vendas da equipe: corretores, líder e gestor. Não é o ganho individual do líder. As linhas Sem equipe e Coordenação de lançamento completam a conta: a soma de todas as linhas é igual à soma das pessoas."
                        onSelect={(row) => {
                          if (!podeAlternarVisao) {
                            setDetalheSel({
                              tipo: "equipe",
                              teamId: row.id === ID_SEM_EQUIPE ? null : row.id,
                              nome: row.nome,
                            });
                          }
                        }}
                      />
                    </TabsContent>
                  )}
                </Tabs>
              </CardContent>
            </>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Evolução mensal — {periodoDesempenhoLabel(periodo)}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Vendas fechadas</p>
              <ChartContainer config={evoChartConfig} className="aspect-auto h-[110px] w-full">
                <BarChart data={stats?.evolucao_mensal ?? []} margin={{ left: -20 }}>
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis
                    dataKey="mes"
                    tickFormatter={mesLabel}
                    tickLine={false}
                    axisLine={false}
                    fontSize={10}
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    fontSize={10}
                    width={24}
                  />
                  <ChartTooltip
                    content={<ChartTooltipContent labelFormatter={(l) => mesLabel(String(l))} />}
                  />
                  <Bar dataKey="vendas_fechadas" fill="var(--color-vendas_fechadas)" radius={3} />
                </BarChart>
              </ChartContainer>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ResumoCard({
  icon: Icon,
  label,
  valor,
  info,
}: {
  icon: LucideIcon;
  label: string;
  valor: string;
  info?: string;
}) {
  return (
    <Card className="relative">
      {info && <InfoDot text={info} />}
      <CardContent className="space-y-2 p-4">
        <div className="rounded-md bg-primary/10 p-2 text-primary w-fit">
          <Icon className="h-5 w-5" />
        </div>
        <p className="text-xl font-bold leading-none">{valor}</p>
        <p className="text-xs text-muted-foreground pr-4">{label}</p>
      </CardContent>
    </Card>
  );
}

/** Ranking pelo ganho total de cada pessoa: como corretor + como gestor/Team Leader/coordenação.
 * Usa os mesmos valores do quadro "Comissão por corretor" (Total = soma das duas partes). */
function RankingTotalGeral({
  totais,
  comoCorretor,
  profileName,
}: {
  totais: Record<string, number | string>;
  comoCorretor: Record<string, number>;
  profileName: Record<string, string>;
}) {
  const linhas = Object.entries(totais)
    .map(([id, v]) => {
      const total = Number(v ?? 0);
      const corretor = comoCorretor[id] ?? 0;
      return { id, total, corretor, equipe: Math.max(total - corretor, 0) };
    })
    .filter((l) => l.total > 0)
    .sort((a, b) => b.total - a.total);
  if (linhas.length === 0)
    return <p className="py-8 text-center text-sm text-muted-foreground">Sem dados no período.</p>;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nome</TableHead>
            <TableHead className="text-right">Como corretor</TableHead>
            <TableHead className="text-right">Como gestor / Team Leader</TableHead>
            <TableHead className="text-right">Total geral</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {linhas.map((l, i) => (
            <TableRow key={l.id}>
              <TableCell className="font-medium">
                <span className="inline-flex items-center gap-2">
                  {i < 3 && (
                    <span
                      className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                      style={{ background: i === 0 ? "#c9971f" : i === 1 ? "#9aa0a6" : "#b0703a" }}
                    >
                      {i + 1}
                    </span>
                  )}
                  {profileName[l.id] ?? `${l.id.slice(0, 8)}…`}
                </span>
              </TableCell>
              <TableCell className="text-right">{money(l.corretor)}</TableCell>
              <TableCell className="text-right">{money(l.equipe)}</TableCell>
              <TableCell className="text-right font-semibold">{money(l.total)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="pt-2 text-xs text-muted-foreground">
        Total geral = o que a pessoa ganhou como corretor (captação e venda próprias) + como gestor,
        Team Leader ou coordenação de lançamento.
      </p>
    </>
  );
}

function RankingTable({
  rows,
  onSelect,
  rotuloComissao = "Comissão",
  infoComissao,
  nota,
}: {
  /** Título da coluna de comissão (deixa claro o que o valor soma). */
  rotuloComissao?: string;
  /** Explicação curta no "i" ao lado do título da coluna de comissão. */
  infoComissao?: string;
  /** Explicação curta exibida abaixo da tabela. */
  nota?: string;
  rows: {
    id: string;
    nome: string;
    vendas: number;
    comissao: number;
    meta: number | null;
    metaRealizado: number;
    /** Explicação curta no "i" ao lado do nome (ex.: linha Sem equipe). */
    info?: string;
    /** Linha de fechamento da conta (Sem equipe / Coordenação): fica no fim, sem medalha. */
    fixoNoFim?: boolean;
    /** false = nome sem clique (não há detalhe para essa linha). */
    selecionavel?: boolean;
  }[];
  /** Clique no nome — abre o detalhe das vendas que compõem a comissão dessa linha. */
  onSelect: (row: { id: string; nome: string }) => void;
}) {
  // Ranking por valor de comissão (pedido do usuário) — antes era por vendas fechadas, com
  // comissão só como desempate. `vendas` agora só desempata comissões iguais. Linhas de
  // fechamento da conta (Sem equipe / Coordenação de lançamento) ficam no fim, fora do pódio.
  const sorted = [...rows].sort(
    (a, b) =>
      Number(a.fixoNoFim ?? false) - Number(b.fixoNoFim ?? false) ||
      b.comissao - a.comissao ||
      b.vendas - a.vendas,
  );
  if (sorted.length === 0)
    return <p className="py-8 text-center text-sm text-muted-foreground">Sem dados no período.</p>;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nome</TableHead>
            <TableHead className="text-right">Fechadas</TableHead>
            <TableHead className="text-right">
              <span className="relative inline-flex items-center justify-end gap-1">
                {rotuloComissao}
                {infoComissao && (
                  <InfoDot text={infoComissao} label="Sobre o prêmio de Lançamento" inline />
                )}
              </span>
            </TableHead>
            <TableHead>Meta do período</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((r, i) => {
            const medalha = i < 3 && !r.fixoNoFim;
            const conteudo = (
              <>
                {medalha && (
                  <span
                    className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                    style={{ background: i === 0 ? "#c9971f" : i === 1 ? "#9aa0a6" : "#b0703a" }}
                  >
                    {i + 1}
                  </span>
                )}
                {r.nome}
              </>
            );
            return (
              <TableRow key={r.id} data-linha={r.fixoNoFim ? r.id : undefined}>
                <TableCell className="font-medium">
                  <span className="relative inline-flex items-center gap-1.5">
                    {r.selecionavel === false ? (
                      <span className="inline-flex items-center gap-2">{conteudo}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelect({ id: r.id, nome: r.nome })}
                        className="inline-flex items-center gap-2 text-primary hover:underline"
                      >
                        {conteudo}
                      </button>
                    )}
                    {r.info && <InfoDot text={r.info} label={`Sobre a linha ${r.nome}`} inline />}
                  </span>
                </TableCell>
                <TableCell className="text-right">{r.vendas}</TableCell>
                <TableCell className="text-right">{money(r.comissao)}</TableCell>
                <TableCell>
                  {r.meta != null ? (
                    <MetaCell realizado={r.metaRealizado} meta={r.meta} />
                  ) : (
                    <span className="text-xs text-muted-foreground">Sem meta</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {nota && <p className="pt-2 text-xs text-muted-foreground">{nota}</p>}
    </>
  );
}

/** Painel de detalhe — substitui o card do ranking quando um nome é clicado e usa a mesma
 * atribuição comercial do ranking para o total sempre conferir. */
function DetalheComissao({
  selecao,
  onVoltar,
  profileName,
  periodo,
}: {
  selecao: DetalheSelecao;
  onVoltar: () => void;
  profileName: Record<string, string>;
  periodo: IntervaloDesempenho;
}) {
  const [linhas, setLinhas] = useState<DetalheLinha[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const selecaoId = selecao.tipo === "corretor" ? selecao.id : selecao.teamId;

  useEffect(() => {
    let cancelado = false;
    setLinhas(null);
    setErro(null);
    const paramsBase = { _de: periodo.de, _ate: periodo.ate };
    const params =
      selecao.tipo === "corretor"
        ? { ...paramsBase, _corretor_id: selecao.id, _team_id: undefined, _sem_equipe: false }
        : {
            ...paramsBase,
            _corretor_id: undefined,
            _team_id: selecao.teamId ?? undefined,
            _sem_equipe: selecao.teamId === null,
          };
    const detalheRequest =
      selecao.tipo === "corretor"
        ? supabase.rpc(
            "desempenho_detalhe_corretor_proprio_periodo" as never,
            {
              _de: periodo.de,
              _ate: periodo.ate,
              _corretor_id: selecao.id,
            } as never,
          )
        : supabase.rpc("desempenho_detalhe_periodo" as never, params as never);
    detalheRequest.then(({ data, error }) => {
      if (cancelado) return;
      if (error) {
        console.error("desempenho_detalhe_periodo:", error);
        setErro("Não foi possível carregar as vendas.");
        return;
      }
      setLinhas((data ?? []) as unknown as DetalheLinha[]);
    });
    return () => {
      cancelado = true;
    };
    // selecao é um objeto novo a cada clique (nunca é reaproveitado) — comparar pelos campos
    // primitivos evita reabrir a busca em renders que não trocaram de pessoa/equipe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodo.de, periodo.ate, selecao.tipo, selecaoId]);

  const total = (linhas ?? []).reduce((acc, l) => acc + Number(l.valor_comissao), 0);
  const ehEquipe = selecao.tipo === "equipe";

  return (
    <>
      <CardHeader className="space-y-3">
        <button
          type="button"
          onClick={onVoltar}
          className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Voltar ao ranking
        </button>
        <div>
          <CardTitle className="text-base">{selecao.nome}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {linhas == null
              ? "Carregando…"
              : `${linhas.length} vendas em ${periodoDesempenhoLabel(periodo)}`}
          </p>
        </div>
      </CardHeader>
      <CardContent>
        {erro ? (
          <p className="py-8 text-center text-sm text-destructive">{erro}</p>
        ) : linhas == null ? (
          <ListSkeleton rows={4} label="Carregando vendas" />
        ) : linhas.length === 0 ? (
          <EmptyState>Nenhuma venda no período. Escolha outro período acima.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Venda</TableHead>
                {ehEquipe && <TableHead>Corretor</TableHead>}
                <TableHead>Modalidade</TableHead>
                <TableHead className="text-right">Assinada em</TableHead>
                <TableHead className="text-right">Comissão</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {linhas.map((l) => (
                <TableRow key={l.sale_id}>
                  <TableCell className="font-medium">
                    <Link
                      to="/vendas/$id"
                      params={{ id: l.sale_id }}
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      {l.imovel_id || l.codigo_interno || `Venda #${l.sale_id.slice(0, 8)}`}
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </TableCell>
                  {ehEquipe && (
                    <TableCell className="text-muted-foreground">
                      {profileName[l.corretor_id] ?? `${l.corretor_id.slice(0, 8)}…`}
                    </TableCell>
                  )}
                  <TableCell className="text-muted-foreground">
                    {l.modalidade === "lancamento" ? "Lançamento" : "Padrão"}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {l.modalidade === "lancamento" ? "Efetivada em " : ""}
                    {new Date(l.fechado_em).toLocaleDateString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-right">{money(l.valor_comissao)}</TableCell>
                </TableRow>
              ))}
              <TableRow className="border-t-2">
                <TableCell colSpan={ehEquipe ? 4 : 3} className="font-semibold">
                  Total
                </TableCell>
                <TableCell className="text-right font-semibold">{money(total)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        )}
      </CardContent>
    </>
  );
}

function MetaCell({ realizado, meta }: { realizado: number; meta: number }) {
  const pct = meta > 0 ? Math.round((realizado / meta) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-16 shrink-0 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-500" : "bg-amber-500"}`}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      <span
        className={`whitespace-nowrap text-xs font-medium ${pct >= 100 ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}
      >
        {pct}% de {money(meta)}
      </span>
    </div>
  );
}
