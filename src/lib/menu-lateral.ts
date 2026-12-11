import {
  Home,
  Handshake,
  FileSignature,
  Map as MapIcon,
  MapPinned,
  MessageSquareText,
  Link2,
  Gauge,
  LayoutDashboard,
  UsersRound,
  CalendarDays,
  TrendingUp,
  CheckCircle2,
  Landmark,
  Percent,
  BarChart3,
  Wallet,
  Bell,
  ShieldCheck,
  LifeBuoy,
  UserCog,
  Compass,
  Building2,
  Store,
  Settings2,
  Signature,
  Building,
  Users,
  Network,
  Inbox,
  MessageSquareQuote,
  Radar,
  Trophy,
  Sprout,
  BookOpen,
  Contact,
  KanbanSquare,
  Workflow,
  HeartPulse,
  Printer,
  Camera,
  KeyRound,
  AppWindow,
  GalleryHorizontal,
  Target,
  Warehouse,
  RotateCcw,
  CreditCard,
} from "lucide-react";
import { podeAtenderLeads, podeVerPainelLeads } from "@/lib/leads";
import { podeAcessarCentralFinanceira } from "@/lib/financeiro-dashboard-calc";
import { podeVerOcorrenciasConcluidas } from "@/lib/ocorrencias-concluidas";
import { podeAcessarVendasPorRegiao } from "@/lib/vendas-por-regiao";
import { podeAcessarPainelEquipe } from "@/lib/painel-equipe-calc";
import { podeVerMinhaCarreira, podeVerMinhaImobiliaria } from "@/lib/minha-imobiliaria/acesso";
import { ehSoFotografo } from "@/lib/fotografo";
import { ehSoLocacao } from "@/lib/papel-locacao";

// Menu lateral agrupado (maquete aprovada por Denis em 12/10/2026, card t_7f4f77c8; reorganizado
// pela maquete t_e42c08ff, card t_90da7ff0, 29/11/2026). Só organiza: cada condição `show` é a
// MESMA de antes (menu-lateral.test.ts compara com a cópia congelada em __fixtures__). Rotas, RLS
// e as verificações de servidor continuam sendo a proteção real.

export type NavItem = {
  to: string;
  label: string;
  icon: typeof Home;
  show: boolean;
  /** Query da rota (ex.: aba da tela /fotografo). Ausente = sem query. */
  search?: Record<string, string>;
  /** Continua na lista (Ctrl+K, barra inferior), mas a barra lateral não desenha (ex.: Notificações = sino do topo). */
  foraDoMenu?: boolean;
};
export type NavGroup = {
  label?: string;
  items: NavItem[];
  restricted?: boolean;
  /** Grupo da conta: fica no rodapé, aberto pelo nome do usuário (não entra na lista de grupos). */
  rodape?: boolean;
};

/** Nome do grupo do rodapé (conta do usuário). */
export const GRUPO_CONTA = "Sua conta";

export type MenuContexto = {
  roles: readonly string[];
  platformAdmin: boolean;
  exclusiveVisible: boolean;
  roomVisible: boolean;
  feedbackVisible: boolean;
  /** Módulo Oportunidades ligado na imobiliária (opcional: ausente = desligado). */
  opportunitiesVisible?: boolean;
  /** Módulo Mural de Conquistas ligado na imobiliária (opcional: ausente = desligado). */
  achievementsVisible?: boolean;
  /** Módulo Leads (piloto t_2472761a) ligado na imobiliária (opcional: ausente = desligado). */
  leadsVisible?: boolean;
  /** Dono do Reativo (t_a740a3a1): o banco respondeu lead_reativo_sou_dono = true (ausente = não). */
  reativacaoVisible?: boolean;
  /** Módulo CRM (dois funis, t_188fb282) ligado: crm E leads (opcional: ausente = desligado). */
  crmVisible?: boolean;
  /** Módulo "Agendar fotos" (vouchers_fotos, t_d86ab990) ligado (opcional: ausente = desligado). */
  fotosVisible?: boolean;
  /** Minha carreira (card t_07d196a7): segue o módulo de captação (opcional: ausente = desligado). */
  carreiraVisible?: boolean;
  /** Módulo Locação (t_74426f94) ligado na imobiliária (opcional: ausente = desligado). */
  locacaoVisible?: boolean;
  /** Módulo "Meu Plano 2027" (meu_plano_2027, t_889fb3c1) ligado (opcional: ausente = desligado). */
  meuPlanoVisible?: boolean;
  /** Dono da plataforma dentro de uma imobiliária ("Entrar como", faixa laranja): esconde os
   * itens da plataforma; a volta é pelo "Sair" da faixa (card t_722085c6). Ausente = fora. */
  inPlatformContext?: boolean;
  /** Da Locação (gestora/contratos/vistoria) sem papel de venda (t_7f6ba4f8): esconde "Vendas" e
   * "Vendas por região". Calculado por escondeVendasDoMenu (papel-locacao.ts). Ausente = mostra. */
  ocultarVendas?: boolean;
  /** Piloto "Conecte seus portais" (t_b76e1142): portalPilotAllowed() = true (ausente = não). */
  portaisVisible?: boolean;
};

export function montarMenuLateral(ctx: MenuContexto): NavGroup[] {
  const { roles, platformAdmin, exclusiveVisible, roomVisible, feedbackVisible } = ctx;
  const opportunitiesVisible = ctx.opportunitiesVisible === true;
  const achievementsVisible = ctx.achievementsVisible === true;
  const carreiraVisible = ctx.carreiraVisible === true;
  const leadsVisible = ctx.leadsVisible === true;
  const fotosVisible = ctx.fotosVisible === true;
  const crmVisible = leadsVisible && ctx.crmVisible === true;
  const locacaoVisible = ctx.locacaoVisible === true;
  const platformItems = platformAdmin && ctx.inPlatformContext !== true;
  // Admin/Administrador principal nunca perde Vendas (escondeVendasDoMenu já exige só papéis sem venda;
  // a checagem repetida aqui é a trava caso o contexto venha montado errado).
  const ocultarVendas =
    ctx.ocultarVendas === true && !roles.includes("admin") && !roles.includes("super_admin");
  const hasAny = (rs: string[]) => rs.some((r) => roles.includes(r));

  // Papel Fotógrafo (t_0666d3f0, Denis 05/11/2026: "é só fotógrafo"): só a área de fotos e a conta.
  // As rotas (src/routes/_authenticated/route.tsx) e o banco (RLS/is_active_user) repetem o bloqueio.
  if (ehSoFotografo(roles)) return menuFotografo();
  // Papel Locação (t_1fe07126, Denis 12/11/2026): só Início, Locação, Reserva de salas, Mural e a conta.
  // Cada item segue a chave do módulo; a rota (route.tsx) e o banco (RLS/is_active_user) repetem o bloqueio.
  if (ehSoLocacao(roles)) return menuLocacao(ctx);

  // Menu reorganizado (maquete t_e42c08ff, aprovada por Denis em 29/11/2026, card t_90da7ff0).
  // Só mudam a ordem, o grupo e a apresentação: cada `show` é a MESMA expressão de antes
  // (menu-lateral.test.ts compara o conjunto de telas com a cópia congelada em __fixtures__).
  return [
    {
      items: [
        { to: "/dashboard", label: "Início", icon: Home, show: true },
        {
          to: "/minha-imobiliaria",
          label: "Minha imobiliária",
          icon: Warehouse,
          // Painel do dono/admin (t_f7f1b3e4, Denis 20/11): só admin e Administrador principal. O banco recusa os demais.
          show: podeVerMinhaImobiliaria(roles),
        },
        { to: "/meus-sistemas", label: "Meus sistemas", icon: AppWindow, show: true },
        {
          // "Minha carreira" segue após "Meus sistemas"; nenhum acesso antigo foi removido.
          to: "/minha-carreira",
          label: "Minha carreira",
          icon: Sprout,
          // Corretor, gestor e TL (t_f7f1b3e4): dono e admin não veem (têm "Minha imobiliária").
          // As RPCs só devolvem dados do próprio usuário.
          show: carreiraVisible && podeVerMinhaCarreira(roles),
        },
      ],
    },
    {
      label: "Vendas",
      items: [
        // Some só para quem é da Locação e não trabalha com venda (t_7f6ba4f8); a rota não muda.
        { to: "/vendas", label: "Vendas", icon: Handshake, show: !ocultarVendas },
        {
          to: "/oportunidades",
          label: "Oportunidades",
          icon: Radar,
          // Mesmos perfis do Feedback; o banco (RLS + policy do módulo) é a proteção real.
          show:
            opportunitiesVisible &&
            hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"]),
        },
        {
          to: "/meus-leads",
          label: "Meus leads",
          icon: Contact,
          // Piloto de leads: só com o módulo ligado; o banco (RLS + RPCs) é a proteção real.
          show: leadsVisible && podeAtenderLeads(roles),
        },
        {
          to: "/painel-leads",
          label: "Painel de leads",
          icon: KanbanSquare,
          show: leadsVisible && podeVerPainelLeads(roles),
        },
        {
          to: "/reativacao",
          label: "Reativação",
          icon: RotateCcw,
          // Só o dono do Reativo (t_a740a3a1): o BANCO responde (lead_reativo_sou_dono); rota e RPCs repetem.
          show: leadsVisible && ctx.reativacaoVisible === true,
        },
        {
          to: "/crm",
          label: "CRM",
          icon: Workflow,
          // Dois funis (t_188fb282): só com os módulos CRM e Leads ligados; o banco é a proteção real.
          show: crmVisible && (podeAtenderLeads(roles) || podeVerPainelLeads(roles)),
        },
      ],
    },
    {
      label: "Captações",
      items: [
        {
          to: "/exclusividades",
          label: "Captações exclusivas",
          icon: FileSignature,
          show:
            exclusiveVisible &&
            hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"]),
        },
        {
          to: "/mapa-captacoes",
          label: "Mapa de captações",
          icon: MapIcon,
          // Mesmos 9 perfis que viam o mapa em Vendas por região (Denis, 08/10/2026).
          show: podeAcessarVendasPorRegiao(roles),
        },
        {
          to: "/feedback",
          label: "Feedback ao proprietário",
          icon: MessageSquareText,
          show:
            feedbackVisible &&
            hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"]),
        },
        {
          to: "/conexoes-portais",
          label: "Conexões dos portais",
          icon: Link2,
          // "Conecte seus portais" (t_b76e1142; todas as imobiliárias desde t_57203a51): só admin,
          // mesma trava das rotas /conexoes-portais e /conectar-portal (portal-pilot.ts).
          show: Boolean(ctx.portaisVisible) && feedbackVisible && hasAny(["admin", "super_admin"]),
        },
        // Agendar fotos (t_d86ab990): o banco recusa tudo com o módulo desligado. A agenda do
        // fotógrafo abre a partir desta tela.
        { to: "/agendar-fotos", label: "Agendar fotos", icon: Camera, show: fotosVisible },
      ],
    },
    {
      label: "Equipe",
      items: [
        {
          to: "/painel-equipe",
          label: "Painel da Equipe",
          icon: LayoutDashboard,
          // Gestor, Team Leader, líder auxiliar e admin (Denis, 08/10/2026). A RPC restringe à própria equipe.
          show: podeAcessarPainelEquipe(roles),
        },
        {
          to: "/equipe",
          label: "Equipes",
          icon: UsersRound,
          show: hasAny(["gestor", "team_leader", "admin", "super_admin"]),
        },
        {
          to: "/visao-executiva",
          label: "Desempenho",
          icon: Gauge,
          show: hasAny(["gestor", "team_leader", "admin", "super_admin", "financeiro"]),
        },
        // Metas e Planos mantêm o ano no nome: as telas usam o ano fixo (ANO_PLANO), sem seletor
        // de ano (regra do card t_90da7ff0: só tirar o ano quando a tela já tiver seletor).
        {
          // Menu ÚNICO "Metas 2027" (F5 t_dee500c4; SPEC t_b487d1eb §3 decisão 1): abas Acompanhar (padrão), Ajustar
          // metas e Preenchimento dentro da tela. Saíram "Metas 2027 · Equipes", "Metas 2027 · Imobiliária" e
          // "Planos 2027 · Preenchimento" (decisão de Denis P2, 10/12/2026): o link antigo da imobiliária redireciona
          // para Acompanhar e Preenchimento virou aba (só com o módulo ligado e para broker/líder, AbasMetas2027).
          // Mesmos papéis do Painel da Equipe; corretor e financeiro não veem. O banco recorta a equipe.
          to: "/painel-metas",
          label: "Metas 2027",
          icon: Target,
          show: podeAcessarPainelEquipe(roles),
        },
        {
          to: "/mural-conquistas",
          label: "Mural de Conquistas",
          icon: Trophy,
          // Toda a equipe da imobiliária vê; o banco (policy do módulo + RPCs) é a proteção real.
          show: achievementsVisible,
        },
        {
          to: "/ficha-colaboradores",
          label: "Ficha dos colaboradores",
          icon: HeartPulse,
          // Dados sensíveis (t_618b64bc): só staff e administração. O banco (RPC) é a proteção real
          // e também recusa a visão da plataforma e o "Entrar como".
          show:
            hasAny(["staff", "admin", "super_admin"]) && !(platformAdmin && ctx.inPlatformContext),
        },
        {
          to: "/contratos-corretores",
          label: "Contratos dos corretores",
          icon: Printer,
          show:
            hasAny(["staff", "admin", "super_admin"]) &&
            (!platformAdmin || ctx.inPlatformContext === true),
        },
      ],
    },
    {
      // Módulo Locação (t_74426f94): bloco próprio, só com o módulo ligado; o banco decide o que
      // cada papel vê e faz.
      label: "Locação",
      items: [{ to: "/locacoes", label: "Locação", icon: KeyRound, show: locacaoVisible }],
    },
    {
      label: "Financeiro",
      items: [
        {
          to: "/financeiro",
          label: "Financeiro",
          icon: Landmark,
          show: podeAcessarCentralFinanceira([...roles]),
        },
        {
          to: "/comissoes-a-receber",
          label: "Baixa de recebimentos",
          icon: Wallet,
          show: hasAny(["financeiro", "admin", "super_admin"]),
        },
        {
          // Só consulta (t_c5e5da08, spec t_e86e5e32 D6): mesma regra da guarda da rota; admin da
          // plataforma só dentro de uma imobiliária. A RLS de corretor_dados_pagamento é a proteção real.
          to: "/dados-bancarios-equipe",
          label: "Dados bancários da equipe",
          icon: CreditCard,
          show:
            hasAny(["juridico", "admin", "super_admin", "financeiro"]) &&
            (!platformAdmin || ctx.inPlatformContext === true),
        },
        {
          to: "/relatorios",
          label: "Relatórios financeiros",
          icon: BarChart3,
          show: hasAny(["financeiro", "admin", "super_admin"]),
        },
        {
          to: "/comparativo-comissao",
          label: "Comparativo 6%",
          icon: Percent,
          show: hasAny(["admin", "super_admin", "financeiro"]),
        },
        // "Comissão por Coordenador" saiu do menu em 04/10/2026 (repetia o Desempenho → Por equipe).
        // A rota /comissao-coordenador continua existindo; apagar se ninguém sentir falta em ~30 dias.
      ],
    },
    {
      label: "Relatórios",
      items: [
        {
          to: "/producao-por-pessoa",
          label: "Produção por pessoa",
          icon: TrendingUp,
          show: hasAny(["admin", "super_admin", "financeiro", "gestor", "team_leader"]),
        },
        {
          to: "/vendas-por-regiao",
          label: "Vendas por região",
          icon: MapPinned,
          // Todos os perfis (Denis, 08/10/2026); o banco limita o detalhe ao que cada um já vê.
          // Exceto quem é da Locação e não trabalha com venda (t_7f6ba4f8); a rota não muda.
          show: podeAcessarVendasPorRegiao(roles) && !ocultarVendas,
        },
        {
          to: "/ocorrencias-concluidas",
          label: "Ocorrências concluídas",
          icon: CheckCircle2,
          show: podeVerOcorrenciasConcluidas(roles),
        },
      ],
    },
    {
      label: "Ferramentas",
      items: [
        { to: "/reservas-salas", label: "Reserva de salas", icon: CalendarDays, show: roomVisible },
        // Wiki MAX v4 (t_5e94d050): para todos os logados; o conteúdo filtra pelo papel.
        { to: "/ajuda/wiki", label: "Wiki MAX", icon: BookOpen, show: true },
      ],
    },
    {
      label: "Administração",
      restricted: true,
      items: [
        {
          to: "/admin/dados-imobiliaria",
          label: "Dados da imobiliária",
          icon: Building2,
          show: hasAny(["admin", "super_admin"]),
        },
        {
          // Continua visível para gestor e team_leader, como antes.
          to: "/admin/usuarios",
          label: "Usuários",
          icon: UserCog,
          show: hasAny(["admin", "super_admin", "gestor", "team_leader"]),
        },
        {
          to: "/admin/unidades-captacao",
          label: "Unidades da captação",
          icon: Store,
          show: exclusiveVisible && hasAny(["admin", "super_admin"]),
        },
        {
          to: "/admin/posicionamento",
          label: "Regiões e sugestões",
          icon: Compass,
          show: hasAny(["admin", "super_admin"]),
        },
        {
          // Banner do Início (t_75786f5c): cada imobiliária cadastra os seus. O banco recusa os demais.
          to: "/admin/banners",
          label: "Banners do Início",
          icon: GalleryHorizontal,
          show: hasAny(["admin", "super_admin", "staff"]),
        },
        {
          to: "/admin/assinatura-digital",
          label: "Assinatura digital",
          icon: Signature,
          show: hasAny(["super_admin"]),
        },
        {
          to: "/admin/configuracoes",
          label: "Configurações",
          icon: Settings2,
          show: hasAny(["super_admin"]),
        },
      ],
    },
    {
      // Item 21 (t_0fa570c7): a plataforma (equipe MAX) em grupo próprio, fora da Administração
      // da imobiliária. Mesma condição de antes (platformItems).
      label: "Plataforma",
      restricted: true,
      items: [
        {
          to: "/plataforma/imobiliarias",
          label: "Painel da Plataforma",
          icon: Building,
          show: platformItems,
        },
        {
          to: "/plataforma/usuarios",
          label: "Usuários da plataforma",
          icon: Users,
          show: platformItems,
        },
        {
          // Multiunidade (t_f96ddf5a): grupos de imobiliárias, só a plataforma.
          to: "/plataforma/grupos",
          label: "Grupos de imobiliárias",
          icon: Network,
          show: platformItems,
        },
        {
          to: "/plataforma/chamados",
          label: "Central de chamados",
          icon: Inbox,
          show: platformItems,
        },
        {
          // Moderação dos depoimentos da página de vendas (t_c7cfaf00).
          to: "/plataforma/depoimentos",
          label: "Depoimentos",
          icon: MessageSquareQuote,
          show: platformItems,
        },
      ],
    },
    contaEAcesso(),
    contaDoUsuario(),
  ];
}

/** Nome do grupo visível com "Meu acesso" (volta para a lista, como antes do t_90da7ff0). */
export const GRUPO_CONTA_E_ACESSO = "Conta e acesso";

/**
 * Grupo "Conta e acesso", no fim da lista (Denis 29/11, t_952bc4cb): "Meu acesso" volta a
 * aparecer direto no menu, como antes do t_90da7ff0, e sai do rodapé para não duplicar.
 */
function contaEAcesso(): NavGroup {
  return {
    label: GRUPO_CONTA_E_ACESSO,
    items: [{ to: "/perfil", label: "Meu acesso", icon: ShieldCheck, show: true }],
  };
}

/**
 * Rodapé "Sua conta" (abre pelo nome do usuário): Meus chamados (e Sair, no AppShell).
 * Notificações continua na lista (busca Ctrl+K e barra inferior do celular), mas fora da barra
 * lateral: o sino do topo da tela é o acesso (card t_90da7ff0). "Meu acesso" e "Minha carreira"
 * voltaram para a lista (t_952bc4cb).
 */
function contaDoUsuario(): NavGroup {
  return {
    label: GRUPO_CONTA,
    rodape: true,
    items: [
      { to: "/notificacoes", label: "Notificações", icon: Bell, show: true, foraDoMenu: true },
      // Item 21: "Ajuda e sugestões" é só o botão do topo (abre o formulário); aqui é a lista.
      { to: "/ajuda", label: "Meus chamados", icon: LifeBuoy, show: true },
    ],
  };
}

/** Menu reduzido do só-fotógrafo: agenda, sessões e histórico, mais a conta. */
export function menuFotografo(): NavGroup[] {
  return [
    {
      label: "Fotos",
      items: [
        {
          to: "/fotografo",
          label: "Agenda",
          icon: CalendarDays,
          show: true,
          search: { aba: "faixas" },
        },
        {
          to: "/fotografo",
          label: "Sessões",
          icon: Camera,
          show: true,
          search: { aba: "sessoes" },
        },
        {
          to: "/fotografo",
          label: "Histórico",
          icon: CheckCircle2,
          show: true,
          search: { aba: "historico" },
        },
      ],
    },
    {
      label: "Meus sistemas",
      items: [{ to: "/meus-sistemas", label: "Meus sistemas", icon: AppWindow, show: true }],
    },
    contaEAcesso(),
    contaDoUsuario(),
  ];
}

/**
 * Menu reduzido do só-Locação (t_1fe07126): Início, Locação, Reserva de salas, Mural de Conquistas e a conta.
 * Locação, salas e mural continuam respeitando o módulo ligado na imobiliária. "Sugestões e erros" e a Ajuda
 * MAX da locação ficam dentro da tela Locação (botão e balão), como para os outros papéis.
 */
export function menuLocacao(
  ctx: Pick<MenuContexto, "roomVisible"> & Partial<MenuContexto>,
): NavGroup[] {
  return [
    {
      items: [
        { to: "/dashboard", label: "Início", icon: Home, show: true },
        { to: "/meus-sistemas", label: "Meus sistemas", icon: AppWindow, show: true },
      ],
    },
    {
      label: "Locação",
      items: [
        { to: "/locacoes", label: "Locação", icon: KeyRound, show: ctx.locacaoVisible === true },
        {
          to: "/reservas-salas",
          label: "Reserva de salas",
          icon: CalendarDays,
          show: ctx.roomVisible,
        },
        {
          to: "/mural-conquistas",
          label: "Mural de Conquistas",
          icon: Trophy,
          show: ctx.achievementsVisible === true,
        },
      ],
    },
    {
      label: "Ferramentas",
      items: [{ to: "/ajuda/wiki", label: "Wiki MAX", icon: BookOpen, show: true }],
    },
    contaEAcesso(),
    contaDoUsuario(),
  ];
}

/** Rotas visíveis (show), na ordem do menu, inclusive as que ficam fora da barra (usado em testes). */
export function itensVisiveis(groups: NavGroup[]): string[] {
  return groups.flatMap((g) => g.items.filter((i) => i.show).map((i) => i.to));
}

/** Itens que a barra lateral desenha num grupo: visíveis e não marcados como fora do menu. */
export function itensDaBarra(group: NavGroup): NavItem[] {
  return group.items.filter((i) => i.show && !i.foraDoMenu);
}

/** Iniciais para o avatar do rodapé (a partir do e-mail). */
export function iniciaisDoEmail(email: string | null | undefined): string {
  const local = (email ?? "").split("@")[0] ?? "";
  const partes = local.split(/[._\-+]+/).filter(Boolean);
  const letras = (partes.length >= 2 ? partes[0][0] + partes[1][0] : local.slice(0, 2)) || "?";
  return letras.toUpperCase();
}
