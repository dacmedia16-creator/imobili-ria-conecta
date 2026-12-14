// @vitest-environment jsdom
// F2 §6: 13 casos na rota + caso 7 em ActionsCard.test.tsx. Modelo do kit modelo-rota-real:
// cliente Supabase real, sessão sintética e apenas transporte simulado para leituras e escritas.
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const CAP = "c0000000-0000-4000-8000-000000000001";
const ORG = "a0000000-0000-4000-8000-000000000001";
const VISIT = "b0000000-0000-4000-8000-000000000001";
const PRICE = "b0000000-0000-4000-8000-000000000002";
const DATE = "2026-02-10T12:00:00Z";
const initial = () => ({
  id: CAP,
  locked: false,
  origin: null as "codigo" | "captacao" | null,
  status: "rascunho",
  manual: false,
  archived_at: null as string | null,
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
const writes = () => calls.filter((c) => c.path === "rpc/captacao_checklist_marcar");
const reads = () => calls.filter((c) => c.path === "rpc/captacao_checklist");
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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
      if (["outro_corretor", "outra_imobiliaria", "anon"].includes(env.role))
        return json({ code: "PGRST116", message: "Sem acesso" }, 406);
      const row = {
        id: state.id,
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
        link: null,
        next_monday: "2026-02-16",
        suggestions: [],
        can_link: false,
        is_manager: false,
      });
    case "owner_feedback_actions":
      return json([
        {
          id: "fotos",
          list: "marketing",
          label: "Fotos profissionais",
          category: "Imóvel",
          sort: 1,
          active: true,
          weight: "vital",
        },
      ]);
    case "rpc/captacao_checklist": {
      if (state.failRead) return json({ code: "XX000", message: "interno" }, 400);
      if (body._capture !== CAP || state.denied === "Ação não permitida") return json([]);
      const travado = state.locked;
      return json([
        {
          action_id: VISIT,
          label: "Visitei o imóvel",
          sort_order: 1,
          done_at: state.origin === "codigo" ? "2026-03-01T02:59:59Z" : state.origin ? DATE : null,
          origem: state.origin,
          listing_code: state.origin === "codigo" ? "ANTIGO" : null,
          travado,
        },
        {
          action_id: PRICE,
          label: "Apresentei a avaliação",
          sort_order: 2,
          done_at: null,
          origem: null,
          listing_code: null,
          travado,
        },
      ]);
    }
    case "rpc/captacao_checklist_marcar": {
      await state.hold;
      if (state.denied) return json({ code: "42501", message: state.denied }, 403);
      if (body._capture !== CAP || body._action !== VISIT) return json({ code: "22023" }, 400);
      state.origin = body._feito ? "captacao" : null;
      return new Response(null, { status: 204 });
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
    accessToken: async () => (env.role === "anon" ? null : `teste.${env.role}.ficticio`),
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
const { Route, ChecklistCorretor } = await import("./exclusividades.$id");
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
    user: role === "anon" ? null : { id: role },
    roles: [role],
    loading: false,
    hasRole: (r: string) => role === r,
    hasAny: (rs: string[]) => rs.includes(role),
  } as never;
  render(
    <StrictMode>
      <AuthContextParaTeste.Provider value={auth}>
        <Detail />
      </AuthContextParaTeste.Provider>
    </StrictMode>,
  );
  if (
    state.id &&
    state.status !== "aprovada" &&
    !["outro_corretor", "outra_imobiliaria", "anon"].includes(role)
  )
    await step(/Plano de Marketing/);
}
async function open(role?: string) {
  await mount(role);
  fireEvent.click(await screen.findByRole("button", { name: /Checklist do corretor/ }));
  return screen.getByRole("checkbox", { name: /Visitei o imóvel/ });
}
it("1 rascunho: começa recolhido, mostra progresso e não mistura marketing", async () => {
  state.origin = "captacao";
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
it("2 sem código: um toque marca por captação, não duplica e persiste ao reabrir", async () => {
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
  expect(writes()).toHaveLength(1);
  expect(writes()[0]).toMatchObject({ method: "POST", auth: "Bearer teste.corretor.ficticio" });
  expect(writes()[0].body).toEqual({ _capture: CAP, _action: VISIT, _feito: true });
  cleanup();
  expect((await open()).getAttribute("aria-checked")).toBe("true");
  expect(reads().map((c) => c.body)).toEqual([
    { _capture: CAP },
    { _capture: CAP },
    { _capture: CAP },
  ]);
  expect(
    calls.some((c) =>
      [
        "rpc/exclusive_listing_context",
        "rpc/owner_feedback_historico",
        "owner_feedback_action_done",
      ].includes(c.path),
    ),
  ).toBe(false);
});
it("3 desmarca tanto a marcação da captação quanto a de código antigo pela mesma RPC", async () => {
  for (const origin of ["captacao", "codigo"] as const) {
    state.origin = origin;
    const box = await open();
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box);
    await screen.findByText("0 de 2 feitos");
    expect(writes().map((c) => c.body)).toEqual([{ _capture: CAP, _action: VISIT, _feito: false }]);
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(calls.some((c) => c.path === "owner_feedback_action_done")).toBe(false);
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
      { method: "POST", body: { _capture: CAP, _action: VISIT, _feito: true } },
    ]);
  });
}
async function locked(role: string) {
  state.origin = "captacao";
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
    expect(reads().at(-1)?.auth).toBe(`Bearer teste.${role}.ficticio`);
    calls.length = 0;
    state.status = "rascunho";
    state.origin = null;
    fireEvent.click(await open(role));
    await screen.findByText("1 de 2 feitos");
    expect(writes()).toHaveLength(1);
    expect(writes()[0].auth).toBe(`Bearer teste.${role}.ficticio`);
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
  // A leitura da RPC pode ser mais recente que o status carregado na ficha.
  state = initial();
  state.locked = true;
  await locked("corretor");
});
it("10 cadastro manual também tem o bloco editável", async () => {
  state.manual = true;
  const box = await open();
  expect(screen.getByText("Cadastro manual")).toBeTruthy();
  fireEvent.click(box);
  await screen.findByText("1 de 2 feitos");
  expect(writes()).toHaveLength(1);
  cleanup();
  expect((await open()).getAttribute("aria-checked")).toBe("true");
  cleanup();
  state.status = "aprovada";
  state.locked = true;
  const approved = await open();
  expect(approved.getAttribute("aria-checked")).toBe("true");
  expect(approved.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(approved);
  expect(writes()).toHaveLength(1);
});
it("11 sem id orienta salvar; sem acesso não revela ações nem faz chamadas de checklist", async () => {
  state.id = "";
  await mount();
  // Uma leitura sem a identidade pedida não pode montar a ficha. O componente
  // do rascunho sem id continua orientando a salvar, verificado separadamente.
  await screen.findByText("Voltar para exclusividades");
  expect(screen.queryByTestId("resumo-imovel")).toBeNull();
  expect(screen.queryByText(title)).toBeNull();
  cleanup();
  render(<ChecklistCorretor capture={state as never} />);
  await screen.findByText("Salve o rascunho para marcar o checklist");
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Checklist do corretor/ })).toBeNull();
  expect(screen.queryByText("Visitei o imóvel")).toBeNull();
  expect(reads()).toHaveLength(0);
  expect(writes()).toHaveLength(0);
  cleanup();
  state = initial();
  for (const role of ["outro_corretor", "outra_imobiliaria", "anon"]) {
    calls.length = 0;
    await mount(role);
    await screen.findByText("Voltar para exclusividades");
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.queryByText("Visitei o imóvel")).toBeNull();
    expect(reads()).toHaveLength(0);
    expect(writes()).toHaveLength(0);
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
  state.origin = "captacao";
  const before = reads().length;
  fireEvent.click(screen.getByRole("checkbox", { name: /Apresentei/ }));
  await waitFor(() =>
    expect(env.error).toHaveBeenCalledWith(
      "Esta captação já está ativa. O checklist não pode mais mudar.",
    ),
  );
  await screen.findByText("1 de 2 feitos");
  expect(reads()).toHaveLength(before + 1);
  expect(screen.getByRole("checkbox", { name: /Visitei/ }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  cleanup();
  calls.length = 0;
  env.error.mockClear();
  state = initial();
  state.manual = true;
  const box = await open();
  state.denied = "Ação não permitida";
  fireEvent.click(box);
  await waitFor(() =>
    expect(env.error).toHaveBeenCalledWith("Você não tem permissão para alterar o checklist."),
  );
  await waitFor(() => expect(screen.queryByText("Visitei o imóvel")).toBeNull());
  expect(reads()).toHaveLength(2);
  await send();
});
it("14 mostra a marca e a data antigas já consolidadas pela RPC", async () => {
  state.origin = "codigo";
  const box = await open();
  expect(box.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("feito em 28/02/2026")).toBeTruthy(); // Ainda fevereiro em São Paulo.
  expect(screen.getByText("1 de 2 feitos")).toBeTruthy();
});
