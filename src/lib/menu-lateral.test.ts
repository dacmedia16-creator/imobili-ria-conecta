import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ClipboardList,
  FileSignature,
  Handshake,
  Map as MapIcon,
  MapPinned,
  UserCog,
  UsersRound,
} from "lucide-react";
import {
  GRUPO_CONTA,
  GRUPO_CONTA_E_ACESSO,
  iniciaisDoEmail,
  itensDaBarra,
  itensVisiveis,
  montarMenuLateral,
  type MenuContexto,
} from "./menu-lateral";
import { podeAcessarCentralFinanceira } from "./financeiro-dashboard-calc";
import { podeVerOcorrenciasConcluidas } from "./ocorrencias-concluidas";
import { podeAcessarVendasPorRegiao } from "./vendas-por-regiao";
import { podeAcessarPainelEquipe } from "./painel-equipe-calc";
import { destinoLocacao } from "./papel-locacao";

// Cópia fiel das condições do menu ANTES do agrupamento (AppShell em origin/main 7350d26).
// Serve de prova de que nenhum papel ganhou nem perdeu item: só a ordem e o grupo mudaram.
function menuAnterior(ctx: MenuContexto): Set<string> {
  const { roles, platformAdmin, exclusiveVisible, roomVisible, feedbackVisible } = ctx;
  const hasAny = (rs: string[]) => rs.some((r) => roles.includes(r));
  const itens: [string, boolean][] = [
    ["/dashboard", true],
    // Minha imobiliária (t_f7f1b3e4): item novo, só admin e Administrador principal (dono).
    ["/minha-imobiliaria", hasAny(["admin", "super_admin"])],
    ["/vendas", true],
    [
      "/exclusividades",
      exclusiveVisible && hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"]),
    ],
    ["/mapa-captacoes", podeAcessarVendasPorRegiao(roles)],
    [
      "/feedback",
      feedbackVisible && hasAny(["corretor", "gestor", "team_leader", "admin", "super_admin"]),
    ],
    ["/financeiro", podeAcessarCentralFinanceira([...roles])],
    ["/visao-executiva", hasAny(["gestor", "team_leader", "admin", "super_admin", "financeiro"])],
    ["/painel-equipe", podeAcessarPainelEquipe(roles)],
    // Metas 2027 (t_863b7590; menu único desde a F5 t_dee500c4): mesmos papéis do Painel da Equipe.
    // "Metas 2027 · Imobiliária" saiu do menu (decisão de Denis P2, 10/12/2026): a rota redireciona para Acompanhar.
    ["/painel-metas", podeAcessarPainelEquipe(roles)],
    ["/equipe", hasAny(["gestor", "team_leader", "admin", "super_admin"])],
    // Ficha dos colaboradores (t_618b64bc): item novo, só staff e administração.
    ["/ficha-colaboradores", hasAny(["staff", "admin", "super_admin"])],
    ["/reservas-salas", roomVisible],
    ["/comparativo-comissao", hasAny(["admin", "super_admin", "financeiro"])],
    [
      "/producao-por-pessoa",
      hasAny(["admin", "super_admin", "financeiro", "gestor", "team_leader"]),
    ],
    ["/vendas-por-regiao", podeAcessarVendasPorRegiao(roles)],
    ["/relatorios", hasAny(["financeiro", "admin", "super_admin"])],
    ["/comissoes-a-receber", hasAny(["financeiro", "admin", "super_admin"])],
    ["/ocorrencias-concluidas", podeVerOcorrenciasConcluidas(roles)],
    ["/notificacoes", true],
    ["/perfil", true],
    ["/ajuda", true],
    ["/ajuda/wiki", true], // Wiki MAX v4 (t_5e94d050): item novo, igual para todos
    ["/admin/usuarios", hasAny(["admin", "super_admin", "gestor", "team_leader"])],
    ["/admin/posicionamento", hasAny(["admin", "super_admin"])],
    ["/admin/dados-imobiliaria", hasAny(["admin", "super_admin"])],
    // Banners do Início (t_75786f5c): item novo, admin/administrador principal/staff da imobiliária.
    ["/admin/banners", hasAny(["admin", "super_admin", "staff"])],
    ["/admin/unidades-captacao", exclusiveVisible && hasAny(["admin", "super_admin"])],
    ["/admin/configuracoes", hasAny(["super_admin"])],
    ["/admin/assinatura-digital", hasAny(["super_admin"])],
    ["/plataforma/imobiliarias", platformAdmin],
    ["/plataforma/usuarios", platformAdmin],
    // Grupos de imobiliárias (t_f96ddf5a): item novo, só a plataforma.
    ["/plataforma/grupos", platformAdmin],
    ["/plataforma/chamados", platformAdmin],
    // Depoimentos (t_c7cfaf00): item novo, só a plataforma.
    ["/plataforma/depoimentos", platformAdmin],
  ];
  return new Set(itens.filter(([, s]) => s).map(([to]) => to));
}

const PAPEIS = [
  "corretor",
  "gestor",
  "team_leader",
  "juridico",
  "financeiro",
  "admin",
  "super_admin",
  "lancamento",
  "staff",
];

describe("menu lateral agrupado", () => {
  it("cada papel (sozinho, combinado e com módulos ligados/desligados) vê exatamente os mesmos itens", () => {
    const combos: string[][] = [[], ...PAPEIS.map((p) => [p])];
    for (let i = 0; i < PAPEIS.length; i++)
      for (let j = i + 1; j < PAPEIS.length; j++) combos.push([PAPEIS[i], PAPEIS[j]]);
    let casos = 0;
    for (const roles of combos)
      for (let flags = 0; flags < 32; flags++) {
        const ctx: MenuContexto = {
          roles,
          exclusiveVisible: Boolean(flags & 1),
          roomVisible: Boolean(flags & 2),
          feedbackVisible: Boolean(flags & 4),
          platformAdmin: Boolean(flags & 8),
          portaisVisible: Boolean(flags & 16),
        };
        const depois = itensVisiveis(montarMenuLateral(ctx));
        expect(new Set(depois).size).toBe(depois.length);
        expect(depois).toContain("/meus-sistemas");
        expect(
          [
            ...depois.filter(
              (to) =>
                ![
                  "/meus-sistemas",
                  "/conexoes-portais",
                  "/contratos-corretores",
                  "/dados-bancarios-equipe",
                ].includes(to),
            ),
          ].sort(),
        ).toEqual([...menuAnterior(ctx)].sort());
        // t_c5e5da08: tela nova só de consulta, mesma regra da guarda da rota.
        expect(depois.includes("/dados-bancarios-equipe")).toBe(
          roles.some((r) => ["juridico", "admin", "super_admin", "financeiro"].includes(r)) &&
            !ctx.platformAdmin,
        );
        // t_b76e1142: só com a trava do piloto (admin da Única) + módulo Feedback + papel admin.
        expect(depois.includes("/conexoes-portais")).toBe(
          Boolean(ctx.portaisVisible) &&
            ctx.feedbackVisible &&
            roles.some((r) => r === "admin" || r === "super_admin"),
        );
        casos++;
      }
    expect(casos).toBeGreaterThan(700);
  });

  it("nenhum ícone se repete e os ícones pedidos estão nos itens certos", () => {
    const grupos = montarMenuLateral({
      roles: PAPEIS,
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    });
    const itens = grupos.flatMap((g) => g.items);
    expect(new Set(itens.map((i) => i.icon)).size).toBe(itens.length);
    const icone = (to: string) => itens.find((i) => i.to === to)?.icon;
    expect(icone("/vendas")).toBe(Handshake);
    expect(icone("/exclusividades")).toBe(FileSignature);
    expect(icone("/mapa-captacoes")).toBe(MapIcon);
    expect(icone("/vendas-por-regiao")).toBe(MapPinned);
    expect(icone("/equipe")).toBe(UsersRound);
    expect(icone("/admin/usuarios")).toBe(UserCog);
  });

  it("grupos na ordem aprovada e Usuários dentro de Administração", () => {
    const grupos = montarMenuLateral({
      roles: ["team_leader"],
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    });
    // Ordem da maquete t_e42c08ff (card t_90da7ff0, Denis 29/11/2026).
    expect(grupos.map((g) => g.label ?? "")).toEqual([
      "",
      "Vendas",
      "Captações",
      "Equipe",
      "Locação",
      "Financeiro",
      "Relatórios",
      "Ferramentas",
      "Administração",
      "Plataforma",
      "Conta e acesso",
      "Sua conta",
    ]);
    const admin = grupos.find((g) => g.label === "Administração")!;
    expect(admin.items.filter((i) => i.show).map((i) => i.to)).toEqual(["/admin/usuarios"]);
    // Sem plataforma, o grupo Plataforma fica vazio (não aparece na tela).
    const plat = grupos.find((g) => g.label === "Plataforma")!;
    expect(plat.items.some((i) => i.show)).toBe(false);
  });

  it("t_90da7ff0: cada grupo tem os itens e a ordem da maquete (admin + dono, tudo ligado)", () => {
    const grupos = montarMenuLateral({
      roles: ["admin", "super_admin", "financeiro", "gestor", "corretor"],
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
      opportunitiesVisible: true,
      achievementsVisible: true,
      leadsVisible: true,
      crmVisible: true,
      fotosVisible: true,
      carreiraVisible: true,
      locacaoVisible: true,
      meuPlanoVisible: true,
      portaisVisible: true,
    });
    const doGrupo = (l: string | undefined) =>
      grupos
        .find((g) => g.label === l)!
        .items.filter((i) => i.show)
        .map((i) => i.label);
    // Admin/dono que também é corretor/gestor vê os DOIS itens (D1 de Denis 07/12, t_3fb22707).
    expect(doGrupo(undefined)).toEqual([
      "Início",
      "Minha imobiliária",
      "Meus sistemas",
      "Minha carreira",
    ]);
    expect(doGrupo("Vendas")).toEqual([
      "Vendas",
      "Oportunidades",
      "Meus leads",
      "Painel de leads",
      "CRM",
    ]);
    expect(doGrupo("Captações")).toEqual([
      "Captações exclusivas",
      "Mapa de captações",
      "Feedback ao proprietário",
      "Conexões dos portais",
      "Agendar fotos",
    ]);
    expect(doGrupo("Equipe")).toEqual([
      "Painel da Equipe",
      "Equipes",
      "Desempenho",
      "Metas 2027",
      "Mural de Conquistas",
      "Ficha dos colaboradores",
      "Contratos dos corretores",
    ]);
    expect(doGrupo("Locação")).toEqual(["Locação"]);
    expect(doGrupo("Financeiro")).toEqual([
      "Financeiro",
      "Baixa de recebimentos",
      "Dados bancários da equipe",
      "Relatórios financeiros",
      "Comparativo 6%",
    ]);
    expect(doGrupo("Relatórios")).toEqual([
      "Produção por pessoa",
      "Vendas por região",
      "Ocorrências concluídas",
    ]);
    expect(doGrupo("Ferramentas")).toEqual(["Reserva de salas", "Wiki MAX"]);
    expect(doGrupo("Administração")).toEqual([
      "Dados da imobiliária",
      "Usuários",
      "Unidades da captação",
      "Regiões e sugestões",
      "Banners do Início",
      "Assinatura digital",
      "Configurações",
    ]);
    // Rodapé: Notificações continua na lista (Ctrl+K, barra inferior), mas fora da barra lateral.
    const conta = grupos.find((g) => g.label === GRUPO_CONTA)!;
    expect(conta.rodape).toBe(true);
    // t_952bc4cb (Denis 29/11): Meu acesso voltou para a lista, no grupo "Conta e acesso".
    expect(itensDaBarra(conta).map((i) => i.label)).toEqual(["Meus chamados"]);
    expect(conta.items.find((i) => i.to === "/notificacoes")?.foraDoMenu).toBe(true);
    expect(doGrupo(GRUPO_CONTA_E_ACESSO)).toEqual(["Meu acesso"]);
    // Locação desligada: o bloco Locação fica vazio (não aparece na tela).
    const semLocacao = montarMenuLateral({
      roles: ["admin"],
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    });
    expect(itensDaBarra(semLocacao.find((g) => g.label === "Locação")!)).toEqual([]);
  });

  it("t_90da7ff0: só a barra lateral esconde Notificações; ela continua visível para todos os papéis", () => {
    for (const roles of [["corretor"], ["admin"], ["fotografo"], ["locacao"], []]) {
      const grupos = montarMenuLateral({
        roles,
        platformAdmin: false,
        exclusiveVisible: false,
        roomVisible: false,
        feedbackVisible: false,
      });
      expect(itensVisiveis(grupos), roles.join("+")).toContain("/notificacoes");
      expect(grupos.flatMap(itensDaBarra).map((i) => i.to)).not.toContain("/notificacoes");
    }
  });

  it("item 21 (t_0fa570c7): Plataforma separada da Administração e Reserva de salas em Ferramentas", () => {
    const grupos = montarMenuLateral({
      roles: ["super_admin"],
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    });
    const doGrupo = (l: string) =>
      grupos
        .find((g) => g.label === l)!
        .items.filter((i) => i.show)
        .map((i) => i.to);
    expect(doGrupo("Plataforma")).toEqual([
      "/plataforma/imobiliarias",
      "/plataforma/usuarios",
      "/plataforma/grupos",
      "/plataforma/chamados",
      "/plataforma/depoimentos",
    ]);
    expect(doGrupo("Administração").some((to) => to.startsWith("/plataforma"))).toBe(false);
    expect(doGrupo("Ferramentas")).toContain("/reservas-salas");
    expect(grupos.some((g) => g.label === "Agenda")).toBe(false);
  });

  it("item 21: nome do menu = título da tela (h1 e <title>) e Ajuda com um destino só", () => {
    const ler = (arq: string) =>
      readFileSync(new URL(`../routes/_authenticated/${arq}`, import.meta.url), "utf8");
    const grupos = montarMenuLateral({
      roles: ["super_admin", "admin", "financeiro", "gestor"],
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
      opportunitiesVisible: true,
      achievementsVisible: true,
      carreiraVisible: true,
    });
    const rotulo = new Map(grupos.flatMap((g) => g.items).map((i) => [i.to, i.label]));
    const arquivo: Record<string, string> = {
      "/meus-sistemas": "meus-sistemas.tsx",
      "/minha-imobiliaria": "minha-imobiliaria.tsx",
      "/vendas": "vendas.index.tsx",
      "/exclusividades": "exclusividades.index.tsx",
      "/mapa-captacoes": "mapa-captacoes.tsx",
      "/feedback": "feedback.tsx",
      "/oportunidades": "oportunidades.tsx",
      "/mural-conquistas": "mural-conquistas.tsx",
      "/visao-executiva": "visao-executiva.tsx",
      "/equipe": "equipe.tsx",
      "/ficha-colaboradores": "ficha-colaboradores.tsx",
      "/reservas-salas": "reservas-salas.tsx",
      "/producao-por-pessoa": "producao-por-pessoa.tsx",
      "/vendas-por-regiao": "vendas-por-regiao.tsx",
      "/ocorrencias-concluidas": "ocorrencias-concluidas.tsx",
      "/financeiro": "financeiro.tsx",
      "/comparativo-comissao": "comparativo-comissao.tsx",
      "/relatorios": "relatorios.tsx",
      "/comissoes-a-receber": "comissoes-a-receber.tsx",
      "/notificacoes": "notificacoes.tsx",
      "/perfil": "perfil.tsx",
      "/ajuda": "ajuda.tsx",
      "/ajuda/wiki": "ajuda_.wiki.tsx",
      "/admin/usuarios": "admin.usuarios.tsx",
      "/admin/posicionamento": "admin.posicionamento.tsx",
      "/admin/dados-imobiliaria": "admin.dados-imobiliaria.tsx",
      "/admin/banners": "admin.banners.tsx",
      "/admin/unidades-captacao": "admin.unidades-captacao.tsx",
      "/admin/configuracoes": "admin.configuracoes.tsx",
      "/admin/assinatura-digital": "admin.assinatura-digital.tsx",
      "/plataforma/usuarios": "plataforma.usuarios.tsx",
      // Tela fora do arquivo da rota (server functions só carregam bem assim): lê o componente.
      "/plataforma/grupos": "../../components/platform/GruposImobiliarias.tsx",
      "/plataforma/chamados": "plataforma.chamados.tsx",
      "/plataforma/depoimentos": "plataforma.depoimentos.tsx",
    };
    for (const [to, arq] of Object.entries(arquivo)) {
      const nome = rotulo.get(to)!;
      expect(nome, to).toBeTruthy();
      const fonte = ler(arq);
      expect(fonte, `${arq} h1`).toContain(`title="${nome}"`);
    }
    const imob = ler("plataforma.imobiliarias.tsx");
    expect(imob).toContain(`>${rotulo.get("/plataforma/imobiliarias")}</h1>`);
    expect(imob).toContain(`title: "${rotulo.get("/plataforma/imobiliarias")}"`);
    // "Ajuda e sugestões" é só o botão do topo (formulário); o menu leva à lista "Meus chamados".
    const labels = grupos.flatMap((g) => g.items.map((i) => i.label));
    expect(labels).not.toContain("Ajuda e sugestões");
    expect(rotulo.get("/ajuda")).toBe("Meus chamados");
  });

  it("Agendar fotos (t_d86ab990): só com o módulo ligado, no grupo Captações, para todos os perfis", () => {
    const base = {
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    };
    for (const roles of [["corretor"], ["staff"], ["financeiro"], ["admin"]]) {
      expect(itensVisiveis(montarMenuLateral({ ...base, roles }))).not.toContain("/agendar-fotos");
      const grupos = montarMenuLateral({ ...base, roles, fotosVisible: true });
      expect(itensVisiveis(grupos)).toContain("/agendar-fotos");
      const equipe = grupos.find((g) => g.label === "Captações");
      expect(equipe?.items.find((i) => i.to === "/agendar-fotos")?.label).toBe("Agendar fotos");
    }
    const fonte = readFileSync(
      new URL("../routes/_authenticated/agendar-fotos.tsx", import.meta.url),
      "utf8",
    );
    expect(fonte).toContain('title="Agendar fotos"');
  });

  it("Oportunidades só aparece com o módulo ligado e para os mesmos perfis do Feedback", () => {
    const base = {
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    };
    const vê = (roles: string[], opportunitiesVisible?: boolean) =>
      itensVisiveis(montarMenuLateral({ ...base, roles, opportunitiesVisible })).includes(
        "/oportunidades",
      );
    for (const p of ["corretor", "gestor", "team_leader", "admin", "super_admin"]) {
      expect(vê([p], true)).toBe(true);
      expect(vê([p], false)).toBe(false);
      expect(vê([p])).toBe(false);
    }
    for (const p of ["juridico", "financeiro", "lancamento", "staff"])
      expect(vê([p], true)).toBe(false);
  });

  it("Minha imobiliária (t_f7f1b3e4): só dono e admin, logo abaixo do Início, sem depender de módulo", () => {
    const base = {
      platformAdmin: false,
      exclusiveVisible: false,
      roomVisible: false,
      feedbackVisible: false,
    };
    const vê = (roles: string[]) =>
      itensVisiveis(montarMenuLateral({ ...base, roles })).includes("/minha-imobiliaria");
    for (const p of ["admin", "super_admin"]) {
      expect(vê([p])).toBe(true);
      expect(vê([p, "corretor"])).toBe(true);
    }
    for (const p of [
      "corretor",
      "gestor",
      "team_leader",
      "juridico",
      "financeiro",
      "lancamento",
      "staff",
    ])
      expect(vê([p])).toBe(false);
    const topo = montarMenuLateral({ ...base, roles: ["admin"] })[0].items.filter((i) => i.show);
    expect(topo.map((i) => [i.to, i.label])).toEqual([
      ["/dashboard", "Início"],
      ["/minha-imobiliaria", "Minha imobiliária"],
      ["/meus-sistemas", "Meus sistemas"],
    ]);
  });

  it("Minha carreira só aparece com o módulo de captação e para os perfis de Captações exclusivas", () => {
    const base = {
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    };
    const vê = (roles: string[], carreiraVisible?: boolean) =>
      itensVisiveis(montarMenuLateral({ ...base, roles, carreiraVisible })).includes(
        "/minha-carreira",
      );
    for (const p of ["corretor", "gestor", "team_leader"]) {
      expect(vê([p], true)).toBe(true);
      expect(vê([p], false)).toBe(false);
      expect(vê([p])).toBe(false);
    }
    // Dono e admin PUROS não veem Minha carreira (t_f7f1b3e4); quem também é corretor/gestor/TL vê
    // (D1 de Denis 07/12, t_3fb22707), respeitando o módulo de captação.
    for (const p of ["admin", "super_admin"]) {
      expect(vê([p], true)).toBe(false);
      for (const q of ["corretor", "gestor", "team_leader"]) {
        expect(vê([p, q], true)).toBe(true);
        expect(vê([p, q], false)).toBe(false);
      }
    }
    for (const p of ["juridico", "financeiro", "lancamento", "staff"])
      expect(vê([p], true)).toBe(false);
  });

  it("t_952bc4cb (Denis 29/11): Minha carreira e Meu acesso voltam para a lista, como antes do t_90da7ff0", () => {
    const base = {
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: false,
      feedbackVisible: false,
      carreiraVisible: true,
    };
    for (const roles of [["corretor"], ["gestor"], ["team_leader"]]) {
      const grupos = montarMenuLateral({ ...base, roles });
      // Minha carreira: 1º grupo, logo abaixo de Início (e de Minha imobiliária, quando houver).
      expect(
        itensDaBarra(grupos[0]).map((i) => i.to),
        roles[0],
      ).toEqual(["/dashboard", "/meus-sistemas", "/minha-carreira"]);
      // Meu acesso: grupo visível "Conta e acesso", o último antes do rodapé.
      const visiveis = grupos.filter((g) => !g.rodape);
      const ultimo = visiveis[visiveis.length - 1];
      expect(ultimo.label).toBe(GRUPO_CONTA_E_ACESSO);
      expect(itensDaBarra(ultimo).map((i) => i.to)).toEqual(["/perfil"]);
      // Rodapé "Sua conta": sem os dois (não duplica); Meus chamados continua.
      const rodape = grupos.find((g) => g.rodape)!;
      expect(rodape.items.map((i) => i.to)).not.toContain("/perfil");
      expect(rodape.items.map((i) => i.to)).not.toContain("/minha-carreira");
      expect(itensDaBarra(rodape).map((i) => i.to)).toEqual(["/ajuda"]);
      // Cada rota aparece uma vez só no menu.
      const todas = itensVisiveis(grupos);
      expect(todas.filter((t) => t === "/perfil")).toHaveLength(1);
      expect(todas.filter((t) => t === "/minha-carreira")).toHaveLength(1);
    }
    // Sem o módulo, ou dono/admin PURO, não aparece. Papel duplo vê os dois (D1 de Denis 07/12, t_3fb22707).
    expect(
      itensVisiveis(montarMenuLateral({ ...base, roles: ["corretor"], carreiraVisible: false })),
    ).not.toContain("/minha-carreira");
    expect(
      itensDaBarra(montarMenuLateral({ ...base, roles: ["super_admin", "corretor"] })[0]).map(
        (i) => i.to,
      ),
    ).toEqual(["/dashboard", "/minha-imobiliaria", "/meus-sistemas", "/minha-carreira"]);
    for (const roles of [["admin"], ["super_admin"]]) {
      const grupos = montarMenuLateral({ ...base, roles });
      expect(itensVisiveis(grupos)).not.toContain("/minha-carreira");
      expect(itensDaBarra(grupos[0]).map((i) => i.to)).toEqual([
        "/dashboard",
        "/minha-imobiliaria",
        "/meus-sistemas",
      ]);
      expect(itensVisiveis(grupos)).toContain("/perfil");
    }
  });

  it("Minha imobiliária (t_f7f1b3e4): só dono e admin, logo abaixo do Início, sem depender de módulo", () => {
    const base = {
      platformAdmin: false,
      exclusiveVisible: false,
      roomVisible: false,
      feedbackVisible: false,
    };
    const vê = (roles: string[]) =>
      itensVisiveis(montarMenuLateral({ ...base, roles })).includes("/minha-imobiliaria");
    for (const p of ["admin", "super_admin"]) {
      expect(vê([p])).toBe(true);
      expect(vê([p, "corretor"])).toBe(true);
    }
    for (const p of [
      "corretor",
      "gestor",
      "team_leader",
      "juridico",
      "financeiro",
      "lancamento",
      "staff",
    ])
      expect(vê([p])).toBe(false);
    const topo = montarMenuLateral({ ...base, roles: ["admin"] })[0].items.filter((i) => i.show);
    expect(topo.map((i) => [i.to, i.label])).toEqual([
      ["/dashboard", "Início"],
      ["/minha-imobiliaria", "Minha imobiliária"],
      ["/meus-sistemas", "Meus sistemas"],
    ]);
  });

  it('"Entrar como" da plataforma esconde os 3 itens da plataforma e a Ficha dos colaboradores (t_722085c6, t_618b64bc)', () => {
    // + Ficha dos colaboradores (t_618b64bc): dado sensível, o banco recusa na visão da plataforma.
    const PLATAFORMA = [
      "/plataforma/imobiliarias",
      "/plataforma/usuarios",
      "/plataforma/grupos",
      "/plataforma/chamados",
      "/plataforma/depoimentos",
      "/ficha-colaboradores",
    ];
    const base: MenuContexto = {
      roles: ["super_admin", "admin"], // papéis virtuais do contexto (CONTEXT_ROLES)
      platformAdmin: true,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
    };
    const fora = itensVisiveis(montarMenuLateral(base));
    const dentro = itensVisiveis(montarMenuLateral({ ...base, inPlatformContext: true }));
    for (const p of PLATAFORMA) {
      expect(fora).toContain(p);
      expect(dentro).not.toContain(p);
    }
    // Todo o resto continua igual, inclusive Configurações e Assinatura digital.
    const SO_DENTRO = ["/contratos-corretores", "/dados-bancarios-equipe"];
    expect(dentro.filter((to) => !SO_DENTRO.includes(to))).toEqual(
      fora.filter((to) => !PLATAFORMA.includes(to)),
    );
    for (const to of SO_DENTRO) {
      expect(fora).not.toContain(to);
      expect(dentro).toContain(to);
    }
    expect(dentro).toContain("/admin/configuracoes");
    expect(dentro).toContain("/admin/assinatura-digital");
    // Usuário real (sem platformAdmin) não muda com a flag.
    for (const roles of [["admin"], ["gestor"], ["corretor"], ["super_admin"]]) {
      const real = { ...base, roles, platformAdmin: false };
      expect(itensVisiveis(montarMenuLateral({ ...real, inPlatformContext: true }))).toEqual(
        itensVisiveis(montarMenuLateral(real)),
      );
    }
  });

  // Papel Locação (t_1fe07126, Denis 12/11/2026): só Início, Locação, Reserva de salas, Mural e a conta.
  const tudoLigado = (roles: string[], extra: Partial<MenuContexto> = {}): MenuContexto => ({
    roles,
    platformAdmin: false,
    exclusiveVisible: true,
    roomVisible: true,
    feedbackVisible: true,
    opportunitiesVisible: true,
    achievementsVisible: true,
    leadsVisible: true,
    crmVisible: true,
    fotosVisible: true,
    carreiraVisible: true,
    locacaoVisible: true,
    ...extra,
  });

  it("só Locação vê só os itens permitidos, mesmo com todos os módulos ligados (t_1fe07126)", () => {
    const menu = montarMenuLateral(tudoLigado(["locacao"]));
    expect(menu.map((g) => g.label)).toEqual([
      undefined,
      "Locação",
      "Ferramentas",
      "Conta e acesso",
      "Sua conta",
    ]);
    expect(itensVisiveis(menu)).toEqual([
      "/dashboard",
      "/meus-sistemas",
      "/locacoes",
      "/reservas-salas",
      "/mural-conquistas",
      "/ajuda/wiki",
      "/perfil",
      "/notificacoes",
      "/ajuda",
    ]);
    const rotulos = menu.flatMap((g) => g.items.filter((i) => i.show).map((i) => i.label));
    for (const proibido of [
      "Vendas",
      "Mapa de captações",
      "Feedback ao proprietário",
      "Minha carreira",
      "Vendas por região",
      "Ocorrências concluídas",
      "Captações exclusivas",
      "Oportunidades",
      "Agendar fotos",
      "Usuários",
    ])
      expect(rotulos).not.toContain(proibido);
    // Nenhum item do menu cai na guarda de rota.
    for (const to of itensVisiveis(menu)) expect(destinoLocacao(["locacao"], to), to).toBeNull();
  });

  it("só Locação: Locação, salas e mural seguem o módulo ligado da imobiliária", () => {
    const itens = (extra: Partial<MenuContexto>) =>
      itensVisiveis(montarMenuLateral(tudoLigado(["locacao"], extra)));
    expect(itens({ locacaoVisible: false })).not.toContain("/locacoes");
    expect(itens({ roomVisible: false })).not.toContain("/reservas-salas");
    expect(itens({ achievementsVisible: false })).not.toContain("/mural-conquistas");
    expect(
      itens({ locacaoVisible: false, roomVisible: false, achievementsVisible: false }),
    ).toEqual([
      "/dashboard",
      "/meus-sistemas",
      "/ajuda/wiki",
      "/perfil",
      "/notificacoes",
      "/ajuda",
    ]);
  });

  it("Locação + Corretor (ou Gestor, Admin...) vê tudo, igual a quem não tem Locação", () => {
    for (const outro of [
      "corretor",
      "gestor",
      "team_leader",
      "admin",
      "super_admin",
      "financeiro",
      "staff",
    ]) {
      const com = itensVisiveis(montarMenuLateral(tudoLigado(["locacao", outro])));
      const sem = itensVisiveis(montarMenuLateral(tudoLigado([outro])));
      expect(com, outro).toEqual(sem);
    }
    const corretor = itensVisiveis(montarMenuLateral(tudoLigado(["locacao", "corretor"])));
    for (const to of [
      "/vendas",
      "/mapa-captacoes",
      "/feedback",
      "/minha-carreira",
      "/vendas-por-regiao",
      "/ocorrencias-concluidas",
      "/exclusividades",
    ])
      expect(corretor, to).toContain(to);
  });

  it("Metas 2027 (F5 t_dee500c4): um só item no grupo Equipe; Preenchimento virou aba e saiu do menu", () => {
    const base = {
      platformAdmin: false,
      exclusiveVisible: true,
      roomVisible: true,
      feedbackVisible: true,
      carreiraVisible: true,
    };
    const metas = (roles: string[], meuPlanoVisible: boolean) =>
      montarMenuLateral({ ...base, roles, meuPlanoVisible })
        .flatMap((g) => g.items)
        .filter((i) => i.show && /metas|plano/i.test(`${i.to} ${i.label}`));
    // Gestor, TL, admin e dono: só "Metas 2027" (com ou sem o módulo Meu Plano ligado).
    for (const roles of [
      ["admin"],
      ["super_admin"],
      ["gestor"],
      ["team_leader"],
      ["admin", "corretor"],
    ])
      for (const modulo of [true, false]) {
        const x = metas(roles, modulo);
        expect(
          x.map((i) => [i.to, i.label]),
          `${roles.join("+")} módulo ${modulo}`,
        ).toEqual([["/painel-metas", "Metas 2027"]]);
        expect(x[0].search).toBeUndefined();
      }
    for (const roles of [["corretor"], ["financeiro"], ["staff"], ["juridico"], ["lancamento"], []])
      expect(metas(roles, true), roles.join("+") || "sem papel").toEqual([]);
    // Admin não vê "Minha carreira"; o Preenchimento dele agora é a aba dentro de Metas 2027.
    const admin = itensVisiveis(
      montarMenuLateral({ ...base, roles: ["admin"], meuPlanoVisible: true }),
    );
    expect(admin).not.toContain("/minha-carreira");
    expect(admin).not.toContain("/minha-carreira/plano");
    // Nenhum item leva mais a /minha-carreira/plano nem ao painel antigo da imobiliária.
    const todos = montarMenuLateral({
      ...base,
      roles: PAPEIS,
      platformAdmin: true,
      meuPlanoVisible: true,
    }).flatMap((g) => g.items);
    expect(todos.filter((i) => i.to === "/minha-carreira/plano")).toEqual([]);
    expect(todos.filter((i) => i.to === "/painel-metas-imobiliaria")).toEqual([]);
    expect(todos.filter((i) => i.icon === ClipboardList)).toHaveLength(0);
    // Posição: no grupo Equipe, logo depois de Desempenho (onde ficava "Metas 2027 · Equipes").
    const equipe = montarMenuLateral({ ...base, roles: ["admin"], meuPlanoVisible: true })
      .find((g) => g.label === "Equipe")!
      .items.filter((i) => i.show)
      .map((i) => i.to);
    expect(equipe[equipe.indexOf("/visao-executiva") + 1]).toBe("/painel-metas");
  });

  it("iniciais do e-mail", () => {
    expect(iniciaisDoEmail("alexandre.fernandes@x.com")).toBe("AF");
    expect(iniciaisDoEmail("denis@x.com")).toBe("DE");
    expect(iniciaisDoEmail(null)).toBe("?");
  });
});
