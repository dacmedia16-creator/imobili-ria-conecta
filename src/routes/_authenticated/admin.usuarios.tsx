import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { anyOf, requireRoles } from "@/lib/route-access";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, ROLE_LABEL, type AppRole } from "@/lib/auth";
import {
  createUser,
  listUserContracts,
  type ContratoUsuarioLinha,
  listAgencyRoles,
  listLastSignIns,
  resetUserPassword,
  setUserActive,
  setUserRole,
  updateUser,
} from "@/lib/admin-users.functions";
import {
  FaixaAvisosPrazoContrato,
  SeloAvisoPrazoContrato,
} from "@/components/contratos/AvisosPrazoContrato";
import { useAvisosPrazoContrato } from "@/components/contratos/useAvisosPrazoContrato";
import {
  decideUserAction,
  grantableRoles,
  type Actor,
  type Decision,
  type ManagedRole,
} from "@/lib/user-management-policy";
import { podeVerRegrasPapeis } from "@/lib/regras-papeis";
import { opcoesEquipeNovoUsuario, SEM_EQUIPE } from "@/lib/novo-usuario-equipe";
import {
  ALVOS_MAX_PEDIDO,
  alvosEntrarComoLider,
  finalizeOperationalImpersonation,
  iniciarEntradaLider,
  restoreOperationalImpersonation,
  startOperationalImpersonation,
  voltarDaEntradaLider,
} from "@/lib/user-impersonation.functions";
import { dispararEntrarComo, textoConfirmarLider } from "@/lib/entrar-como-tela";
import { agingInfo } from "@/lib/status";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CompletarContratos } from "@/components/contratos-corretores/CompletarContratos";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
  DESCRICAO_CONFIRMAR_DESATIVAR,
  podeConfirmarDesativar,
  precisaConfirmarStatus,
  tituloConfirmarDesativar,
} from "@/lib/confirmar-desativar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  KeyRound,
  LogIn,
  Pencil,
  RefreshCcw,
  ScrollText,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/visual/base";
import type { ProfileRow, TeamRow } from "@/lib/database.types";
import { errorMessage } from "@/lib/errors";
import { LOGIN_SO_GOOGLE } from "@/lib/login-so-google";
import { profileRegistrations } from "@/lib/exclusive-captures-db";
import {
  filterAdminUsers,
  TEAM_FILTER_COM,
  TEAM_FILTER_SEM,
  TEAM_FILTER_TODAS,
  teamIdsByUserFrom,
  type UserStatusFilter,
} from "@/lib/admin-user-filters";
import { paginate } from "@/lib/pagination";
import {
  COMEMORA_PADRAO,
  DATA_NASCIMENTO_MIN,
  dataNascimentoMaxima,
  erroCampoDataNascimento,
} from "@/lib/data-nascimento";
import { infoNascimentoDoUsuario, salvarDataNascimentoDoUsuario } from "@/lib/data-nascimento-db";
import { ComemoraAniversarioCampo } from "@/components/ComemoraAniversarioCampo";
import { Pagination, PaginationContent, PaginationItem } from "@/components/ui/pagination";
import { CRECI_SO_ZEROS_AVISO, creciReal, creciSoZeros } from "@/lib/exclusive-captures-ocr";
import {
  ContratoUsuarioCampos,
  dataContratoIso,
  dataContratoPt,
  erroContrato,
} from "@/components/ContratoUsuarioCampos";
import { CONTRACT_ROLES } from "@/lib/user-management-policy";

type AdminUser = Pick<
  ProfileRow,
  "id" | "nome" | "email" | "telefone" | "cpf" | "creci" | "remax_id" | "ativo" | "avatar_url"
>;

/** Marca de recarga da lista que ficou velha (outra mais nova já começou). */
const LISTA_OBSOLETA = Symbol("lista-obsoleta");

export const Route = createFileRoute("/_authenticated/admin/usuarios")({
  head: () => ({ meta: [{ title: "Usuários" }] }),
  beforeLoad: ({ context }) =>
    requireRoles(context.auth, anyOf("admin", "super_admin", "gestor", "team_leader")),
  component: AdminUsers,
});

const USERS_PER_PAGE = 10;

const ROLES: AppRole[] = [
  "corretor",
  "gestor",
  "team_leader",
  "juridico",
  "financeiro",
  "lancamento",
  "admin",
  "super_admin",
  "staff",
  "fotografo",
  "locacao",
];

// Regra única (user-management-policy.ts): a mesma decisão é repetida no servidor e no banco.
function allowedRolesFor(roles: AppRole[], isPlatformAdmin = false): AppRole[] {
  return grantableRoles(roles as ManagedRole[], { isPlatformAdmin }).filter((r): r is AppRole =>
    (ROLES as string[]).includes(r),
  );
}

// A lista só traz usuários da própria agência (RLS); a tela usa um marcador de agência comum.
const SAME_ORG = "agencia-atual";

function initials(nameOrEmail: string) {
  const base = nameOrEmail.split("@")[0].trim();
  const parts = base.split(/\s+/).filter(Boolean);
  const chars = parts.length > 1 ? [parts[0][0], parts[parts.length - 1][0]] : [base.slice(0, 2)];
  return chars.join("").toUpperCase();
}

function genPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$";
  let out = "";
  const arr = new Uint32Array(14);
  crypto.getRandomValues(arr);
  for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
  return out;
}

function AdminUsers() {
  const { hasRole, hasAny, user, roles: myRoles, platformContext, platformAdmin } = useAuth();
  const inPlatform = platformContext !== null;
  /** Na visão da plataforma toda alteração exige motivo (fica na auditoria da imobiliária). */
  const askReason = (acao: string): string | null | undefined => {
    if (!inPlatform) return null;
    const m = window.prompt(
      `${acao}\n\nVocê está na visão da plataforma (${platformContext?.organizationName}). Informe o motivo — ele fica registrado na auditoria:`,
    );
    if (m === null) return undefined;
    if (m.trim().length < 5) {
      toast.error("Informe um motivo com pelo menos 5 caracteres.");
      return undefined;
    }
    return m.trim();
  };
  const [users, setUsers] = useState<AdminUser[]>([]);
  const podeLerContratos = hasAny(["admin", "super_admin"]);
  /** Avisos de vencimento do prazo final (F3 v2, t_64a1823a): só quem cria usuário; os demais nem leem. */
  const avisosPrazo = useAvisosPrazoContrato(podeLerContratos);
  const recarregarAvisosPrazo = avisosPrazo.recarregar;
  const [contratos, setContratos] = useState<Record<string, ContratoUsuarioLinha>>({});
  const [contratosStatus, setContratosStatus] = useState<"carregando" | "ok" | "erro">(
    "carregando",
  );
  /** F3 (t_1252835a): "Só contrato pendente" na lista. Vale só enquanto houver pendente. */
  const [soPendentes, setSoPendentes] = useState(false);
  const [cargaUsuarios, setCargaUsuarios] = useState<"carregando" | "ok" | "erro">("carregando");
  const [registrationLoaded, setRegistrationLoaded] = useState(false);
  const [rolesByUser, setRolesByUser] = useState<Record<string, AppRole[]>>({});
  const [teamLeads, setTeamLeads] = useState<Record<string, string[]>>({});
  const [teamsRaw, setTeamsRaw] = useState<
    { id: string; nome: string; lider_id: string | null; parent_team_id: string | null }[]
  >([]);
  const [teamMembersRaw, setTeamMembersRaw] = useState<{ membro_id: string; team_id: string }[]>(
    [],
  );
  const [coLeadersRaw, setCoLeadersRaw] = useState<{ team_id: string; user_id: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<AppRole | "todos">("todos");
  const [statusFilter, setStatusFilter] = useState<UserStatusFilter>("todos");
  const [teamFilter, setTeamFilter] = useState<string>(TEAM_FILTER_TODAS);
  const [page, setPage] = useState(1);
  const [editingRoles, setEditingRoles] = useState<Record<string, boolean>>({});
  const [lastSignIn, setLastSignIn] = useState<Record<string, string | null>>({});
  const [confirmDeactivate, setConfirmDeactivate] = useState<{ id: string; nome: string } | null>(
    null,
  );
  const [deactivateReason, setDeactivateReason] = useState("");
  const [deactivating, setDeactivating] = useState(false);
  const [resetPasswordFor, setResetPasswordFor] = useState<{
    id: string;
    email: string;
    nome: string;
  } | null>(null);
  const [editingUserFor, setEditingUserFor] = useState<{
    id: string;
    email: string;
    nome: string;
    telefone: string | null;
    cpf: string | null;
    creci: string | null;
    remax_id: string | null;
    emailLocked?: boolean;
    participa_sessenta?: boolean;
    contratoEditavel?: boolean;
    /** Aberto pelo "Completar" (F3): cursor já na data do contrato. */
    focarContrato?: boolean;
  } | null>(null);
  /** Criado agora, contrato não salvo: abre a edição dessa pessoa quando a lista recarregar. */
  const [completarId, setCompletarId] = useState<string | null>(null);
  /** Aviso fixo na tela (maquete §1): login criado, contrato não salvo. */
  const [contratoNaoSalvoId, setContratoNaoSalvoId] = useState<string | null>(null);
  /** "Completar agora" (devolução 2): o aviso só some quando a edição certa abre de fato. */
  const [completarStatus, setCompletarStatus] = useState<null | "aguardando" | "erro">(null);
  /** "Participa do 60 Dias MAX" por usuário (organization_members.participa_sessenta). */
  const [participaSessenta, setParticipaSessenta] = useState<Record<string, boolean>>({});
  const createUserFn = useServerFn(createUser);
  const listUserContractsFn = useServerFn(listUserContracts);
  const listLastSignInsFn = useServerFn(listLastSignIns);
  const listAgencyRolesFn = useServerFn(listAgencyRoles);
  const resetPasswordFn = useServerFn(resetUserPassword);
  const updateUserFn = useServerFn(updateUser);
  const setUserActiveFn = useServerFn(setUserActive);
  const setUserRoleFn = useServerFn(setUserRole);
  const startImpersonationFn = useServerFn(startOperationalImpersonation);
  const finalizeImpersonationFn = useServerFn(finalizeOperationalImpersonation);
  const restoreImpersonationFn = useServerFn(restoreOperationalImpersonation);
  const [enteringAs, setEnteringAs] = useState<string | null>(null);

  const alvosLiderFn = useServerFn(alvosEntrarComoLider);
  /**
   * Ids em que o servidor disse que ESTE líder pode "entrar como" (só esses mostram o botão), da ÚLTIMA
   * pergunta feita para a lista e o contexto atuais. `falha`: a leitura não terminou bem (mostra "Tentar de
   * novo"; quem não foi confirmado fica sem botão). `chave` = ator/contexto da resposta.
   */
  const [elegLider, setElegLider] = useState<{
    chave: string;
    /** Geração da lista (referência do array `users`) a que a resposta pertence. */
    lista: readonly AdminUser[] | null;
    alvos: ReadonlySet<string>;
    falha: boolean;
  }>(() => ({ chave: "", lista: null, alvos: new Set(), falha: false }));
  const [tentativaLider, setTentativaLider] = useState(0);
  /** Pergunta ao servidor em curso (o aviso de falha fica com "Carregando…" até a resposta). */
  const [perguntandoLider, setPerguntandoLider] = useState(false);
  const seqLider = useRef(0);
  const [confirmarLider, setConfirmarLider] = useState<AdminUser | null>(null);
  const [erroEntrarLider, setErroEntrarLider] = useState<string | null>(null);
  const iniciarLiderFn = useServerFn(iniciarEntradaLider);
  const voltarLiderFn = useServerFn(voltarDaEntradaLider);
  const irPara = (url: string) => {
    window.location.href = url;
  };
  const navegar = useNavigate();
  const irSemRecarregar = (url: string) => void navegar({ to: url });

  // "Entrar como" (F3c): plataforma segue o fluxo anterior (start → verifyOtp → finalize); líder
  // (gestor/TL, chave ENTRAR_COMO_LIDERES no servidor) recebe a sessão só depois do vínculo no banco e
  // usa setSession só em memória da aba — sem verifyOtp nem finalize no navegador. Falha do líder: só a
  // mensagem fixa e a espera sempre termina. Botão do líder (F4): só nas linhas que o SERVIDOR devolveu
  // (`alvosEntrarComoLider` = regra única do banco); a confirmação é o diálogo abaixo.
  const enterAsUser = (target: AdminUser, opcoes?: { jaConfirmado: true }) =>
    dispararEntrarComo(target, {
      userId: user?.id ?? null,
      isPlatformInOrg,
      confirmar: (texto) => opcoes?.jaConfirmado === true || window.confirm(texto),
      setEnteringAs,
      erro: (mensagem) =>
        opcoes?.jaConfirmado ? setErroEntrarLider(mensagem) : toast.error(mensagem),
      plataforma: {
        supabase,
        start: startImpersonationFn,
        finalize: finalizeImpersonationFn,
        restore: restoreImpersonationFn,
        irPara,
      },
      // Líder: navegação SEM recarregar a página (a sessão do corretor vive só na memória da aba).
      lider: { supabase, iniciar: iniciarLiderFn, voltar: voltarLiderFn, irPara: irSemRecarregar },
    });

  // Contratos à parte da lista (t_fc156fd5 devolução 1): leitura lenta ou com erro não atrasa a
  // lista nem a edição dos outros dados; só os campos de contrato ficam fechados, com "Tentar de novo".
  // Só a leitura mais recente vale (F3 devolução 1): uma resposta antiga que chega atrasada não
  // devolve à faixa uma pendência que já mudou.
  const leituraContratosSeq = useRef(0);
  const carregarContratos = useCallback(async () => {
    if (!podeLerContratos) return;
    const seq = ++leituraContratosSeq.current;
    setContratosStatus("carregando");
    try {
      const linhas = await listUserContractsFn();
      if (seq !== leituraContratosSeq.current) return;
      setContratos(Object.fromEntries(linhas.map((c) => [c.user_id, c])));
      setContratosStatus("ok");
    } catch {
      if (seq !== leituraContratosSeq.current) return;
      setContratos({});
      setContratosStatus("erro");
    }
  }, [listUserContractsFn, podeLerContratos]);
  useEffect(() => {
    void carregarContratos();
  }, [carregarContratos]);

  /**
   * Devolve os ids que vieram com perfil E papéis (pré-requisitos para abrir a edição) quando a
   * recarga deu certo; null = falhou. Perfil sem papel não conta (devolução 3 do t_fc156fd5).
   * Só a recarga mais recente vale (F3 devolução 2): uma lista antiga que chega por último não
   * sobrescreve perfis/papéis atuais nem derruba uma pendência válida. Quem espera uma recarga
   * que ficou velha recebe o resultado da mais recente.
   */
  const leituraListaSeq = useRef(0);
  const leituraListaAtual = useRef<Promise<Set<string> | null | typeof LISTA_OBSOLETA> | null>(
    null,
  );
  const carregarLista = useCallback(
    async (seq: number): Promise<Set<string> | null | typeof LISTA_OBSOLETA> => {
      const obsoleta = () => seq !== leituraListaSeq.current;
      const { data: profs, error: profsError } = await supabase
        .from("profiles")
        .select("id, nome, email, telefone, ativo, avatar_url, remax_id");
      if (obsoleta()) return LISTA_OBSOLETA;
      // Erro de carga NUNCA vira "Nenhum usuário cadastrado" (item 1 t_8730be75); mantém a lista
      // que já estava na tela e mostra "Tentar de novo".
      if (profsError) {
        console.error("usuarios:", profsError);
        setCargaUsuarios("erro");
        return null;
      }
      // Papéis de toda a agência pelo servidor: a RLS só deixa admin ler papéis de terceiros, e a tela
      // de gestor/team leader precisa saber quem é corretor para oferecer as ações certas.
      let r: { user_id: string; role: string }[] | null = null;
      try {
        r = await listAgencyRolesFn();
      } catch {
        r = (await supabase.from("user_roles").select("user_id, role")).data;
      }
      const { data: teams } = await supabase
        .from("teams")
        .select("id, nome, lider_id, parent_team_id");
      const { data: t } = await supabase.from("team_members").select("membro_id, team_id");
      const { data: cl } = await supabase.from("team_co_leaders").select("team_id, user_id");
      // RLS de organization_members: admin/gestor/team leader leem os membros da própria imobiliária.
      const { data: oms } = await supabase
        .from("organization_members")
        .select("user_id, participa_sessenta");
      if (obsoleta()) return LISTA_OBSOLETA;
      setParticipaSessenta(
        Object.fromEntries((oms ?? []).map((m) => [m.user_id, m.participa_sessenta === true])),
      );
      let registrations: Awaited<ReturnType<typeof profileRegistrations>> = [];
      let registrationOk = true;
      try {
        registrations = await profileRegistrations();
      } catch {
        registrationOk = false;
      }
      if (obsoleta()) return LISTA_OBSOLETA;
      setRegistrationLoaded(registrationOk);
      if (!registrationOk) setEditingUserFor(null);
      const registrationMap = new Map(registrations.map((row) => [row.user_id, row]));
      setUsers(
        (profs ?? []).map((p) => ({
          ...p,
          cpf: registrationMap.get(p.id)?.cpf ?? null,
          creci: registrationMap.get(p.id)?.creci ?? null,
        })),
      );
      setCargaUsuarios("ok");
      setTeamsRaw(teams ?? []);
      setTeamMembersRaw(t ?? []);
      setCoLeadersRaw(cl ?? []);
      listLastSignInsFn()
        .then((v) => {
          if (!obsoleta()) setLastSignIn(v);
        })
        .catch(() => {});
      const map: Record<string, AppRole[]> = {};
      (r ?? []).forEach((x) => {
        if ((ROLES as string[]).includes(x.role)) {
          (map[x.user_id] ??= []).push(x.role as AppRole);
        }
      });
      setRolesByUser(map);

      // Líderes de cada membro = líder (+ líder auxiliar) da equipe/sub-equipe + líder (+ auxiliar)
      // da equipe-mãe (1 nível), igual à hierarquia usada em is_lead_of() — só pra filtrar quem o
      // gestor/team_leader pode ver aqui.
      const teamById: Record<
        string,
        Pick<TeamRow, "id" | "nome" | "lider_id" | "parent_team_id">
      > = {};
      (teams ?? []).forEach((tm) => {
        teamById[tm.id] = tm;
      });
      const coLeadersByTeam: Record<string, string[]> = {};
      (cl ?? []).forEach((x) => {
        (coLeadersByTeam[x.team_id] ??= []).push(x.user_id);
      });
      const tmap: Record<string, string[]> = {};
      (t ?? []).forEach((x) => {
        const team = teamById[x.team_id];
        if (!team) return;
        // Equipe sem líder (t_182cb2f2): lider_id null fica de fora.
        const lideres = [
          ...(team.lider_id ? [team.lider_id] : []),
          ...(coLeadersByTeam[team.id] ?? []),
        ];
        const parent = team.parent_team_id ? teamById[team.parent_team_id] : null;
        if (parent?.lider_id) lideres.push(parent.lider_id);
        if (parent) lideres.push(...(coLeadersByTeam[parent.id] ?? []));
        (tmap[x.membro_id] ??= []).push(...lideres);
      });
      setTeamLeads(tmap);
      if (!registrationOk) return null;
      return new Set((profs ?? []).map((p) => p.id).filter((id) => (map[id] ?? []).length > 0));
    },
    [listLastSignInsFn, listAgencyRolesFn],
  );
  const load = useCallback(async (): Promise<Set<string> | null> => {
    const seq = ++leituraListaSeq.current;
    const minha = carregarLista(seq);
    leituraListaAtual.current = minha;
    let resultado = await minha;
    // Ficou velha: espera a recarga mais recente (que pode, por sua vez, ser trocada por outra).
    while (resultado === LISTA_OBSOLETA && leituraListaAtual.current) {
      resultado = await leituraListaAtual.current;
    }
    return resultado === LISTA_OBSOLETA ? null : resultado;
  }, [carregarLista]);
  // F2 (t_070d6985): ativar/desativar/trocar papel muda quem entra em "Completar contratos" → relê esse bloco.
  const [versaoCompletar, setVersaoCompletar] = useState(0);
  const recarregarTudo = useCallback(() => {
    void load();
    void carregarContratos();
    void recarregarAvisosPrazo();
    setVersaoCompletar((v) => v + 1);
  }, [load, carregarContratos, recarregarAvisosPrazo]);
  useEffect(() => {
    load();
  }, [load]);

  const canManage = hasAny(["admin", "super_admin", "gestor", "team_leader"]);
  const isAdminLike = hasAny(["admin", "super_admin"]);
  // "Entrar como" e conceder "Administrador principal": só o super-admin da PLATAFORMA, dentro da
  // imobiliária (Painel da Plataforma). O servidor repete a regra (t_44d957b1).
  const isPlatformInOrg = platformAdmin && inPlatform;
  const allowedRoles = useMemo(
    () => allowedRolesFor(myRoles, isPlatformInOrg),
    [myRoles, isPlatformInOrg],
  );

  // "Entrar como" do líder (F4): a cada carga da lista (ou troca de ator/contexto, ou "Tentar de novo") pergunta
  // de novo ao SERVIDOR (regra única do banco) por TODOS os ativos carregados, em pedidos de até
  // ALVOS_MAX_PEDIDO. A resposta nova SUBSTITUI a anterior; resposta de uma pergunta mais antiga é descartada.
  // A tela não decide nada: sem confirmação do servidor, nenhum botão. A plataforma no contexto da imobiliária
  // continua com o botão anterior.
  const chaveLider = `${user?.id ?? ""}|${platformContext?.organizationId ?? ""}|${isPlatformInOrg}`;
  useEffect(() => {
    const seq = ++seqLider.current;
    if (!canManage || isPlatformInOrg || !user?.id) {
      setElegLider({ chave: chaveLider, lista: users, alvos: new Set(), falha: false });
      setPerguntandoLider(false);
      return;
    }
    setPerguntandoLider(true);
    // Nova geração da lista (ou novo ator/contexto, ou "Tentar de novo"): enquanto a conferência estiver
    // pendente, NENHUM botão — a autorização anterior é descartada. Só o aviso de falha da mesma chave fica
    // (mostrando "Carregando…") até a resposta nova.
    setElegLider((a) => ({
      chave: chaveLider,
      lista: users,
      alvos: new Set(),
      falha: a.chave === chaveLider && a.falha,
    }));
    const ids = users.filter((u) => u.ativo !== false && u.id !== user.id).map((u) => u.id);
    void (async () => {
      const alvos = new Set<string>();
      let falha = false;
      for (let i = 0; i < ids.length; i += ALVOS_MAX_PEDIDO) {
        const pedido = ids.slice(i, i + ALVOS_MAX_PEDIDO);
        try {
          const r = await alvosLiderFn({ data: { ids: pedido } });
          if (seq !== seqLider.current) return; // pergunta antiga: descarta
          (r?.alvos ?? []).forEach((id) => pedido.includes(id) && alvos.add(id));
          if (r?.falha === true) falha = true;
          if (r?.ligado === false) break; // chave desligada: nada a perguntar
        } catch {
          if (seq !== seqLider.current) return;
          falha = true;
        }
      }
      if (seq !== seqLider.current) return;
      setElegLider({ chave: chaveLider, lista: users, alvos, falha });
      setPerguntandoLider(false);
    })();
  }, [users, user?.id, canManage, isPlatformInOrg, chaveLider, alvosLiderFn, tentativaLider]);
  // Só vale a resposta da geração ATUAL da lista e do contexto atual (inclusive no 1º render após a recarga,
  // antes de o efeito rodar): fora disso, nenhum botão.
  const alvosLider =
    elegLider.chave === chaveLider && elegLider.lista === users
      ? elegLider.alvos
      : new Set<string>();
  const falhaLider = elegLider.chave === chaveLider && elegLider.falha;

  // Agrupa por equipe (líder + líder auxiliar primeiro, depois membros) — só pra visão de
  // admin/super admin, que vê todo mundo; gestor/team leader já enxerga só a própria equipe,
  // então uma seção só não ajuda muito. "Sem equipe" pega quem não é membro nem líder de nada
  // (jurídico, financeiro, corretor solto, etc.).
  const teamGroups = useMemo(() => {
    const teamById: Record<string, (typeof teamsRaw)[number]> = {};
    teamsRaw.forEach((t) => {
      teamById[t.id] = t;
    });
    const memberIdsByTeam: Record<string, string[]> = {};
    teamMembersRaw.forEach((m) => {
      (memberIdsByTeam[m.team_id] ??= []).push(m.membro_id);
    });
    const coLeaderIdsByTeam: Record<string, string[]> = {};
    coLeadersRaw.forEach((c) => {
      (coLeaderIdsByTeam[c.team_id] ??= []).push(c.user_id);
    });

    const assigned = new Set<string>();
    const topTeams = [...teamsRaw]
      .filter((t) => !t.parent_team_id)
      .sort((a, b) => a.nome.localeCompare(b.nome));
    const groups: {
      key: string;
      label: string;
      primaryLeaderId: string | null;
      coLeaderIds: string[];
      memberIds: string[];
    }[] = [];
    for (const top of topTeams) {
      const subs = teamsRaw
        .filter((t) => t.parent_team_id === top.id)
        .sort((a, b) => a.nome.localeCompare(b.nome));
      for (const t of [top, ...subs]) {
        const coLeaderIds = (coLeaderIdsByTeam[t.id] ?? []).filter((id) => id !== t.lider_id);
        const memberIds = memberIdsByTeam[t.id] ?? [];
        if (t.lider_id) assigned.add(t.lider_id);
        coLeaderIds.forEach((id) => assigned.add(id));
        memberIds.forEach((id) => assigned.add(id));
        groups.push({
          key: t.id,
          label: t.parent_team_id ? `${top.nome} → ${t.nome}` : t.nome,
          primaryLeaderId: t.lider_id,
          coLeaderIds,
          memberIds,
        });
      }
    }
    const semEquipeIds = users.filter((u) => !assigned.has(u.id)).map((u) => u.id);
    return { groups, semEquipeIds };
  }, [teamsRaw, teamMembersRaw, coLeadersRaw, users]);

  // Filtro "Equipe" da lista (t_736d19de): mesma regra do agrupamento acima (membro, líder ou
  // líder auxiliar de equipe/subequipe), só com os dados já carregados.
  const teamIdsByUser = useMemo(
    () => teamIdsByUserFrom(teamsRaw, teamMembersRaw, coLeadersRaw),
    [teamsRaw, teamMembersRaw, coLeadersRaw],
  );
  const teamFilterOptions = useMemo(() => opcoesEquipeNovoUsuario(teamsRaw), [teamsRaw]);

  const actor: Actor = {
    userId: user?.id ?? "",
    orgId: SAME_ORG,
    roles: myRoles as ManagedRole[],
    isPlatformAdmin: isPlatformInOrg,
  };
  const decide = (
    u: AdminUser,
    action: "edit_user" | "change_email" | "reset_password" | "set_active" | "change_roles",
    role?: AppRole,
  ): Decision =>
    decideUserAction(
      actor,
      action,
      {
        userId: u.id,
        orgId: SAME_ORG,
        roles: (rolesByUser[u.id] ?? []) as ManagedRole[],
        ledByActor: (teamLeads[u.id] ?? []).includes(user?.id ?? ""),
      },
      role,
    );

  /** Alvo do diálogo "Editar dados" (botão do cartão e "Completar agora" após criar). */
  const alvoEdicao = (u: AdminUser) => ({
    id: u.id,
    email: u.email ?? "",
    nome: u.nome ?? "",
    telefone: u.telefone ?? null,
    cpf: u.cpf ?? null,
    creci: u.creci ?? null,
    remax_id: u.remax_id ?? null,
    emailLocked: !decide(u, "change_email").allowed,
    participa_sessenta: participaSessenta[u.id] === true,
    contratoEditavel:
      podeLerContratos && (rolesByUser[u.id] ?? []).some((r) => CONTRACT_ROLES.includes(r)),
  });
  // "Completar agora": quando a lista recarregada já traz a pessoa criada, abre a edição dela.
  const alvoCompletar = completarId ? users.find((u) => u.id === completarId) : undefined;
  useEffect(() => {
    if (!alvoCompletar || !registrationLoaded || !rolesByUser[alvoCompletar.id]) return;
    if (!decide(alvoCompletar, "edit_user").allowed) {
      setCompletarStatus("erro");
      return;
    }
    setCompletarId(null);
    setCompletarStatus(null);
    setContratoNaoSalvoId(null);
    setEditingUserFor(alvoEdicao(alvoCompletar));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alvoCompletar, registrationLoaded, rolesByUser]);
  /** Recarrega a lista e abre a edição da pessoa criada; se falhar, o aviso fica com "Tentar de novo". */
  const completarAgora = async (id: string) => {
    setCompletarId(id);
    // Pessoa já na lista carregada: o efeito acima abre a edição sem nova leitura.
    if (registrationLoaded && rolesByUser[id] && users.some((u) => u.id === id)) return;
    setCompletarStatus("aguardando");
    const ids = await load();
    if (!ids || !ids.has(id)) setCompletarStatus("erro");
  };

  // "Completar" da faixa de pendentes (F3 devolução 1): só abre a edição quando os papéis da
  // pessoa estão carregados e incluem um papel de contrato — senão a edição abriria SEM o bloco
  // de contrato. Sem papéis: relê a lista ("Abrindo…"); se falhar, "Tentar de novo" no cartão.
  const temPapelContrato = (id: string) =>
    (rolesByUser[id] ?? []).some((r) => CONTRACT_ROLES.includes(r));
  const [completarPendente, setCompletarPendente] = useState<{
    id: string;
    status: "abrindo" | "erro";
  } | null>(null);
  useEffect(() => {
    if (completarPendente?.status !== "abrindo") return;
    const alvo = users.find((u) => u.id === completarPendente.id);
    const papeis = rolesByUser[completarPendente.id] ?? [];
    if (!alvo || !registrationLoaded || papeis.length === 0) return;
    setCompletarPendente(null);
    // Deixou de ter papel de contrato: deixou de ser pendente; o selo some na mesma recarga.
    if (!temPapelContrato(alvo.id)) return;
    setEditingUserFor({ ...alvoEdicao(alvo), focarContrato: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completarPendente, users, rolesByUser, registrationLoaded]);
  const abrirCompletar = async (u: AdminUser) => {
    if (registrationLoaded && temPapelContrato(u.id)) {
      setCompletarPendente(null);
      setEditingUserFor({ ...alvoEdicao(u), focarContrato: true });
      return;
    }
    setCompletarPendente({ id: u.id, status: "abrindo" });
    const ids = await load();
    if (!ids || !ids.has(u.id))
      setCompletarPendente((c) => (c?.id === u.id ? { id: u.id, status: "erro" } : c));
  };

  if (!canManage)
    return (
      <p className="text-sm text-muted-foreground">
        Você não tem permissão para acessar esta página.
      </p>
    );

  // Papéis e ativação passam pelo servidor (regra única + agência); o banco barra o resto.
  const toggleRole = async (userId: string, role: AppRole, has: boolean) => {
    const motivo = askReason(`${has ? "Retirar" : "Conceder"} o papel ${ROLE_LABEL[role]}`);
    if (motivo === undefined) return;
    try {
      await setUserRoleFn({ data: { userId, role, grant: !has, motivo } });
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Não foi possível alterar o papel."));
    }
    // Papel muda quem conta como pendente (F3): relê lista e contratos juntos.
    recarregarTudo();
  };

  // Desativar sempre abre o diálogo de confirmação (na plataforma ele também pede o motivo);
  // ativar continua com um clique (na plataforma, com o motivo de sempre).
  const toggleAtivo = async (userId: string, ativo: boolean, nome: string) => {
    if (precisaConfirmarStatus(ativo)) {
      setDeactivateReason("");
      setConfirmDeactivate({ id: userId, nome });
      return;
    }
    const motivo = askReason("Ativar usuário");
    if (motivo === undefined) return;
    try {
      await setUserActiveFn({ data: { userId, ativo: true, motivo } });
      toast.success("Usuário ativado");
      recarregarTudo();
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Não foi possível alterar o status do usuário."));
    }
  };

  const confirmarDesativar = async () => {
    if (!confirmDeactivate || !podeConfirmarDesativar(inPlatform, deactivateReason)) return;
    setDeactivating(true);
    try {
      await setUserActiveFn({
        data: {
          userId: confirmDeactivate.id,
          ativo: false,
          motivo: inPlatform ? deactivateReason.trim() : null,
        },
      });
      toast.success("Usuário desativado");
      setConfirmDeactivate(null);
      recarregarTudo();
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Não foi possível alterar o status do usuário."));
    } finally {
      setDeactivating(false);
    }
  };

  // Filtra usuários visíveis: team leader vê a própria equipe + a si mesmo; gestor vê também
  // todos os corretores da imobiliária (pode editar os dados deles — decisão de 11/10/2026).
  const isGestorView = !isAdminLike && hasRole("gestor");
  const visibleUsers = isAdminLike
    ? users
    : users.filter(
        (u) =>
          u.id === user?.id ||
          (teamLeads[u.id] ?? []).includes(user?.id ?? "") ||
          (isGestorView &&
            (rolesByUser[u.id] ?? []).length > 0 &&
            (rolesByUser[u.id] ?? []).every((x) => x === "corretor")),
      );

  // Equipe em que entra o corretor cadastrado por gestor/team leader (o servidor decide o mesmo:
  // a equipe de nível 1 que ele lidera como titular; senão a mais antiga).
  const ownTeams = teamsRaw.filter((tm) => tm.lider_id === user?.id);
  const ownTeam = ownTeams.find((tm) => !tm.parent_team_id) ?? ownTeams[0] ?? null;
  const leadCreate = !isAdminLike && allowedRoles.length > 0;
  const tlWithoutTeam = leadCreate && !hasRole("gestor") && !ownTeam;

  // Ativos primeiro (por nome), inativos ficam colapsados por padrão pra não tomar conta da tela.
  const sortedUsers = [...visibleUsers].sort((a, b) => {
    if ((a.ativo === false) !== (b.ativo === false)) return a.ativo === false ? 1 : -1;
    return (a.nome || a.email || "").localeCompare(b.nome || b.email || "");
  });

  // Aviso de contrato pendente (F3, t_1252835a). Só diretoria (admin/super_admin) lê o contrato;
  // gestor/TL nem chamam a leitura (podeLerContratos). A leitura da F2 já traz só corretor, gestor
  // e team leader ativos da imobiliária atual; sem leitura OK não há faixa, filtro nem selo.
  // Durante a recarga (depois de salvar) vale a última leitura boa: a faixa não pisca nem solta o
  // filtro. Leitura com erro zera tudo (o aviso de erro com "Tentar de novo" aparece acima).
  // Ativar/desativar/mudar papel relê o contrato (recarregarTudo); enquanto essa leitura não volta,
  // a lista já recarregada tira da conta quem ficou inativo ou perdeu o papel de contrato (R6) —
  // faixa, filtro, selo e Completar mudam juntos. Papéis ainda não lidos não tiram ninguém.
  const leituraContratosBoa = podeLerContratos && contratosStatus !== "erro";
  const ativoPorId = new Map(users.map((u) => [u.id, u.ativo !== false]));
  const aindaElegivel = (id: string) => {
    if (ativoPorId.get(id) === false) return false;
    const papeis = rolesByUser[id];
    return !papeis || papeis.length === 0 || temPapelContrato(id);
  };
  const contratoPendente = (id: string) =>
    leituraContratosBoa && contratos[id]?.pendente === true && aindaElegivel(id);
  const totalPendentes = leituraContratosBoa
    ? Object.values<ContratoUsuarioLinha>(contratos).filter(
        (c) => c.pendente && aindaElegivel(c.user_id),
      ).length
    : 0;
  // Chegou a zero: a faixa e o filtro somem sozinhos e a lista volta a mostrar todos.
  const filtrandoPendentes = soPendentes && totalPendentes > 0;
  const filteredUsers = filterAdminUsers(sortedUsers, {
    search,
    role: roleFilter,
    status: statusFilter,
    rolesByUser,
    team: teamFilter,
    teamIdsByUser,
  }).filter((u) => !filtrandoPendentes || contratoPendente(u.id));
  const activeUsers = filteredUsers.filter((u) => u.ativo !== false);
  const inactiveUsers = filteredUsers.filter((u) => u.ativo === false);
  const {
    items: paginatedActiveUsers,
    currentPage,
    totalPages,
    startIndex: pageStart,
    endIndex: pageEnd,
  } = paginate(activeUsers, page, USERS_PER_PAGE);
  const usersById: Record<string, AdminUser> = {};
  users.forEach((u) => {
    usersById[u.id] = u;
  });

  const renderUserCard = (u: AdminUser, badge?: "Líder" | "Líder auxiliar") => {
    const userRoles = rolesByUser[u.id] ?? [];
    // Mesma regra do servidor (user-management-policy.ts); aqui só decide o que mostrar e explica
    // por que uma ação não está disponível. O servidor e o banco repetem a validação.
    const isSelf = u.id === user?.id;
    const dEdit = decide(u, "edit_user");
    const dReset = decide(u, "reset_password");
    const dActive = decide(u, "set_active");
    const dRoles = decide(u, "change_roles");
    // "Entrar como" nunca em super admin (o servidor também recusa administrador da plataforma).
    const canEnterAs = !(rolesByUser[u.id] ?? []).includes("super_admin");
    const canEditThis = dRoles.allowed;
    // Login só com Google (t_93e80346): "Redefinir senha" saiu da tela (o servidor também recusa).
    const canResetPassword = !LOGIN_SO_GOOGLE && dReset.allowed;
    const canEditData = dEdit.allowed && registrationLoaded;
    const canToggleActive = dActive.allowed;
    const unavailable = isSelf
      ? []
      : [
          ...new Set(
            [dEdit, ...(LOGIN_SO_GOOGLE ? [] : [dReset]), dActive, ...(isAdminLike ? [] : [dRoles])]
              .filter((d): d is Extract<Decision, { allowed: false }> => !d.allowed)
              .map((d) => d.reason),
          ),
        ];
    const isEditingRoles = editingRoles[u.id] === true;
    const ultimoAcesso = lastSignIn[u.id];
    const displayName = u.nome || u.email || u.id;
    const pendente = contratoPendente(u.id);
    const abrindoCompletar =
      completarPendente?.id === u.id && completarPendente.status === "abrindo";
    const completarFalhou =
      pendente && completarPendente?.id === u.id && completarPendente.status === "erro";
    return (
      <div
        key={u.id}
        data-usuario-card={u.id}
        className={`rounded-xl border bg-card p-4 shadow-sm transition-shadow hover:shadow-md ${u.ativo === false ? "border-dashed bg-muted/30" : ""}`}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Avatar>
              <AvatarImage src={u.avatar_url ?? undefined} alt={displayName} />
              <AvatarFallback className="bg-primary/10 text-sm font-semibold text-primary">
                {initials(displayName)}
              </AvatarFallback>
            </Avatar>
            <div>
              <div className="text-sm font-medium">
                {u.nome || u.email}
                {badge && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                    <Crown className="h-3 w-3" />
                    {badge}
                  </span>
                )}
                {u.id === user?.id && (
                  <span className="ml-2 text-xs text-muted-foreground">(você)</span>
                )}
                {u.ativo === false && (
                  <span className="ml-2 rounded bg-destructive/15 px-1.5 py-0.5 text-xs text-destructive">
                    Inativo
                  </span>
                )}
                {pendente && (
                  <span
                    data-testid="selo-contrato-pendente"
                    className="ml-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                  >
                    Contrato pendente
                  </span>
                )}
                <SeloAvisoPrazoContrato
                  avisos={avisosPrazo}
                  userId={u.id}
                  elegivel={aindaElegivel(u.id)}
                />
              </div>
              <div className="text-xs text-muted-foreground">{u.email}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                Papéis: {userRoles.map((r) => ROLE_LABEL[r]).join(", ") || "—"}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Último acesso:{" "}
                {ultimoAcesso === undefined
                  ? "…"
                  : ultimoAcesso === null
                    ? "nunca acessou"
                    : agingInfo(ultimoAcesso).label}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pendente && canEditData && (
              <Button
                className="min-h-11"
                aria-label={`Completar contrato de ${displayName}`}
                disabled={abrindoCompletar}
                onClick={() => void abrirCompletar(u)}
              >
                {abrindoCompletar ? "Abrindo…" : "Completar"}
              </Button>
            )}
            {canEditData && (
              <Button size="sm" variant="ghost" onClick={() => setEditingUserFor(alvoEdicao(u))}>
                <Pencil className="mr-1.5 h-4 w-4" />
                Editar dados
              </Button>
            )}
            {canEditThis && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditingRoles((m) => ({ ...m, [u.id]: !m[u.id] }))}
              >
                {isEditingRoles ? "Fechar" : "Editar papéis"}
              </Button>
            )}
            {isPlatformInOrg && canEnterAs && u.id !== user?.id && u.ativo !== false && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => enterAsUser(u)}
                disabled={enteringAs === u.id}
              >
                <LogIn className="mr-1.5 h-4 w-4" />
                {enteringAs === u.id ? "Entrando…" : "Entrar como usuário"}
              </Button>
            )}
            {/* Líder (F4): só onde o servidor disse que pode; nos outros casos o botão não existe. */}
            {!isPlatformInOrg && alvosLider.has(u.id) && u.id !== user?.id && u.ativo !== false && (
              <Button
                className="min-h-11 px-4"
                data-testid="entrar-como-lider"
                onClick={() => {
                  setErroEntrarLider(null);
                  setConfirmarLider(u);
                }}
                disabled={enteringAs === u.id}
              >
                <LogIn className="mr-1.5 h-4 w-4" />
                {enteringAs === u.id ? "Entrando…" : "Entrar como"}
              </Button>
            )}
            {canResetPassword && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setResetPasswordFor({
                    id: u.id,
                    email: u.email ?? "",
                    nome: u.nome ?? displayName,
                  })
                }
              >
                <KeyRound className="mr-1.5 h-4 w-4" />
                Redefinir senha
              </Button>
            )}
            {canToggleActive && (
              <Button
                size="sm"
                variant={u.ativo === false ? "default" : "outline"}
                onClick={() => toggleAtivo(u.id, u.ativo !== false, displayName)}
              >
                {u.ativo === false ? "Ativar" : "Desativar"}
              </Button>
            )}
          </div>
        </div>
        {completarFalhou && (
          <div
            role="alert"
            data-testid="completar-falhou"
            className="mb-2 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <p>Não foi possível abrir o contrato agora. Confira a internet e tente de novo.</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full sm:w-auto"
              onClick={() => void abrirCompletar(u)}
            >
              Tentar de novo
            </Button>
          </div>
        )}
        {unavailable.length > 0 && (
          <div className="mb-2 text-xs text-muted-foreground" data-testid="acoes-indisponiveis">
            Ações indisponíveis: {unavailable.join(" ")}
          </div>
        )}
        {isAdminLike && (
          <div className="text-xs text-muted-foreground">
            Líderes deste usuário:{" "}
            {(teamLeads[u.id] ?? []).length === 0
              ? "nenhum"
              : (teamLeads[u.id] ?? [])
                  .map(
                    (lid) =>
                      users.find((x) => x.id === lid)?.nome ||
                      users.find((x) => x.id === lid)?.email ||
                      lid,
                  )
                  .join(", ")}
            {" — "}
            <Link to="/equipe" className="text-primary hover:underline">
              gerenciar em Equipes →
            </Link>
          </div>
        )}
        {isEditingRoles && canEditThis && (
          <div className="mt-3 flex flex-wrap gap-1.5 border-t pt-3">
            {ROLES.filter(
              // "Administrador principal" só aparece para a plataforma ou se o usuário já o tem.
              (r) => r !== "super_admin" || isPlatformInOrg || userRoles.includes(r),
            ).map((r) => {
              const has = userRoles.includes(r);
              const d = decide(u, "change_roles", r);
              const restrict = !d.allowed;
              return (
                <Button
                  key={r}
                  size="sm"
                  variant={has ? "default" : "outline"}
                  onClick={() => toggleRole(u.id, r, has)}
                  disabled={restrict}
                  title={d.allowed ? "" : d.reason}
                >
                  {ROLE_LABEL[r]}
                </Button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Users}
        title="Usuários"
        description={
          <>
            Você gerencia somente usuários da sua agência.{" "}
            {isAdminLike
              ? 'Só o administrador principal concede ou retira papel de administrador; o papel "Administrador principal" é concedido somente pela plataforma.'
              : "Gestor cadastra corretores e edita os dados dos corretores da imobiliária; team leader cadastra e edita só corretores da própria equipe. Papéis são alterados por administradores."}{" "}
            Novas imobiliárias são cadastradas apenas pelo super-admin da plataforma.
          </>
        }
        actions={
          <>
            {/* Regras de papéis (t_37becd0c): só para administradores (Denis, 27/10/2026). */}
            {podeVerRegrasPapeis(myRoles) && (
              <Button asChild variant="outline" className="gap-2">
                <Link to="/admin/regras-papeis">
                  <ScrollText className="h-4 w-4" /> Regras de papéis
                </Link>
              </Button>
            )}
            {tlWithoutTeam && (
              <p className="max-w-xs text-xs text-muted-foreground" data-testid="tl-sem-equipe">
                Você ainda não lidera nenhuma equipe. Peça a um administrador para criar a sua
                equipe antes de cadastrar corretores.
              </p>
            )}
            {allowedRoles.length > 0 && !tlWithoutTeam && (
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button className="gap-2">
                    <UserPlus className="h-4 w-4" /> {leadCreate ? "Novo corretor" : "Novo usuário"}
                  </Button>
                </DialogTrigger>
                <NewUserDialog
                  allowedRoles={allowedRoles}
                  fixedTeamLabel={
                    leadCreate
                      ? (ownTeam?.nome ?? "Uma equipe nova, liderada por você, será criada")
                      : null
                  }
                  teamOptions={leadCreate ? [] : opcoesEquipeNovoUsuario(teamsRaw)}
                  onDone={() => {
                    setOpen(false);
                    recarregarTudo();
                  }}
                  createUserFn={createUserFn}
                  podePularContrato={isPlatformInOrg || hasRole("super_admin")}
                  onContratoNaoSalvo={setContratoNaoSalvoId}
                />
              </Dialog>
            )}
          </>
        }
      />

      {contratoNaoSalvoId && (
        <div
          role="alert"
          data-testid="contrato-nao-salvo"
          className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          {podeLerContratos ? (
            <span>
              ✓ Usuário criado, <b>mas o contrato não foi salvo</b>. Complete agora ou depois pela
              lista.
              {completarStatus === "aguardando" && (
                <span role="status" className="mt-1 block">
                  Abrindo a edição…
                </span>
              )}
              {completarStatus === "erro" && (
                <span className="mt-1 block font-medium">
                  Não deu para abrir a edição: a lista não carregou. Toque em Tentar de novo.
                </span>
              )}
            </span>
          ) : (
            <span>
              ✓ Usuário criado, <b>mas o contrato não foi salvo</b>. Avise a diretoria para
              completar.
            </span>
          )}
          <div className="flex gap-2">
            {podeLerContratos && (
              <Button
                type="button"
                className="min-h-11 flex-1"
                disabled={completarStatus === "aguardando"}
                onClick={() => void completarAgora(contratoNaoSalvoId)}
              >
                {completarStatus === "aguardando"
                  ? "Abrindo…"
                  : completarStatus === "erro"
                    ? "Tentar de novo"
                    : "Completar agora"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="min-h-11 flex-1"
              onClick={() => {
                setContratoNaoSalvoId(null);
                setCompletarId(null);
                setCompletarStatus(null);
              }}
            >
              Fechar
            </Button>
          </div>
        </div>
      )}
      {podeLerContratos && contratosStatus === "erro" && (
        <ErrorState onRetry={() => void carregarContratos()}>
          Não foi possível carregar os contratos. Os outros dados podem ser editados.
        </ErrorState>
      )}
      {totalPendentes > 0 && (
        <section
          aria-label="Contratos pendentes"
          data-testid="faixa-contrato-pendente"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <p>
            ⚠{" "}
            <b data-testid="faixa-contrato-total">
              {totalPendentes === 1
                ? "1 corretor sem data de contrato"
                : `${totalPendentes} corretores sem data de contrato`}
            </b>{" "}
            — complete para a renovação sair certa.
          </p>
          <div role="group" aria-label="Filtro de contrato" className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={filtrandoPendentes ? "outline" : "default"}
              aria-pressed={!filtrandoPendentes}
              className="min-h-11 flex-1 sm:flex-none"
              onClick={() => {
                setSoPendentes(false);
                setPage(1);
              }}
            >
              Todos
            </Button>
            <Button
              type="button"
              variant={filtrandoPendentes ? "default" : "outline"}
              aria-pressed={filtrandoPendentes}
              className="min-h-11 flex-1 sm:flex-none"
              onClick={() => {
                setSoPendentes(true);
                setPage(1);
              }}
            >
              Ver só os pendentes
            </Button>
          </div>
        </section>
      )}
      <FaixaAvisosPrazoContrato avisos={avisosPrazo} elegivel={aindaElegivel} />
      {/* Contrato do corretor v2 (F2, t_070d6985): percentual, prazo final e início — só quem cria usuário. */}
      {podeLerContratos && (
        <CompletarContratos
          db={supabase as unknown as SupabaseClient}
          aoMudar={() => {
            // Gravou (inteiro ou em parte): relê a faixa v1 e também a faixa/selo de vencimento da F3.
            void carregarContratos();
            void recarregarAvisosPrazo();
          }}
          versao={versaoCompletar}
        />
      )}
      <Card className="rounded-xl shadow-sm">
        <CardHeader className="gap-3">
          <CardTitle className="text-base">Lista de usuários</CardTitle>
          <div className="flex flex-wrap gap-2">
            <div className="relative w-full min-w-[12rem] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Buscar por nome ou e-mail"
                className="pl-9"
                placeholder="Buscar por nome ou e-mail…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <Select
              value={roleFilter}
              onValueChange={(v) => {
                setRoleFilter(v as AppRole | "todos");
                setPage(1);
              }}
            >
              <SelectTrigger aria-label="Filtrar por papel" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os papéis</SelectItem>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={statusFilter}
              onValueChange={(value) => {
                setStatusFilter(value as UserStatusFilter);
                setShowInactive(false);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-36" aria-label="Filtrar por status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                <SelectItem value="ativos">Ativos</SelectItem>
                <SelectItem value="inativos">Inativos</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={teamFilter}
              onValueChange={(value) => {
                setTeamFilter(value);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-52" aria-label="Filtrar por equipe">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TEAM_FILTER_TODAS}>Todas as equipes</SelectItem>
                <SelectItem value={TEAM_FILTER_COM}>Com equipe</SelectItem>
                <SelectItem value={TEAM_FILTER_SEM}>Sem equipe</SelectItem>
                {teamFilterOptions.length > 0 && <SelectSeparator />}
                {teamFilterOptions.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {falhaLider && (
            <div data-testid="entrar-como-lider-falha">
              <ErrorState
                retrying={perguntandoLider}
                onRetry={() => {
                  setPerguntandoLider(true);
                  setTentativaLider((n) => n + 1);
                }}
              >
                Não foi possível conferir em quem você pode entrar agora. Tente de novo.
              </ErrorState>
            </div>
          )}
          {cargaUsuarios === "erro" && (
            <ErrorState onRetry={() => void load()}>
              Não foi possível carregar os usuários. Tente de novo antes de fazer alterações.
            </ErrorState>
          )}
          {cargaUsuarios === "carregando" && sortedUsers.length === 0 && (
            <ListSkeleton rows={4} label="Carregando usuários" />
          )}
          {cargaUsuarios === "ok" && sortedUsers.length === 0 && (
            <EmptyState icon={Users}>Nenhum usuário cadastrado.</EmptyState>
          )}
          {sortedUsers.length > 0 && activeUsers.length === 0 && inactiveUsers.length === 0 && (
            <EmptyState icon={Search}>Nenhum usuário encontrado com esse filtro.</EmptyState>
          )}
          {isAdminLike ? (
            (() => {
              const activeIdSet = new Set(paginatedActiveUsers.map((u) => u.id));
              const visibleGroups = teamGroups.groups
                .map((g) => ({
                  ...g,
                  visiblePrimary:
                    g.primaryLeaderId && activeIdSet.has(g.primaryLeaderId)
                      ? g.primaryLeaderId
                      : null,
                  visibleCoLeaders: g.coLeaderIds.filter((id) => activeIdSet.has(id)),
                  visibleMembers: g.memberIds.filter((id) => activeIdSet.has(id)),
                }))
                .filter(
                  (g) =>
                    g.visiblePrimary ||
                    g.visibleCoLeaders.length > 0 ||
                    g.visibleMembers.length > 0,
                );
              const visibleSemEquipe = teamGroups.semEquipeIds.filter((id) => activeIdSet.has(id));
              return (
                <>
                  {visibleGroups.map((g) => (
                    <div key={g.key} className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {g.label}
                      </div>
                      <div className="space-y-2">
                        {g.visiblePrimary && renderUserCard(usersById[g.visiblePrimary], "Líder")}
                        {g.visibleCoLeaders.map((id) =>
                          renderUserCard(usersById[id], "Líder auxiliar"),
                        )}
                        {g.visibleMembers.map((id) => renderUserCard(usersById[id]))}
                      </div>
                    </div>
                  ))}
                  {visibleSemEquipe.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Sem equipe
                      </div>
                      <div className="space-y-2">
                        {visibleSemEquipe.map((id) => renderUserCard(usersById[id]))}
                      </div>
                    </div>
                  )}
                </>
              );
            })()
          ) : (
            <div className="space-y-3">{paginatedActiveUsers.map((u) => renderUserCard(u))}</div>
          )}
          {activeUsers.length > USERS_PER_PAGE && (
            <div className="flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Exibindo {pageStart + 1}–{pageEnd} de {activeUsers.length} usuários ativos
              </p>
              <Pagination
                className="mx-0 w-auto justify-start sm:justify-end"
                aria-label="Paginação da lista de usuários"
              >
                <PaginationContent>
                  <PaginationItem>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(currentPage - 1)}
                      disabled={currentPage === 1}
                      aria-label="Página anterior"
                    >
                      <ChevronLeft className="mr-1 h-4 w-4" />
                      Anterior
                    </Button>
                  </PaginationItem>
                  <PaginationItem>
                    <span className="px-2 text-sm text-muted-foreground" aria-live="polite">
                      Página {currentPage} de {totalPages}
                    </span>
                  </PaginationItem>
                  <PaginationItem>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setPage(currentPage + 1)}
                      disabled={currentPage === totalPages}
                      aria-label="Próxima página"
                    >
                      Próxima
                      <ChevronRight className="ml-1 h-4 w-4" />
                    </Button>
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          )}
          {statusFilter === "inativos" && inactiveUsers.length > 0 && (
            <div className="space-y-3">{inactiveUsers.map((u) => renderUserCard(u))}</div>
          )}
          {statusFilter === "todos" && inactiveUsers.length > 0 && (
            <div className="pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => setShowInactive((v) => !v)}
              >
                {showInactive
                  ? "Ocultar inativos"
                  : `Mostrar ${inactiveUsers.length} inativo${inactiveUsers.length > 1 ? "s" : ""}`}
              </Button>
              {showInactive && (
                <div className="mt-3 space-y-3">{inactiveUsers.map((u) => renderUserCard(u))}</div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={!!confirmDeactivate}
        onOpenChange={(o) => {
          if (!o && !deactivating) setConfirmDeactivate(null);
        }}
      >
        <AlertDialogContent data-testid="confirmar-desativar">
          <AlertDialogHeader>
            <AlertDialogTitle>{tituloConfirmarDesativar(confirmDeactivate?.nome)}</AlertDialogTitle>
            <AlertDialogDescription>{DESCRICAO_CONFIRMAR_DESATIVAR}</AlertDialogDescription>
          </AlertDialogHeader>
          {inPlatform && (
            <ReasonField
              id="desativar-motivo"
              value={deactivateReason}
              onChange={setDeactivateReason}
            />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deactivating}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deactivating || !podeConfirmarDesativar(inPlatform, deactivateReason)}
              onClick={(event) => {
                event.preventDefault();
                void confirmarDesativar();
              }}
            >
              {deactivating ? "Desativando…" : "Desativar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!confirmarLider}
        onOpenChange={(o) => {
          if (!o && !enteringAs) {
            setConfirmarLider(null);
            setErroEntrarLider(null);
          }
        }}
      >
        <AlertDialogContent data-testid="confirmar-entrar-como">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Entrar como {confirmarLider?.nome || "esta pessoa"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {textoConfirmarLider(confirmarLider?.nome)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {erroEntrarLider && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {erroEntrarLider}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11" disabled={!!enteringAs}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              data-testid="confirmar-entrar-como-entrar"
              disabled={!!enteringAs}
              onClick={(event) => {
                event.preventDefault();
                const alvo = confirmarLider;
                if (!alvo) return;
                setErroEntrarLider(null);
                void enterAsUser(alvo, { jaConfirmado: true });
              }}
            >
              {enteringAs ? "Entrando…" : erroEntrarLider ? "Tentar de novo" : "Entrar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!resetPasswordFor} onOpenChange={(o) => !o && setResetPasswordFor(null)}>
        {resetPasswordFor && (
          <ResetPasswordDialog
            target={resetPasswordFor}
            onDone={() => setResetPasswordFor(null)}
            resetFn={resetPasswordFn}
            requireReason={inPlatform}
          />
        )}
      </Dialog>

      <Dialog open={!!editingUserFor} onOpenChange={(o) => !o && setEditingUserFor(null)}>
        {editingUserFor && (
          <EditUserDialog
            target={editingUserFor}
            contratoInfo={
              editingUserFor.contratoEditavel
                ? {
                    status: contratosStatus,
                    linha: contratos[editingUserFor.id] ?? null,
                    onRetry: () => void carregarContratos(),
                  }
                : undefined
            }
            onDone={() => {
              setEditingUserFor(null);
              recarregarTudo();
            }}
            updateFn={updateUserFn}
            podeLimparContrato={isPlatformInOrg || hasRole("super_admin")}
            requireReason={inPlatform}
          />
        )}
      </Dialog>
    </div>
  );
}

function ResetPasswordDialog({
  target,
  onDone,
  resetFn,
  requireReason = false,
}: {
  target: { id: string; email: string; nome: string };
  onDone: () => void;
  resetFn: (args: {
    data: { userId: string; password: string; motivo?: string | null };
  }) => Promise<unknown>;
  requireReason?: boolean;
}) {
  const [password, setPassword] = useState(() => genPassword());
  const [motivo, setMotivo] = useState("");
  const [loading, setLoading] = useState(false);

  const copyCreds = async () => {
    await navigator.clipboard.writeText(`E-mail: ${target.email}\nSenha: ${password}`);
    toast.success("Credenciais copiadas");
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await resetFn({
        data: { userId: target.id, password, motivo: requireReason ? motivo.trim() : null },
      });
      toast.success(
        `Senha de ${target.nome || target.email} redefinida. Copie e envie a nova senha.`,
        {
          action: { label: "Copiar", onClick: copyCreds },
          duration: 10000,
        },
      );
      onDone();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao redefinir senha"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Redefinir senha</DialogTitle>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">
        Nova senha pra <b>{target.nome || target.email}</b>. A senha antiga deixa de funcionar, e a
        pessoa será obrigada a trocar essa senha no próximo login.
      </p>
      <form onSubmit={onSubmit} className="space-y-3">
        <div>
          <Label htmlFor="rp-pass">Nova senha</Label>
          <div className="flex gap-2">
            <Input
              id="rp-pass"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setPassword(genPassword())}
              title="Gerar senha"
              aria-label="Gerar senha"
            >
              <RefreshCcw className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={copyCreds}
              title="Copiar credenciais"
              aria-label="Copiar credenciais"
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {requireReason && <ReasonField id="rp-motivo" value={motivo} onChange={setMotivo} />}
        <DialogFooter>
          <Button type="submit" disabled={loading || (requireReason && motivo.trim().length < 5)}>
            {loading ? "Salvando…" : "Redefinir senha"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Contrato no diálogo de edição: lido à parte; ausente = quem edita não vê contrato (gestor/TL). */
type ContratoEdicaoInfo = {
  status: "carregando" | "ok" | "erro";
  linha: ContratoUsuarioLinha | null;
  onRetry: () => void;
};

function EditUserDialog({
  target,
  contratoInfo,
  onDone,
  updateFn,
  podeLimparContrato = false,
  requireReason = false,
}: {
  requireReason?: boolean;
  podeLimparContrato?: boolean;
  contratoInfo?: ContratoEdicaoInfo;
  target: {
    id: string;
    email: string;
    nome: string;
    telefone: string | null;
    cpf: string | null;
    creci: string | null;
    remax_id: string | null;
    emailLocked?: boolean;
    participa_sessenta?: boolean;
    focarContrato?: boolean;
  };
  onDone: () => void;
  updateFn: (args: {
    data: {
      userId: string;
      nome: string;
      email: string;
      telefone: string;
      cpf: string | null;
      creci: string | null;
      remax_id: string | null;
      participa_sessenta?: boolean;
      dataContrato?: string | null;
      prazoMeses?: number | null;
      motivo?: string | null;
    };
  }) => Promise<unknown>;
}) {
  const [motivo, setMotivo] = useState("");
  const [participa, setParticipa] = useState(target.participa_sessenta === true);
  const [nome, setNome] = useState(target.nome);
  const [email, setEmail] = useState(target.email);
  const [telefone, setTelefone] = useState(target.telefone ?? "");
  const [cpf, setCpf] = useState(target.cpf ?? "");
  const [creci, setCreci] = useState(target.creci ?? "");
  const [remaxId, setRemaxId] = useState(target.remax_id ?? "");
  // Contrato intocado (inclusive pendente) não vai ao servidor: editar só o telefone não reenvia
  // um contrato lido antes e não sobrescreve quem salvou depois (t_fc156fd5 devolução 1).
  const [contratoEditado, setContratoEditado] = useState<{
    data: string;
    prazo: number | null;
  } | null>(null);
  const contratoPronto = contratoInfo?.status === "ok";
  const contratoData =
    contratoEditado?.data ?? dataContratoPt(contratoInfo?.linha?.data_contrato ?? null);
  const contratoPrazo = contratoEditado
    ? contratoEditado.prazo
    : (contratoInfo?.linha?.prazo_meses ?? null);
  const contratoErro =
    contratoPronto && contratoEditado
      ? erroContrato(contratoData, contratoPrazo, !podeLimparContrato)
      : null;
  const [contratoFalhou, setContratoFalhou] = useState(false);
  // "Completar" (F3 devolução 1): se o contrato ainda estava carregando ao abrir, o cursor vai para
  // a data assim que o campo aparecer — uma vez só, sem novo toque.
  const focouContrato = useRef(false);
  useEffect(() => {
    if (!target.focarContrato || !contratoPronto || focouContrato.current) return;
    const campo = document.getElementById("eu-contrato-data");
    if (!campo) return;
    focouContrato.current = true;
    campo.focus();
    campo.scrollIntoView?.({ block: "center" });
  }, [target.focarContrato, contratoPronto]);
  const [loading, setLoading] = useState(false);
  // Data de nascimento (t_dff88e75): lida e gravada por RPC de UMA pessoa; o banco confere org e
  // papel. Se a leitura for recusada (sem permissão), o campo nem aparece.
  const [nascSalva, setNascSalva] = useState<string | null>(null);
  const [nasc, setNasc] = useState("");
  const [comemoraSalvo, setComemoraSalvo] = useState(COMEMORA_PADRAO);
  const [comemora, setComemora] = useState(COMEMORA_PADRAO);
  const [nascStatus, setNascStatus] = useState<"carregando" | "ok" | "indisponivel">("carregando");

  useEffect(() => {
    let vivo = true;
    infoNascimentoDoUsuario(target.id)
      .then(({ data: d, comemora: c }) => {
        if (!vivo) return;
        setNascSalva(d);
        setNasc(d ?? "");
        setComemoraSalvo(c);
        setComemora(c);
        setNascStatus("ok");
      })
      .catch(() => vivo && setNascStatus("indisponivel"));
    return () => {
      vivo = false;
    };
  }, [target.id]);

  const nascErro = nascStatus === "ok" ? erroCampoDataNascimento(nasc, false) : null;
  const nomeCompletoInvalido = nome.trim().split(/\s+/).filter(Boolean).length < 2;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nomeCompletoInvalido) {
      e.currentTarget.querySelector<HTMLInputElement>("#eu-nome, #nu-nome")?.focus();
      toast.error("Digite o nome completo (nome e sobrenome).");
      return;
    }
    if (nascErro || contratoErro) {
      toast.error(nascErro ?? contratoErro);
      return;
    }
    setLoading(true);
    try {
      const enviarContrato = contratoPronto && contratoEditado !== null;
      const res = (await updateFn({
        data: {
          userId: target.id,
          nome,
          email,
          telefone,
          cpf: cpf || null,
          creci: creciReal(creci), // só zeros = sem CRECI (t_77132312)
          remax_id: remaxId || null,
          participa_sessenta: participa,
          ...(enviarContrato
            ? { dataContrato: dataContratoIso(contratoData), prazoMeses: contratoPrazo }
            : {}),
          motivo: requireReason ? motivo.trim() : null,
        },
      })) as { contratoNaoSalvo?: boolean } | null;
      const novaNasc = nasc.trim() || null;
      if (
        nascStatus === "ok" &&
        (novaNasc !== nascSalva || (novaNasc !== null && comemora !== comemoraSalvo))
      ) {
        await salvarDataNascimentoDoUsuario(target.id, novaNasc, comemora);
      }
      if (res?.contratoNaoSalvo) {
        // Sucesso parcial dito com clareza; o diálogo fica aberto para tentar de novo.
        setContratoFalhou(true);
        toast.warning("Os outros dados foram salvos, mas o contrato não. Toque em Salvar de novo.");
        return;
      }
      toast.success("Dados do usuário atualizados.");
      onDone();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao atualizar usuário"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <DialogContent
      className="max-h-[90dvh] w-[calc(100vw-1rem)] overflow-y-auto p-4 sm:max-w-md sm:p-6"
      onOpenAutoFocus={(e) => {
        // "Completar" da lista (F3): abre já com o cursor na data do contrato (maquete, tela 2).
        if (!target.focarContrato) return;
        const campo = document.getElementById("eu-contrato-data");
        if (!campo) return;
        e.preventDefault();
        campo.focus();
        campo.scrollIntoView?.({ block: "center" });
      }}
    >
      <DialogHeader>
        <DialogTitle>Editar dados do usuário</DialogTitle>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">
        Corrige nome, e-mail ou telefone cadastrados errados. Mudar o e-mail também muda o login da
        pessoa.
      </p>
      <form onSubmit={onSubmit} className="space-y-3">
        <div>
          <Label htmlFor="eu-nome">Nome completo</Label>
          <Input
            id="eu-nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            required
            minLength={2}
            placeholder="Nome e sobrenome"
          />
          {nome.trim().length > 0 && nomeCompletoInvalido && (
            <p className="mt-1 text-xs text-destructive">
              Digite o nome completo (nome e sobrenome).
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="eu-email">E-mail</Label>
          <Input
            id="eu-email"
            type="email"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={target.emailLocked}
          />
          {target.emailLocked && (
            <p className="mt-1 text-xs text-muted-foreground">
              O e-mail é o login da pessoa. Você só pode trocá-lo de corretores da sua equipe.
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="eu-telefone">Telefone (WhatsApp)</Label>
          <Input
            id="eu-telefone"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
            required
            minLength={10}
            placeholder="(11) 91234-5678"
          />
        </div>
        <div>
          <Label htmlFor="eu-cpf">CPF do captador</Label>
          <Input id="eu-cpf" value={cpf} maxLength={30} onChange={(e) => setCpf(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="eu-creci">CRECI</Label>
          <Input
            id="eu-creci"
            value={creci}
            maxLength={50}
            onChange={(e) => setCreci(e.target.value)}
          />
          {creciSoZeros(creci) && (
            <p
              className="mt-1 text-xs text-amber-700 dark:text-amber-400"
              data-testid="eu-creci-zeros"
            >
              {CRECI_SO_ZEROS_AVISO}. Ao salvar, fica em branco.
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="eu-remax-id">ID RE/MAX</Label>
          <Input
            id="eu-remax-id"
            inputMode="numeric"
            placeholder="Ex.: 630601272"
            value={remaxId}
            maxLength={9}
            onChange={(e) => setRemaxId(e.target.value.replace(/\D/g, ""))}
          />
        </div>
        {nascStatus === "ok" && (
          <div data-testid="eu-nascimento-campo">
            <Label htmlFor="eu-nascimento">Data de nascimento</Label>
            <Input
              id="eu-nascimento"
              type="date"
              min={DATA_NASCIMENTO_MIN}
              max={dataNascimentoMaxima()}
              value={nasc}
              aria-invalid={Boolean(nascErro)}
              onChange={(e) => setNasc(e.target.value)}
            />
            <p
              className={`mt-1 text-xs ${nascErro ? "text-destructive" : "text-muted-foreground"}`}
            >
              {nascErro ??
                (nascSalva
                  ? "Os colegas veem só o dia e o mês. O ano fica com a pessoa e a gestão."
                  : "Ainda não preenchida. Os colegas verão só o dia e o mês.")}
            </p>
            {nasc.trim() && (
              <div className="mt-2">
                <ComemoraAniversarioCampo
                  id="eu-comemora"
                  value={comemora}
                  onChange={setComemora}
                  paraGestao
                />
              </div>
            )}
          </div>
        )}
        <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
          <div>
            <Label htmlFor="eu-sessenta">Participa do 60 Dias MAX</Label>
            <p className="mt-1 text-xs text-muted-foreground">
              Corretores só entram no 60 Dias MAX com esta opção ligada. Donos e gestores ativos
              entram sempre.
            </p>
          </div>
          <Switch id="eu-sessenta" checked={participa} onCheckedChange={setParticipa} />
        </div>
        {contratoInfo?.status === "carregando" && (
          <p className="text-sm text-muted-foreground" role="status">
            Carregando o contrato…
          </p>
        )}
        {contratoInfo?.status === "erro" && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <p>
              Não foi possível carregar o contrato. Os outros dados podem ser salvos normalmente.
            </p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full"
              onClick={contratoInfo.onRetry}
            >
              Tentar de novo
            </Button>
          </div>
        )}
        {contratoPronto && (
          <ContratoUsuarioCampos
            id="eu"
            data={contratoData}
            onData={(v) => setContratoEditado({ data: v, prazo: contratoPrazo })}
            prazo={contratoPrazo}
            onPrazo={(v) => setContratoEditado({ data: contratoData, prazo: v })}
            obrigatorio={!podeLimparContrato}
            podeLimpar={podeLimparContrato}
            onLimpar={() => setContratoEditado({ data: "", prazo: null })}
            pendenteIntocado={contratoEditado === null && !contratoInfo?.linha?.data_contrato}
            editar
          />
        )}
        {contratoFalhou && (
          <p
            role="alert"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            Os outros dados foram salvos, mas o contrato não. Toque em Salvar para tentar de novo.
          </p>
        )}
        {requireReason && <ReasonField id="eu-motivo" value={motivo} onChange={setMotivo} />}
        <DialogFooter>
          <Button
            type="submit"
            disabled={
              loading || Boolean(contratoErro) || (requireReason && motivo.trim().length < 5)
            }
          >
            {loading ? "Salvando…" : "Salvar"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Motivo obrigatório na visão da plataforma (vai para a auditoria da imobiliária). */
function ReasonField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 p-2 dark:bg-amber-950/30">
      <Label htmlFor={id}>Motivo (visão da plataforma)</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        minLength={5}
        maxLength={300}
        placeholder="Ex.: pedido do administrador da imobiliária"
      />
      <p className="mt-1 text-xs text-muted-foreground">
        Fica registrado na auditoria da imobiliária com o seu nome.
      </p>
    </div>
  );
}

function NewUserDialog({
  allowedRoles,
  fixedTeamLabel = null,
  teamOptions = [],
  onDone,
  createUserFn,
  podePularContrato = false,
  onContratoNaoSalvo,
}: {
  allowedRoles: AppRole[];
  podePularContrato?: boolean;
  /** Login criado e contrato não salvo: a página mostra o aviso com a saída certa por papel. */
  onContratoNaoSalvo?: (userId: string) => void;
  /** Gestor/team leader: papel fixo de corretor e equipe definida pelo servidor (só exibida). */
  fixedTeamLabel?: string | null;
  /** Admin/super admin: equipes e subequipes ("Mãe → Sub") para escolher já no cadastro. */
  teamOptions?: { id: string; label: string }[];
  onDone: () => void;
  createUserFn: (args: {
    data: {
      nome: string;
      email: string;
      telefone: string;
      role: AppRole;
      dataContrato?: string | null;
      prazoMeses?: number | null;
    };
  }) => Promise<unknown>;
}) {
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [telefone, setTelefone] = useState("");
  const [nasc, setNasc] = useState("");
  const [comemora, setComemora] = useState(COMEMORA_PADRAO);
  const nascErro = erroCampoDataNascimento(nasc, false);
  const [role, setRole] = useState<AppRole>(allowedRoles[0]);
  const [contratoData, setContratoData] = useState("");
  const [contratoPrazo, setContratoPrazo] = useState<number | null>(null);
  const pedeContrato = CONTRACT_ROLES.includes(role);
  const contratoErro = pedeContrato
    ? erroContrato(contratoData, contratoPrazo, !podePularContrato)
    : null;
  const [teamId, setTeamId] = useState<string>(SEM_EQUIPE);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  // Convite só com Google (t_93e80346): sem senha inicial. A pessoa entra pelo botão do Google.
  const copyCreds = async () => {
    await navigator.clipboard.writeText(
      `Acesse ${window.location.origin}/auth e clique em "Entrar com Google" usando a conta Google do e-mail ${email}.`,
    );
    toast.success("Instrução de acesso copiada");
  };

  const nomeCompletoInvalido = nome.trim().split(/\s+/).filter(Boolean).length < 2;

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nomeCompletoInvalido) {
      e.currentTarget.querySelector<HTMLInputElement>("#eu-nome, #nu-nome")?.focus();
      toast.error("Digite o nome completo (nome e sobrenome).");
      return;
    }
    // Valida a data ANTES de criar o login (senão a conta nasceria e só a data falharia).
    if (nascErro || contratoErro) {
      toast.error(nascErro ?? contratoErro);
      return;
    }
    setLoading(true);
    try {
      const created = (await createUserFn({
        data: {
          nome,
          email,
          telefone,
          role,
          ...(pedeContrato
            ? { dataContrato: dataContratoIso(contratoData), prazoMeses: contratoPrazo }
            : {}),
        },
      })) as {
        id?: string;
        contratoNaoSalvo?: boolean;
      } | null;
      if (nasc.trim() && created?.id) {
        try {
          await salvarDataNascimentoDoUsuario(created.id, nasc.trim(), comemora);
        } catch (err: unknown) {
          toast.warning(
            `Usuário criado, mas a data de nascimento não foi salva (${errorMessage(err, "erro")}). Preencha em "Editar dados".`,
          );
        }
      }
      // Equipe escolhida pelo admin (t_32d5dd75): mesma inserção da tela /equipe, sob a RLS de
      // team_members (só admin/super admin ou líder da equipe). Se falhar, o usuário fica criado.
      let equipeFalhou = false;
      if (fixedTeamLabel === null && teamId !== SEM_EQUIPE && created?.id) {
        const { error: teamErr } = await supabase
          .from("team_members")
          .insert({ team_id: teamId, membro_id: created.id });
        equipeFalhou = Boolean(teamErr);
      }
      toast.success("Usuário criado. Copie e envie a instrução de acesso pelo Google.", {
        action: { label: "Copiar", onClick: copyCreds },
        duration: 10000,
      });
      if (created?.contratoNaoSalvo && created.id) onContratoNaoSalvo?.(created.id);
      // Depois do sucesso, para o aviso ficar na frente da pilha de toasts.
      if (equipeFalhou) {
        toast.warning(
          "Usuário criado, mas não entrou na equipe escolhida. Coloque-o na equipe pela tela Equipes.",
          {
            action: { label: "Abrir Equipes", onClick: () => navigate({ to: "/equipe" }) },
            duration: 15000,
          },
        );
      }
      onDone();
    } catch (err: unknown) {
      toast.error(errorMessage(err, "Falha ao criar usuário"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <DialogContent className="max-h-[90dvh] w-[calc(100vw-1rem)] overflow-y-auto p-4 sm:max-w-md sm:p-6">
      <DialogHeader>
        <DialogTitle>Novo usuário</DialogTitle>
      </DialogHeader>
      <form onSubmit={onSubmit} className="space-y-3">
        <div>
          <Label htmlFor="nu-nome">Nome completo</Label>
          <Input
            id="nu-nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            required
            minLength={2}
            placeholder="Nome e sobrenome"
          />
          {nome.trim().length > 0 && nomeCompletoInvalido && (
            <p className="mt-1 text-xs text-destructive">
              Digite o nome completo (nome e sobrenome).
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="nu-email">E-mail</Label>
          <Input
            id="nu-email"
            type="email"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="nu-telefone">Telefone (WhatsApp)</Label>
          <Input
            id="nu-telefone"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={telefone}
            onChange={(e) => setTelefone(e.target.value)}
            required
            minLength={10}
            placeholder="(11) 91234-5678"
          />
        </div>
        <div>
          <Label htmlFor="nu-nascimento">Data de nascimento (opcional)</Label>
          <Input
            id="nu-nascimento"
            type="date"
            min={DATA_NASCIMENTO_MIN}
            max={dataNascimentoMaxima()}
            value={nasc}
            aria-invalid={Boolean(nascErro)}
            onChange={(e) => setNasc(e.target.value)}
          />
          {nascErro && <p className="mt-1 text-xs text-destructive">{nascErro}</p>}
          {nasc.trim() && (
            <div className="mt-2">
              <ComemoraAniversarioCampo
                id="nu-comemora"
                value={comemora}
                onChange={setComemora}
                paraGestao
              />
            </div>
          )}
        </div>
        <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground">
          <p className="flex-1" data-testid="acesso-google">
            Sem senha: a pessoa entra pelo botão &quot;Entrar com Google&quot;, usando a conta
            Google deste e-mail (ex.: @remax.com.br).
          </p>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={copyCreds}
            title="Copiar instrução de acesso"
            aria-label="Copiar instrução de acesso"
          >
            <Copy className="h-4 w-4" />
          </Button>
        </div>
        {fixedTeamLabel !== null ? (
          <div
            className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm"
            data-testid="cadastro-fixo"
          >
            <div>
              <span className="text-muted-foreground">Papel:</span> {ROLE_LABEL.corretor}
            </div>
            <div>
              <span className="text-muted-foreground">Equipe:</span> {fixedTeamLabel}
            </div>
          </div>
        ) : (
          <div>
            <Label>Papel</Label>
            <Select value={role} onValueChange={(v) => setRole(v as AppRole)}>
              <SelectTrigger aria-label="Papel">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {allowedRoles.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {fixedTeamLabel === null && (
          <div>
            <Label>Equipe</Label>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger aria-label="Equipe" data-testid="nu-equipe">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SEM_EQUIPE}>Sem equipe</SelectItem>
                {teamOptions.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {pedeContrato && (
          <ContratoUsuarioCampos
            id="nu"
            data={contratoData}
            onData={setContratoData}
            prazo={contratoPrazo}
            onPrazo={setContratoPrazo}
            obrigatorio={!podePularContrato}
          />
        )}
        <DialogFooter>
          <Button type="submit" disabled={loading || Boolean(contratoErro)}>
            {loading ? "Criando…" : "Criar usuário"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
