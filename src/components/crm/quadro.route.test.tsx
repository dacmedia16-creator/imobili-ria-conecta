// @vitest-environment jsdom
// Kit da fábrica · modelo-rota-real: contexto de entrada sintético, Supabase real, só fetch falso.
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, fireEvent, screen, within, waitFor, act } from "@testing-library/react";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  createMemoryHistory,
} from "@tanstack/react-router";
import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "@/routes/_authenticated/crm";
import { supabase } from "@/integrations/supabase/client";
import { listarLeadsCrm, resumoTarefas } from "@/lib/crm-db";
import { hojeSP, somarDias } from "@/lib/crm";

const URL_SB = "https://quadro.invalid";
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://quadro.invalid", "sb_publishable_teste_ficticio", {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: (...args) => fetch(...args) },
    }),
  };
});
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const A = id(7000),
  B = id(7001),
  C = id(7002),
  W = "crm_venda_temperatura_definir",
  P = "crm_venda_quadro";
const instante = "2026-01-01T14:00:00.123456+00:00";
let plataforma = false,
  como = false;
let uid = C,
  org = A,
  roles: string[] = [],
  dia = "",
  habilitado = true,
  negado = false;
function item(
  n: number,
  campos: Record<string, unknown> = {},
): Record<string, unknown> & {
  id: string;
  nome: string;
  revisao: number;
  etapa: string;
  funil: string;
  temperatura: string | null;
  responsavel_id: string;
} {
  return {
    id: id(n),
    nome: `Ficha ${n}`,
    origem: "manual",
    etapa: "novo",
    funil: "venda",
    mensagem: "Mensagem sintética",
    etapa_em: instante,
    responsavel_id: uid,
    atribuido_em: instante,
    capture_id: null,
    captador_id: null,
    motivo_perda_id: null,
    motivo_perda_obs: null,
    created_at: instante,
    updated_at: instante,
    aceito_em: instante,
    ultima_interacao_em: null,
    no_banco_desde: null,
    simulado: false,
    anuncio_codigo: "REF-01",
    anuncio_portal_id: null,
    portal_tipo: null,
    portal_temperatura: "alta",
    portal_transacao: null,
    proximo_contato_em: null,
    proximo_contato_motivo: null,
    sale_id: null,
    capture_convertida_id: null,
    convertido_em: null,
    arquivado_em: null,
    imovel_interesse: "Interesse literal",
    temperatura: null,
    revisao: 0,
    pode_classificar: true,
    ...campos,
  };
}
type Linha = ReturnType<typeof item>;
type Dados = Record<string, unknown>;
type Chamada = { fn: string; corpo: Dados; sub: string; url: URL };
let carteira: Linha[] = [],
  chamadas: Chamada[] = [],
  externas = 0,
  tarefas: Dados[] = [],
  eventos: Dados[] = [];
const chamadasDe = (fn: string) => chamadas.filter((x) => x.fn === fn);
const erro = (code = "XX000", message = "Falha") =>
  Response.json({ code, message }, { status: code === "42501" ? 403 : 400 });
const tabela = (rows: unknown[]) =>
  Response.json(rows.slice(0, 1000), { headers: { "Content-Range": `0-999/${rows.length}` } });
let interceptar: (c: Chamada) => Response | undefined | Promise<Response | undefined>;
const envelope = () => ({
  itens: carteira.filter(
    (l) => l.responsavel_id === uid && l.funil === "venda" && !l.arquivado_em && !l.reservado,
  ),
  hoje_sp: hojeSP(),
});
function quadro() {
  const q = envelope();
  return Response.json({ ...q, total: q.itens.length });
}
async function fetchFalso(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== URL_SB) {
    externas++;
    return erro();
  }
  const fn = url.pathname.split("/").pop()!;
  if (fn === "user") return Response.json({ id: uid });
  const corpo = init?.body ? JSON.parse(String(init.body)) : {};
  const sub = new Headers(init?.headers).get("authorization")?.split(".")[1];
  const c = { fn, corpo, sub: sub ? JSON.parse(atob(sub)).sub : "", url };
  chamadas.push(c);
  const r = await interceptar(c);
  if (r) return r;
  const ids: string[] = corpo._ids ?? [];
  const l = carteira.find((x) => x.id === corpo._lead);
  const alvo = url.searchParams.get("lead_id")?.slice(3);
  switch (fn) {
    case "crm_enabled":
      return Response.json(habilitado);
    case "current_org_id":
      return Response.json(org);
    case P:
      return negado ? erro("42501") : quadro();
    case "leads":
      return tabela(
        carteira.filter(
          (l) =>
            l.responsavel_id === uid &&
            !l.arquivado_em &&
            (!url.searchParams.has("funil") || url.searchParams.get("funil")!.includes(l.funil)),
        ),
      );
    case "lead_reativo_sou_dono":
      return Response.json(false);
    case "lead_reativo_pagina":
      return Response.json([]);
    case "lead_contatos":
      return ids.length > 500
        ? erro("22023")
        : tabela(
            carteira
              .filter((x) => ids.includes(x.id) && x.aceito_em && !x.no_banco_desde)
              .map((x) => ({ id: x.id, telefone: null, email: "teste@example.invalid" })),
          );
    case "lead_tarefas_resumo":
      return ids.length > 1000
        ? erro("22023")
        : tabela(
            ids.flatMap((lead_id) => {
              const ts = tarefas.filter((t) => t.lead_id === lead_id);
              return ts.length
                ? [
                    {
                      lead_id,
                      total: ts.length,
                      concluidas: ts.filter((t) => t.concluida).length,
                      proximo_prazo:
                        ts
                          .filter((t) => !t.concluida && t.prazo)
                          .map((t) => t.prazo)
                          .sort()[0] ?? null,
                    },
                  ]
                : [];
            }),
          );
    case "lead_tarefas":
      return tabela(tarefas.filter((t) => t.lead_id === alvo));
    case "lead_eventos":
      return tabela(eventos.filter((t) => t.lead_id === alvo));
    case "lead_opcoes":
      return Response.json({ responsaveis: [{ id: uid, nome: "Titular" }], capturas: [] });
    case "lead_motivos_perda":
      return tabela([{ id: id(3050), nome: "Desistiu", ativo: true, ordem: 1 }]);
    case "lead_tarefa_criar":
      tarefas.push(tarefa(900, corpo._lead, corpo._titulo, corpo._prazo));
      return Response.json(id(900));
    case "lead_tarefa_concluir":
      Object.assign(
        tarefas.find((t) => t.id === corpo._id)!,
        { concluida: corpo._concluida },
      );
      return Response.json(null);
    case "lead_tarefa_excluir":
      tarefas = tarefas.filter((t) => t.id !== corpo._id);
      return Response.json(null);
    case "lead_arquivar":
      if (l) l.arquivado_em = instante;
      return Response.json(instante);
    case "crm_definir_funil":
      if (l) l.funil = corpo._funil;
      return Response.json(null);
    case "crm_converter_venda":
      if (l) {
        l.etapa = "ganho";
        l.pode_classificar = false;
        l.sale_id = id(3333);
      }
      return Response.json(id(3333));
    case "crm_mover":
    case "crm_proximo_contato":
    case "crm_contato_feito":
      if (!l) return erro("42501");
      if (fn === "crm_contato_feito") {
        if (corpo._visto_em !== l.proximo_contato_em)
          return erro("22023", "Proximo contato ja foi alterado");
        eventos.push(
          evento(501, "contato_feito", corpo._resultado, corpo._obs),
          evento(502, "proximo_contato", corpo._proximo_em, corpo._proximo_motivo),
        );
      }
      if (fn === "crm_mover") {
        l.etapa = corpo._etapa;
        if (l.etapa === "ganho") l.pode_classificar = false;
      }
      l.proximo_contato_em = corpo._proximo_em;
      l.proximo_contato_motivo = corpo._proximo_motivo;
      return Response.json(null);
    case W:
      if (!l || !l.pode_classificar) return erro("42501");
      if (l.revisao !== corpo._revisao) return erro("40001");
      l.temperatura = corpo._temperatura;
      l.revisao++;
      return Response.json({ lead_id: l.id, temperatura: l.temperatura, revisao: l.revisao });
    default:
      return tabela([]);
  }
}
async function login() {
  const payload = btoa(
    JSON.stringify({
      sub: uid,
      exp: Math.floor(Date.now() / 1000) + 3600,
      role: "authenticated",
      session_id: id(9999),
    }),
  );
  const { error } = await supabase.auth.setSession({
    access_token: `eyJhbGciOiJIUzI1NiJ9.${payload.replace(/=+$/, "")}.ZmFrZQ`,
    refresh_token: "ficticio",
  });
  expect(error).toBeNull();
}
beforeEach(async () => {
  vi.stubGlobal("fetch", fetchFalso);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("scrollTo", () => undefined);
  plataforma = false;
  como = false;
  dia = hojeSP();
  uid = C;
  org = A;
  roles = ["corretor"];
  habilitado = true;
  negado = false;
  chamadas = [];
  externas = 0;
  tarefas = [];
  eventos = [];
  carteira = [item(1)];
  interceptar = () => undefined;
  await login();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(externas).toBe(0);
});
const catalogo: string[] = [];
function caso(rotulo: string, fn: () => Promise<void>) {
  it(
    rotulo,
    async () => {
      catalogo.push(rotulo);
      await fn();
    },
    30000,
  );
}
const contexto = () =>
  ({
    user: uid ? { id: uid, app_metadata: { organization_id: org } } : null,
    roles,
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    hasRole: (r: string) => roles.includes(r),
    platformContext: plataforma ? { organizationId: org } : null,
    impersonation: como ? {} : null,
    platformReady: true,
    loading: false,
  }) as unknown as React.ContextType<typeof AuthContextParaTeste>;
async function abrir() {
  const raiz = createRootRoute();
  const crm = createRoute({
    getParentRoute: () => raiz,
    path: "/crm",
    component: Route.options.component,
    beforeLoad: () => Route.options.beforeLoad?.({} as never),
  });
  const router = createRouter({
    routeTree: raiz.addChildren([
      crm,
      createRoute({
        getParentRoute: () => raiz,
        path: "/dashboard",
        component: () => <p>Fora do CRM</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/crm"] }),
  });
  const app = () => (
    <AuthContextParaTeste.Provider value={contexto()}>
      <RouterProvider router={router} />
    </AuthContextParaTeste.Provider>
  );
  await router.load();
  const view = render(app());
  return () => view.rerender(app());
}
const chip = (s: string) => screen.getByTestId(`crm-filtro-venda-${s}`);
const totais = () =>
  ["todos", "atrasados", "hoje", "quentes", "sem"].map((s) =>
    Number(chip(s).textContent?.match(/\d+/)?.[0]),
  );
const desktop = () => within(screen.getByTestId("crm-quadro"));
const cartao = (n = 1) =>
  desktop().getByText(`Ficha ${n}`).closest<HTMLElement>('[data-testid="crm-cartao"]')!;
const clique = (el: HTMLElement) => fireEvent.click(el);
const mudar = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const espera = async (n = 1) => {
  await waitFor(() => expect(cartao(n)).toBeTruthy());
};
const carga = async () => {
  await abrir();
  await espera();
};
function massa() {
  return [
    item(1, {
      temperatura: "quente",
      revisao: 1,
      proximo_contato_em: somarDias(dia, -2),
      proximo_contato_motivo: "Telefonar",
    }),
    item(2, { temperatura: "frio", revisao: 2, proximo_contato_em: dia }),
    item(3, { origem: "site", etapa: "visita_agendada", temperatura: "quente", revisao: 1 }),
    item(4, { etapa: "ganho", temperatura: "quente", revisao: 1, pode_classificar: false }),
    item(5, { origem: "site", etapa: "em_atendimento", aceito_em: null, pode_classificar: false }),
    item(6, {
      etapa: "proposta",
      temperatura: "morno",
      revisao: 3,
      proximo_contato_em: somarDias(dia, -1),
    }),
  ];
}
caso("Q01", async () => {
  carteira = massa();
  await carga();
  expect(chamadasDe("crm_enabled")).toHaveLength(1);
  expect(screen.getAllByRole("tab")).toHaveLength(4);
  expect(screen.getByTestId("crm-regua").querySelectorAll("li")).toHaveLength(6);
  expect(desktop().getAllByTestId("crm-cartao")).toHaveLength(6);
  expect(chip("todos").getAttribute("aria-pressed")).toBe("true");
  expect(totais()).toEqual([6, 2, 1, 3, 2]);
});
caso("Q17", async () => {
  for (const n of [501, 1000, 1001]) {
    carteira = Array.from({ length: n }, (_, i) => item(i + 1));
    chamadas = [];
    const lista = await listarLeadsCrm(uid);
    expect(lista).toHaveLength(n);
    expect(lista.find((l) => l.id === id(n))?.contato_liberado).toBe(true);
    expect(chamadasDe(P)).toHaveLength(1);
    await resumoTarefas(lista.map((l) => l.id));
    for (const fn of ["lead_contatos", "lead_tarefas_resumo"]) {
      const lotes = chamadasDe(fn).map((c) => c.corpo._ids as string[]);
      expect(lotes.every((l) => l.length <= 500)).toBe(true);
      expect(new Set(lotes.flat()).size).toBe(n);
    }
  }
  // Perda do lote intermediário nunca libera um pedaço do telefone da carteira.
  chamadas = [];
  interceptar = (c) =>
    c.fn === "lead_contatos" && chamadasDe(c.fn).length === 2 ? erro() : undefined;
  const parcial = await listarLeadsCrm(uid);
  expect(parcial).toHaveLength(1001);
  expect(parcial.every((x) => x.contatoIndisponivel && !x.contato_liberado)).toBe(true);
  // Troca no corte entre lotes: resposta antiga chega por último, inclusive contatos.
  chamadas = [];
  const trava = barreira();
  interceptar = async (c) => {
    if (c.fn === "lead_contatos" && chamadasDe(c.fn).length === 2) await trava.p;
    return undefined;
  };
  await abrir();
  await waitFor(() => expect(chamadasDe("lead_contatos")).toHaveLength(2));
  carteira = [item(2000)];
  foco();
  await espera(2000);
  await act(async () => trava.liberar());
  await waitFor(() => expect(chamadasDe("lead_contatos")).toHaveLength(4));
  expect(totais()[0]).toBe(1);
  expect(cartao(2000)).toBeTruthy();
});

function tarefa(n: number, lead_id = id(1), titulo = "Tarefa " + n, prazo: string | null = dia) {
  return {
    id: id(n),
    lead_id,
    titulo,
    prazo,
    responsavel_id: uid,
    criado_por: uid,
    concluida: false,
    concluida_em: null,
    created_at: instante,
  };
}
function evento(n: number, tipo: string, para: string, nota: string | null) {
  return {
    id: id(n),
    lead_id: id(1),
    tipo,
    para,
    nota,
    de: null,
    autor_id: uid,
    created_at: instante,
  };
}
const detalhe = () => within(screen.getByRole("dialog"));
const fogo = (n = 1) => within(cartao(n)).getByRole("button", { name: /[Qq]uente/ });
const botao = (name: string | RegExp) => screen.getByRole("button", { name });
const foco = () => fireEvent(window, new Event("focus"));
const alterar = async (valor: string) => {
  mudar(screen.getByLabelText("Temperatura"), valor);
  clique(botao("Salvar temperatura"));
  await waitFor(() => expect(screen.queryByText("Salvando…")).toBeNull());
};
const escritos = () =>
  chamadas.filter((c) =>
    /^(crm_(mover|proximo|contato|converter|definir|venda_temperatura)|lead_(arquivar|tarefa_|criar|aceitar|atribuir))/.test(
      c.fn,
    ),
  );
// Cada grupo é expandido dentro das três células. A RLS e todos os subcasos da
// atribuição são executados no kit F1; aqui a fronteira é o JSON sob o JWT do ator.
const matriz = [
  ["corretor"],
  ["corretor"],
  ["gestor", "gestor:ancestral", "gestor:auxiliar"],
  ["gestor", "gestor:sem-vinculo"],
  ["team_leader", "team_leader:auxiliar"],
  ["team_leader"],
  ["admin"],
  ["super_admin"],
  ["corretor+gestor"],
  ["corretor+team_leader"],
  ["corretor+admin", "corretor+super_admin"],
  ["financeiro"],
  ["juridico", "staff", "lancamento", "coordenador", ""],
  ["fotografo"],
  [
    "locacao",
    "locacao:gestora",
    "locacao:contratos",
    "locacao:vistoria",
    "locacao:financeiro",
    "locacao:corretor",
  ],
  ["corretor"],
  ["gestor", "team_leader", "admin", "super_admin"],
  ["gestor:corretor-so-em-A", "admin:plataforma", "corretor:ver-como"],
  ["corretor:inativo", "corretor:revogado", "corretor:expirado", "corretor:sem-id"],
  ["corretor:sem-leads"],
  ["corretor:sem-crm"],
  ["anon"],
];
const numero = (n: number) => String(n).padStart(2, "0");
for (const tipo of ["QP", "QW", "QL"])
  matriz.forEach((grupo, i) => {
    const n = i + 1;
    caso(tipo + numero(n), async () => {
      for (const [j, papel] of grupo.entries()) {
        cleanup();
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        chamadas = [];
        org = n >= 16 && n <= 18 ? B : A;
        uid = n === 1 || n === 18 ? C : id(7100 + 10 * n + j);
        roles = papel.split(":")[0].split("+").filter(Boolean);
        plataforma = papel.includes("plataforma");
        como = papel.includes("ver-como");
        negado = n === 19;
        habilitado = n !== 20 && n !== 21;
        if (n === 22 || papel.endsWith("sem-id")) {
          await supabase.auth.signOut({ scope: "local" });
          uid = "";
        } else await login();
        const permitido = n <= 11 || n === 16 || n === 17 || (n === 18 && !plataforma);
        const escrita = [1, 2, 9, 10, 11, 16].includes(n);
        const proprio = item(1, {
          pode_classificar: escrita,
          temperatura: "frio",
          revisao: 8,
          proximo_contato_em: dia,
          proximo_contato_motivo: "Telefonar",
        });
        const fora = item(81, { nome: "Alheio", responsavel_id: id(7500) });
        const outro = item(82, { nome: "Outra unidade", responsavel_id: n === 1 ? id(7501) : C });
        carteira = [
          proprio,
          fora,
          { ...outro, responsavel_id: id(7502) },
          item(83, { responsavel_id: null }),
          item(84, { arquivado_em: instante }),
          item(85, { reservado: true }),
        ];
        tarefas = [tarefa(1), { ...tarefa(2), criado_por: id(7500), responsavel_id: id(7500) }];
        eventos = [evento(10, "contato_feito", "falei", "Nota autorizada")];
        const antes = JSON.stringify(carteira);
        await abrir();
        if (!permitido) {
          await waitFor(() =>
            expect(document.body.textContent).toMatch(
              /Fora do CRM|CRM indisponível|Não foi possível carregar a carteira/,
            ),
          );
          expect(screen.queryByTestId("crm-quadro")).toBeNull();
          expect(screen.queryByText("Temperatura")).toBeNull();
          expect(document.body.textContent).not.toMatch(
            /Ficha|Alheio|Interesse literal|Telefonar|Nota autorizada|example.invalid/,
          );
          expect(chamadasDe(P)).toHaveLength(n === 19 && uid ? 1 : 0);
          expect(chamadasDe("crm_enabled")).toHaveLength(uid ? 1 : 0);
          for (const fn of [
            "lead_contatos",
            "lead_tarefas_resumo",
            "lead_eventos",
            "lead_tarefas",
            W,
          ])
            expect(chamadasDe(fn), papel).toHaveLength(0);
          expect(escritos()).toEqual([]);
          expect(JSON.stringify(carteira)).toBe(antes);
          continue;
        }
        await espera();
        expect(chamadasDe(P)[0]).toMatchObject({ sub: uid, corpo: {} });
        expect(desktop().getAllByTestId("crm-cartao")).toHaveLength(1);
        expect(document.body.textContent).not.toMatch(/Alheio|Outra unidade|Ficha 8/);
        if (tipo === "QP") {
          expect(totais()).toEqual([1, 0, 1, 0, 0]);
          const c = cartao().textContent!;
          for (const texto of [
            "Ficha 1",
            "Frio",
            "Interesse literal",
            "REF-01",
            "Manual",
            "Hoje",
            "Telefonar",
          ])
            expect(c).toContain(texto);
          expect(cartao().closest('[data-testid="crm-coluna-novo"]')).toBeTruthy();
          clique(cartao());
          expect(detalhe().getByText("Mensagem sintética")).toBeTruthy();
          expect(detalhe().getByText("Interesse literal")).toBeTruthy();
          expect(detalhe().getAllByText("Novo").length).toBeGreaterThan(0);
        } else if (tipo === "QW") {
          expect(!!within(cartao()).queryByRole("button", { name: "Marcar como quente" })).toBe(
            escrita,
          );
          clique(cartao());
          expect(!!screen.queryByLabelText("Temperatura")).toBe(escrita);
          if (escrita) {
            for (const [k, t] of ["morno", "quente", "frio", ""].entries()) {
              await alterar(t);
              expect(chamadasDe(W)[k]).toMatchObject({ sub: uid });
              expect(chamadasDe(W)[k].corpo).toEqual({
                _lead: id(1),
                _temperatura: t || null,
                _revisao: 8 + k,
                _atribuido_em: instante,
              });
              expect(proprio.temperatura).toBe(t || null);
            }
            expect(escritos()).toHaveLength(4);
          }
        } else {
          expect(chamadasDe("lead_contatos")[0].corpo).toEqual({ _ids: [id(1)] });
          clique(cartao());
          expect(detalhe().getByText("teste@example.invalid")).toBeTruthy();
          expect(await screen.findByText(/Nota autorizada/)).toBeTruthy();
          expect(screen.getByLabelText("Mover para")).toBeTruthy();
          expect(botao("✅ Feito")).toBeTruthy();
          expect(botao(/Editar data/)).toBeTruthy();
          expect(botao("Converter em venda")).toBeTruthy();
          expect(screen.getByTestId("lead-arquivar")).toBeTruthy();
          expect(screen.queryByText("Desarquivar")).toBeNull();
          expect(screen.getByLabelText("Título da nova tarefa")).toBeTruthy();
          expect(
            ((await screen.findByLabelText("Concluir tarefa Tarefa 1")) as HTMLButtonElement)
              .disabled,
          ).toBe(false);
          const bloqueado = screen.getByLabelText("Concluir tarefa Tarefa 2") as HTMLButtonElement;
          expect(bloqueado.disabled).toBe(true);
          clique(bloqueado);
          expect(screen.queryByLabelText("Excluir tarefa Tarefa 2")).toBeNull();
          expect(screen.getByLabelText("Excluir tarefa Tarefa 1")).toBeTruthy();
          expect(!!screen.queryByLabelText("Responsável")).toBe(
            roles.some((r) => ["gestor", "admin", "super_admin"].includes(r)),
          );
          for (const fn of ["lead_eventos", "lead_tarefas"])
            expect(chamadasDe(fn)[0].url.searchParams.get("lead_id")).toBe(`eq.${id(1)}`);
        }
        if (tipo !== "QW" || !escrita) {
          expect(escritos()).toEqual([]);
          expect(JSON.stringify(carteira)).toBe(antes);
        }
        expect(chamadasDe("crm_venda_quentes_por_corretor")).toEqual([]);
      }
    });
  });

caso("Q02", async () => {
  carteira = massa();
  await carga();
  mudar(screen.getByLabelText("Filtrar por origem"), "manual");
  expect(totais()).toEqual([4, 2, 1, 2, 0]);
  clique(chip("quentes"));
  expect(desktop().getAllByTestId("crm-cartao")).toHaveLength(2);
  expect(screen.getByText("Mostrando 2 de 6")).toBeTruthy();
  clique(chip("sem"));
  expect(screen.getByText(/Nenhum resultado/)).toBeTruthy();
  clique(botao("Ver todos"));
  expect(totais()).toEqual([6, 2, 1, 3, 2]);
  mudar(screen.getByLabelText("Escolher etapa"), "perdido");
  expect(screen.getByText(/Nenhum lead em/)).toBeTruthy();
  carteira = [];
  foco();
  expect(await screen.findByText(/Nenhum lead de Venda/)).toBeTruthy();
});
caso("Q03", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-01T02:59:59.800Z"));
  await login();
  dia = "2027-01-31";
  carteira = [
    item(1, { proximo_contato_em: dia }),
    item(2),
    item(4, { proximo_contato_em: "2027-01-29" }),
    item(3, { proximo_contato_em: "2027-01-29" }),
    item(5, { proximo_contato_em: "2027-02-01" }),
  ];
  tarefas = [tarefa(1, id(1), "Vencida", "2027-01-22")];
  await carga();
  expect(
    desktop()
      .getAllByTestId("crm-cartao")
      .map((c) => c.textContent?.slice(0, 7)),
  ).toEqual(["Ficha 3", "Ficha 4", "Ficha 2", "Ficha 1", "Ficha 5"]);
  expect(totais()).toEqual([5, 2, 1, 0, 1]);
  expect(cartao(5).textContent).toContain("Amanhã");
  vi.setSystemTime(new Date("2027-02-01T03:00:00Z"));
  await waitFor(() => expect(totais()).toEqual([5, 3, 1, 0, 1]));
  expect(cartao().textContent).toContain("Atrasado há 1 dia");
});
caso("Q04", async () => {
  carteira = [
    ...massa(),
    item(7, { etapa: "perdido", pode_classificar: false, proximo_contato_em: somarDias(dia, -4) }),
    item(8, { no_banco_desde: instante, pode_classificar: false }),
    item(9, { arquivado_em: instante }),
    item(10, { reservado: true }),
    item(11, { responsavel_id: null }),
  ];
  await carga();
  expect(totais()).toEqual([8, 2, 1, 3, 3]);
  expect(cartao(8).textContent).toContain("No banco");
  expect(cartao(5).textContent).toContain("Aguardando aceite");
  for (const n of [4, 5, 7, 8])
    expect(within(cartao(n)).queryByLabelText(/quente|Mover/)).toBeNull();
  clique(cartao(5));
  expect(screen.queryByLabelText("Temperatura")).toBeNull();
  expect(screen.queryByLabelText("Mover para")).toBeNull();
  expect(screen.queryByText("teste@example.invalid")).toBeNull();
  expect(screen.queryByTestId("lead-tarefas")).toBeNull();
});
caso("Q05", async () => {
  interceptar = (c) =>
    c.fn === "lead_eventos"
      ? Response.json([], { headers: { "Content-Range": "*/1" } })
      : undefined;
  const longo = "<b>" + "X".repeat(297);
  const link = "https://exemplo.invalid/casa";
  carteira = [
    item(1, { imovel_interesse: link, capture_id: id(30) }),
    item(2, { imovel_interesse: "  " }),
    item(3, { imovel_interesse: null, capture_id: id(30) }),
    item(4, { imovel_interesse: longo }),
    item(5, { imovel_interesse: "javascript:alert(1)" }),
  ];
  await carga();
  expect(cartao().textContent).toContain(link);
  expect(cartao().textContent).toContain("Imóvel vinculado");
  expect(cartao().querySelector("a")).toBeNull();
  expect(cartao(3).textContent).toContain("Imóvel vinculado");
  expect(cartao(2).textContent).not.toContain("Imóvel");
  expect(cartao(4).textContent).toContain(longo);
  expect(cartao(4).querySelector("b")).toBeNull();
  expect(document.body.textContent).not.toMatch(/Até R|Etiqueta|Investidor|Orçamento|Região/);
  clique(cartao());
  expect(detalhe().getByText(link).getAttribute("rel")).toContain("noopener");
  expect(detalhe().getByText(link).getAttribute("href")).toBe(link);
  expect(detalhe().getByText(/captador:/)).toBeTruthy();
  await screen.findByText(/Último contato: Histórico indisponível/);
  expect(screen.queryByText(/Sem registro de Feito/)).toBeNull();
});
caso("Q06", async () => {
  for (const esperado of [true, false]) {
    await carga();
    expect(fogo().getAttribute("aria-pressed")).toBe(String(!esperado));
    clique(fogo());
    await waitFor(() => expect(fogo().getAttribute("aria-pressed")).toBe(String(esperado)));
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();
  }
  await carga();
  expect(fogo().getAttribute("aria-pressed")).toBe("false");
  expect(escritos().map((x) => x.corpo._temperatura)).toEqual(["quente", null]);
});
caso("Q07", async () => {
  await carga();
  clique(cartao());
  mudar(screen.getByLabelText("Temperatura"), "morno");
  clique(botao("Cancelar"));
  expect(escritos()).toEqual([]);
  for (const valor of ["frio", "morno", "", "quente"]) await alterar(valor);
  expect(escritos().map((x) => x.corpo._temperatura)).toEqual(["frio", "morno", null, "quente"]);
  cleanup();
  await carga();
  clique(chip("quentes"));
  clique(fogo());
  await screen.findByText(/saiu do filtro/);
  expect(totais()[3]).toBe(0);
  clique(botao("Ver todos"));
  expect(cartao()).toBeTruthy();
});
function barreira() {
  let liberar!: () => void;
  const p = new Promise<void>((r) => (liberar = r));
  return { p, liberar };
}
caso("Q08", async () => {
  const b = barreira();
  await carga();
  interceptar = async (c) => {
    if (c.fn === W) {
      await b.p;
      return erro();
    }
  };
  clique(fogo());
  clique(fogo());
  await waitFor(() => expect(chamadasDe(W)).toHaveLength(1));
  expect((fogo() as HTMLButtonElement).disabled).toBe(true);
  b.liberar();
  await screen.findByText(/Não foi possível salvar/);
  await waitFor(() => expect((fogo() as HTMLButtonElement).disabled).toBe(false));
  expect(fogo().getAttribute("aria-pressed")).toBe("false");
  // Após resposta perdida, o foco substitui a releitura. O retorno descartado
  // não pode habilitar outro toque sobre a revisão antiga.
  const antiga = barreira();
  const vigente = barreira();
  const consultas = chamadasDe(P).length;
  interceptar = (c) => {
    if (c.fn === W) {
      Object.assign(carteira[0], { temperatura: "quente", revisao: 1 });
      return erro();
    }
    if (c.fn === P)
      return (chamadasDe(P).length === consultas + 1 ? antiga : vigente).p.then(quadro);
  };
  clique(fogo());
  await waitFor(() => expect(chamadasDe(P)).toHaveLength(consultas + 1));
  foco();
  await waitFor(() => expect(chamadasDe(P)).toHaveLength(consultas + 2));
  const contatos = chamadasDe("lead_contatos").length;
  await act(async () => antiga.liberar());
  await waitFor(() => expect(chamadasDe("lead_contatos")).toHaveLength(contatos + 1));
  expect((fogo() as HTMLButtonElement).disabled).toBe(true);
  clique(fogo());
  await act(async () => vigente.liberar());
  await waitFor(() => expect(totais()[3]).toBe(1));
  expect(chamadasDe(W)).toHaveLength(2);
  interceptar = () => undefined;
  Object.assign(carteira[0], { temperatura: "frio", revisao: 2 });
  clique(fogo());
  await screen.findByText(/Este lead mudou/);
  await waitFor(() => expect(cartao().textContent).toContain("Frio"));
  expect(carteira[0].revisao).toBe(2);
  interceptar = (c) => {
    if (c.fn === W) {
      carteira = [];
      return erro("42501");
    }
  };
  clique(cartao());
  mudar(screen.getByLabelText("Temperatura"), "quente");
  clique(botao("Salvar temperatura"));
  await screen.findByText(/Nenhum lead de Venda/);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(escritos()).toHaveLength(4);
});
caso("Q09", async () => {
  await carga();
  await waitFor(() => expect(cartao().textContent).toContain("sem tarefas"));
  clique(cartao());
  const input = await screen.findByLabelText("Título da nova tarefa");
  mudar(input, "Conferir");
  mudar(screen.getByLabelText("Prazo da nova tarefa"), dia);
  fireEvent.submit(input.closest("form")!);
  const marcar = await screen.findByLabelText("Concluir tarefa Conferir");
  expect(chamadasDe("lead_tarefa_criar")[0].corpo).toEqual({
    _lead: id(1),
    _titulo: "Conferir",
    _prazo: dia,
  });
  clique(marcar);
  await waitFor(() => expect(cartao().textContent).toContain("1 de 1 tarefa"));
  expect(within(cartao()).queryByTestId("crm-card-prazo-tarefa")).toBeNull();
  clique(await screen.findByLabelText("Reabrir tarefa Conferir"));
  await waitFor(() => expect(cartao().textContent).toContain("0 de 1 tarefa"));
  vi.stubGlobal("confirm", () => true);
  clique(await screen.findByLabelText("Excluir tarefa Conferir"));
  await waitFor(() => expect(cartao().textContent).toContain("sem tarefas"));
  expect(tarefas).toHaveLength(0);
  tarefas = [
    { ...tarefa(3, id(1), "Feita", "2024-01-01"), concluida: true },
    tarefa(4),
    tarefa(5, id(1), "Outra", somarDias(dia, -1)),
  ];
  foco();
  await waitFor(() => expect(cartao().textContent).toContain("1 de 3 tarefas"));
  expect(within(cartao()).getByTestId("crm-card-prazo-tarefa").dataset.estado).toBe("vencida");
  expect(totais()[1]).toBe(0);
});
caso("Q10", async () => {
  carteira = Array.from({ length: 1001 }, (_, i) => item(i + 1));
  interceptar = (c) =>
    c.fn === "lead_tarefas_resumo" && chamadasDe(c.fn).length === 2 ? erro() : undefined;
  await carga();
  await waitFor(() => expect(cartao().textContent).toContain("Tarefas indisponíveis"));
  expect(within(cartao()).queryByRole("progressbar")).toBeNull();
  expect(totais()[0]).toBe(1001);
  interceptar = () => undefined;
  clique(botao("Tentar de novo"));
  await waitFor(() => expect(cartao().textContent).toContain("sem tarefas"));
  expect(chamadasDe("lead_tarefas_resumo").at(-1)?.corpo._ids).toEqual([id(1001)]);
});
const destino = (e: string) => mudar(within(cartao()).getByLabelText("Mover Ficha 1"), e);
const campo = () => screen.getByPlaceholderText(/ligar para confirmar/) as HTMLInputElement;
const data = () => screen.getByRole("dialog").querySelector("input[type=date]") as HTMLInputElement;
const feito = () => clique(within(cartao()).getByRole("button", { name: "✅ Feito" }));
caso("Q11", async () => {
  await carga();
  for (const [e, texto] of [
    ["visita_agendada", "Confirmar visita"],
    ["proposta", "Acompanhar proposta"],
    ["em_atendimento", "Enviar opções"],
  ]) {
    destino(e);
    expect(campo().value).toBe(texto);
    clique(botao("Cancelar"));
  }
  clique(within(cartao()).getByText("Definir próximo contato"));
  expect(campo().value).toBe("Fazer primeiro contato");
  mudar(campo(), "  ");
  expect((botao("Salvar") as HTMLButtonElement).disabled).toBe(true);
  mudar(campo(), "a".repeat(201));
  expect((botao("Salvar") as HTMLButtonElement).disabled).toBe(true);
  mudar(campo(), "Revisar");
  for (const n of [-1, 367]) {
    mudar(data(), somarDias(dia, n));
    expect((botao("Salvar") as HTMLButtonElement).disabled).toBe(true);
  }
  foco();
  expect(campo().value).toBe("Revisar");
  expect(escritos()).toEqual([]);
  mudar(data(), dia);
  clique(botao("Salvar"));
  await waitFor(() => expect(cartao().textContent).toContain("Revisar"));
  clique(within(cartao()).getByText("✏️ Editar"));
  expect(campo().value).toBe("Revisar");
  mudar(data(), somarDias(dia, 366));
  mudar(campo(), "x".repeat(200));
  clique(botao("Salvar"));
  await waitFor(() => expect(escritos()).toHaveLength(2));
  expect(escritos()[1].corpo).toEqual({
    _lead: id(1),
    _proximo_em: somarDias(dia, 366),
    _proximo_motivo: "x".repeat(200),
  });
});
caso("Q12", async () => {
  for (const [r, rotulo, sugestao] of [
    ["falei", "Falei com o cliente", "Pedir retorno da visita"],
    ["nao_atendeu", "Não atendeu", "Tentar novamente"],
    ["mensagem", "Mandei mensagem", "Pedir retorno da visita"],
  ]) {
    eventos = [];
    chamadas = [];
    carteira = [item(1, { etapa: "visita_agendada", proximo_contato_em: dia })];
    await carga();
    clique(cartao());
    await screen.findByText(/Sem registro de Feito/);
    clique(botao("✅ Feito"));
    clique(botao(rotulo));
    expect(campo().value).toBe(sugestao);
    const obs = screen.getByRole("dialog").querySelector("textarea")!;
    mudar(obs, "x".repeat(501));
    expect((botao("Salvar") as HTMLButtonElement).disabled).toBe(true);
    mudar(obs, "Nota única");
    mudar(campo(), "Conferir");
    clique(botao("Salvar"));
    await waitFor(() => expect(document.querySelectorAll("[role=dialog] ol li")).toHaveLength(2));
    expect(screen.getByText(/Último contato:/).textContent).toContain(rotulo);
    expect(screen.getAllByText(/Nota única/)).toHaveLength(1);
    expect(escritos()).toHaveLength(1);
    expect(escritos()[0].corpo).toEqual({
      _lead: id(1),
      _resultado: r,
      _obs: "Nota única",
      _visto_em: dia,
      _proximo_em: somarDias(dia, 7),
      _proximo_motivo: "Conferir",
    });
    cleanup();
  }
});
caso("Q13", async () => {
  carteira = massa();
  await carga();
  feito();
  clique(botao("Não atendeu"));
  interceptar = (c) => (c.fn === "crm_contato_feito" ? erro() : undefined);
  clique(botao("Salvar"));
  await waitFor(() => expect((botao("Salvar") as HTMLButtonElement).disabled).toBe(false));
  expect(eventos).toHaveLength(0);
  interceptar = () => undefined;
  carteira[0].proximo_contato_em = dia;
  clique(botao("Salvar"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(cartao().textContent).toContain("Hoje");
  expect(escritos()).toHaveLength(2);
  expect(eventos).toHaveLength(0);
  expect(chamadasDe("crm_proximo_contato")).toHaveLength(0);
});
caso("Q14", async () => {
  await carga();
  fireEvent.keyDown(cartao(), { key: "Enter" });
  expect(screen.getByLabelText("Mover para")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  destino("ganho");
  expect(botao("Converter em venda")).toBeTruthy();
  clique(botao("Cancelar"));
  expect(escritos()).toEqual([]);
  destino("ganho");
  clique(botao(/Só mover/));
  await waitFor(() => expect(cartao().closest('[data-testid="crm-coluna-ganho"]')).toBeTruthy());
  expect(chamadasDe("crm_mover")[0].corpo._etapa).toBe("ganho");
  expect(within(cartao()).queryByLabelText("Mover Ficha 1")).toBeNull();
  cleanup();
  carteira = [item(1)];
  await carga();
  destino("ganho");
  clique(botao("Converter em venda"));
  await waitFor(() => expect(chamadasDe("crm_converter_venda")[0].corpo).toEqual({ _lead: id(1) }));
  expect(carteira[0].sale_id).toBe(id(3333));
  cleanup();
  await carga();
  expect(cartao().textContent).toMatch(/Venda vinculada/i);
});
caso("Q15", async () => {
  await carga();
  destino("perdido");
  expect((botao("Arquivar") as HTMLButtonElement).disabled).toBe(true);
  clique(botao("Voltar"));
  expect(escritos()).toEqual([]);
  destino("perdido");
  mudar(screen.getByLabelText(/Motivo do arquivamento/), id(3050));
  interceptar = (c) => (c.fn === "lead_arquivar" ? erro() : undefined);
  clique(botao("Arquivar"));
  await screen.findByRole("alert");
  expect(cartao()).toBeTruthy();
  expect(screen.getByLabelText("Minha fila do dia (1)")).toBeTruthy();
  interceptar = () => undefined;
  clique(botao("Arquivar"));
  await screen.findByText(/Nenhum lead de Venda/);
  expect(screen.getByLabelText("Minha fila do dia (0)")).toBeTruthy();
  expect(chamadasDe("crm_mover")).toEqual([]);
  expect(chamadasDe("lead_arquivar")[1].corpo).toEqual({ _lead: id(1), _motivo_id: id(3050) });
});
caso("Q16", async () => {
  carteira = [...massa(), item(7, { funil: "captacao" }), item(8, { funil: "locacao" })];
  await carga();
  expect(botao(/Novo lead/)).toBeTruthy();
  for (const tab of [
    "Funil de Captação (1)",
    "Funil de Locação (1)",
    "Minha fila do dia (7)",
    "Funil de Venda (6)",
  ]) {
    fireEvent.mouseDown(screen.getByLabelText(tab), { button: 0 });
    await waitFor(() =>
      expect(screen.getByLabelText(tab).getAttribute("aria-selected")).toBe("true"),
    );
  }
  clique(cartao());
  clique(botao(/proprietário.*Trocar/));
  await waitFor(() => expect(totais()[0]).toBe(5));
  expect(chamadasDe("crm_definir_funil")[0].corpo).toEqual({ _lead: id(1), _funil: "captacao" });
  carteira[0].funil = "venda";
  foco();
  await espera();
  expect(totais()[3]).toBe(3);
  carteira[0].arquivado_em = instante;
  foco();
  await waitFor(() => expect(totais()[3]).toBe(2));
  carteira[0].arquivado_em = null;
  foco();
  await espera();
  expect(totais()[3]).toBe(3);
  carteira[0].responsavel_id = id(222);
  foco();
  await waitFor(() => expect(totais()[3]).toBe(2));
  expect(screen.queryByRole("dialog")).toBeNull();
});
caso("Q18", async () => {
  interceptar = (c) => (c.fn === P ? erro() : undefined);
  const renovar = await abrir();
  await screen.findByText(/Não foi possível carregar a carteira/);
  const semContagem = () => {
    const abas = screen.getAllByRole("tab");
    expect(abas.map((aba) => aba.getAttribute("aria-label"))).toEqual([
      "Funil de Venda",
      "Funil de Captação",
      "Funil de Locação",
      "Minha fila do dia",
    ]);
    for (const aba of abas) expect(aba.lastElementChild?.textContent).toBe("—");
  };
  semContagem();
  expect(screen.queryByTestId("crm-filtro-venda-todos")).toBeNull();
  const b = barreira();
  interceptar = async (c) => {
    if (c.fn === P) {
      const antiga = quadro();
      await b.p;
      return antiga;
    }
  };
  clique(botao("Tentar de novo"));
  await waitFor(() => expect(chamadasDe(P)).toHaveLength(2));
  semContagem();
  expect(screen.queryByTestId("crm-cartao")).toBeNull();
  interceptar = () => undefined;
  carteira = [item(2)];
  foco();
  await espera(2);
  await act(async () => b.liberar());
  const venda = screen.getByRole("tab", { name: "Funil de Venda (1)" });
  expect(venda.lastElementChild?.textContent).toBe("1");
  expect(screen.queryByText("Ficha 1")).toBeNull();
  clique(cartao(2));
  const t = barreira();
  interceptar = async (c) => {
    if (c.fn === P) await t.p;
    return undefined;
  };
  uid = id(77);
  org = B;
  roles = ["gestor"];
  carteira = [item(3, { pode_classificar: false })];
  await login();
  renovar();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Ficha 2")).toBeNull();
  await act(async () => t.liberar());
  await espera(3);
  expect(cartao(3)).toBeTruthy();
  // Mesmo usuário, mesmos papéis, trocou somente a unidade.
  clique(cartao(3));
  org = A;
  carteira = [item(6, { pode_classificar: false })];
  renovar();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Ficha 3")).toBeNull();
  await espera(6);
  for (const invalido of [
    { total: 2 },
    { itens: [item(1), item(1)], total: 2 },
    { itens: [item(1, { temperatura: undefined })] },
    { itens: [item(1, { responsavel_id: C })] },
    { itens: [item(1, { funil: null })] },
    { itens: [item(1, { proximo_contato_em: "2026-02-31" })] },
    { itens: [item(1, { revisao: -1 })] },
  ]) {
    interceptar = (c) =>
      c.fn === P ? Response.json({ ...envelope(), total: 1, ...invalido }) : undefined;
    foco();
    await screen.findByText(/Não foi possível carregar a carteira/);
    expect(screen.queryByTestId("crm-regua")).toBeNull();
  }
});
afterAll(() => {
  const serie = (n: number, prefixo: string) =>
    Array.from({ length: n }, (_, i) => prefixo + numero(i + 1));
  expect(catalogo.sort()).toEqual(
    [...serie(22, "QP"), ...serie(22, "QW"), ...serie(22, "QL"), ...serie(18, "Q")].sort(),
  );
  expect(catalogo).toHaveLength(84);
});
