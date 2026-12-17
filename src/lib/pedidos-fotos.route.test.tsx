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
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { id, exemplo, iso, add, dia } from "./agenda-fotos.fixture";
import { Pedidos } from "./pedidos-fotos.fixture";
let banco: Pedidos;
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
    auth: {
      storageKey: `f3-${crypto.randomUUID()}`,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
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
const { Route } = await import("@/routes/_authenticated/agendar-fotos");
const { clearPlatformStateCache } = await import("./platform-context");
const raiz = createRootRoute();
const pai = createRoute({ getParentRoute: () => raiz, id: "_authenticated" });
const folha = Route.update({
  getParentRoute: () => pai,
  path: "/agendar-fotos",
  id: "/agendar-fotos",
} as never);
const arvore = raiz.addChildren([
  pai.addChildren([folha]),
  createRoute({ getParentRoute: () => raiz, path: "/dashboard", component: () => <p>Início</p> }),
]);
function montar(captacao = id(1)) {
  const history = createMemoryHistory({ initialEntries: [`/agendar-fotos?captacao=${captacao}`] });
  const router = createRouter({ routeTree: arvore, history, defaultPendingMs: 0 });
  return render(<RouterProvider router={router} />);
}
const botao = (name: string) => screen.getByRole("button", { name });
let executados = 0;
afterAll(() => expect(executados).toBe(370));
beforeEach(() => {
  executados++;
  banco = new Pedidos();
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
const personalizado = "Solicitar horário personalizado";
const abrir = async () => {
  montar();
  await screen.findByText(personalizado);
};
const tocar = (name: string) => fireEvent.click(botao(name));
const campo = () => screen.getByLabelText("Início") as HTMLInputElement;
const hora = (value: string) => fireEvent.change(campo(), { target: { value } });
const pedidos = () => banco.chamadas.filter((c) => c.fn === "photo_agendar");
it("F3.9 perda de resposta exige nova consulta, nunca reenvio", async () => {
  await abrir();
  tocar(personalizado);
  hora("23:30");
  transformar = async (fn, v) => {
    if (fn === "photo_agendar") {
      banco.falha = "photo_meu_resumo";
      throw new TypeError("offline");
    }
    return v;
  };
  tocar("Pedir sessão");
  await screen.findByText("Tentar de novo");
  expect(screen.queryByText("Pedir sessão")).toBeNull();
  banco.falha = "";
  tocar("Tentar de novo");
  await screen.findByText("18/12/2026 às 23:30 → 19/12/2026 às 01:30");
  expect(pedidos()).toHaveLength(1);
  expect(avisos).not.toHaveBeenCalled();
  cleanup();
  transformar = undefined;
  banco = new Pedidos();
  banco.sessoes = [];
  await abrir();
  // Outra aba ocupa só os 30 minutos finais depois de abrir a prévia.
  tocar(personalizado);
  hora("19:00");
  banco.sessoes.push({ ...exemplo(44, iso("20:30")), corretor_id: id(999) });
  tocar("Pedir sessão");
  await pronto();
  expect(screen.getAllByText(/Não há duas horas/).length).toBeGreaterThan(0);
  expect(valor("Pagamento")).toBe(id(801));
  expect(campo().value).toBe("19:00");
  hora("23:30");
  banco.sessoes.push({ ...exemplo(45, iso("00:45", "2026-12-19")), corretor_id: id(999) });
  tocar("Pedir sessão");
  await pronto();
  expect(pedidos()).toHaveLength(2);
  expect(banco.sessoes).toHaveLength(2);
  expect(avisos).not.toHaveBeenCalled();
  // Leitura em ordem inversa e relógio do aparelho divergente.
  let soltar!: () => void;
  const retida = new Promise<void>((r) => {
    soltar = r;
  });
  let atrasou = false;
  transformar = async (fn, v) => {
    if (fn === "photo_grade" && !atrasou) {
      atrasou = true;
      await retida;
    }
    return v;
  };
  fireEvent.focus(window);
  await waitFor(() => expect(atrasou).toBe(true));
  banco.agora = iso("10:00");
  await foco();
  await act(async () => soltar());
  expect(screen.queryByLabelText("Pedir sessão às 10:00")).toBeNull();
  banco.agora = iso("00:02", "2026-12-19");
  await foco();
  expect(screen.queryByLabelText("Início")).toBeNull();
  banco.org = id(854);
  fireEvent.focus(window);
  await screen.findByText("Tentar de novo");
  expect(screen.queryByText(personalizado)).toBeNull();
  cleanup();
  banco = new Pedidos();
  await abrir();
  tocar("Pedir sessão às 08:00");
  transformar = async (fn, v) => {
    if (fn === "photo_agendar") banco.falha = "photo_grade";
    return v;
  };
  tocar("Pedir sessão");
  await screen.findByText("Tentar de novo");
  expect(screen.getByText(/Alteração salva/)).toBeTruthy();
  banco.falha = "";
  tocar("Tentar de novo");
  await screen.findByText("Pedido enviado. Aguarde o aceite do fotógrafo.");
  expect(pedidos()).toHaveLength(1);
  expect(avisos).toHaveBeenCalledTimes(1);
  transformar = async (fn, v) => {
    if (fn === "photo_desmarcar") throw new TypeError("offline");
    return v;
  };
  tocar("Desmarcar");
  tocar("Confirmar desmarcação");
  await pronto();
  expect(screen.getByText("Desmarcada")).toBeTruthy();
  expect(chamada("photo_desmarcar")).toHaveLength(1);
  expect(avisos).toHaveBeenCalledTimes(1);
  // Uma recusa imediata, até de uma tentativa igual, não dispara nova ação.
  cleanup();
  banco = new Pedidos();
  banco.sessoes = [
    {
      ...exemplo(44, iso("15:00"), "recusada"),
      capture_id: id(1),
      voucher_id: id(801),
      paga_por: "imobiliaria",
    },
  ];
  await abrir();
  tocar(personalizado);
  hora("15:00");
  transformar = async (fn, v) => {
    if (fn === "photo_agendar") {
      banco.sessoes.at(-1)!.status = "recusada";
      Object.assign(banco.vouchers[1], { status: "disponivel", sessao_id: null });
      throw new TypeError("offline");
    }
    return v;
  };
  tocar("Pedir sessão");
  await screen.findByText(/Encontramos o pedido/);
  await foco();
  expect(screen.getAllByText("Recusada")).toHaveLength(2);
  expect(pedidos()).toHaveLength(1);
  expect(avisos).toHaveBeenCalledTimes(1);
}, 20000);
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
      banco.org = id(899);
      banco.imoveis = [7];
      banco.vouchers = [];
      banco.sessoes = [{ ...exemplo(74, iso("08:00")), corretor_id: banco.uid }];
    } else banco.sessoes.push({ ...exemplo(3, iso("14:00")), corretor_id: banco.uid });
    const inicial = structuredClone(banco.sessoes);
    sb = cliente();
    montar(id(99)); // atalho alheio
    const ausente = !banco.uid || !banco.ligado;
    const soFoto = ["D", "F"].includes(p);
    if (ausente) await screen.findByText("Início");
    else if (soFoto) await screen.findByText("Sem acesso ao Agendar fotos.");
    else await screen.findByText(personalizado);
    expect(chamada("vouchers_fotos_enabled")).toHaveLength(!banco.uid ? 0 : 1);
    for (const [url, init] of rede.mock.calls) {
      expect(new URL(String(url)).origin).toBe(origem);
      expect(new Headers(init?.headers).get("authorization")?.split(".")[1]).toBe(banco.uid);
    }
    expect(
      banco.chamadas.every((c) =>
        ["vouchers_fotos_enabled", "current_org_id", "photo_meu_resumo", "photo_grade"].includes(
          c.fn,
        ),
      ),
    ).toBe(true);
    expect(banco.escritas).toHaveLength(0);
    expect(pedidos()).toHaveLength(0);
    expect(avisos).not.toHaveBeenCalled();
    if (ausente || soFoto) {
      expect(banco.chamadas).toHaveLength(banco.uid ? 1 : 0);
      expect(screen.queryByText(personalizado)).toBeNull();
      expect(document.body.textContent).not.toMatch(/Casa|Exemplo|Voucher|Profissional/);
      return;
    }
    expect(chamada("photo_meu_resumo")).toHaveLength(1);
    expect(chamada("photo_grade")).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Exemplo 99|Rua 99|Pessoa 99/);
    expect(!!screen.queryByRole("tab", { name: "Financeiro" })).toBe(banco.admin || p === "$");
    expect(!!screen.queryByRole("tab", { name: "Configurações" })).toBe(banco.admin);
    expect(!!screen.queryByRole("link", { name: "Agenda do fotógrafo" })).toBe(
      banco.admin || p === "S",
    );
    if (p === "X") {
      expect(regra).toBe("N");
      expect(screen.getByText("3 fixos livres · 1 pendente · 0 reservas")).toBeTruthy();
      tocar(personalizado);
      expect(document.body.textContent).not.toMatch(/Casa [12]|Exemplo 3|Exemplo 42/);
      expect(valor("Imóvel")).toBe("");
      expect(screen.getByText("Casa 7")).toBeTruthy();
      await aba("Minha agenda");
      expect(screen.getByText(/Exemplo 74/)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/Exemplo [34]/);
      return;
    }
    expect(screen.getByText("3 fixos livres · 2 pendentes · 0 reservas")).toBeTruthy();
    expect(screen.getByText(/Fotógrafo: Profissional/)).toBeTruthy();
    expect(screen.getByTestId("meus-vouchers").textContent).toContain("2 disponíveis");
    expect(document.body.textContent).not.toMatch(
      /Aceitar|Recusar|Marcar feita|Bloquear dia|Desbloquear|Liberar|Anexar/,
    );
    if (n === 1) {
      expect(chamada("photo_grade")[0].args).toEqual({ _de: dia, _ate: "2027-01-17" });
      expect(screen.getByText("14:00–16:00").closest("li")?.textContent).toContain("Pendente");
    }
    if ([3, 4, 11].includes(n)) {
      expect(regra).toBe("P");
      tocar(personalizado);
      hora("12:00");
      expect(valor("Imóvel")).toBe("");
      expect((botao("Pedir sessão") as HTMLButtonElement).disabled).toBe(true);
      mudar("Imóvel", id(1));
      expect(valor("Pagamento")).toBe(id(801));
      if (n === 11) {
        await enviar();
        expect(pedidos().map((c) => c.args)).toEqual([
          { _inicio: iso("12:00"), _capture: id(1), _voucher: id(801) },
        ]);
        expect(banco.sessoes.at(-1)?.status).toBe("aguardando");
        expect(avisos).toHaveBeenCalledExactlyOnceWith({
          data: { evento: "marcada", sessionId: banco.sessoes.at(-1)?.id },
        });
        await aba("Agendar");
        tocar("Pedir sessão às 16:00");
        mudar("Imóvel", id(2));
        mudar("Pagamento", "pago");
        await enviar();
        expect(pedidos()[1].args).toEqual({
          _capture: id(2),
          _inicio: iso("16:00"),
          _voucher: null,
        });
        expect(avisos).toHaveBeenCalledTimes(2);
        return;
      }
    }
    if ([5, 10, 14, 12, 13, 16, 18, 19, 20].includes(n)) {
      await aba("Minha agenda");
      expect(screen.getByText(/Exemplo 3 ·/)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(
        /Exemplo 99|Pessoa 99|Rua 99|Aceitar|Recusar|Marcar feita|Anexar/,
      );
      expect(screen.getAllByText("Desmarcar")).toHaveLength(1);
      if (n === 14) {
        tocar("Desmarcar");
        tocar("Confirmar desmarcação");
        await screen.findByText("Sessão desmarcada.");
        expect(chamada("photo_desmarcar").map((c) => c.args)).toEqual([
          { _session: id(3), _motivo: null },
        ]);
        expect(avisos).toHaveBeenCalledExactlyOnceWith({
          data: { evento: "desmarcada", sessionId: id(3) },
        });
        expect(banco.sessoes[1]).toEqual(inicial[1]);
        return;
      }
    }
    if ([8, 17].includes(n) && regra === "V") {
      await aba("Financeiro");
      expect(chamada("photo_financeiro").map((c) => c.args)).toEqual([{ _mes: "2026-12-01" }]);
    }
    if (n === 9 && regra === "V") {
      await aba("Configurações");
      expect(chamada("photo_staff_listar")).toHaveLength(1);
    }
    // Nenhuma gestão por esta aba. As demais permissões de banco são testadas diretamente no kit F1.
    expect(
      banco.chamadas.every((c) =>
        [
          "vouchers_fotos_enabled",
          "current_org_id",
          "photo_meu_resumo",
          "photo_grade",
          ...([8, 17].includes(n) && regra === "V" ? ["photo_financeiro"] : []),
          ...(n === 9 && regra === "V" ? ["photo_staff_listar"] : []),
        ].includes(c.fn),
      ),
    ).toBe(true);
    expect(banco.sessoes).toEqual(inicial);
    expect(avisos).not.toHaveBeenCalled();
  });
}
const chamada = (fn: string) => banco.chamadas.filter((c) => c.fn === fn);
const valor = (nome: string) => (screen.getByLabelText(nome) as HTMLSelectElement).value;
const mudar = (nome: string, value: string) =>
  fireEvent.change(screen.getByLabelText(nome), { target: { value } });
const pronto = async () =>
  waitFor(() => expect(document.querySelector("[aria-busy=false]")).toBeTruthy());
async function aba(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
  await pronto();
}
async function enviar() {
  tocar("Pedir sessão");
  await screen.findByText("Pedido enviado. Aguarde o aceite do fotógrafo.");
}
async function data(d: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(d + "/12/2026 ·") }));
  await pronto();
}
async function foco() {
  fireEvent.focus(window);
  await pronto();
}
it("F3.1 guarda, atalho e isolamento mesmo com sessão ativa", async () => {
  for (const [captacao, esperado] of [
    [id(2), id(2)],
    ["invalida", ""],
    [id(999), ""],
  ]) {
    montar(captacao);
    await screen.findByText(personalizado);
    tocar("Pedir sessão às 14:00");
    expect(valor("Imóvel")).toBe(esperado);
    cleanup();
  }
  banco.imoveis = [1];
  montar("");
  await screen.findByText(personalizado);
  tocar(personalizado);
  expect(valor("Imóvel")).toBe(id(1));
  cleanup();
  for (const roles of [[], ["locacao", "fotografo"]]) {
    banco.roles = roles;
    const antes = banco.chamadas.length;
    montar();
    await screen.findByText("Sem acesso ao Agendar fotos.");
    expect(banco.chamadas.slice(antes).map((c) => c.fn)).toEqual(["vouchers_fotos_enabled"]);
    cleanup();
  }
  banco.roles = ["gestor"];
  banco.acesso = false;
  montar();
  await screen.findByText("Tentar de novo");
  expect(screen.queryByText(personalizado)).toBeNull();
  cleanup();
  banco.ligado = false;
  montar();
  await screen.findByText("Início");
  expect(pedidos()).toHaveLength(0);
});
it("F3.2 horários úteis, almoço, sábado, domingo e lacuna apesar dos blocos cinza", async () => {
  await abrir();
  const horas = () =>
    screen
      .queryAllByRole("button", { name: /Pedir sessão às/ })
      .map((b) => b.getAttribute("aria-label")?.slice(-5));
  expect(horas()).toEqual(["08:00", "10:00", "14:00", "16:00"]);
  expect(screen.getByText(/12:00–14:00/)).toBeTruthy();
  tocar(personalizado);
  hora("12:00");
  expect(screen.getByText("18/12/2026 · 12:00–14:00")).toBeTruthy();
  await data("19");
  expect(horas()).toEqual(["08:00", "10:00"]);
  await data("20");
  expect(horas()).toEqual([]);
  expect(screen.getByText(/Não há horários fixos/)).toBeTruthy();
  tocar(personalizado);
  hora("15:00");
  await enviar();
  expect(pedidos()[0].args._inicio).toBe(iso("15:00", "2026-12-20"));
  banco.faixas = [
    ["08:00", "12:00"],
    ["14:00", "15:00"],
    ["17:00", "18:00"],
  ].map(([a, b], i) => ({
    id: id(i + 10),
    inicio: iso(a),
    fim: iso(b),
    tipo: "bloqueio",
    grupo: null,
  }));
  await aba("Agendar");
  await data("18");
  expect(horas()).toEqual([]);
  tocar(personalizado);
  hora("15:00");
  mudar("Imóvel", id(2));
  await enviar();
  expect(pedidos()[1].args._inicio).toBe(iso("15:00"));
});
it("F3.3 primeiro livre, relógio de SP, adjacência, correção e virada de ano", async () => {
  banco.agora = iso("16:00");
  await abrir();
  expect(screen.getByText("2 fixos livres · 0 pendentes · 0 reservas")).toBeTruthy();
  await data("18");
  expect(screen.queryByRole("button", { name: /Pedir sessão às/ })).toBeNull();
  tocar(personalizado);
  expect(screen.getByText("Informe a hora de início.")).toBeTruthy();
  hora("16:00");
  expect(screen.getByText("Escolha um horário futuro.")).toBeTruthy();
  hora("17:00");
  expect((botao("Pedir sessão") as HTMLButtonElement).disabled).toBe(false);
  await data("31");
  expect(screen.queryByLabelText("Início")).toBeNull();
  tocar(personalizado);
  hora("23:30");
  expect(screen.getByText("31/12/2026 às 23:30 → 01/01/2027 às 01:30")).toBeTruthy();
  await foco();
  expect(campo().value).toBe("23:30");
  expect(pedidos()).toHaveLength(0);
  await enviar();
  expect(pedidos()[0].args._voucher).toBe(id(801));
  await aba("Agendar");
  tocar("Próximo mês");
  await pronto();
  expect(screen.getByText(/Continuação/)).toBeTruthy();
});
it("F3.4 payload mínimo nos dois caminhos, sugestão, troca, pagamento particular e duplo clique", async () => {
  banco.sessoes = [];
  await abrir();
  tocar("Pedir sessão às 16:00");
  expect(valor("Pagamento")).toBe(id(801));
  mudar("Pagamento", id(802));
  const confirmar = botao("Pedir sessão");
  fireEvent.click(confirmar);
  fireEvent.click(confirmar);
  await screen.findByText("Pedido enviado. Aguarde o aceite do fotógrafo.");
  expect(avisos).toHaveBeenCalledTimes(1);
  await aba("Agendar");
  tocar(personalizado);
  hora("19:00");
  mudar("Imóvel", id(2));
  mudar("Pagamento", "pago");
  expect(screen.getByText(/Você paga após a sessão/)).toBeTruthy();
  await enviar();
  expect(pedidos().map((c) => c.args)).toEqual([
    { _capture: id(1), _inicio: iso("16:00"), _voucher: id(802) },
    { _capture: id(2), _inicio: iso("19:00"), _voucher: null },
  ]);
  expect(screen.getAllByText("Pendente")).toHaveLength(2);
  expect(avisos).toHaveBeenCalledTimes(2);
});
it("F3.5 resposta anônima: uma contagem, dois blocos atingidos, sem detalhes", async () => {
  const outro = { ...exemplo(99, iso("14:00")), corretor_id: id(999) };
  banco.sessoes = [outro];
  const respostas: string[] = [];
  transformar = async (fn, v) => {
    if (fn === "photo_grade" || fn === "photo_meu_resumo") respostas.push(JSON.stringify(v));
    return v;
  };
  await abrir();
  const bloco = () => within(screen.getByText("14:00–16:00").closest("li")!);
  expect(bloco().getByText("Pendente")).toBeTruthy();
  outro.status = "confirmada";
  await foco();
  expect(bloco().getByText("Reservado")).toBeTruthy();
  outro.inicio = iso("15:00");
  outro.fim = iso("17:00");
  await foco();
  expect(screen.getAllByText("Indisponível")).toHaveLength(2);
  expect(screen.getByText("2 fixos livres · 0 pendentes · 1 reserva")).toBeTruthy();
  expect(respostas).toHaveLength(6);
  expect(document.body.textContent).not.toContain("15:00");
  // 15:00Z é o fim público das 10h em SP. Não confundir com o início privado das 15h locais.
  for (const s of [document.body.textContent, ...respostas])
    for (const segredo of [
      id(999),
      id(99),
      id(699),
      "Exemplo 99",
      "Pessoa 99",
      "Rua 99",
      iso("15:00"),
      add(iso("15:00"), 0),
    ])
      expect(s).not.toContain(segredo);
});
it("F3.6 recusa, retorno ao imóvel, desmarcação, devolução e limite", async () => {
  banco.qtd = 2;
  banco.sessoes = [];
  await abrir();
  tocar(personalizado);
  hora("15:00");
  await enviar();
  await aba("Agendar");
  expect(screen.getAllByText("Indisponível")).toHaveLength(2);
  expect(screen.getByText("2 fixos livres · 1 pendente · 0 reservas")).toBeTruthy();
  banco.agora = iso("14:10");
  Object.assign(banco.sessoes[0], { status: "recusada", motivo_cancelamento: "Chuva" });
  Object.assign(banco.vouchers[1], { status: "disponivel", sessao_id: null });
  await foco();
  expect(screen.queryByLabelText("Pedir sessão às 14:00")).toBeNull();
  expect(botao("Pedir sessão às 16:00")).toBeTruthy();
  await aba("Minha agenda");
  expect(screen.getByText("Motivo: Chuva")).toBeTruthy();
  tocar("Escolher outro horário");
  await pronto();
  tocar("Pedir sessão às 16:00");
  expect(valor("Imóvel")).toBe(id(1));
  await enviar();
  tocar("Desmarcar");
  expect(screen.getByText(/3ª desmarcação/)).toBeTruthy();
  tocar("Confirmar desmarcação");
  await screen.findByText("Sessão desmarcada.");
  expect(screen.getByText(/bloqueados até/)).toBeTruthy();
  expect(avisos).toHaveBeenCalledTimes(3);
  await aba("Agendar");
  expect(screen.queryByText(personalizado)).toBeNull();
  expect(screen.getByText("2 disponíveis")).toBeTruthy();
  expect(screen.getByText("1 fixo livre · 0 pendentes · 0 reservas")).toBeTruthy();
});
it("F3.7 abertos antigos, futuro e feitos no histórico; modo anterior", async () => {
  banco.sessoes.push(
    exemplo(4, iso("09:00", "2025-01-01")),
    exemplo(5, iso("13:00", "2028-05-11"), "confirmada"),
    exemplo(6, iso("11:00", "2026-12-12"), "feita"),
  );
  await abrir();
  await aba("Minha agenda");
  expect(screen.getByText("01/01/2025 · 09:00–11:00")).toBeTruthy();
  expect(screen.getByText("11/05/2028 · 13:00–15:00")).toBeTruthy();
  expect(screen.getByText("Feita")).toBeTruthy();
  expect(screen.getAllByText("Desmarcar")).toHaveLength(2);
  cleanup();
  banco.auto = false;
  montar();
  await screen.findByTestId("bloco-fotografo");
  expect(chamada("photo_horarios_livres")).toHaveLength(1);
  expect(screen.queryByText(personalizado)).toBeNull();
});
it("F3.8 configuração, imóvel, voucher revogado, falha por dependência e leitura parcial", async () => {
  transformar = async (fn, v) =>
    fn === "photo_meu_resumo"
      ? {
          ...(v as object),
          minhas_sessoes: [{ ...exemplo(99, iso("19:00")), corretor_id: id(999) }],
        }
      : v;
  montar();
  await screen.findByText("Tentar de novo");
  expect(document.body.textContent).not.toContain("Exemplo 99");
  cleanup();
  transformar = undefined;
  banco.valido = false;
  banco.designado = null;
  montar();
  await screen.findByText(/Fale com a administração/);
  expect(screen.queryByText(personalizado)).toBeNull();
  banco.valido = true;
  banco.designado = id(450);
  banco.imoveis = [];
  await foco();
  expect(screen.getByText(/captação aprovada/)).toBeTruthy();
  expect(screen.queryByText(personalizado)).toBeNull();
  cleanup();
  banco.imoveis = [1];
  for (const fn of ["current_org_id", "photo_meu_resumo", "photo_grade"]) {
    banco.falha = fn;
    montar();
    await screen.findByText("Tentar de novo");
    expect(screen.queryByText(personalizado)).toBeNull();
    cleanup();
  }
  banco.falha = "";
  transformar = async (fn, v) => (fn === "photo_grade" ? { ...(v as object), dias: [] } : v);
  montar();
  await screen.findByText("Tentar de novo");
  transformar = undefined;
  tocar("Tentar de novo");
  await screen.findByText(personalizado);
  tocar(personalizado);
  hora("08:37");
  banco.vouchers = [];
  await foco();
  expect(valor("Pagamento")).toBe("");
  expect((botao("Pedir sessão") as HTMLButtonElement).disabled).toBe(true);
  expect(pedidos()).toHaveLength(0);
});
it("F3.10 jornada, legenda, intervalo e espera até o efeito (medidas no Chrome em e2e/agenda-fotos/corretor.mjs)", async () => {
  await abrir();
  expect(screen.getByLabelText("Legenda dos horários").textContent).toBe("LivrePendenteReservado");
  await data("19");
  tocar("Pedir sessão às 08:00");
  expect(screen.getByText("19/12/2026 · 08:00–10:00")).toBeTruthy();
  await enviar();
  expect(screen.getByText("Pendente")).toBeTruthy();
  expect(pedidos()).toHaveLength(1);
  expect(banco.sessoes.at(-1)?.inicio).toBe(iso("08:00", "2026-12-19"));
});
