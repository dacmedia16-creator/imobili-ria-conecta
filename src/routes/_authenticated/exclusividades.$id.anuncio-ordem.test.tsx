// @vitest-environment jsdom
// Anúncio nos portais abaixo do contrato — modelo-rota-real do kit: componente e cliente reais, transporte e sessão sintéticos.
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const CAP = "c0000000-0000-4000-8000-000000000001";
const DATE = "2026-02-10T12:00:00Z";
const roles = ["corretor", "gestor", "team_leader", "admin", "super_admin"];
const initial = () => ({
  status: "aprovada",
  manual: true,
  archived: false,
  final: false,
  sale: false,
  transfer: true,
  sell: true,
  modules: true,
  canLink: false,
  docs: ["assinado", "cnh", "matricula"],
  signed: true,
  failDocs: false,
});
let state = initial();
const env = vi.hoisted(() => ({ uid: "corretor", navigate: vi.fn(), error: vi.fn() }));
const calls: { path: string; body: unknown; auth: string | null }[] = [];
const rpc = (name: string) => calls.filter((c) => c.path === `rpc/${name}`).map((c) => c.body);
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = url.pathname.replace("/rest/v1/", "");
  const headers = new Headers(init?.headers);
  const auth = headers.get("authorization");
  const uid = auth?.split(".")[1];
  calls.push({ path, auth, body: JSON.parse(String(init?.body ?? "{}")) });
  if (path.startsWith("/storage/")) return json({ message: "Arquivo indisponível" }, 403);
  switch (path) {
    case "rpc/current_org_id":
      return json(uid === "adminB" ? "B" : "A");
    case "rpc/exclusive_capture_enabled":
      return json(true);
    case "exclusive_captures": {
      if (!uid || !roles.includes(uid) || url.searchParams.get("id") !== `eq.${CAP}`)
        return json({ code: "PGRST116", message: "Sem acesso" }, 406);
      const row = {
        id: CAP,
        organization_id: "A",
        captor_id: "corretor",
        broker_name: "Corretor de exemplo",
        broker_cpf: "",
        broker_creci: "",
        template: "campolim",
        manual: state.manual,
        status: state.status,
        created_at: DATE,
        created_on_sp: "2026-02-10",
        updated_at: DATE,
        signed_on: state.signed ? "2026-02-10" : null,
        archived_at: state.archived || state.final ? DATE : null,
        finalizada_at: state.final ? DATE : null,
        finalizada_motivo: state.final ? "cancelada" : null,
        form_data: {
          proprietario_1: { nome_completo: "Proprietária Fictícia" },
          imovel: { tipo_imovel: "Casa", endereco: "Rua Ficticia 10" },
          ficha: { area_util_m2: "120", quartos: "3", vagas: "2" },
          condicoes: { prazo_dias_numero: "180" },
          data_assinatura: "2026-02-10",
          dossie: ["fotos"],
        },
      };
      return json(headers.get("accept")?.includes("vnd.pgrst.object") ? row : [row]);
    }
    case "exclusive_documents":
      return state.failDocs
        ? json({ code: "XX000", message: "Erro de leitura" }, 400)
        : json(
            state.docs.map((kind) => ({
              id: kind,
              capture_id: CAP,
              kind,
              owner_index: kind === "cnh" ? 1 : 0,
              file_name: `${kind}.pdf`,
              storage_path: `teste/${kind}.pdf`,
              created_at: DATE,
            })),
          );
    case "rpc/exclusive_history_view":
      return json(
        state.status === "aprovada"
          ? [
              {
                id: "evento",
                action: "aprovar",
                detail: "Aprovada automaticamente no cadastro manual",
                created_at: DATE,
              },
            ]
          : [],
      );
    case "rpc/exclusive_pode_transferir":
      return json(state.transfer);
    case "rpc/exclusive_venda_da_captacao":
      return json({
        pode_virar: state.sell,
        venda: state.sale ? { id: "venda", codigo: 123, situacao: "vendida" } : null,
      });
    case "rpc/exclusive_virar_venda":
      return json({ criada: true, venda: { id: "nova", codigo: 456 } });
    case "rpc/exclusive_auto_tela":
      return json({
        modo: "so_registrar",
        manual: state.manual,
        data_travada: false,
        avaliacao: null,
      });
    case "rpc/exclusive_listing_context":
      return json({
        prefix: "630000000",
        latest_collection: null,
        link: null,
        next_monday: "2026-03-02",
        suggestions: [],
        can_link: state.canLink,
        is_manager: false,
      });
    case "rpc/proposta_compra_enabled":
    case "rpc/avisos_exclusividade_enabled":
      return json(state.modules);
    case "rpc/exclusive_plan_view":
      return json([
        {
          action_id: "fotos",
          category: "Divulgação",
          label: "Fotos profissionais",
          in_plan: true,
          done_on: null,
          prazo: "2026-03-10",
          semana: 4,
          weight: "importante",
        },
      ]);
    case "rpc/captacao_checklist":
      return json([
        {
          action_id: "visita",
          label: "Visitei o imóvel",
          sort_order: 1,
          done_at: DATE,
          origem: "captacao",
          listing_code: null,
          travado: false,
        },
      ]);
    default:
      return json([]);
  }
}
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: CAP }) }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => env.navigate,
  redirect: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: createClient("https://teste.supabase.co", "ficticio", {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => (env.uid === "anon" ? null : `teste.${env.uid}.ficticio`),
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
vi.mock("@/components/feedback/ActionsCard", { spy: true });
const { ActionsCard } = await import("@/components/feedback/ActionsCard");
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route } = await import("./exclusividades.$id");
const Detail = Route.options.component as () => ReactNode;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const absent = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const nav = () => screen.queryByRole("navigation", { name: "Etapas da captação" });
const checklist = /Checklist do corretor/;
let executed = 0;
beforeEach(() => {
  executed++;
  state = initial();
  vi.stubGlobal("fetch", transport);
  vi.stubGlobal("confirm", () => true);
  vi.setSystemTime(new Date("2026-03-01T02:59:59Z")); // 28/02 em São Paulo
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(() => expect(executed).toBe(5));
async function mount(uid = "corretor") {
  cleanup();
  vi.clearAllMocks();
  calls.length = 0;
  env.uid = uid;
  const role = uid === "adminB" ? "admin" : uid === "outro" ? "corretor" : uid;
  const auth = {
    user: uid === "anon" ? null : { id: uid },
    roles: [role],
    loading: false,
    hasRole: (r: string) => r === role,
    hasAny: (rs: string[]) => rs.includes(role),
  } as never;
  render(
    <AuthContextParaTeste.Provider value={auth}>
      <Detail />
    </AuthContextParaTeste.Provider>,
  );
  if (!roles.includes(uid) || state.failDocs) {
    await screen.findByText("Voltar para exclusividades");
    return;
  }
  await screen.findByRole("heading", { name: /Captação exclusiva/ });
  if (state.status === "aprovada") {
    await screen.findByRole("button", { name: checklist });
    expect(screen.getByLabelText("Vigência")).toBeTruthy();
    expect(
      screen.getByRole("checkbox", { name: "Fotos profissionais" }).hasAttribute("disabled"),
    ).toBe(state.archived || state.final);
    if (state.docs.includes("matricula") && !state.docs.includes("iptu"))
      expect(screen.getByText("IPTU do imóvel")).toBeTruthy();
  }
}
const anuncios = () => screen.queryAllByTestId("anuncio-portais");
const follows = (a: Node, b: Node) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
it("O1 gestão: Contrato e documentos → Anúncio nos portais → Ver dados → Desempenho (3 papéis)", async () => {
  for (const uid of ["corretor", "gestor", "admin"]) {
    await mount(uid);
    expect(anuncios()).toHaveLength(1);
    const contrato = screen.getByLabelText("Contrato e documentos");
    const anuncio = anuncios()[0];
    const dados = screen.getByLabelText("Dados do imóvel e proprietários");
    const desempenho = screen.getByRole("heading", { name: "Desempenho" });
    expect(contrato.contains(anuncio)).toBe(false);
    expect(desempenho.parentElement!.contains(anuncio)).toBe(false);
    expect(follows(contrato, anuncio)).toBe(true);
    expect(follows(anuncio, dados)).toBe(true);
    expect(follows(dados, desempenho)).toBe(true);
    expect(anuncio.closest("[aria-label='Visão de gestão']")).toBeTruthy();
  }
});
it("O2 gestão arquivada e sem documentos: anúncio uma vez; sem login não monta", async () => {
  state.archived = true;
  state.docs = [];
  await mount("admin");
  expect(anuncios()).toHaveLength(1);
  await mount("anon");
  expect(anuncios()).toHaveLength(0);
});
it("O3 corretor na etapa assinado: contrato assinado → anúncio, uma vez", async () => {
  state.manual = false;
  await mount("corretor");
  fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
  fireEvent.click(within(nav()!).getByRole("button", { name: /Documento assinado/ }));
  const resumo = await screen.findByTestId("documento-assinado");
  expect(anuncios()).toHaveLength(1);
  expect(follows(resumo, anuncios()[0])).toBe(true);
  expect(screen.queryByLabelText("Visão de gestão")).toBeNull();
});
it("O4 corretor em etapa sem o resumo: anúncio uma vez, acima do passo", async () => {
  state.manual = false;
  await mount("corretor");
  fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
  const botoes = within(nav()!).getAllByRole("button");
  let vistas = 0;
  for (const b of botoes) {
    if (/Documento assinado/.test(b.textContent ?? "")) continue;
    fireEvent.click(b);
    expect(screen.queryByTestId("documento-assinado")).toBeNull();
    expect(anuncios()).toHaveLength(1);
    vistas++;
  }
  expect(vistas).toBeGreaterThan(0);
});
it("O5 captação não aprovada não mostra anúncio", async () => {
  state.status = "rascunho";
  state.manual = false;
  state.docs = [];
  await mount();
  expect(anuncios()).toHaveLength(0);
});
