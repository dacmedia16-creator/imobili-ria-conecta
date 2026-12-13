// @vitest-environment jsdom
// F2 §6: 13 casos na rota + caso 7 em ActionsCard.test.tsx. Modelo do kit modelo-rota-real:
// cliente Supabase real, sessão sintética e apenas transporte simulado para leituras e escritas.
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const CAP = "c0000000-0000-4000-8000-000000000001";
const ORG = "a0000000-0000-4000-8000-000000000001";
const CODE = "TESTE-21";
const OLD = "TESTE-10";
const DATE = "2026-02-10T12:00:00Z";
const catalog = [
  { id: "visita", list: "checklist", label: "Visitei o imóvel" },
  { id: "preco", list: "checklist", label: "Apresentei a avaliação" },
  { id: "fotos", list: "marketing", label: "Fotos profissionais" },
].map((a, sort) => ({ ...a, category: "Imóvel", sort, active: true, weight: "vital" }));
const initial = () => ({
  status: "rascunho",
  manual: false,
  archived_at: null as string | null,
  link: { listing_code: CODE, status: "ativo" } as { listing_code: string; status: string } | null,
  history: [] as { listing_code: string; action_id: string; done_at: string }[],
  denied: "",
  failRead: false,
  hold: Promise.resolve(),
});
let state = initial();
const calls: {
  path: string;
  method: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
  auth: string | null;
}[] = [];
const writes = () =>
  calls.filter((c) => c.path === "owner_feedback_action_done" && c.method !== "GET");
const history = () => calls.filter((c) => c.path === "rpc/owner_feedback_historico");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const mark = (listing_code: string, done_at = DATE) => ({
  listing_code,
  action_id: "visita",
  done_at,
});
const env = vi.hoisted(() => ({ role: "corretor", error: vi.fn() }));
async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = url.pathname.replace("/rest/v1/", "");
  const method = init?.method ?? "GET";
  const query = url.searchParams;
  const headers = new Headers(init?.headers);
  const body = JSON.parse(String(init?.body ?? "{}"));
  calls.push({ path, method, query, body, auth: headers.get("authorization") });
  switch (path) {
    case "rpc/current_org_id":
      return json(ORG);
    case "rpc/exclusive_capture_enabled":
      return json(true);
    case "exclusive_captures": {
      const row = {
        id: CAP,
        organization_id: ORG,
        captor_id: "corretor",
        status: state.status,
        manual: state.manual,
        archived_at: state.archived_at,
        broker_name: "Corretor fictício",
        broker_cpf: "",
        broker_creci: "",
        template: "campolim",
        created_at: DATE,
        updated_at: DATE,
        created_on_sp: "2026-02-10",
        form_data: {
          proprietario_1: {},
          imovel: {},
          condicoes: {},
          data_assinatura: "2026-02-10",
          dossie: ["fotos"],
        },
      };
      return json(headers.get("accept")?.includes("vnd.pgrst.object") ? row : [row]);
    }
    case "exclusive_documents":
      return json(
        state.manual
          ? ["assinado", "cnh", "iptu", "matricula"].map((kind, i) => ({
              id: `doc-${i}`,
              capture_id: CAP,
              kind,
              owner_index: kind === "cnh" ? 1 : 0,
              file_name: "teste.pdf",
              storage_path: `teste/${kind}.pdf`,
              created_at: DATE,
            }))
          : [],
      );
    case "rpc/exclusive_venda_da_captacao":
      return json({ pode_virar: false, venda: null });
    case "rpc/exclusive_auto_tela":
      return json({ modo: "so_registrar", manual: true, data_travada: false, avaliacao: null });
    case "rpc/exclusive_transition":
      state.status = "aprovada";
      return json(null);
    case "rpc/exclusive_listing_context":
      return json({
        link: state.link && { ...state.link, linked_at: DATE },
        next_monday: "2026-02-16",
        suggestions: [],
        can_link: false,
        is_manager: false,
      });
    case "owner_feedback_actions":
      return json(catalog.filter((a) => !query.has("list") || query.get("list")!.includes(a.list)));
    case "rpc/owner_feedback_historico":
      return state.failRead
        ? json({ code: "XX000", message: "interno" }, 400)
        : json(state.history);
    case "owner_feedback_action_done": {
      await state.hold;
      if (state.denied) return json({ code: "42501", message: state.denied }, 403);
      if (method === "POST") {
        state.history.push({ ...mark(body.listing_code), action_id: body.action_id });
        return json({ done_at: DATE }, 201);
      }
      if (method === "DELETE") {
        const removed = state.history.filter(
          (r) =>
            query.get("action_id") === `eq.${r.action_id}` &&
            query.get("listing_code")?.includes(r.listing_code),
        );
        state.history = state.history.filter((r) => !removed.includes(r));
        return json(removed);
      }
      return json(state.history);
    }
    default:
      return json([]);
  }
}
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: CAP }) }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: createClient("https://teste.supabase.co", "ficticio", {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => `teste.${env.role}.ficticio`,
    global: { fetch: transport },
  }),
}));
vi.mock("@/lib/exclusive-captures-ai.functions", () => ({
  extractCaptureDocument: vi.fn(),
  extractSignedContract: vi.fn(),
}));
vi.mock("@/lib/captacao-remover-documento.functions", () => ({
  limparArquivoSubstituido: vi.fn(),
  removerDocumentoCaptacao: vi.fn(),
  removerProprietarioCaptacao: vi.fn(),
}));
vi.mock("@/lib/captacao-notifications.functions", () => ({
  notifyCaptureTransition: vi.fn(async () => ({})),
}));
vi.mock("sonner", () => ({
  toast: { error: env.error, success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route } = await import("./exclusividades.$id");
const Detail = Route.options.component as () => ReactNode;
const title = "Checklist do corretor";
let executed = 0;
beforeEach(() => {
  executed++;
  state = initial();
  calls.length = 0;
  env.error.mockReset();
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", transport);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
afterAll(() => expect(executed).toBe(13));
async function step(name: RegExp) {
  const nav = await screen.findByRole("navigation", { name: "Etapas da captação" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}
async function mount(role = "corretor") {
  env.role = role;
  const auth = {
    user: { id: role },
    roles: [role],
    loading: false,
    hasRole: (r: string) => role === r,
    hasAny: (rs: string[]) => rs.includes(role),
  } as never;
  render(
    <AuthContextParaTeste.Provider value={auth}>
      <Detail />
    </AuthContextParaTeste.Provider>,
  );
  await step(/Plano de Marketing/);
}
async function open(role?: string) {
  await mount(role);
  fireEvent.click(await screen.findByRole("button", { name: /Checklist do corretor/ }));
  return screen.getByRole("checkbox", { name: /Visitei o imóvel/ });
}
it("1 rascunho: começa recolhido, mostra progresso e não mistura marketing", async () => {
  state.history = [mark(CODE)];
  await mount();
  const header = await screen.findByRole("button", { name: /Checklist do corretor/ });
  expect(header.getAttribute("aria-expanded")).toBe("false");
  expect(screen.getByText("1 de 2 feitos")).toBeTruthy();
  expect(screen.getByRole("progressbar", { name: title }).getAttribute("aria-valuenow")).toBe("50");
  expect(screen.queryByText("Visitei o imóvel")).toBeNull();
  fireEvent.click(header);
  expect(
    screen.getByText("Opcional — marque o que você já fez antes da exclusividade"),
  ).toBeTruthy();
  expect(screen.getAllByText("Fotos profissionais")).toHaveLength(1);
  expect(screen.getAllByText("Visitei o imóvel")).toHaveLength(1);
});
it("2 um toque salva no vínculo vigente; enquanto salva não repete", async () => {
  for (const status of ["ativo", "aguardando_gestor"]) {
    state.link = { status, listing_code: CODE };
    let release!: () => void;
    state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const box = await open();
    fireEvent.click(screen.getByText("Visitei o imóvel"));
    expect(box.hasAttribute("disabled")).toBe(true);
    fireEvent.click(box);
    release();
    await screen.findByText("1 de 2 feitos");
    expect(writes()).toMatchObject([
      {
        method: "POST",
        body: { listing_code: CODE, action_id: "visita" },
        auth: "Bearer teste.corretor.ficticio",
      },
    ]);
    expect(calls.find((c) => c.path === "rpc/exclusive_listing_context")?.body).toEqual({
      _capture: CAP,
    });
    expect(history()[0].body).toEqual({ _code: CODE });
    cleanup();
    calls.length = 0;
    state = initial();
  }
});
it("3 desmarca pelo código gravado, inclusive quando há dois códigos", async () => {
  for (const codes of [[OLD], [OLD, CODE]]) {
    state.history = codes.map((c) => mark(c));
    const box = await open();
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box);
    await screen.findByText("0 de 2 feitos");
    expect(writes()).toHaveLength(1);
    const [del] = writes();
    expect(del.method).toBe("DELETE");
    expect(del.query.get("action_id")).toBe("eq.visita");
    expect(del.query.get("listing_code")).toBe(`in.(${codes.join(",")})`);
    expect(state.history).toEqual([]);
    cleanup();
    calls.length = 0;
  }
});
for (const [i, status] of ["devolvida", "enviada", "em_assinatura"].entries()) {
  it(`${i + 4} ${status} continua editável mesmo com o restante da ficha em leitura`, async () => {
    state.status = status;
    fireEvent.click(await open());
    await screen.findByText("1 de 2 feitos");
    expect(writes()).toMatchObject([
      { method: "POST", body: { listing_code: CODE, action_id: "visita" } },
    ]);
  });
}
async function locked(role: string) {
  state.history = [mark(OLD)];
  const box = await open(role);
  expect(box.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("Captação ativa — somente leitura")).toBeTruthy();
  for (const item of [box, screen.getByRole("checkbox", { name: /Apresentei/ })]) {
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.hasAttribute("disabled")).toBe(true);
    fireEvent.click(item);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(writes()).toEqual([]);
  cleanup();
}
it("8 aprovada: só leitura para todos, inclusive administração e liderança", async () => {
  state.status = "aprovada";
  for (const role of ["corretor", "admin", "super_admin", "gestor", "team_leader"]) {
    await locked(role);
    expect(history().at(-1)?.auth).toBe(`Bearer teste.${role}.ficticio`);
    calls.length = 0;
    state.status = "rascunho";
    state.history = [];
    fireEvent.click(await open(role));
    await screen.findByText("1 de 2 feitos");
    expect(writes()).toHaveLength(1);
    cleanup();
    calls.length = 0;
    state.status = "aprovada";
  }
});
it("9 arquivada: travada inclusive fora de aprovada", async () => {
  state.archived_at = DATE;
  await locked("admin");
  state.status = "aprovada";
  await locked("gestor");
});
it("10 cadastro manual também tem o bloco editável", async () => {
  state.manual = true;
  const box = await open();
  expect(screen.getByText("Cadastro manual")).toBeTruthy();
  fireEvent.click(box);
  await screen.findByText("1 de 2 feitos");
  expect(writes()).toHaveLength(1);
});
it("11 sem vínculo vigente ou código: aviso, sem caixinhas nem consulta ao histórico", async () => {
  for (const link of [
    null,
    { status: "encerrado", listing_code: OLD },
    { status: "recusado", listing_code: CODE },
    { status: "ativo", listing_code: "  " },
  ]) {
    state.link = link;
    await mount();
    await screen.findByText("Informe o código do imóvel para marcar o checklist");
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByText("Visitei o imóvel")).toBeNull();
    expect(screen.queryByRole("button", { name: /Checklist do corretor/ })).toBeNull();
    expect(history()).toEqual([]);
    expect(writes()).toEqual([]);
    cleanup();
  }
});
async function send() {
  await step(/Envio e aprovação/);
  fireEvent.click(await screen.findByRole("button", { name: /Enviar e aprovar/i }));
  await waitFor(() =>
    expect(calls.filter((c) => c.path === "rpc/exclusive_transition").map((c) => c.body)).toEqual([
      { _id: CAP, _action: "enviar", _detail: null },
    ]),
  );
  await waitFor(() =>
    expect(calls.filter((c) => c.path === "exclusive_captures").length).toBeGreaterThan(1),
  );
}
it("12 salva e envia com zero; apenas o Plano segue obrigatório", async () => {
  state.manual = true;
  await mount();
  await screen.findByText("0 de 2 feitos");
  const fotos = screen.getByText("Fotos profissionais");
  fireEvent.click(fotos);
  fireEvent.click(fotos);
  await send();
  const save = calls.find((c) => c.path === "rpc/exclusive_save");
  expect(save?.body._form).toMatchObject({ dossie: ["fotos"] });
  expect(save?.body._form).not.toHaveProperty("checklist");
  expect(writes()).toEqual([]);
});
it("13 separa 42501 da trava (relê e bloqueia) de permissão (não impede o envio); leitura falha tem saída", async () => {
  state.failRead = true;
  await mount();
  const retry = await screen.findByRole("button", { name: "Tentar de novo" });
  expect(screen.queryByText("0 de 2 feitos")).toBeNull();
  state.failRead = false;
  fireEvent.click(retry);
  fireEvent.click(await screen.findByRole("button", { name: /Checklist do corretor/ }));
  state.denied = "Checklist travado: captação ativa";
  state.history = [mark(OLD)];
  const before = history().length;
  fireEvent.click(screen.getByRole("checkbox", { name: /Apresentei/ }));
  await waitFor(() =>
    expect(env.error).toHaveBeenCalledWith(
      "Esta captação já está ativa. O checklist não pode mais mudar.",
    ),
  );
  await screen.findByText("1 de 2 feitos");
  expect(history()).toHaveLength(before + 1);
  expect(screen.getByRole("checkbox", { name: /Visitei/ }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  cleanup();
  calls.length = 0;
  env.error.mockClear();
  state = initial();
  state.manual = true;
  state.denied = "new row violates row-level security policy";
  const box = await open();
  fireEvent.click(box);
  await waitFor(() =>
    expect(env.error).toHaveBeenCalledWith("Aguarde a próxima coleta ou peça ao gestor"),
  );
  expect(box.hasAttribute("disabled")).toBe(false);
  expect(box.getAttribute("aria-checked")).toBe("false");
  await send();
});
it("14 histórico: preserva marca antiga e data mais antiga sem somar duas vezes", async () => {
  state.history = [mark(CODE, "2026-03-21T12:00:00Z"), mark(OLD)];
  const box = await open();
  expect(box.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("feito em 10/02/2026")).toBeTruthy();
  expect(screen.getByText("1 de 2 feitos")).toBeTruthy();
});
