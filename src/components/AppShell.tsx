import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useAuth, ROLE_LABEL } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import {
  LogOut,
  Menu,
  ShieldAlert,
  Building2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Eye,
  Undo2,
  ChevronDown,
  ChevronUp,
  Search,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { chaveDoItem } from "@/lib/menu-favoritos";
import { BarraInferior } from "@/components/BarraInferior";
import { BuscaRapida } from "@/components/BuscaRapida";
import {
  alternarGrupo,
  GRUPOS_FECHADOS_KEY,
  grupoTemRota,
  lerGruposFechados,
  mostraBarraInferior,
} from "@/lib/telas-lote2";
import { supabase } from "@/integrations/supabase/client";
import { NotificationBell } from "@/components/NotificationBell";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  GRUPO_CONTA,
  montarMenuLateral,
  iniciaisDoEmail,
  itensDaBarra,
  type NavGroup,
  type NavItem,
} from "@/lib/menu-lateral";
import { TourPrimeiroAcesso } from "@/components/TourPrimeiroAcesso";
import { AtalhosSistemasMenu } from "@/components/AtalhosSistemasMenu";
import { atalhosSistemasMenu, type AtalhoSistema } from "@/lib/porta-sistemas";
import { sistemasLigados, type SistemaModulo } from "@/lib/hub-sistemas";
import { idDaArea, podeGravarTour } from "@/lib/tour-primeiro-acesso";
import { AjudaSugestoesBotao } from "@/components/AjudaSugestoes";
import { MuralCelebrationListener } from "@/components/mural/MuralCelebrationListener";
import { BrandHeroBackground } from "@/components/BrandHeroBackground";
import { LogoComPlaquinha } from "@/components/LogoComPlaquinha";
import type { ReactNode } from "react";
import { endOperationalImpersonation } from "@/lib/user-impersonation.functions";
import { ocultarPermissoesComoOutro } from "@/lib/bloqueio-como-outro";
import {
  AvisoVoltou30Min,
  FaixaEntrarComo,
  FaixaEntrarComoGaveta,
  useEntradaLider,
} from "@/components/FaixaEntrarComo";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { exclusiveEnabled } from "@/lib/exclusive-captures-db";
import { roomReservationEnabled } from "@/lib/room-reservation-module";
import { vouchersFotosEnabled } from "@/lib/vouchers-fotos-module";
import { ownerFeedbackEnabled } from "@/lib/owner-feedback-module";
import { portalPilotAllowed } from "@/lib/portal-pilot";
import { opportunitiesEnabled } from "@/lib/oportunidades-module";
import { leadsEnabled } from "@/lib/leads-db";
import { souDonoReativo } from "@/lib/leads-reativo-db";
import { crmEnabled } from "@/lib/crm-db";
import { locacaoEnabled, papeisLocacaoDoUsuario } from "@/lib/locacao-db";
import { escondeVendasDoMenu, semPapelDeVenda } from "@/lib/papel-locacao";
import { meuPlanoEnabled } from "@/lib/meu-plano-2027/modulo";
import { telaDaRota } from "@/lib/ajuda-max-locacao";
import { AjudaMaxLocacao } from "@/components/locacao/AjudaMaxLocacao";
import { achievementsEnabled } from "@/lib/mural-module";
import { fixedLogoForOrganization } from "@/lib/agency-letterhead";
import { contaMaxLogoutUrl } from "@/lib/dominios";
import { ConviteDepoimento } from "@/components/depoimentos/ConviteDepoimento";
import { SeletorUnidade } from "@/components/SeletorUnidade";
import { ouvirTrocaEmOutraAba } from "@/lib/unidade-ativa";
import {
  PLATFORM_PANEL_PATH,
  contextBannerText,
  exitOrganization,
  flagContextExpired,
  formatContextExpiry,
} from "@/lib/platform-context";

// Ao abrir o app, o super-admin da plataforma (fora de contexto) cai no Painel da Plataforma.
let platformLandingHandled = false;

const IS_HOMOLOG = import.meta.env.VITE_HOMOLOG_ONLY === "true";
const MENU_RECOLHIDO_KEY = "adm-max:menu-recolhido";
type AgencyBrand = { nome: string; logoUrl: string | null; color: string | null };

function SidebarNav({
  groups,
  onNavigate,
  platformAdmin,
  agencyBrand,
  collapsed = false,
  onToggleCollapsed,
  impersonationBanner,
  onVoltarLider,
  onBuscar,
  gruposFechados = [],
  onAlternarGrupo,
  pathname = "",
  atalhosSistemas = [],
}: {
  groups: NavGroup[];
  /** Atalhos Estudo/Visita/Academia logo abaixo de "Meus sistemas" (t_84e7b953). */
  atalhosSistemas?: AtalhoSistema[];
  onNavigate?: () => void;
  platformAdmin: boolean;
  agencyBrand: AgencyBrand | null;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  impersonationBanner?: ReactNode;
  /** F5: volta do líder (a mesma da faixa). */
  onVoltarLider?: () => void;
  /** Abre a busca rápida (Ctrl+K). */
  onBuscar?: () => void;
  /** Grupos fechados pelo usuário (lembrados neste navegador). */
  gruposFechados?: string[];
  onAlternarGrupo?: (label: string) => void;
  pathname?: string;
}) {
  const { user, roles, signOut, impersonation, restoreSuperAdmin, platformContext } = useAuth();
  const endImpersonationFn = useServerFn(endOperationalImpersonation);
  const lider = impersonation?.modo === "lider";

  const handleSignOut = async () => {
    // F5: o líder volta pela mesma porta da faixa (credencial de retorno, sem senha).
    if (lider && onVoltarLider) {
      onVoltarLider();
      return;
    }
    if (impersonation) {
      try {
        await endImpersonationFn({ data: { auditId: impersonation.auditId } });
      } catch (error) {
        console.error("Falha ao encerrar auditoria da impersonação", error);
      }
      try {
        await restoreSuperAdmin();
        // A volta cria sessão nova da plataforma (sem contexto de imobiliária): vai ao Painel.
        window.location.assign(PLATFORM_PANEL_PATH);
      } catch (error: unknown) {
        toast.error(errorMessage(error, "Não foi possível voltar à conta da plataforma."));
      }
      return;
    }
    await signOut();
    window.location.assign(IS_HOMOLOG ? "/auth" : contaMaxLogoutUrl());
  };

  const signOutLabel = lider
    ? "Voltar para minha conta"
    : impersonation
      ? "Voltar à plataforma"
      : IS_HOMOLOG
        ? "Sair da homologação"
        : "Sair da Conta MAX";
  const papeis = [
    IS_HOMOLOG && platformAdmin ? "Super-admin da plataforma" : null,
    roles.length > 0 ? roles.map((r) => ROLE_LABEL[r]).join(", ") : null,
    !platformAdmin && roles.length === 0 ? "Sem papel" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Com o menu recolhido, cada ícone ganha tooltip com o nome do item.
  const withTip = (label: string, node: ReactNode) =>
    collapsed ? (
      <Tooltip key={label}>
        <TooltipTrigger asChild>{node}</TooltipTrigger>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
    ) : (
      node
    );

  // Rodapé "Sua conta": itens visíveis do grupo do rodapé (Notificações fica no sino do topo).
  const itensConta = groups.filter((g) => g.rodape).flatMap(itensDaBarra);

  // Nomes longos quebram em 2 linhas em vez de cortar com "…" (t_90da7ff0).
  // Bloco Favoritos e estrela de fixar tirados a pedido de Denis (t_9806dd35); o que estava
  // guardado no navegador (adm-max:menu-favoritos) fica intacto, só não é mais exibido.
  const renderItem = (n: NavItem, onde: "grupo") => {
    const chave = chaveDoItem(n);
    const link = (
      <Link
        key={`${onde}-${chave}`}
        to={n.to}
        search={n.search}
        data-tour={onde === "grupo" && n.to === "/ajuda/wiki" ? "item-guias" : undefined}
        activeOptions={{ exact: n.to === "/" }}
        onClick={onNavigate}
        aria-label={collapsed ? n.label : undefined}
        className={`relative flex min-w-0 flex-1 touch-manipulation items-center max-md:min-h-11 rounded-md border-l-2 border-transparent py-2 text-sm leading-snug text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] hover:bg-white/15 hover:text-white ${collapsed ? "justify-center px-0" : "gap-3 pl-3 pr-8"}`}
        activeProps={{
          className: "bg-[#3453a4]/55 border-white text-white font-medium",
        }}
      >
        <n.icon className="h-4 w-4 shrink-0" aria-hidden />
        {!collapsed && <span className="min-w-0 flex-1 break-words">{n.label}</span>}
      </Link>
    );
    return withTip(n.label, link);
  };

  return (
    <TooltipProvider delayDuration={150}>
      <div className="relative z-10 flex h-full min-h-0 flex-col">
        {impersonationBanner}
        <div
          className={`flex items-center gap-2 border-b border-white/10 py-4 ${collapsed ? "flex-col px-2" : "px-5"}`}
          style={IS_HOMOLOG && agencyBrand?.color ? { borderColor: agencyBrand.color } : undefined}
        >
          {/* Logo escuro some no azul-marinho: plaquinha clara automática (t_331aa14e). */}
          <LogoComPlaquinha
            src={agencyBrand?.logoUrl ?? "/remax-icon.png"}
            alt={agencyBrand?.logoUrl ? `Logo ${agencyBrand.nome}` : "RE/MAX"}
            fundo="escuro"
            className="h-8 w-8 shrink-0 object-contain"
            plaquinhaClassName="p-1"
          />
          {!collapsed && (
            <div className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-semibold tracking-tight">
                {IS_HOMOLOG ? "ADM MAX · Homologação" : "ADM MAX"}
              </span>
              <span className="block truncate text-xs text-white/70">
                {platformAdmin && !platformContext
                  ? "Plataforma"
                  : (agencyBrand?.nome ?? (IS_HOMOLOG ? "Agência não identificada" : "\u00a0"))}
              </span>
            </div>
          )}
          {onToggleCollapsed &&
            withTip(
              "Expandir menu",
              <button
                type="button"
                onClick={onToggleCollapsed}
                aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
                aria-expanded={!collapsed}
                title={collapsed ? undefined : "Recolher menu"}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/5 text-white/80 hover:bg-white/15 hover:text-white"
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>,
            )}
        </div>
        {/* Multiunidade (t_bd292506): só aparece para quem tem 2+ unidades ativas. */}
        {!collapsed && !impersonation && (
          <SeletorUnidade
            userId={user?.id ?? null}
            emContextoPlataforma={Boolean(platformContext)}
          />
        )}
        {onBuscar &&
          withTip(
            "Buscar tela (Ctrl+K)",
            <div className={collapsed ? "px-2 pt-3" : "px-3 pt-3"}>
              <button
                type="button"
                onClick={onBuscar}
                data-testid="menu-buscar"
                aria-label={collapsed ? "Buscar tela (Ctrl+K)" : undefined}
                aria-keyshortcuts="Control+K"
                className={`flex h-9 w-full items-center rounded-md border border-white/15 bg-white/5 text-sm text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${collapsed ? "justify-center" : "gap-2 px-3"}`}
              >
                <Search className="h-4 w-4 shrink-0" aria-hidden />
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left">Buscar tela…</span>
                    <kbd className="hidden rounded border border-white/20 px-1.5 font-mono text-[10px] text-white/70 md:inline">
                      Ctrl K
                    </kbd>
                  </>
                )}
              </button>
            </div>,
          )}
        <nav
          aria-label="Menu principal"
          className={`min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-3 ${collapsed ? "px-2" : "px-3"}`}
        >
          {groups.map((group) => {
            if (group.rodape) return null;
            const visible = itensDaBarra(group);
            if (visible.length === 0) return null;
            // Grupo recolhível (t_29b7cd5e): lembra a escolha; o grupo da página aberta fica sempre aberto.
            const podeFechar = Boolean(group.label && onAlternarGrupo && !collapsed);
            const fechado =
              podeFechar && gruposFechados.includes(group.label!) && !grupoTemRota(group, pathname);
            const idLista = `menu-grupo-${idDaArea(group.label)}`;
            return (
              <div
                key={group.label ?? "principal"}
                className="space-y-0.5"
                data-tour={`area-${idDaArea(group.label)}`}
              >
                {group.label &&
                  (collapsed ? (
                    <div className="mx-2 mb-1 border-t border-white/10" aria-hidden />
                  ) : podeFechar ? (
                    <button
                      type="button"
                      onClick={() => onAlternarGrupo!(group.label!)}
                      aria-expanded={!fechado}
                      aria-controls={idLista}
                      data-testid={`menu-grupo-botao-${idDaArea(group.label)}`}
                      className="group/titulo flex w-full items-center gap-1.5 rounded px-3 pb-1 text-left text-[10px] font-semibold uppercase tracking-[0.18em] text-white/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                    >
                      <span className="min-w-0 flex-1 truncate">{group.label}</span>
                      {group.restricted && (
                        <span className="inline-flex items-center gap-0.5 normal-case tracking-normal text-amber-300/90">
                          <Lock className="h-2.5 w-2.5" aria-hidden />
                          restrito
                        </span>
                      )}
                      {fechado && (
                        <span className="rounded-full bg-white/10 px-1.5 text-[10px] normal-case tracking-normal text-white/70">
                          {visible.length}
                        </span>
                      )}
                      <ChevronDown
                        className={`h-3 w-3 shrink-0 transition-transform ${fechado ? "-rotate-90" : ""}`}
                        aria-hidden
                      />
                    </button>
                  ) : (
                    <p className="flex items-center gap-1.5 px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/65">
                      {group.label}
                      {group.restricted && (
                        <span className="inline-flex items-center gap-0.5 normal-case tracking-normal text-amber-300/90">
                          <Lock className="h-2.5 w-2.5" aria-hidden />
                          restrito
                        </span>
                      )}
                    </p>
                  ))}
                <div id={idLista} hidden={fechado} className="space-y-0.5">
                  {visible.map((n) =>
                    n.to === "/meus-sistemas" && atalhosSistemas.length > 0 ? (
                      <div key="meus-sistemas-com-atalhos" className="space-y-0.5">
                        {renderItem(n, "grupo")}
                        <AtalhosSistemasMenu
                          atalhos={atalhosSistemas}
                          collapsed={collapsed}
                          onNavigate={onNavigate}
                          withTip={withTip}
                        />
                      </div>
                    ) : (
                      renderItem(n, "grupo")
                    ),
                  )}
                </div>
              </div>
            );
          })}
        </nav>
        <div className={`border-t border-white/10 text-xs ${collapsed ? "p-2" : "p-3"}`}>
          {/* Rodapé "Sua conta" (t_90da7ff0): abre pelo nome do usuário. */}
          <DropdownMenu>
            {withTip(
              `${user?.email ?? ""}${papeis ? ` — ${papeis}` : ""}`,
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="menu-conta"
                  data-tour={`area-${idDaArea(GRUPO_CONTA)}`}
                  aria-label={collapsed ? `Sua conta: ${user?.email ?? ""}` : undefined}
                  className={`flex w-full items-center gap-2 rounded-md text-left text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${collapsed ? "justify-center p-0" : "p-1.5"} ${impersonation ? "bg-[#7f1d1d]/70" : ""}`}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#3453a4] text-[11px] font-semibold">
                    {iniciaisDoEmail(user?.email)}
                  </span>
                  {!collapsed && (
                    <>
                      <span className="min-w-0 flex-1">
                        <span
                          className="block truncate font-medium text-white"
                          title={user?.email ?? undefined}
                        >
                          {user?.email}
                        </span>
                        {papeis && (
                          <span className="block truncate text-white/70" title={papeis}>
                            {papeis}
                          </span>
                        )}
                      </span>
                      <ChevronUp className="h-4 w-4 shrink-0 text-white/70" aria-hidden />
                    </>
                  )}
                </button>
              </DropdownMenuTrigger>,
            )}
            <DropdownMenuContent
              side={collapsed ? "right" : "top"}
              align={collapsed ? "end" : "start"}
              className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-56"
              data-testid="menu-conta-opcoes"
            >
              {itensConta.map((n) => (
                <DropdownMenuItem key={chaveDoItem(n)} asChild>
                  <Link to={n.to} search={n.search} onClick={onNavigate} className="cursor-pointer">
                    <n.icon aria-hidden />
                    {n.label}
                  </Link>
                </DropdownMenuItem>
              ))}
              {itensConta.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                onSelect={() => void handleSignOut()}
                className={`cursor-pointer ${impersonation ? "text-red-700" : ""}`}
              >
                <LogOut aria-hidden />
                {signOutLabel}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </TooltipProvider>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const {
    user,
    roles,
    impersonation,
    restoreSuperAdmin,
    platformAdmin,
    platformContext,
    platformReady,
    loading,
  } = useAuth();
  const userId = user?.id;
  const contextOrgId = platformContext?.organizationId ?? null;
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [buscaAberta, setBuscaAberta] = useState(false);
  // Grupos do menu fechados pelo usuário (t_29b7cd5e); guardado neste navegador.
  const [gruposFechados, setGruposFechados] = useState<string[]>([]);
  useEffect(() => {
    try {
      setGruposFechados(lerGruposFechados(window.localStorage.getItem(GRUPOS_FECHADOS_KEY)));
    } catch {
      /* navegador sem localStorage: tudo aberto */
    }
  }, []);
  const alternarGrupoMenu = (label: string) => {
    setGruposFechados((atual) => {
      const novo = alternarGrupo(atual, label);
      try {
        window.localStorage.setItem(GRUPOS_FECHADOS_KEY, JSON.stringify(novo));
      } catch {
        /* ignora */
      }
      return novo;
    });
  };
  // Menu recolhido (só ícones) no desktop; preferência guardada neste navegador.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(MENU_RECOLHIDO_KEY) === "1");
    } catch {
      /* navegador sem localStorage: fica expandido */
    }
  }, []);
  const toggleCollapsed = () => {
    setCollapsed((atual) => {
      const novo = !atual;
      try {
        window.localStorage.setItem(MENU_RECOLHIDO_KEY, novo ? "1" : "0");
      } catch {
        /* ignora */
      }
      return novo;
    });
  };
  const [exclusiveVisible, setExclusiveVisible] = useState(false);
  const [roomVisible, setRoomVisible] = useState(false);
  const [fotosVisible, setFotosVisible] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [portaisVisible, setPortaisVisible] = useState(false);
  const [opportunitiesVisible, setOpportunitiesVisible] = useState(false);
  const [achievementsVisible, setAchievementsVisible] = useState(false);
  const [leadsVisible, setLeadsVisible] = useState(false);
  const [crmVisible, setCrmVisible] = useState(false);
  const [reativacaoVisible, setReativacaoVisible] = useState(false);
  const [locacaoVisible, setLocacaoVisible] = useState(false);
  const [meuPlanoVisible, setMeuPlanoVisible] = useState(false);
  // Sistemas ligados na imobiliária: mesma leitura e regra dos cartões de "Meus sistemas" (t_84e7b953).
  const [sistemasOn, setSistemasOn] = useState<ReadonlySet<SistemaModulo> | null>(null);
  // Módulos já lidos: o tour só monta os passos com o menu completo.
  const [modulosProntos, setModulosProntos] = useState(false);
  const [agencyBrand, setAgencyBrand] = useState<AgencyBrand | null>(null);
  // Super-admin da PLATAFORMA (Denis) — diferente do super_admin de agência. Vem do useAuth e
  // só controla a tela; a rota, o servidor e as RPCs platform_* repetem a verificação.
  // No contexto de uma imobiliária, current_org_id() já devolve a imobiliária do contexto.
  useEffect(() => {
    let alive = true;
    setAgencyBrand(null);
    setModulosProntos(false);
    void Promise.allSettled([
      exclusiveEnabled().then((enabled) => {
        if (alive) setExclusiveVisible(enabled);
      }),
      roomReservationEnabled().then((enabled) => {
        if (alive) setRoomVisible(enabled);
      }),
      vouchersFotosEnabled().then((enabled) => {
        if (alive) setFotosVisible(enabled);
      }),
      ownerFeedbackEnabled().then((enabled) => {
        if (alive) setFeedbackVisible(enabled);
      }),
      // t_b76e1142/t_57203a51: "Conexões dos portais" só para o admin da própria imobiliária (erro = esconde).
      portalPilotAllowed().then((ok) => {
        if (alive) setPortaisVisible(ok);
      }),
      opportunitiesEnabled().then((enabled) => {
        if (alive) setOpportunitiesVisible(enabled);
      }),
      achievementsEnabled().then((enabled) => {
        if (alive) setAchievementsVisible(enabled);
      }),
      leadsEnabled().then((enabled) => {
        if (alive) setLeadsVisible(enabled);
      }),
      // t_a740a3a1: item "Reativação" só para o dono do Reativo (o banco responde; erro = não).
      souDonoReativo().then((dono) => {
        if (alive) setReativacaoVisible(dono);
      }),
      crmEnabled().then((enabled) => {
        if (alive) setCrmVisible(enabled);
      }),
      locacaoEnabled().then((enabled) => {
        if (alive) setLocacaoVisible(enabled);
      }),
      meuPlanoEnabled().then((enabled) => {
        if (alive) setMeuPlanoVisible(enabled);
      }),
      sistemasLigados().then((r) => {
        if (alive) setSistemasOn(r);
      }),
    ]).then(() => {
      if (alive) setModulosProntos(true);
    });
    if (userId) {
      // A agência vem do JWT no banco, nunca de um seletor do navegador.
      supabase.rpc("current_org_id").then(async ({ data: orgId, error }) => {
        if (error || !orgId) return;
        const { data: org, error: orgError } = await supabase
          .from("organizations")
          .select("nome, logo_path, cor_primaria")
          .eq("id", orgId)
          .maybeSingle();
        if (!alive || orgError || !org) return;
        setAgencyBrand({
          nome: org.nome,
          logoUrl: org.logo_path
            ? supabase.storage.from("organization-logos").getPublicUrl(org.logo_path).data.publicUrl
            : fixedLogoForOrganization(orgId),
          color: org.cor_primaria,
        });
      });
    }
    return () => {
      alive = false;
    };
  }, [userId, contextOrgId]);
  const router = useRouter();
  const pathname = useRouterState({ select: (st) => st.location.pathname });
  const [leavingContext, setLeavingContext] = useState(false);

  // Multiunidade (t_bd292506): a unidade é da sessão de login (todas as abas). Se outra aba trocar,
  // esta recarrega já na unidade nova, sem mostrar nem gravar dados da anterior.
  useEffect(() => ouvirTrocaEmOutraAba(() => window.location.assign("/dashboard")), []);

  useEffect(() => {
    if (!platformReady || platformLandingHandled || !userId) return;
    platformLandingHandled = true;
    if (platformAdmin && !platformContext && pathname === "/dashboard") {
      router.navigate({ to: PLATFORM_PANEL_PATH, replace: true });
    }
  }, [platformReady, platformAdmin, platformContext, pathname, router, userId]);

  // Sair → RPC de saída → recarrega tudo já no Painel (nenhum dado da imobiliária fica na tela).
  const leavePlatformContext = async (expired = false) => {
    if (leavingContext) return;
    setLeavingContext(true);
    if (expired && platformContext) flagContextExpired(platformContext.organizationName);
    try {
      await exitOrganization();
    } catch (error: unknown) {
      if (!expired) {
        toast.error(errorMessage(error, "Não foi possível sair da imobiliária."));
        setLeavingContext(false);
        return;
      }
    }
    window.location.assign(PLATFORM_PANEL_PATH);
  };

  // A sessão de contexto expira em 8h (o banco para de valer sozinho): volta ao painel com aviso.
  const contextExpiresAt = platformContext?.expiresAt ?? null;
  useEffect(() => {
    if (!contextExpiresAt) return;
    const ms = Date.parse(contextExpiresAt) - Date.now();
    const t = window.setTimeout(() => void leavePlatformContext(true), Math.max(ms, 0));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextExpiresAt]);

  // t_7f6ba4f8: quem é da Locação (gestora/contratos/vistoria) e não tem papel de venda não vê "Vendas"
  // nem "Vendas por região". Só consulta os papéis da Locação quando o módulo está ligado e a pessoa
  // não tem papel de venda; qualquer falha deixa o menu completo.
  const [ocultarVendas, setOcultarVendas] = useState(false);
  const chaveRoles = roles.join(",");
  useEffect(() => {
    let alive = true;
    setOcultarVendas(false);
    if (!userId || !locacaoVisible || roles.length === 0 || !semPapelDeVenda(roles)) return;
    void papeisLocacaoDoUsuario().then((papeis) => {
      if (alive) setOcultarVendas(escondeVendasDoMenu(roles, papeis));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, contextOrgId, locacaoVisible, chaveRoles]);

  const topBar = Boolean(impersonation || platformContext);
  // F5: entrada de LÍDER (gestor/TL) tem faixa própria (2 linhas no celular); a da plataforma não muda.
  const entradaLider = impersonation?.modo === "lider" ? impersonation : null;
  const faixaLider = useEntradaLider(entradaLider);
  const endImpersonationFn = useServerFn(endOperationalImpersonation);

  const leaveImpersonation = async () => {
    if (!impersonation) return;
    try {
      await endImpersonationFn({ data: { auditId: impersonation.auditId } });
    } catch (error) {
      console.error("Falha ao encerrar auditoria da impersonação", error);
    }
    try {
      await restoreSuperAdmin();
      // A volta cria sessão nova da plataforma (sem contexto de imobiliária): vai ao Painel.
      window.location.assign(PLATFORM_PANEL_PATH);
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Não foi possível voltar à conta da plataforma."));
    }
  };

  // F6: com sessão "como outro" (líder ou plataforma), usuários/permissões somem do menu; sem sessão, igual.
  const navGroups: NavGroup[] = ocultarPermissoesComoOutro(
    montarMenuLateral({
      roles,
      platformAdmin,
      exclusiveVisible,
      roomVisible,
      feedbackVisible,
      opportunitiesVisible,
      achievementsVisible,
      leadsVisible,
      reativacaoVisible,
      crmVisible,
      fotosVisible,
      carreiraVisible: exclusiveVisible,
      locacaoVisible,
      meuPlanoVisible,
      inPlatformContext: Boolean(platformContext),
      ocultarVendas,
      portaisVisible,
    }),
    Boolean(impersonation),
  );
  const atalhosSistemas = atalhosSistemasMenu(sistemasOn);
  const unread = useUnreadNotifications();
  // Barra inferior do celular (t_29b7cd5e): some nas telas que já têm barra própria embaixo.
  const barraInferior = mostraBarraInferior(pathname);
  // Na sessão "Ver como" os papéis carregados já são os da pessoa vista.
  const papelVerComo = roles.map((r) => ROLE_LABEL[r]).join(", ");
  // Dentro da gaveta do celular a faixa "Ver como" fica no topo do próprio menu.
  const drawerImpersonationBanner = entradaLider ? (
    <FaixaEntrarComoGaveta
      entrada={entradaLider}
      restante={faixaLider.restante}
      voltando={faixaLider.voltando}
      onVoltar={faixaLider.voltar}
    />
  ) : impersonation ? (
    <div
      role="status"
      data-testid="impersonation-banner-drawer"
      className="flex flex-col gap-2 bg-red-700 px-4 py-3 pr-10 text-sm font-semibold text-white"
    >
      <span className="flex items-start gap-2">
        <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          Você está vendo como {impersonation.targetName}
          {papelVerComo ? ` (${papelVerComo})` : ""}
        </span>
      </span>
      <Button
        size="sm"
        variant="secondary"
        className="w-full bg-white text-red-800 hover:bg-red-50"
        onClick={leaveImpersonation}
      >
        <Undo2 className="h-4 w-4" aria-hidden />
        Voltar à plataforma
      </Button>
    </div>
  ) : null;

  // print:min-h-0 — sem isso essa div ficava reservando uma tela cheia de altura vazia na
  // impressão (o menu lateral/cabeçalho já somem com print:hidden, mas o min-h-screen continua
  // valendo pro wrapper), empurrando o conteúdo real (ex.: modal Visão geral) pra segunda página,
  // com a primeira saindo em branco.
  return (
    <div className="min-h-screen bg-background print:min-h-0">
      <a
        href="#conteudo-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[110] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-foreground focus:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary print:hidden"
      >
        Pular para o conteúdo
      </a>
      {platformContext && !impersonation && (
        <div
          role="status"
          aria-live="polite"
          data-testid="platform-context-banner"
          className="fixed inset-x-0 top-0 z-[100] flex flex-wrap items-center justify-center gap-3 bg-amber-400 px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-center text-sm font-semibold text-amber-950 shadow-lg print:hidden"
        >
          <span
            className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-amber-950"
            aria-hidden
          />
          <Building2 className="h-4 w-4" aria-hidden />
          <span>
            {contextBannerText(platformContext)} — visão da plataforma, como administrador (acesso
            expira às {formatContextExpiry(platformContext)})
          </span>
          <Button
            size="sm"
            variant="secondary"
            className="bg-amber-950 text-white hover:bg-amber-900"
            disabled={leavingContext}
            onClick={() => void leavePlatformContext()}
          >
            {leavingContext ? "Saindo…" : "Sair"}
          </Button>
        </div>
      )}
      {entradaLider && (
        <FaixaEntrarComo
          entrada={entradaLider}
          restante={faixaLider.restante}
          voltando={faixaLider.voltando}
          onVoltar={faixaLider.voltar}
        />
      )}
      {impersonation && !entradaLider && (
        <div
          role="status"
          data-testid="impersonation-banner"
          className="fixed inset-x-0 top-0 z-[100] flex h-[calc(3rem+env(safe-area-inset-top))] items-center justify-center gap-2 bg-red-700 px-3 pt-[env(safe-area-inset-top)] text-sm font-semibold text-white shadow-lg md:gap-3 md:px-4 print:hidden"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
          {/* Uma linha só, em qualquer largura: a faixa ocupa exatamente os 48px reservados (pt-12). */}
          <span className="min-w-0 truncate">
            <span className="hidden sm:inline">Você está vendo como </span>
            <span className="sm:hidden">Vendo como </span>
            <span className="underline">{impersonation.targetName}</span>
            {papelVerComo ? ` (${papelVerComo})` : ""}
            <span className="hidden lg:inline"> — as ações alteram dados reais.</span>
          </span>
          <Button
            size="sm"
            variant="secondary"
            className="shrink-0 bg-white text-red-800 hover:bg-red-50"
            onClick={leaveImpersonation}
            aria-label="Voltar à plataforma"
          >
            <Undo2 className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Voltar à plataforma</span>
            <span className="sm:hidden">Voltar</span>
          </Button>
        </div>
      )}
      <aside
        className={`fixed inset-y-0 left-0 hidden flex-col overflow-hidden border-r border-white/10 text-white transition-[width] duration-200 md:flex print:hidden ${collapsed ? "w-16" : "w-64"} ${entradaLider ? "pt-[var(--faixa-lider-h,calc(3rem+env(safe-area-inset-top)))]" : topBar ? "pt-[calc(3rem+env(safe-area-inset-top))]" : ""}`}
      >
        <BrandHeroBackground />
        <div className="pointer-events-none absolute inset-0 z-[1] bg-[#030a23]/85" />
        <SidebarNav
          groups={navGroups}
          platformAdmin={platformAdmin}
          agencyBrand={agencyBrand}
          onVoltarLider={faixaLider.voltar}
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
          onBuscar={() => setBuscaAberta(true)}
          gruposFechados={gruposFechados}
          onAlternarGrupo={alternarGrupoMenu}
          pathname={pathname}
          atalhosSistemas={atalhosSistemas}
        />
      </aside>

      <header
        data-testid="cabecalho-celular"
        // Área segura (t_1ebe1a47): no app da tela inicial a página vai até o topo do aparelho; o
        // padding empurra título e botões para baixo do relógio/bateria e o fundo branco do
        // cabeçalho cobre a barra de status (ícones escuros, legíveis). No navegador comum o
        // env() vale 0 e nada muda.
        className={`sticky z-30 flex items-center justify-between gap-2 border-b bg-background pb-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] md:hidden print:hidden ${entradaLider ? "top-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))] pt-3" : topBar ? "top-[calc(3rem+env(safe-area-inset-top))] pt-3" : "top-0 pt-[calc(0.75rem+env(safe-area-inset-top))]"}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <img
            src={agencyBrand?.logoUrl ?? "/remax-icon.png"}
            alt={agencyBrand?.logoUrl ? `Logo ${agencyBrand.nome}` : "RE/MAX"}
            className="h-7 w-7 shrink-0 object-contain"
          />
          <span className="line-clamp-2 min-w-0 font-semibold leading-tight tracking-tight">
            {IS_HOMOLOG
              ? platformAdmin && !platformContext
                ? "ADM MAX · Plataforma"
                : (agencyBrand?.nome ?? "ADM MAX · Homologação")
              : platformAdmin && !platformContext
                ? "ADM MAX · Plataforma"
                : agencyBrand?.nome
                  ? `ADM MAX · ${agencyBrand.nome}`
                  : "ADM MAX"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span data-tour="ajuda-celular" className="inline-flex">
            <AjudaSugestoesBotao compacto />
          </span>
          <NotificationBell />
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir menu"
              data-tour="menu-celular"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <SheetContent
              side="left"
              className={`w-80 max-w-[88vw] overflow-hidden border-0 p-0 text-white [&>button]:z-20 [&>button]:text-white ${entradaLider ? "pt-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))] [&>button]:top-[calc(var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))+1rem)]" : topBar ? "pt-[calc(3rem+env(safe-area-inset-top))] [&>button]:top-[calc(4rem+env(safe-area-inset-top))]" : "pt-[env(safe-area-inset-top)]"} pb-[env(safe-area-inset-bottom)]`}
            >
              <BrandHeroBackground />
              <div className="pointer-events-none absolute inset-0 z-[1] bg-[#030a23]/85" />
              <SheetTitle className="sr-only">Menu de navegação</SheetTitle>
              <SheetDescription className="sr-only">Links de navegação do portal</SheetDescription>
              <SidebarNav
                groups={navGroups}
                platformAdmin={platformAdmin}
                agencyBrand={agencyBrand}
                impersonationBanner={drawerImpersonationBanner}
                onVoltarLider={faixaLider.voltar}
                onNavigate={() => setMobileNavOpen(false)}
                onBuscar={() => {
                  setMobileNavOpen(false);
                  setBuscaAberta(true);
                }}
                gruposFechados={gruposFechados}
                onAlternarGrupo={alternarGrupoMenu}
                pathname={pathname}
                atalhosSistemas={atalhosSistemas}
              />
            </SheetContent>
          </Sheet>
        </div>
      </header>

      <main
        id="conteudo-principal"
        tabIndex={-1}
        className={`transition-[padding] duration-200 print:pl-0 ${collapsed ? "md:pl-16" : "md:pl-64"} ${entradaLider ? "pt-[var(--faixa-lider-h,calc(5.75rem+env(safe-area-inset-top)))]" : topBar ? "pt-[calc(3rem+env(safe-area-inset-top))]" : ""} ${barraInferior ? "max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-[env(safe-area-inset-bottom)]" : "pb-[env(safe-area-inset-bottom)]"}`}
      >
        <div className="mx-auto max-w-6xl p-4 md:p-8 print:max-w-none print:p-0">
          <div className="mb-4 hidden items-center justify-end gap-2 md:flex print:hidden">
            <span data-tour="ajuda-computador" className="inline-flex">
              <AjudaSugestoesBotao />
            </span>
            <NotificationBell />
          </div>
          <AvisoVoltou30Min />
          {children}
        </div>
      </main>
      {barraInferior && (
        <BarraInferior
          groups={navGroups}
          pathname={pathname}
          unread={unread}
          onMais={() => setMobileNavOpen(true)}
        />
      )}
      <BuscaRapida groups={navGroups} open={buscaAberta} onOpenChange={setBuscaAberta} />
      <MuralCelebrationListener />
      <ConviteDepoimento />
      {/* Ajuda MAX (t_b037935e): só em /locacoes, com Locação + chave ajuda_max_locacao (o banco confere). */}
      {locacaoVisible && telaDaRota(pathname) && <AjudaMaxLocacao />}
      <TourPrimeiroAcesso
        userId={userId}
        groups={navGroups}
        pronto={!loading && platformReady && modulosProntos && roles.length > 0}
        podeGravar={podeGravarTour({
          impersonando: Boolean(impersonation),
          emVisaoDaPlataforma: Boolean(platformContext),
          platformAdmin,
        })}
      />
    </div>
  );
}
