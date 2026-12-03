import { createFileRoute, Link } from "@tanstack/react-router";
import { anyOf, requireRoles } from "@/lib/route-access";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { buscarCorretoresPorVenda } from "@/lib/sale-participantes";
import { useAuth } from "@/lib/auth";
import { listCorretoresDisponiveis, listGestores } from "@/lib/team.functions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import {
  Search,
  Plus,
  Users,
  Crown,
  UserPlus,
  FolderPlus,
  Pencil,
  Trash2,
  X,
  TrendingUp,
  UsersRound,
  UserRound,
  Handshake,
  Wallet,
  Banknote,
  SearchX,
  MoreHorizontal,
  ChevronDown,
  AlertTriangle,
} from "lucide-react";
import { CardField, EmptyState, KpiTile, ListSkeleton, PageHeader } from "@/components/visual/base";
import {
  fetchComissaoPorBeneficiario,
  type ComissaoBeneficiarioResumo,
} from "@/lib/comissao-por-beneficiario";
import {
  fetchAtribuicaoComercialResumo,
  fetchVendasComerciaisValidas,
  type AtribuicaoComercialResumo,
} from "@/lib/vendas-comerciais-query";
import type { SaleRow } from "@/lib/database.types";
import { errorMessage, mensagemErro } from "@/lib/errors";
import {
  SEM_LIDER,
  ROTULO_SEM_LIDER,
  dadosEquipe,
  idsValidos,
  liderInicial,
  nomeLider,
  podeDeixarSemLider,
  podeSalvarEquipe,
} from "@/lib/equipe-lider";
import { formatBRL } from "@/lib/formato-moeda";

export const Route = createFileRoute("/_authenticated/equipe")({
  head: () => ({ meta: [{ title: "Equipes" }] }),
  beforeLoad: ({ context }) =>
    requireRoles(context.auth, anyOf("gestor", "team_leader", "admin", "super_admin")),
  component: EquipesPage,
});

const TEAM_COLORS = [
  "#22c55e",
  "#06b6d4",
  "#6366f1",
  "#3b82f6",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#f97316",
];
const money = (v: number) => formatBRL(v);
/** Sempre dia 1 do mês corrente — mesmo formato que a coluna metas.mes exige (CHECK trava isso no banco). */
const mesAtualISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};
const mesAtualLabel = () =>
  new Date().toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
/** Estado inicial (e de "sem vendas") do resumo de comissão por beneficiário — mesmo formato em
 * VisaoGeralCard e DesempenhoDialog, extraído pra não divergir entre os dois. */
const RESUMO_VAZIO: ComissaoBeneficiarioResumo = {
  porBeneficiario: {},
  semVinculo: { quantidade: 0, valor: 0 },
  parceriaExterna: { quantidade: 0, valor: 0 },
};

type Team = {
  id: string;
  nome: string;
  cor: string;
  /** null = "Sem líder definido" (só admin/super_admin cria ou deixa assim; t_182cb2f2). */
  lider_id: string | null;
  parent_team_id: string | null;
};
type Profile = { id: string; nome: string; email: string | null };
type PerformanceSale = Pick<
  SaleRow,
  "id" | "corretor_id" | "status" | "valor_negociado" | "valor_total_comissao"
> & { venda_comercial_valida?: boolean; corretores_ids?: string[] };

/** Corretores participantes da venda (atribuição); quem só cadastrou entra apenas sem participante. */
const corretoresDaPerformance = (s: PerformanceSale) =>
  s.corretores_ids && s.corretores_ids.length > 0 ? s.corretores_ids : [s.corretor_id];

function EquipesPage() {
  const { user, hasAny } = useAuth();
  const allowed = hasAny(["gestor", "team_leader", "admin", "super_admin"]);
  const isAdminLike = hasAny(["admin", "super_admin"]);
  const listGestoresFn = useServerFn(listGestores);

  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<{ team_id: string; membro_id: string }[]>([]);
  const [coLeaders, setCoLeaders] = useState<{ team_id: string; user_id: string }[]>([]);
  const [teamLeaderIds, setTeamLeaderIds] = useState<string[]>([]);
  const [allSales, setAllSales] = useState<PerformanceSale[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [gestores, setGestores] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  const [formState, setFormState] = useState<{
    mode: "create" | "create-sub" | "edit";
    parent?: Team;
    initial?: Team;
  } | null>(null);
  const [membrosTeam, setMembrosTeam] = useState<Team | null>(null);
  const [coLideresTeam, setCoLideresTeam] = useState<Team | null>(null);
  const [desempenhoTeam, setDesempenhoTeam] = useState<Team | null>(null);
  const [deleteTeam, setDeleteTeam] = useState<Team | null>(null);

  const load = useCallback(async () => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: t }, { data: tm }, { data: cl }, { data: roles }, salesRes, vendasValidas] =
      await Promise.all([
        supabase
          .from("teams")
          .select("id, nome, cor, lider_id, parent_team_id")
          .order("created_at", { ascending: true }),
        supabase.from("team_members").select("team_id, membro_id"),
        supabase.from("team_co_leaders").select("team_id, user_id"),
        supabase.from("user_roles").select("user_id, role").eq("role", "team_leader"),
        isAdminLike
          ? // Venda cancelada/arquivada não deve compor a Visão geral (vendas/valor negociado/comissão
            // do ranking) — ela some do ranking, mas continua acessível na própria tela da venda.
            supabase
              .from("sales")
              .select("id, corretor_id, status, valor_negociado, valor_total_comissao")
              .not("status", "in", "(cancelada,arquivada)")
          : Promise.resolve({ data: [] as PerformanceSale[] }),
        isAdminLike ? fetchVendasComerciaisValidas() : Promise.resolve([]),
      ]);
    setTeams(t ?? []);
    setMembers(tm ?? []);
    setCoLeaders(cl ?? []);
    setTeamLeaderIds((roles ?? []).map((r) => r.user_id));
    const idsValidos = new Set(vendasValidas.map((v) => v.sale_id));
    let participantes = new Map<string, string[]>();
    try {
      participantes = await buscarCorretoresPorVenda((salesRes.data ?? []).map((s) => s.id));
    } catch (e) {
      console.error("buscarCorretoresPorVenda (Visão geral):", e);
    }
    setAllSales(
      (salesRes.data ?? []).map((s) => ({
        ...s,
        venda_comercial_valida: idsValidos.has(s.id),
        corretores_ids: participantes.get(s.id),
      })),
    );

    const ids = new Set<string>();
    (t ?? []).forEach((x) => {
      if (x.lider_id) ids.add(x.lider_id);
    });
    (tm ?? []).forEach((x) => ids.add(x.membro_id));
    (cl ?? []).forEach((x) => ids.add(x.user_id));
    (salesRes.data ?? []).forEach((s) =>
      (participantes.get(s.id) ?? [s.corretor_id]).forEach((id) => ids.add(id)),
    );
    const idList = Array.from(ids);
    const { data: profs } = idList.length
      ? await supabase.from("profiles").select("id, nome, email").in("id", idList)
      : { data: [] as Profile[] };
    const map: Record<string, Profile> = {};
    (profs ?? []).forEach((p) => {
      map[p.id] = p;
    });
    setProfiles(map);
    setLoading(false);
  }, [allowed, isAdminLike]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!allowed) return;
    listGestoresFn()
      .then(setGestores)
      .catch(() => {});
  }, [allowed, listGestoresFn]);

  const membersByTeam = useMemo(() => {
    const map: Record<string, string[]> = {};
    members.forEach((m) => {
      (map[m.team_id] ??= []).push(m.membro_id);
    });
    return map;
  }, [members]);

  const coLeadersByTeam = useMemo(() => {
    const map: Record<string, string[]> = {};
    coLeaders.forEach((c) => {
      (map[c.team_id] ??= []).push(c.user_id);
    });
    return map;
  }, [coLeaders]);

  const childrenByParent = useMemo(() => {
    const map: Record<string, Team[]> = {};
    teams.forEach((t) => {
      if (t.parent_team_id) (map[t.parent_team_id] ??= []).push(t);
    });
    return map;
  }, [teams]);

  const topLevel = useMemo(() => teams.filter((t) => !t.parent_team_id), [teams]);

  // Gestor (ou líder auxiliar — "braço direito") gerencia a própria equipe e sub-equipes dela;
  // admin/super_admin gerenciam tudo. Espelha exatamente a regra da RLS (leads_team_or_parent),
  // então nunca mostra um botão que a API recusaria.
  const canManageTeam = useCallback(
    (team: Team) => {
      if (isAdminLike) return true;
      if (!user?.id) return false;
      if (team.lider_id && team.lider_id === user.id) return true;
      if ((coLeadersByTeam[team.id] ?? []).includes(user.id)) return true;
      const parent = team.parent_team_id ? teams.find((t) => t.id === team.parent_team_id) : null;
      if (!parent) return false;
      return (
        (!!parent.lider_id && parent.lider_id === user.id) ||
        (coLeadersByTeam[parent.id] ?? []).includes(user.id)
      );
    },
    [isAdminLike, user?.id, teams, coLeadersByTeam],
  );

  // Pro seletor de "Team Leader": admin escolhe qualquer gestor; gestor só pode se nomear a si mesmo.
  const liderOptions = useMemo(
    () => (isAdminLike ? gestores : gestores.filter((g) => g.id === user?.id)),
    [isAdminLike, gestores, user?.id],
  );

  const filteredTop = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return topLevel;
    return topLevel.filter(
      (t) =>
        t.nome.toLowerCase().includes(q) ||
        (childrenByParent[t.id] ?? []).some((c) => c.nome.toLowerCase().includes(q)),
    );
  }, [topLevel, search, childrenByParent]);

  const excluirEquipe = async () => {
    if (!deleteTeam) return;
    const { error } = await supabase.from("teams").delete().eq("id", deleteTeam.id);
    if (error) toast.error(mensagemErro(error));
    else {
      toast.success("Equipe excluída");
      load();
    }
    setDeleteTeam(null);
  };

  if (!allowed) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Esta área é restrita a gestores, líderes de equipe e administradores.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UsersRound}
        title="Equipes"
        description="Organize seus corretores em equipes e sub-equipes."
        actions={
          isAdminLike ? (
            <Button className="gap-2" onClick={() => setFormState({ mode: "create" })}>
              <Plus className="h-4 w-4" />
              Nova Equipe
            </Button>
          ) : (
            // Gestor não cria equipe nova por aqui -- equipe própria já é criada sozinha (ou já existe)
            // quando ele cria o primeiro corretor em Usuários (ver admin-users.functions.ts). Deixar
            // "Nova Equipe" solto pra gestor permitia criar equipes duplicadas/soltas sem membro nenhum.
            <Button className="gap-2" asChild>
              <Link to="/admin/usuarios">
                <UserPlus className="h-4 w-4" />
                Criar usuário
              </Link>
            </Button>
          )
        }
      />

      {isAdminLike && !loading && (
        <VisaoGeralCard
          teams={teams}
          members={members}
          teamLeaderIds={teamLeaderIds}
          allSales={allSales}
          profiles={profiles}
        />
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Buscar equipe"
          className="pl-9"
          placeholder="Buscar equipe…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading ? (
        <ListSkeleton rows={3} label="Carregando equipes" />
      ) : filteredTop.length === 0 ? (
        <EmptyState icon={SearchX}>
          {search ? "Nenhuma equipe encontrada com essa busca." : "Nenhuma equipe encontrada."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredTop.map((team) => (
            <TeamCard
              key={team.id}
              team={team}
              profiles={profiles}
              membersByTeam={membersByTeam}
              coLeadersByTeam={coLeadersByTeam}
              subTeams={childrenByParent[team.id] ?? []}
              canManageTeam={canManageTeam}
              onMembros={setMembrosTeam}
              onCoLideres={setCoLideresTeam}
              onDesempenho={setDesempenhoTeam}
              onCreateSub={(t) => setFormState({ mode: "create-sub", parent: t })}
              onEdit={(t) => setFormState({ mode: "edit", initial: t })}
              onDelete={setDeleteTeam}
            />
          ))}
        </div>
      )}

      {desempenhoTeam && (
        <DesempenhoDialog
          team={desempenhoTeam}
          membroIds={membersByTeam[desempenhoTeam.id] ?? []}
          profiles={profiles}
          canManage={canManageTeam(desempenhoTeam)}
          onOpenChange={(open) => {
            if (!open) setDesempenhoTeam(null);
          }}
        />
      )}

      {formState && (
        <TeamFormDialog
          state={formState}
          gestores={liderOptions}
          isAdminLike={isAdminLike}
          onOpenChange={(open) => {
            if (!open) setFormState(null);
          }}
          onSaved={() => {
            setFormState(null);
            load();
          }}
        />
      )}

      {membrosTeam && (
        <MembrosDialog
          team={membrosTeam}
          membroIds={membersByTeam[membrosTeam.id] ?? []}
          profiles={profiles}
          onOpenChange={(open) => {
            if (!open) setMembrosTeam(null);
          }}
          onChanged={load}
        />
      )}

      {coLideresTeam && (
        <CoLideresDialog
          team={coLideresTeam}
          coLiderIds={coLeadersByTeam[coLideresTeam.id] ?? []}
          gestores={gestores}
          profiles={profiles}
          onOpenChange={(open) => {
            if (!open) setCoLideresTeam(null);
          }}
          onChanged={load}
        />
      )}

      <AlertDialog
        open={!!deleteTeam}
        onOpenChange={(open) => {
          if (!open) setDeleteTeam(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir "{deleteTeam?.nome}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Isso remove a equipe, todas as suas sub-equipes e os vínculos de membro associados.
              Essa ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={excluirEquipe}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function VisaoGeralCard({
  teams,
  members,
  teamLeaderIds,
  allSales,
  profiles,
}: {
  teams: Team[];
  members: { team_id: string; membro_id: string }[];
  teamLeaderIds: string[];
  allSales: PerformanceSale[];
  profiles: Record<string, Profile>;
}) {
  const teamNameByMembro = useMemo(() => {
    const teamById: Record<string, Team> = {};
    teams.forEach((t) => {
      teamById[t.id] = t;
    });
    const map: Record<string, string> = {};
    members.forEach((m) => {
      map[m.membro_id] = teamById[m.team_id]?.nome ?? "—";
    });
    const teamLeaderSet = new Set(teamLeaderIds);
    teams.forEach((team) => {
      if (team.lider_id && teamLeaderSet.has(team.lider_id)) map[team.lider_id] = team.nome;
    });
    return map;
  }, [teams, members, teamLeaderIds]);

  // "Comissão" já foi soma de sales.valor_total_comissao por sales.corretor_id — atribuía a comissão
  // INTEIRA da venda a quem cadastrou, não a quem recebe (ver auditoria "comissão por corretor").
  // Agora soma occurrence_commissions por beneficiário real, mesma fonte de metas_progresso().
  const [comissaoResumo, setComissaoResumo] = useState<ComissaoBeneficiarioResumo>(RESUMO_VAZIO);
  const [atribuicao, setAtribuicao] = useState<AtribuicaoComercialResumo[]>([]);
  useEffect(() => {
    const saleIds = allSales.filter((s) => s.venda_comercial_valida).map((s) => s.id);
    if (saleIds.length === 0) {
      setComissaoResumo(RESUMO_VAZIO);
      return;
    }
    let cancelado = false;
    Promise.all([fetchComissaoPorBeneficiario(saleIds), fetchAtribuicaoComercialResumo()])
      .then(([r, atribuicoes]) => {
        if (!cancelado) {
          setComissaoResumo(r);
          setAtribuicao(atribuicoes);
        }
      })
      .catch((e: unknown) => console.error("fetchComissaoPorBeneficiario (Visão geral):", e));
    return () => {
      cancelado = true;
    };
  }, [allSales]);

  const ranking = useMemo(() => {
    const porPessoa = new Map(atribuicao.map((a) => [a.user_id, a]));
    const teamNameById = new Map(teams.map((t) => [t.id, t.nome]));
    const ids = new Set<string>([
      ...members.map((m) => m.membro_id),
      ...allSales.flatMap(corretoresDaPerformance),
      ...atribuicao.map((a) => a.user_id),
    ]);
    return Array.from(ids)
      .map((id) => {
        const vendas = allSales.filter((s) => corretoresDaPerformance(s).includes(id));
        const comercial = porPessoa.get(id);
        return {
          id,
          nome: profiles[id]?.nome || profiles[id]?.email || id,
          equipe:
            (comercial?.team_id && teamNameById.get(comercial.team_id)) ||
            teamNameByMembro[id] ||
            "Sem equipe",
          total: vendas.length,
          fechadas: Number(comercial?.vendas ?? 0),
          negociado: Number(comercial?.vgv ?? 0),
          comissao: Number(comercial?.comissao ?? 0),
        };
      })
      .sort((a, b) => b.negociado - a.negociado);
  }, [members, allSales, profiles, teamNameByMembro, atribuicao, teams]);

  const vendasUnicas = useMemo(
    () => new Set(allSales.filter((s) => s.venda_comercial_valida).map((s) => s.id)).size,
    [allSales],
  );
  const participacoesIndividuais = useMemo(
    () => ranking.reduce((total, row) => total + row.fechadas, 0),
    [ranking],
  );
  const comissaoSemEquipe = useMemo(
    () =>
      ranking
        .filter((row) => row.equipe === "Sem equipe")
        .reduce((total, row) => total + row.comissao, 0),
    [ranking],
  );
  const totaisPorEquipe = useMemo(() => {
    const porEquipe = new Map<
      string,
      { equipe: string; participacoes: number; negociado: number; comissao: number }
    >();
    for (const row of ranking) {
      const atual = porEquipe.get(row.equipe) ?? {
        equipe: row.equipe,
        participacoes: 0,
        negociado: 0,
        comissao: 0,
      };
      atual.participacoes += row.fechadas;
      atual.negociado += row.negociado;
      atual.comissao += row.comissao;
      porEquipe.set(row.equipe, atual);
    }
    return Array.from(porEquipe.values()).sort((a, b) => b.comissao - a.comissao);
  }, [ranking]);

  const totais = useMemo(
    () => ({
      equipes: teams.filter((t) => !t.parent_team_id).length,
      corretores: ranking.length,
      vendas: vendasUnicas,
      negociado: ranking.reduce((s, r) => s + r.negociado, 0),
      comissao: ranking.reduce((s, r) => s + r.comissao, 0),
    }),
    [teams, ranking, vendasUnicas],
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Visão geral — histórico ativo</CardTitle>
        <p className="text-xs text-muted-foreground">
          Considera todas as vendas não canceladas nem arquivadas, sem filtro de período. Parcerias
          externas não entram no VGV, na comissão nem no ranking da REMAX.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <KpiTile label="Equipes" value={totais.equipes} icon={UsersRound} tom="blue" />
          <KpiTile label="Corretores" value={totais.corretores} icon={UserRound} tom="violet" />
          <KpiTile
            label="Vendas únicas comerciais"
            value={totais.vendas}
            icon={Handshake}
            tom="amber"
          />
          <KpiTile
            label="VGV atribuído à REMAX"
            value={money(totais.negociado)}
            icon={TrendingUp}
            tom="green"
          />
          <KpiTile
            label="Comissão paga às pessoas"
            value={money(totais.comissao)}
            icon={Wallet}
            tom="green"
          />
        </div>
        <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
          <div>
            <p className="text-xs text-muted-foreground">Participações individuais</p>
            <p className="text-xl font-semibold tabular-nums">{participacoesIndividuais}</p>
            <p className="text-xs text-muted-foreground">
              Uma mesma venda pode gerar mais de uma participação.
            </p>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Banknote className="h-3.5 w-3.5" aria-hidden /> Comissão sem equipe resolvida
            </p>
            <p className="text-xl font-semibold tabular-nums">{money(comissaoSemEquipe)}</p>
            <p className="text-xs text-muted-foreground">
              Permanece no total geral, mas não é atribuída a uma equipe.
            </p>
          </div>
        </div>
        {comissaoResumo.semVinculo.quantidade > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {comissaoResumo.semVinculo.quantidade} parcela(s) de comissão (
            {money(comissaoResumo.semVinculo.valor)}) sem vínculo de perfil confirmado — pendente de
            correção, não aparecem no total de nenhum corretor acima.
          </p>
        )}
        {comissaoResumo.parceriaExterna.quantidade > 0 && (
          <p className="text-xs text-muted-foreground">
            {comissaoResumo.parceriaExterna.quantidade} parcela(s) de comissão (
            {money(comissaoResumo.parceriaExterna.valor)}) de parceiro(s) externo(s) confirmado(s)
            (sem cadastro no sistema) — não entram no ranking nem nos totais da REMAX e permanecem
            somente no controle separado de parcerias externas.
          </p>
        )}
        {totaisPorEquipe.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm font-semibold">Totais por equipe</p>
            <div className="space-y-2 sm:hidden">
              {totaisPorEquipe.map((row) => (
                <div key={row.equipe} className="rounded-lg border bg-card p-3 shadow-sm">
                  <div className="break-words font-medium">{row.equipe}</div>
                  <dl className="mt-2 grid grid-cols-2 gap-2">
                    <CardField label="Participações">{row.participacoes}</CardField>
                    <CardField label="VGV atribuído">{money(row.negociado)}</CardField>
                    <CardField label="Comissão">{money(row.comissao)}</CardField>
                  </dl>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto rounded-lg border sm:block">
              <Table className="min-w-[520px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Equipe</TableHead>
                    <TableHead>Participações</TableHead>
                    <TableHead>VGV atribuído</TableHead>
                    <TableHead>Comissão</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {totaisPorEquipe.map((row) => (
                    <TableRow key={row.equipe}>
                      <TableCell className="font-medium">{row.equipe}</TableCell>
                      <TableCell className="tabular-nums">{row.participacoes}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {money(row.negociado)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {money(row.comissao)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
        {ranking.length > 0 && (
          <div className="space-y-2 sm:hidden">
            {ranking.map((r) => (
              <div key={r.id} className="rounded-lg border bg-card p-3 shadow-sm">
                <div className="break-words font-medium">{r.nome}</div>
                <div className="break-words text-xs text-muted-foreground">{r.equipe}</div>
                <dl className="mt-2 grid grid-cols-2 gap-2">
                  <CardField label="Cadastradas">{r.total}</CardField>
                  <CardField label="Participações">{r.fechadas}</CardField>
                  <CardField label="VGV atribuído à REMAX">{money(r.negociado)}</CardField>
                  <CardField label="Comissão paga às pessoas">{money(r.comissao)}</CardField>
                </dl>
              </div>
            ))}
          </div>
        )}
        {ranking.length > 0 && (
          <div className="hidden overflow-x-auto rounded-lg border sm:block">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Corretor</TableHead>
                  <TableHead>Equipe</TableHead>
                  <TableHead>Cadastradas</TableHead>
                  <TableHead>Participações</TableHead>
                  <TableHead>VGV atribuído à REMAX</TableHead>
                  <TableHead>Comissão paga às pessoas</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ranking.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.nome}</TableCell>
                    <TableCell className="text-muted-foreground">{r.equipe}</TableCell>
                    <TableCell className="tabular-nums">{r.total}</TableCell>
                    <TableCell className="tabular-nums">{r.fechadas}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {money(r.negociado)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {money(r.comissao)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TeamCard({
  team,
  profiles,
  membersByTeam,
  coLeadersByTeam,
  subTeams,
  canManageTeam,
  onMembros,
  onCoLideres,
  onDesempenho,
  onCreateSub,
  onEdit,
  onDelete,
}: {
  team: Team;
  profiles: Record<string, Profile>;
  membersByTeam: Record<string, string[]>;
  coLeadersByTeam: Record<string, string[]>;
  subTeams: Team[];
  canManageTeam: (t: Team) => boolean;
  onMembros: (t: Team) => void;
  onCoLideres: (t: Team) => void;
  onDesempenho: (t: Team) => void;
  onCreateSub: (t: Team) => void;
  onEdit: (t: Team) => void;
  onDelete: (t: Team) => void;
}) {
  const manageable = canManageTeam(team);
  return (
    <Card className="shadow-sm transition-shadow hover:shadow-md">
      <CardContent className="space-y-3 pt-6">
        <TeamRow
          team={team}
          profiles={profiles}
          memberCount={(membersByTeam[team.id] ?? []).length}
          coLiderIds={coLeadersByTeam[team.id] ?? []}
        />
        {manageable ? (
          <div className="border-t pt-3">
            <AcoesEquipe
              team={team}
              onMembros={onMembros}
              onCoLideres={onCoLideres}
              onDesempenho={onDesempenho}
              onCreateSub={onCreateSub}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          </div>
        ) : (
          <p className="border-t pt-3 text-xs text-muted-foreground">
            Equipe-mãe —{" "}
            {team.lider_id
              ? `gerenciada por ${profiles[team.lider_id]?.nome || "outro líder"}`
              : "sem líder definido"}
            .
          </p>
        )}

        {subTeams.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Sub-equipes
            </div>
            {subTeams.map((sub) => (
              <div key={sub.id} className="space-y-2 rounded-md border p-3">
                <TeamRow
                  team={sub}
                  profiles={profiles}
                  memberCount={(membersByTeam[sub.id] ?? []).length}
                  coLiderIds={coLeadersByTeam[sub.id] ?? []}
                  compact
                />
                {canManageTeam(sub) ? (
                  <AcoesEquipe
                    team={sub}
                    onMembros={onMembros}
                    onCoLideres={onCoLideres}
                    onDesempenho={onDesempenho}
                    onEdit={onEdit}
                    onDelete={onDelete}
                  />
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {sub.lider_id
                      ? `Gerenciada por ${profiles[sub.lider_id]?.nome || "outro líder"}.`
                      : "Sem líder definido."}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Item 22 (FASE 2): cada cartão fica com 2 botões (Membros e Desempenho) e um "Mais"
 * com o resto. Os destinos e as permissões são os mesmos de antes; só a arrumação mudou. */
function AcoesEquipe({
  team,
  onMembros,
  onCoLideres,
  onDesempenho,
  onCreateSub,
  onEdit,
  onDelete,
}: {
  team: Team;
  onMembros: (t: Team) => void;
  onCoLideres: (t: Team) => void;
  onDesempenho: (t: Team) => void;
  onCreateSub?: (t: Team) => void;
  onEdit: (t: Team) => void;
  onDelete: (t: Team) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="equipe-acoes">
      <Button
        size="sm"
        variant="outline"
        className="h-9 flex-1 gap-1"
        data-testid="equipe-acao-membros"
        onClick={() => onMembros(team)}
      >
        <Users className="h-3.5 w-3.5" />
        Membros
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-9 flex-1 gap-1"
        data-testid="equipe-acao-desempenho"
        onClick={() => onDesempenho(team)}
      >
        <TrendingUp className="h-3.5 w-3.5" />
        Desempenho
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className="h-9 gap-1"
            data-testid="equipe-acao-mais"
            aria-label={`Mais ações da equipe ${team.nome}`}
          >
            <MoreHorizontal className="h-4 w-4" />
            Mais
            <ChevronDown className="h-3.5 w-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => onCoLideres(team)}>
            <Crown className="mr-2 h-4 w-4" />
            Líder auxiliar
          </DropdownMenuItem>
          {onCreateSub && (
            <DropdownMenuItem onSelect={() => onCreateSub(team)}>
              <FolderPlus className="mr-2 h-4 w-4" />
              Criar sub-equipe
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => onEdit(team)}>
            <Pencil className="mr-2 h-4 w-4" />
            Editar
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => onDelete(team)}
            className="text-destructive focus:bg-destructive/10 focus:text-destructive"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Excluir
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function TeamRow({
  team,
  profiles,
  memberCount,
  coLiderIds,
  compact,
}: {
  team: Team;
  profiles: Record<string, Profile>;
  memberCount: number;
  coLiderIds?: string[];
  compact?: boolean;
}) {
  const semLider = !team.lider_id;
  const coLideres = (coLiderIds ?? [])
    .map((id) => profiles[id]?.nome || profiles[id]?.email || id)
    .filter(Boolean);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: team.cor }} />
        <span className={compact ? "text-sm font-medium" : "font-semibold"}>{team.nome}</span>
      </div>
      {semLider ? (
        <div
          className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400"
          data-testid="equipe-sem-lider"
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>{ROTULO_SEM_LIDER}</span>
        </div>
      ) : (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Crown className="h-3.5 w-3.5" />
          <span>Líder da equipe: {nomeLider(team.lider_id, profiles)}</span>
        </div>
      )}
      {coLideres.length > 0 && (
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Crown className="h-3.5 w-3.5" />
          <span>Líder(es) auxiliar(es): {coLideres.join(", ")}</span>
        </div>
      )}
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <Users className="h-3.5 w-3.5" />
        <span>
          {memberCount} {memberCount === 1 ? "membro" : "membros"}
        </span>
      </div>
    </div>
  );
}

function TeamFormDialog({
  state,
  gestores,
  isAdminLike,
  onOpenChange,
  onSaved,
}: {
  state: { mode: "create" | "create-sub" | "edit"; parent?: Team; initial?: Team };
  gestores: Profile[];
  isAdminLike: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [nome, setNome] = useState(state.initial?.nome ?? "");
  const [cor, setCor] = useState(state.initial?.cor ?? TEAM_COLORS[0]);
  // t_182cb2f2: admin/super_admin pode deixar "Definir depois" (lider_id null); gestor continua escolhendo.
  const [liderId, setLiderId] = useState(() => liderInicial(state.initial, gestores, isAdminLike));
  const [saving, setSaving] = useState(false);
  const semLiderPermitido = podeDeixarSemLider(isAdminLike);
  const podeSalvar = podeSalvarEquipe(nome, liderId, isAdminLike);

  const title =
    state.mode === "edit"
      ? "Editar equipe"
      : state.mode === "create-sub"
        ? `Nova sub-equipe de "${state.parent?.nome}"`
        : "Nova equipe";

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const dados = dadosEquipe(
      state.mode,
      { nome, cor, lider: liderId, parentId: state.parent?.id ?? null },
      isAdminLike,
    );
    if (!dados) return;
    setSaving(true);
    try {
      if (state.mode === "edit" && state.initial) {
        const { error } = await supabase.from("teams").update(dados).eq("id", state.initial.id);
        if (error) throw error;
        toast.success("Equipe atualizada");
      } else {
        const { error } = await supabase.from("teams").insert(dados);
        if (error) throw error;
        toast.success("Equipe criada");
      }
      onSaved();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao salvar equipe"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <Label htmlFor="eq-nome">Nome</Label>
            <Input
              id="eq-nome"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              required
              minLength={2}
              placeholder="Ex.: Equipe Norte"
            />
          </div>
          <div>
            <Label>Cor</Label>
            <div className="mt-1 flex flex-wrap gap-2">
              {TEAM_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCor(c)}
                  className={`h-7 w-7 rounded-full ${cor === c ? "ring-2 ring-offset-2 ring-primary" : ""}`}
                  style={{ background: c }}
                  aria-label={`Cor ${c}`}
                />
              ))}
            </div>
          </div>
          <div>
            <Label>Líder da equipe</Label>
            <Select value={liderId} onValueChange={setLiderId}>
              <SelectTrigger aria-label="Líder da equipe">
                <SelectValue placeholder="Selecione um gestor" />
              </SelectTrigger>
              <SelectContent>
                {semLiderPermitido && (
                  <SelectItem value={SEM_LIDER}>Definir depois (sem líder)</SelectItem>
                )}
                {gestores.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.nome || g.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {semLiderPermitido && liderId === SEM_LIDER && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="aviso-definir-depois">
                A equipe fica como “{ROTULO_SEM_LIDER}”. Defina o líder depois em Editar.
              </p>
            )}
            {gestores.length === 0 && !semLiderPermitido && (
              <p className="mt-1 text-xs text-muted-foreground">
                Nenhum usuário com papel gestor ou líder da equipe cadastrado ainda.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={saving || !podeSalvar}>
              {saving ? "Salvando…" : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MembrosDialog({
  team,
  membroIds,
  profiles,
  onOpenChange,
  onChanged,
}: {
  team: Team;
  membroIds: string[];
  profiles: Record<string, Profile>;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const listCorretoresFn = useServerFn(listCorretoresDisponiveis);
  const [candidatos, setCandidatos] = useState<Profile[]>([]);
  const [selecionado, setSelecionado] = useState("");
  const [loadingCandidatos, setLoadingCandidatos] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);

  const carregarCandidatos = useCallback(async () => {
    setLoadingCandidatos(true);
    try {
      const data = await listCorretoresFn();
      setCandidatos(data as Profile[]);
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao listar corretores"));
    } finally {
      setLoadingCandidatos(false);
    }
  }, [listCorretoresFn]);

  useEffect(() => {
    carregarCandidatos();
  }, [carregarCandidatos]);

  const adicionar = async () => {
    if (!selecionado) return;
    setBusy(true);
    try {
      const { error } = await supabase
        .from("team_members")
        .insert({ team_id: team.id, membro_id: selecionado });
      if (error) throw error;
      toast.success("Corretor adicionado");
      setSelecionado("");
      await carregarCandidatos();
      onChanged();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao adicionar corretor"));
    } finally {
      setBusy(false);
    }
  };

  const remover = async (membroId: string) => {
    setBusy(true);
    try {
      const { error } = await supabase
        .from("team_members")
        .delete()
        .eq("team_id", team.id)
        .eq("membro_id", membroId);
      if (error) throw error;
      setPendingRemoval(null);
      toast.success("Corretor removido");
      await carregarCandidatos();
      onChanged();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao remover corretor"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Membros — {team.nome}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            {membroIds.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum corretor nesta equipe ainda.</p>
            )}
            {membroIds.map((id) => (
              <div
                key={id}
                className="flex items-center justify-between rounded border p-2 text-sm"
              >
                <span>{profiles[id]?.nome || profiles[id]?.email || id}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setPendingRemoval(id)}
                  title="Remover da equipe"
                >
                  <X className="h-4 w-4 text-muted-foreground" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex items-end gap-2 border-t pt-3">
            <div className="flex-1">
              <Label>Adicionar corretor</Label>
              {loadingCandidatos ? (
                <p className="text-sm text-muted-foreground">Carregando…</p>
              ) : candidatos.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum corretor disponível — todos já estão em alguma equipe.
                </p>
              ) : (
                <Select value={selecionado} onValueChange={setSelecionado}>
                  <SelectTrigger aria-label="Corretor">
                    <SelectValue placeholder="Selecione um corretor" />
                  </SelectTrigger>
                  <SelectContent>
                    {candidatos.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.nome || c.email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <Button onClick={adicionar} disabled={!selecionado || busy}>
              Adicionar
            </Button>
          </div>
        </div>
      </DialogContent>
      <AlertDialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => !open && setPendingRemoval(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover corretor desta equipe?</AlertDialogTitle>
            <AlertDialogDescription>
              {profiles[pendingRemoval ?? ""]?.nome ?? "Este corretor"} deixará de ser membro de{" "}
              {team.nome}. Confirme para alterar o vínculo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                if (pendingRemoval) {
                  event.preventDefault();
                  void remover(pendingRemoval);
                }
              }}
            >
              Remover da equipe
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

// Líder auxiliar ("braço direito"): mesmas capacidades do líder principal, só que escopadas a
// essa equipe (via team_co_leaders + leads_team_or_parent/is_lead_of no banco). Candidato precisa
// já ter papel gestor/team_leader — mesma exigência do líder principal.
function CoLideresDialog({
  team,
  coLiderIds,
  gestores,
  profiles,
  onOpenChange,
  onChanged,
}: {
  team: Team;
  coLiderIds: string[];
  gestores: Profile[];
  profiles: Record<string, Profile>;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const [selecionado, setSelecionado] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);

  const candidatos = useMemo(
    () => gestores.filter((g) => g.id !== team.lider_id && !coLiderIds.includes(g.id)),
    [gestores, team.lider_id, coLiderIds],
  );

  const adicionar = async () => {
    if (!selecionado) return;
    setBusy(true);
    try {
      const { error } = await supabase
        .from("team_co_leaders")
        .insert({ team_id: team.id, user_id: selecionado });
      if (error) throw error;
      toast.success("Líder auxiliar adicionado");
      setSelecionado("");
      onChanged();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao adicionar líder auxiliar"));
    } finally {
      setBusy(false);
    }
  };

  const remover = async (userId: string) => {
    setBusy(true);
    try {
      const { error } = await supabase
        .from("team_co_leaders")
        .delete()
        .eq("team_id", team.id)
        .eq("user_id", userId);
      if (error) throw error;
      setPendingRemoval(null);
      toast.success("Líder auxiliar removido");
      onChanged();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao remover líder auxiliar"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Líderes auxiliares — {team.nome}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">
          O líder auxiliar tem as mesmas permissões do líder principal (cadastrar corretor,
          aprovar/devolver venda, mandar pro jurídico etc.), mas só dentro desta equipe.
        </p>
        <div className="space-y-3">
          <div className="space-y-1">
            {coLiderIds.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Nenhum líder auxiliar nesta equipe ainda.
              </p>
            )}
            {coLiderIds.map((id) => (
              <div
                key={id}
                className="flex items-center justify-between rounded border p-2 text-sm"
              >
                <span>{profiles[id]?.nome || profiles[id]?.email || id}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setPendingRemoval(id)}
                  title="Remover como líder auxiliar"
                >
                  <X className="h-4 w-4 text-muted-foreground" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex items-end gap-2 border-t pt-3">
            <div className="flex-1">
              <Label>Adicionar líder auxiliar</Label>
              {candidatos.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum gestor/líder da equipe disponível para adicionar.
                </p>
              ) : (
                <Select value={selecionado} onValueChange={setSelecionado}>
                  <SelectTrigger aria-label="Adicionar líder auxiliar">
                    <SelectValue placeholder="Selecione um gestor/líder da equipe" />
                  </SelectTrigger>
                  <SelectContent>
                    {candidatos.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.nome || c.email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <Button onClick={adicionar} disabled={!selecionado || busy}>
              Adicionar
            </Button>
          </div>
        </div>
      </DialogContent>
      <AlertDialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => !open && setPendingRemoval(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover líder auxiliar?</AlertDialogTitle>
            <AlertDialogDescription>
              {profiles[pendingRemoval ?? ""]?.nome ?? "Este líder"} perderá as permissões de
              liderança auxiliar na equipe {team.nome}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                if (pendingRemoval) {
                  event.preventDefault();
                  void remover(pendingRemoval);
                }
              }}
            >
              Remover liderança
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

type MetaProgressoRow = {
  corretor_id?: string;
  team_id?: string;
  meta_comissao: number;
  comissao_realizada: number;
};
type MetaProgresso = { corretor: MetaProgressoRow[]; equipe: MetaProgressoRow[] };

/** Barra de progresso "comissão do mês / meta" — mesma cor da barra em oklch(verde) quando bate
 * a meta, âmbar quando ainda não. */
function MetaProgressBar({ realizado, meta }: { realizado: number; meta: number }) {
  const pct = meta > 0 ? Math.round((realizado / meta) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-20 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-500" : "bg-amber-500"}`}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
      <span
        className={`text-xs font-medium ${pct >= 100 ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}`}
      >
        {pct}%
      </span>
    </div>
  );
}

/** Campo de meta editável — mostra só o valor quando não pode gerenciar; vira input+salvar quando pode. */
function MetaEditField({
  valor,
  onSave,
  saving,
  placeholder,
}: {
  valor: number | null;
  onSave: (v: number) => void;
  saving: boolean;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(valor != null ? String(valor) : "");
  useEffect(() => {
    setDraft(valor != null ? String(valor) : "");
  }, [valor]);
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="meta-edit">
      <Input
        aria-label="Meta"
        type="number"
        step="0.01"
        className="h-9 w-32 min-w-0 text-sm"
        placeholder={placeholder ?? "Definir meta"}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        disabled={saving}
      />
      <Button
        size="sm"
        variant="outline"
        className="h-9 shrink-0 px-3"
        data-testid="meta-salvar"
        disabled={saving || !draft}
        onClick={() => onSave(Number(draft))}
      >
        {saving ? "Salvando…" : "Salvar"}
      </Button>
    </div>
  );
}

function DesempenhoDialog({
  team,
  membroIds,
  profiles,
  canManage,
  onOpenChange,
}: {
  team: Team;
  membroIds: string[];
  profiles: Record<string, Profile>;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user } = useAuth();
  const [sales, setSales] = useState<PerformanceSale[]>([]);
  const [loading, setLoading] = useState(true);
  const [metas, setMetas] = useState<MetaProgresso>({ corretor: [], equipe: [] });
  const [savingMetaKey, setSavingMetaKey] = useState<string | null>(null);
  // Mesma correção da Visão geral: comissão por occurrence_commissions.user_id, não mais somando
  // sales.valor_total_comissao por corretor_id (atribuía a comissão inteira a quem cadastrou).
  const [atribuicao, setAtribuicao] = useState<AtribuicaoComercialResumo[]>([]);

  const carregarMetas = useCallback(async () => {
    const { data } = await supabase.rpc("metas_progresso", { _mes: mesAtualISO() });
    setMetas((data as MetaProgresso | null) ?? { corretor: [], equipe: [] });
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      // Mesma regra da Visão geral: cancelada/arquivada não compõe o desempenho do time nem do corretor.
      const [{ data }, vendasValidas, atribuicoes] = await Promise.all([
        membroIds.length
          ? await supabase
              .from("sales")
              .select("id, corretor_id, status, valor_negociado, valor_total_comissao")
              .in("corretor_id", membroIds)
              .not("status", "in", "(cancelada,arquivada)")
          : Promise.resolve({ data: [] as PerformanceSale[] }),
        fetchVendasComerciaisValidas(),
        fetchAtribuicaoComercialResumo(),
      ]);
      const idsValidos = new Set(vendasValidas.map((v) => v.sale_id));
      const salesData = (data ?? []).filter((s) => idsValidos.has(s.id));
      setSales(salesData);
      setAtribuicao(atribuicoes);
      await carregarMetas();
      setLoading(false);
    })();
  }, [membroIds, carregarMetas]);

  const ranking = useMemo(() => {
    const porPessoa = new Map(atribuicao.map((a) => [a.user_id, a]));
    return membroIds
      .map((id) => {
        const vendas = sales.filter((s) => s.corretor_id === id);
        const comercial = porPessoa.get(id);
        return {
          id,
          nome: profiles[id]?.nome || profiles[id]?.email || id,
          total: Number(comercial?.vendas ?? 0),
          negociado: Number(comercial?.vgv ?? 0),
          comissao: Number(comercial?.comissao ?? 0),
        };
      })
      .sort((a, b) => b.negociado - a.negociado);
  }, [membroIds, sales, profiles, atribuicao]);

  const totais = useMemo(
    () => ({
      vendas: ranking.reduce((s, r) => s + r.total, 0),
      negociado: ranking.reduce((s, r) => s + r.negociado, 0),
      comissao: ranking.reduce((s, r) => s + r.comissao, 0),
    }),
    [ranking],
  );

  const metaEquipe = metas.equipe.find((e) => e.team_id === team.id) ?? null;
  const metaPorCorretor = useMemo(() => {
    const m: Record<string, MetaProgressoRow> = {};
    for (const c of metas.corretor) if (c.corretor_id) m[c.corretor_id] = c;
    return m;
  }, [metas]);

  const salvarMeta = async (args: {
    tipo: "corretor" | "equipe";
    corretorId?: string;
    key: string;
    valor: number;
  }) => {
    setSavingMetaKey(args.key);
    try {
      const mes = mesAtualISO();
      const filterCol = args.tipo === "corretor" ? "corretor_id" : "team_id";
      const filterVal = args.tipo === "corretor" ? args.corretorId! : team.id;
      const { data: existing } = await supabase
        .from("metas")
        .select("id")
        .eq("tipo", args.tipo)
        .eq(filterCol, filterVal)
        .eq("mes", mes)
        .maybeSingle();
      const { error } = existing
        ? await supabase.from("metas").update({ meta_comissao: args.valor }).eq("id", existing.id)
        : await supabase.from("metas").insert({
            tipo: args.tipo,
            mes,
            meta_comissao: args.valor,
            created_by: user!.id,
            corretor_id: args.tipo === "corretor" ? args.corretorId : null,
            team_id: args.tipo === "equipe" ? team.id : null,
          });
      if (error) {
        toast.error(mensagemErro(error));
        return;
      }
      toast.success("Meta salva");
      await carregarMetas();
    } finally {
      setSavingMetaKey(null);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Desempenho — {team.nome}</DialogTitle>
          <p className="text-xs text-muted-foreground">
            Vendas mostram os contratos assinados válidos da equipe. Comissão, meta e progresso
            consideram o mês atual; vendas canceladas, arquivadas ou que voltaram de etapa não
            contam.
          </p>
        </DialogHeader>
        {loading ? (
          <p className="text-sm text-muted-foreground">Carregando…</p>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <Card>
                <CardContent className="pt-6">
                  <p className="text-xs text-muted-foreground">Membros</p>
                  <p className="text-xl font-semibold">{membroIds.length}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <p className="text-xs text-muted-foreground">Vendas</p>
                  <p className="text-xl font-semibold">{totais.vendas}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6">
                  <p className="text-xs text-muted-foreground">Comissão do mês</p>
                  <p className="text-xl font-semibold">
                    {money(metaEquipe?.comissao_realizada ?? 0)}
                  </p>
                </CardContent>
              </Card>
              <Card className="sm:col-span-2">
                <CardContent className="pt-6">
                  <p className="mb-1.5 text-xs text-muted-foreground">
                    Meta da equipe — {mesAtualLabel()}
                  </p>
                  {canManage ? (
                    <MetaEditField
                      valor={metaEquipe?.meta_comissao ?? null}
                      saving={savingMetaKey === "equipe"}
                      onSave={(v) => salvarMeta({ tipo: "equipe", key: "equipe", valor: v })}
                    />
                  ) : (
                    <p className="text-sm font-semibold">
                      {metaEquipe ? money(metaEquipe.meta_comissao) : "Sem meta"}
                    </p>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardContent className="flex flex-col justify-center pt-6">
                  <p className="mb-1.5 text-xs text-muted-foreground">Progresso da equipe</p>
                  {metaEquipe ? (
                    <MetaProgressBar
                      realizado={metaEquipe.comissao_realizada}
                      meta={metaEquipe.meta_comissao}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">—</p>
                  )}
                </CardContent>
              </Card>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Corretor</TableHead>
                  <TableHead>Vendas</TableHead>
                  <TableHead>Comissão do mês</TableHead>
                  <TableHead>Meta do corretor</TableHead>
                  <TableHead>Progresso</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ranking.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      Nenhum corretor nesta equipe ainda.
                    </TableCell>
                  </TableRow>
                )}
                {ranking.map((r) => {
                  const meta = metaPorCorretor[r.id] ?? null;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.nome}</TableCell>
                      <TableCell>{r.total}</TableCell>
                      <TableCell>{money(meta?.comissao_realizada ?? 0)}</TableCell>
                      <TableCell>
                        {canManage ? (
                          <MetaEditField
                            valor={meta?.meta_comissao ?? null}
                            saving={savingMetaKey === r.id}
                            onSave={(v) =>
                              salvarMeta({
                                tipo: "corretor",
                                corretorId: r.id,
                                key: r.id,
                                valor: v,
                              })
                            }
                          />
                        ) : (
                          <span className="text-sm text-muted-foreground">
                            {meta ? money(meta.meta_comissao) : "Sem meta"}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {meta ? (
                          <MetaProgressBar
                            realizado={meta.comissao_realizada}
                            meta={meta.meta_comissao}
                          />
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
