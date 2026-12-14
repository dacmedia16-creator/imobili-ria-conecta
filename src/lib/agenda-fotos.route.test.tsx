// @vitest-environment jsdom
// Kit modelo-rota-real: rota + guarda + Supabase reais; sessão sintética, fetch local e saída do aviso interceptada.
import { createClient } from "@supabase/supabase-js";
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { BancoFotos, id, exemplo, iso, add, dia } from "./agenda-fotos.fixture";
let banco: BancoFotos;
let transformar: ((fn: string, valor: unknown) => Promise<unknown>) | undefined;
const avisos = vi.fn(async (_p: unknown) => true);
const rede = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input));
  const fn = url.pathname.split("/").pop()!;
  const args = JSON.parse(String(init?.body ?? "{}"));
  const valor = JSON.parse(JSON.stringify(banco.responder(fn, args)));
  const body = transformar ? await transformar(fn, valor) : valor;
  return new Response(JSON.stringify(body), {
    status: body && typeof body === "object" && "code" in body ? 403 : 200,
    headers: { "content-type": "application/json" },
  });
});
const origem = "https://fotos.invalid";
function cliente() {
  const sb = createClient(origem, "anon-ficticio", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: rede, headers: { Authorization: `Bearer teste.${banco.uid}.local` } },
  });
  vi.spyOn(sb.auth, "getSession").mockImplementation(
    async () =>
      ({
        data: { session: banco.uid ? { user: { id: banco.uid } } : null },
        error: null,
      }) as Awaited<ReturnType<typeof sb.auth.getSession>>,
  );
  return sb;
}
let sb: ReturnType<typeof cliente>;
vi.mock("@/integrations/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_, k) => Reflect.get(sb, k, sb) }),
}));
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ roles: banco.roles, user: { id: banco.uid }, loading: false }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/photo-notifications.functions", () => ({
  notifyPhotoSession: (p: unknown) => avisos(p),
}));
const { Route } = await import("@/routes/_authenticated/fotografo");
const { clearPlatformStateCache } = await import("./platform-context");
const raiz = createRootRoute();
const pai = createRoute({ getParentRoute: () => raiz, id: "_authenticated" });
const folha = Route.update({
  getParentRoute: () => pai,
  path: "/fotografo",
  id: "/fotografo",
} as never);
const arvore = raiz.addChildren([
  pai.addChildren([folha]),
  createRoute({ getParentRoute: () => raiz, path: "/dashboard", component: () => <p>Início</p> }),
]);
function montar(aba = "sessoes") {
  const history = createMemoryHistory({ initialEntries: [`/fotografo?aba=${aba}`] });
  const router = createRouter({ routeTree: arvore, history, defaultPendingMs: 0 });
  return render(<RouterProvider router={router} />);
}
const botao = (name: string) => screen.getByRole("button", { name });
const cartao = (n: number) =>
  within(screen.getByText(new RegExp(`Exemplo ${n}(?!\\d)`)).closest("li")!);
const pronto = async () => {
  await waitFor(() => expect(screen.queryByText("Salvando…")).toBeNull());
  return screen.findByRole("tab", { name: "Dias e horários" });
};
beforeEach(() => {
  banco = new BancoFotos();
  sb = cliente();
  clearPlatformStateCache();
  vi.stubGlobal("fetch", rede);
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  cleanup();
  transformar = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("F2.2 grade mista, pausa e intervalos reais sem Liberar", async () => {
  banco.sessoes.push(exemplo(8, iso("23:30", "2026-12-31")));
  montar("faixas");
  await pronto();
  expect(screen.queryByText("Liberar")).toBeNull();
  for (const t of [
    "08:00–10:00",
    "10:00–12:00",
    "12:00–14:00",
    "14:00–16:00",
    "16:00–18:00",
    "15:00–17:00",
    "19:00–21:00",
  ])
    expect(screen.getAllByText(t, { exact: false })).toHaveLength(1);
  expect(screen.getAllByText("Indisponível")).toHaveLength(2);
  expect(document.body.textContent).not.toContain("intervalo obrigatório");
  fireEvent.click(botao("Próximo mês"));
  await pronto();
  expect(screen.getByText(/Continuação/)).toBeTruthy();
  expect(screen.getByText("31/12/2026 às 23:30 → 01/01/2027 às 01:30")).toBeTruthy();
  expect(screen.getByText("4 fixos livres · 0 pendentes · 0 reservas")).toBeTruthy();
});

function escolher(nome: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name: nome }), { button: 0 });
}
const dialogo = () => within(screen.getByRole("dialog"));
function tocar(n: number, name: string) {
  fireEvent.click(cartao(n).getByRole("button", { name }));
}
async function decidir(n: number, name: string) {
  tocar(n, name);
  if (name === "Recusar" || name === "Desmarcar")
    fireEvent.click(dialogo().getByRole("button", { name }));
  await pronto();
}
const chamada = (fn: string) => banco.chamadas.filter((c) => c.fn === fn);
const foco = () => fireEvent.focus(window);
const prox = () => fireEvent.click(screen.getByRole("button", { name: /19\/12\/2026 ·/ }));

// Catálogo F1 é o oráculo independente. V/P fora desta rota não conferem permissão de gestão.
const papeis: Record<string, string[]> = {
  C: ["corretor"],
  O: ["corretor"],
  G: ["gestor"],
  T: ["team_leader"],
  F: ["fotografo"],
  S: ["staff"],
  D: ["fotografo"],
  E: ["staff"],
  A: ["admin"],
  B: ["super_admin"],
  $: ["financeiro"],
  L: ["locacao"],
  K: ["locacao"],
  M: ["locacao"],
  I: ["locacao"],
  J: ["locacao"],
  X: ["admin"],
  Ø: [],
};
const catalogo = readFileSync("supabase/tests/agenda-fotos/catalogo.txt", "utf8")
  .split("\n")
  .filter((l) => /^\d/.test(l));
expect(new Set(catalogo.map((l) => l.slice(0, 4)))).toEqual(
  new Set(
    Array.from({ length: 20 }, (_, i) =>
      Object.keys(papeis).map((p) => `${String(i + 1).padStart(2, "0")} ${p}`),
    ).flat(),
  ),
);
for (const linha of catalogo) {
  const [num, p, regra] = linha.split(" ");
  const n = Number(num);
  it(linha, async () => {
    expect(["P", "V", "N"]).toContain(regra);
    banco.roles = papeis[p];
    banco.uid = p === "Ø" ? "" : p === "C" ? id(501) : id(301 + Object.keys(papeis).indexOf(p));
    banco.designado = ["F", "S"].includes(p) ? banco.uid : id(450);
    banco.admin = ["A", "B", "X"].includes(p);
    if ("LKMIJ".includes(p)) banco.ligado = false;
    if (p === "X") {
      banco.org = id(802);
      banco.sessoes = [exemplo(21, iso("15:00"))];
    }
    if (n === 6 && p !== "X") {
      Object.assign(banco.sessoes[0], { paga_por: "imobiliaria", voucher_id: id(90) });
      banco.sessoes[4].motivo_cancelamento = "Indisponibilidade";
    }
    const original = structuredClone(banco.sessoes);
    sb = cliente();
    const gerencia = ["F", "S", "A", "B"].includes(p);
    const agenda = [1, 7, 15, 18].includes(n);
    montar(agenda ? "faixas" : "sessoes");
    if (!banco.ligado || !banco.uid) await screen.findByText("Início");
    else if (gerencia || p === "X") await pronto();
    else await screen.findByText(/só do fotógrafo designado/);
    for (const [url, init] of rede.mock.calls) {
      const u = new URL(String(url));
      expect(u.origin).toBe(origem);
      expect(
        u.pathname.startsWith("/rest/v1/rpc/") ||
          (!banco.ligado &&
            u.pathname === "/rest/v1/user_roles" &&
            u.searchParams.get("user_id") === "eq." + banco.uid),
      ).toBe(true);
      expect(new Headers(init?.headers).get("authorization")?.split(".")[1]).toBe(banco.uid);
    }
    expect(chamada("vouchers_fotos_enabled").length).toBe(banco.uid ? 1 : 0);
    expect(chamada("photo_meu_resumo")).toHaveLength(banco.ligado && banco.uid ? 1 : 0);
    expect(document.body.textContent).not.toContain("Pessoal privado");
    if (!gerencia) {
      expect(document.body.textContent).not.toMatch(
        /Exemplo [1-7](?!\d)|Pessoa [1-7](?!\d)|Rua [1-7](?!\d)/,
      );
      if (p !== "X") {
        expect(
          banco.chamadas.every((c) =>
            (banco.ligado
              ? ["vouchers_fotos_enabled", "current_org_id", "photo_meu_resumo"]
              : [
                  "vouchers_fotos_enabled",
                  "user_roles",
                  "is_platform_super_admin",
                  "platform_current_org",
                ]
            ).includes(c.fn),
          ),
        ).toBe(true);
        expect(document.body.textContent).not.toMatch(
          /Aceitar|Recusar|Desmarcar|Bloquear|Marcar como feita|Reservadas|Pendentes/,
        );
      } else {
        if (agenda) expect(screen.getByText(/1 pendente · 0 reservas/)).toBeTruthy();
        else expect(cartao(21).getByText("Pendente")).toBeTruthy();
        expect(screen.queryByText("Aceitar")).toBeNull();
      }
      expect(banco.sessoes).toEqual(original);
      expect(banco.escritas).toEqual([]);
      expect(avisos).not.toHaveBeenCalled();
      return;
    }
    expect(chamada("photo_grade")).toHaveLength(1);
    expect(chamada("photo_abertos").map((c) => c.args._apos)).toEqual([null, id(7)]);
    expect(document.body.textContent).not.toMatch(
      /Liberar|Configurar|Cobrar|Reabrir|Pedir sessão|Editar sessão|Meus vouchers|Anexar/,
    );
    const permitidos = [
      "current_org_id",
      "vouchers_fotos_enabled",
      "photo_meu_resumo",
      "photo_grade",
      "photo_agenda_listar",
      "photo_abertos",
    ];
    expect(banco.chamadas.every((c) => permitidos.includes(c.fn))).toBe(true);
    if (n === 1) {
      expect(
        screen.getByRole("button", {
          name: /18\/12\/2026 · 1 fixo livre · 3 pendentes · 1 reserva$/,
        }),
      ).toBeTruthy();
      expect(screen.getByText(/12:00–14:00/)).toBeTruthy();
    }
    if (n === 2) {
      expect(screen.getByText(/Fotógrafo: Profissional/)).toBeTruthy();
      expect(screen.queryByRole("link", { name: "Agendar fotos" }) !== null).toBe(p !== "F");
    }
    if (n === 6) {
      expect(regra).toBe("V");
      const s = cartao(2);
      for (const v of ["Exemplo 2", "Rua 2", "Pessoa 2", "0000", "Sem voucher", "15:00–17:00"])
        expect(s.getByText(v, { exact: false })).toBeTruthy();
      expect(cartao(1).getByText(/Com voucher · A imobiliária paga/)).toBeTruthy();
      expect(cartao(6).getByText("Pendente")).toBeTruthy();
      escolher("Histórico");
      await screen.findByText(/Exemplo 5/);
      expect(cartao(5).getByText("Motivo: Indisponibilidade")).toBeTruthy();
    }
    if (n === 7 || n === 15) {
      expect(regra).toBe("V");
      fireEvent.click(botao("Bloquear dia"));
      fireEvent.click(botao("Confirmar bloqueio"));
      await pronto();
      expect(banco.escritas[0]).toEqual({ fn: "photo_bloquear_dia", args: { _dia: dia } });
      const chave = banco.faixas[0].grupo;
      fireEvent.click(botao("Desbloquear"));
      fireEvent.click(botao("Confirmar desbloqueio"));
      await pronto();
      expect(banco.escritas[1]).toEqual({ fn: "photo_faixa_remover", args: { _id: chave } });
      expect(banco.faixas).toHaveLength(0);
    }
    if (n === 12 && regra === "N") expect(screen.queryByText("Aceitar")).toBeNull();
    else if ([12, 13, 14, 16].includes(n)) {
      expect(regra).toBe("V");
      const acao =
        n === 12 ? "Aceitar" : n === 13 ? "Recusar" : n === 14 ? "Desmarcar" : "Marcar como feita";
      const alvo = n === 16 ? 7 : 2;
      await decidir(alvo, acao);
      expect(banco.escritas).toEqual([
        {
          fn: n === 16 ? "photo_marcar_feita" : n === 14 ? "photo_desmarcar" : "photo_responder",
          args: {
            _session: id(alvo),
            ...(n === 16 ? {} : { _motivo: null }),
            ...(n <= 13 ? { _confirmar: n === 12 } : {}),
          },
        },
      ]);
      expect(banco.sessoes[alvo - 1].status).toBe(
        (
          { 12: "confirmada", 13: "recusada", 14: "cancelada", 16: "feita" } as Record<
            number,
            string
          >
        )[n],
      );
      if (n !== 16)
        expect(avisos.mock.calls).toEqual([
          [
            {
              data: {
                sessionId: id(alvo),
                evento: n === 12 ? "confirmada" : n === 13 ? "recusada" : "desmarcada",
              },
            },
          ],
        ]);
    }
    if (n === 15) {
      fireEvent.click(botao("Bloquear horário"));
      fireEvent.change(screen.getByLabelText("Início"), { target: { value: "09:30" } });
      fireEvent.change(screen.getByLabelText("Término"), { target: { value: "10:30" } });
      fireEvent.click(botao("Confirmar bloqueio"));
      await pronto();
      expect(banco.escritas[2]).toEqual({
        fn: "photo_faixa_salvar",
        args: { _inicio: iso("09:30"), _fim: iso("10:30"), _tipo: "bloqueio" },
      });
      expect(screen.getByText(/0 fixos livres · 3 pendentes · 1 reserva/)).toBeTruthy();
    }
    if (![12, 13, 14].includes(n)) expect(avisos).not.toHaveBeenCalled();
    if (![12, 13, 14, 16].includes(n) || regra === "N") expect(banco.sessoes).toEqual(original);
    if (![7, 12, 13, 14, 15, 16].includes(n)) expect(banco.escritas).toEqual([]);
  });
}

it("F2.1 modo anterior, desligado, não designado e navegação", async () => {
  banco.auto = false;
  montar("faixas");
  await screen.findByText("Liberar");
  expect(chamada("photo_abertos")).toHaveLength(0);
  cleanup();
  banco.ligado = false;
  montar();
  await screen.findByText("Agenda de fotos desativada");
  cleanup();
  banco.ligado = true;
  banco.auto = true;
  banco.designado = id(444);
  montar();
  await screen.findByText(/designado/);
  expect(screen.queryByRole("link")).toBeNull();
  cleanup();
  banco.roles = ["staff"];
  montar();
  await screen.findByText(/designado/);
  expect(screen.getByRole("link", { name: "Voltar ao Agendar fotos" })).toBeTruthy();
  cleanup();
  banco.designado = banco.uid;
  montar();
  await pronto();
  escolher("Histórico");
  await screen.findByText(/Exemplo 5/);
  escolher("Dias e horários");
  await screen.findByText("Bloquear dia");
  escolher("Sessões");
  await screen.findByText(/Exemplo 2/);
});
it("F2.3 prévia de virada, dia inteiro e retirada só do grupo", async () => {
  montar("faixas");
  await pronto();
  fireEvent.click(botao("Bloquear horário"));
  const digitar = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  digitar("Início", "23:17");
  digitar("Término", "01:47");
  expect(botao("Confirmar bloqueio").hasAttribute("disabled")).toBe(true);
  digitar("Data final", "2026-12-19");
  expect(screen.getByText(/mantidos: 1 pendente/)).toBeTruthy();
  fireEvent.click(botao("Confirmar bloqueio"));
  await pronto();
  expect(banco.escritas[0].args).toEqual({
    _tipo: "bloqueio",
    _inicio: iso("23:17"),
    _fim: iso("01:47", "2026-12-19"),
  });
  fireEvent.click(botao("Bloquear dia"));
  expect(screen.getByText(/mantidos: 3 pendente/)).toBeTruthy();
  fireEvent.click(botao("Confirmar bloqueio"));
  await pronto();
  expect(screen.getAllByText("Desbloquear")).toHaveLength(2);
  const f = banco.faixas[0];
  fireEvent.click(screen.getAllByText("Desbloquear")[1]);
  fireEvent.click(botao("Confirmar desbloqueio"));
  await pronto();
  expect(banco.faixas).toEqual([f]);
  expect(avisos).not.toHaveBeenCalled();
});
it("F2.4 recusa na virada e aceite alteram os contadores sem reenvio", async () => {
  montar();
  await pronto();
  tocar(4, "Recusar");
  expect(dialogo().getByText(/18\/12\/2026 às 23:30 → 19\/12\/2026 às 01:30/)).toBeTruthy();
  fireEvent.click(botao("Voltar"));
  expect(banco.escritas).toHaveLength(0);
  tocar(4, "Recusar");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  viagem  " } });
  fireEvent.click(dialogo().getByRole("button", { name: "Recusar" }));
  await pronto();
  expect(banco.escritas[0].args).toEqual({ _session: id(4), _confirmar: false, _motivo: "viagem" });
  await decidir(2, "Aceitar");
  expect(screen.getByText("Reservadas (3)")).toBeTruthy();
  escolher("Dias e horários");
  await screen.findByText(/1 pendente · 2 reservas/);
  prox();
  await pronto();
  expect(screen.queryByText(/Continuação/)).toBeNull();
  expect(avisos).toHaveBeenCalledTimes(2);
});
it("F2.5 acúmulo, perda de acesso, configuração inválida e troca de imobiliária", async () => {
  banco.roles = ["admin", "fotografo"];
  banco.admin = true;
  montar();
  await pronto();
  expect(cartao(2).getByText("Aceitar")).toBeTruthy();
  banco.valido = false;
  foco();
  await screen.findByText(/Fale com a administração/);
  expect(screen.queryByText("Aceitar")).toBeNull();
  await decidir(2, "Recusar");
  banco.acesso = false;
  foco();
  await screen.findByText("Tentar de novo");
  expect(document.body.textContent).not.toContain("Exemplo");
  cleanup();
  banco.roles = ["locacao", "fotografo"];
  montar();
  await screen.findByText(/Sem acesso/);
  cleanup();
  banco.roles = [];
  montar();
  await screen.findByText(/Sem acesso/);
  cleanup();
  banco.roles = ["admin"];
  banco.acesso = true;
  banco.designado = null;
  montar();
  await pronto();
  expect(screen.queryByText("Aceitar")).toBeNull();
  await decidir(3, "Recusar");
  expect(banco.sessoes[2].status).toBe("recusada");
  cleanup();
  banco.roles = ["staff"];
  banco.admin = false;
  banco.designado = banco.uid;
  banco.valido = true;
  montar();
  await pronto();
  banco.org = id(802);
  banco.sessoes = [exemplo(99, iso("08:00"))];
  tocar(1, "Desmarcar");
  fireEvent.click(dialogo().getByRole("button", { name: "Desmarcar" }));
  await pronto();
  expect(banco.escritas).toHaveLength(2);
  expect(cartao(99).getByText("Aceitar")).toBeTruthy();
  expect(screen.queryByText(/Rua 1\b/)).toBeNull();
  banco.designado = id(400);
  foco();
  await screen.findByText(/só do fotógrafo designado/);
  expect(screen.queryByText(/Exemplo 99/)).toBeNull();
});
it("F2.6 lê 100+3+0 sem perder, repetir ou esconder abertos anteriores e distantes", async () => {
  banco.sessoes = Array.from({ length: 103 }, (_, i) =>
    exemplo(i + 1, add(iso("09:00", "2025-01-01"), i * 24 * 14)),
  );
  montar();
  await pronto();
  expect(chamada("photo_abertos").map((c) => c.args)).toEqual([
    { _apos: null },
    { _apos: id(100) },
    { _apos: id(103) },
  ]);
  expect(
    screen
      .getAllByTestId("sessao-fotografo")
      .map((el) => el.textContent?.match(/Exemplo (\d+)/)?.[1]),
  ).toEqual(Array.from({ length: 103 }, (_, i) => String(i + 1)));
  expect(cartao(1).queryByText("Aceitar")).toBeNull();
  await decidir(103, "Aceitar");
  expect(cartao(103).getByText("Reservado")).toBeTruthy();
  escolher("Histórico");
  await screen.findByText("Nenhuma sessão no histórico.");
  expect(screen.queryByText(/Exemplo/)).toBeNull();
});
it("F2.7 nenhuma feita de pendente, feita única só após o início", async () => {
  montar();
  await pronto();
  for (const n of [1, 2, 6]) expect(cartao(n).queryByText("Marcar como feita")).toBeNull();
  expect(cartao(6).queryByText("Aceitar")).toBeNull();
  expect(cartao(6).getByText("Recusar")).toBeTruthy();
  banco.agora = iso("08:00");
  foco();
  await pronto();
  const b = cartao(1).getByText("Marcar como feita");
  act(() => {
    b.click();
    b.click();
  });
  await pronto();
  expect(chamada("photo_marcar_feita")).toHaveLength(1);
  expect(avisos).not.toHaveBeenCalled();
  escolher("Histórico");
  await screen.findByText(/123,00/);
});
it("F2.8 leitura tardia, concorrência, falhas parciais e recuperação", async () => {
  montar();
  await pronto();
  for (const fn of [
    "photo_grade",
    "photo_meu_resumo",
    "photo_agenda_listar",
    "photo_abertos",
    "current_org_id",
  ]) {
    banco.falha = fn;
    foco();
    await screen.findByText("Tentar de novo");
    expect(screen.queryByText(/Exemplo/)).toBeNull();
    banco.falha = "";
    fireEvent.click(botao("Tentar de novo"));
    await pronto();
  }
  for (const fn of ["photo_grade", "photo_agenda_listar", "photo_abertos"]) {
    transformar = async (nome, valor) =>
      nome !== fn
        ? valor
        : fn === "photo_grade"
          ? { ...(valor as object), dias: [] }
          : fn === "photo_agenda_listar"
            ? { sessoes: [] }
            : banco.sessoes.slice(0, 1).concat(banco.sessoes[0]);
    foco();
    await screen.findByText("Tentar de novo");
    expect(document.body.textContent).not.toContain("Exemplo");
    transformar = undefined;
    fireEvent.click(botao("Tentar de novo"));
    await pronto();
  }
  let liberar!: () => void;
  const pausa = new Promise<void>((ok) => {
    liberar = ok;
  });
  transformar = async (fn, valor) => {
    if (fn === "photo_grade") await pausa;
    return valor;
  };
  const antes = chamada("photo_grade").length;
  foco();
  await waitFor(() => expect(chamada("photo_grade").length).toBe(antes + 1));
  transformar = undefined;
  banco.designado = id(400);
  foco();
  await screen.findByText(/designado/);
  await act(async () => {
    liberar();
    await pausa;
  });
  expect(screen.queryByText(/Exemplo/)).toBeNull();
  banco.designado = banco.uid;
  foco();
  await pronto();
  banco.falha = "photo_responder";
  await decidir(2, "Aceitar");
  expect(avisos).not.toHaveBeenCalled();
  expect(screen.queryByText("Reserva confirmada.")).toBeNull();
  banco.falha = "photo_grade";
  const b = cartao(2).getByText("Aceitar");
  act(() => {
    b.click();
    b.click();
  });
  await screen.findByText("Tentar de novo");
  expect(screen.getByText("Reserva confirmada.")).toBeTruthy();
  banco.falha = "";
  fireEvent.click(botao("Tentar de novo"));
  await pronto();
  expect(avisos).toHaveBeenCalledTimes(1);
  expect(chamada("photo_responder")).toHaveLength(2);
  expect(cartao(2).getByText("Reservado")).toBeTruthy();
});
it("F2.9 data pelo teclado, legenda, foco e continuação (Chrome: e2e/agenda-fotos/jornada.mjs)", async () => {
  montar("faixas");
  await pronto();
  const sab = screen.getByRole("button", {
    name: /19\/12\/2026 · 2 fixos livres · 0 pendentes · 0 reservas/,
  });
  sab.focus();
  expect(document.activeElement).toBe(sab);
  fireEvent.click(sab);
  await pronto();
  expect(screen.getByText(/Continuação/)).toBeTruthy();
  expect(screen.queryByText("14:00–16:00")).toBeNull();
  expect(screen.getByText(/Pontos: âmbar/)).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /19\/12\/2026 ·/ }));
  fireEvent.click(botao("Bloquear horário"));
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  expect(screen.getByLabelText("Início")).toBeTruthy();
});
