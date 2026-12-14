// @vitest-environment jsdom
// F3 §4.2/6 — modelo-rota-real do kit: componente e cliente reais, transporte e sessão sintéticos.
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
afterAll(() => expect(executed).toBe(22));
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
function noWizard() {
  expect(nav()).toBeNull();
  absent(/^Voltar$/);
  absent(/^Próximo/);
}
function wizard() {
  expect(nav()).toBeTruthy();
  button("Voltar");
  button(/^Próximo/);
  expect(screen.queryByLabelText("Visão de gestão")).toBeNull();
}
// Consulta da ficha/imóvel/proprietários na gestão: valores da fixture, todos os campos travados.
const FICHA = { "Área útil (m²)": "120", Quartos: "3", Vagas: "2" } as Record<string, string>;
function consultaDados(travado = true) {
  const bloco = screen.getByLabelText("Dados do imóvel e proprietários");
  fireEvent.click(within(bloco).getByText("Ver dados do imóvel e proprietários"));
  const c = within(screen.getByTestId("consulta-dados"));
  const valores = {
    ...FICHA,
    "Endereço do imóvel": "Rua Ficticia 10",
    "Nome completo": "Proprietária Fictícia",
  };
  for (const [label, valor] of Object.entries(valores)) {
    const input = c.getByLabelText(label) as HTMLInputElement;
    expect(input.value, label).toBe(valor);
    expect(input.disabled, label).toBe(travado);
  }
  expect(c.queryByRole("button", { name: /Salvar|Adicionar proprietário|Remover/ })).toBeNull();
  fireEvent.change(c.getByLabelText("Quartos"), { target: { value: "9" } });
  expect(screen.queryByText("Alterações não salvas")).toBeNull();
}
function noWrites() {
  expect(
    calls.filter((c) =>
      /exclusive_(save|transition|archive|finalizar|reabrir|virar_venda|transferir|corrigir|register_document|reuniao_registrar)|checklist_marcar|nota_imovel_responder/.test(
        c.path,
      ),
    ),
  ).toEqual([]);
}
it("E1 manual e normal sem etapas, Voltar ou Próximo; documentos só informativos", async () => {
  for (const manual of [true, false]) {
    state.manual = manual;
    await mount();
    noWizard();
    expect(screen.getByTestId("captacao-aprovada-por")).toBeTruthy();
    for (const name of ["Imprimir todos", "Baixar todos (PDF)"]) {
      expect(!!screen.queryByRole("button", { name })).toBe(!manual);
    }
    expect(screen.getByText("IPTU do imóvel")).toBeTruthy();
    expect(screen.queryByText(/para enviar/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /feedback/i })).toBeNull();
    noWrites();
  }
  state.docs.push("iptu");
  await mount();
  expect(screen.queryByText(/não anexado/i)).toBeNull();
  state.failDocs = true;
  await mount();
  expect(screen.queryByText("Contrato e documentos")).toBeNull();
  noWrites();
});
it("E2 vigência no dia de SP, virada do mês, vencida e sem data", async () => {
  await mount();
  const v = within(screen.getByLabelText("Vigência"));
  for (const text of ["10/02/2026", "180 dias", "09/08/2026", /162 dias/])
    expect(v.getByText(text)).toBeTruthy();
  vi.setSystemTime(new Date("2026-03-01T03:00:00Z"));
  await mount();
  expect(screen.getByText(/161 dias/)).toBeTruthy();
  vi.setSystemTime(new Date("2026-08-10T12:00Z"));
  await mount();
  expect(screen.getByText(/Vencida em/)).toBeTruthy();
  state.signed = false;
  await mount();
  expect(screen.getByText(/Data de assinatura não registrada/)).toBeTruthy();
  absent(/Registrar reunião/);
});
for (const pair of [
  ["rascunho", "devolvida"],
  ["enviada", "em_assinatura"],
])
  it(`E wizard preservado: ${pair.join(" e ")}`, async () => {
    for (const status of pair) {
      state.status = status;
      state.manual = false;
      state.docs = [];
      await mount();
      wizard();
    }
  });
it("E5 arquivada abre com selo; sem correção, nota, registro ou anexo", async () => {
  state.archived = true;
  await mount("admin");
  noWizard();
  expect(screen.getByText("Arquivada")).toBeTruthy();
  expect(screen.getByText("Vigência")).toBeTruthy();
  absent("Corrigir dados");
  absent(/Registrar reunião|Finalizar captação|Virou venda|Nova proposta|Desfazer e devolver/);
  expect(screen.queryByText("Nota do imóvel")).toBeNull();
  expect(document.querySelector("input[type=file]")).toBeNull();
  // Consulta já existente na main (passo Dados com campos travados) segue na gestão, sem desarquivar.
  for (const role of ["corretor", "gestor", "admin"]) {
    await mount(role);
    consultaDados();
    noWizard();
    absent("Corrigir dados");
    absent("Salvar correção");
  }
  noWrites();
});
it("A1 dono corrige no formulário, sem corrigir data; cancelar volta à gestão", async () => {
  await mount();
  // Controle ativa: consulta travada, sem gravar; Corrigir dados segue oferecido ao dono.
  consultaDados();
  noWrites();
  fireEvent.click(button("Corrigir dados"));
  expect((screen.getByLabelText("Quartos") as HTMLInputElement).disabled).toBe(false);
  wizard();
  expect(screen.getByText(/Corrigindo dados/)).toBeTruthy();
  expect(screen.queryByTestId("corrigir-data-assinatura")).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: "Cancelar" })[0]);
  noWizard();
  noWrites();
});
it("A2 gestor/TL e admin corrigem dados e data com motivo", async () => {
  for (const role of roles.slice(1)) {
    await mount(role);
    fireEvent.click(button("Corrigir dados"));
    wizard();
    fireEvent.change(screen.getByLabelText("Nova data de assinatura"), {
      target: { value: "2026-02-09" },
    });
    fireEvent.change(screen.getByLabelText("Motivo da correção da data"), {
      target: { value: "Conferência" },
    });
    fireEvent.click(button("Corrigir data"));
    await waitFor(() =>
      expect(rpc("exclusive_corrigir_data_assinatura")).toEqual([
        { _id: CAP, _date: "2026-02-09", _motivo: "Conferência" },
      ]),
    );
  }
});
it("A3 outro corretor não corrige nem dispara operação", async () => {
  await mount("outro");
  absent(/Corrigir/);
  expect(screen.queryByLabelText("Nova data de assinatura")).toBeNull();
  noWrites();
});
it("A4 Transferir depende da autorização do banco", async () => {
  for (const role of roles) {
    await mount(role);
    if (role === "corretor" || role === "team_leader") {
      absent("Transferir");
      expect(rpc("exclusive_pode_transferir")).toEqual([]);
      noWrites();
      continue;
    }
    fireEvent.click(button("Transferir"));
    expect(await screen.findByRole("dialog", { name: "Transferir captação" })).toBeTruthy();
  }
  state.transfer = false;
  await mount("admin");
  expect(rpc("exclusive_pode_transferir")).toContainEqual({ _id: CAP, _actor: "admin" });
  absent("Transferir");
  noWrites();
});
it("A5 Virou venda e nova proposta só com liberação, sem venda ativa", async () => {
  for (const role of roles) {
    await mount(role);
    button("Nova proposta de compra");
    fireEvent.click(button("Virou venda"));
    await waitFor(() =>
      expect(env.navigate).toHaveBeenCalledWith({ to: "/vendas/$id", params: { id: "nova" } }),
    );
    expect(rpc("exclusive_virar_venda")).toEqual([{ _id: CAP }]);
  }
  state.sell = false;
  await mount("admin");
  absent(/Virou venda|Nova proposta/);
  noWrites();
  state.sell = true;
  state.sale = true;
  await mount("admin");
  absent(/Virou venda|Nova proposta|Finalizar captação|Desfazer e devolver/);
  noWrites();
});
it("A6 Finalizar abre diálogo para dono e gestão", async () => {
  for (const role of roles) {
    await mount(role);
    absent("Reabrir captação");
    fireEvent.click(button("Finalizar captação"));
    expect(await screen.findByRole("dialog", { name: "Finalizar captação" })).toBeTruthy();
  }
});
it("A7 Reabrir só quando finalizada, em vez de desarquivar", async () => {
  state.final = true;
  for (const role of roles) {
    await mount(role);
    absent(/Finalizar captação|Desarquivar/);
    fireEvent.click(button("Reabrir captação"));
    await waitFor(() => expect(rpc("exclusive_reabrir")).toEqual([{ _id: CAP }]));
  }
});
it("A8 Desfazer só admin, no fim, exige motivo e mantém confirmação", async () => {
  for (const role of roles) {
    await mount(role);
    if (!role.includes("admin")) {
      absent(/Desfazer/);
      expect(screen.queryByText("Outras ações")).toBeNull();
      noWrites();
      continue;
    }
    const block = screen.getByLabelText("Outras ações");
    expect(
      screen.getByTestId("historico-auditado").compareDocumentPosition(block) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const undo = within(block).getByRole("button", { name: /Desfazer/ });
    expect(undo.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo para desfazer a aprovação"), {
      target: { value: "Revisar" },
    });
    const cancelar = vi.fn(() => false);
    vi.stubGlobal("confirm", cancelar);
    fireEvent.click(undo);
    expect(cancelar).toHaveBeenCalledOnce();
    await waitFor(() => expect(undo.hasAttribute("disabled")).toBe(false));
    noWrites();
    vi.stubGlobal("confirm", () => true);
    fireEvent.click(undo);
    await waitFor(() =>
      expect(rpc("exclusive_transition")).toEqual([
        { _id: CAP, _action: "devolver", _detail: "Revisar" },
      ]),
    );
  }
});
it("A9 Arquivar e desarquivar enviam a ação correta", async () => {
  for (const role of roles)
    for (const archived of [false, true]) {
      state.archived = archived;
      await mount(role);
      absent(archived ? "Arquivar" : "Desarquivar");
      fireEvent.click(button(archived ? "Desarquivar" : "Arquivar"));
      await waitFor(() =>
        expect(rpc("exclusive_archive")).toEqual([
          { _id: CAP, _action: archived ? "desarquivar" : "arquivar" },
        ]),
      );
    }
});
it("A10 Ver, imprimir e baixar, sem upload; PDF completo exige assinado e trata erro", async () => {
  for (const role of roles) {
    await mount(role);
    const area = within(screen.getByLabelText("Contrato e documentos"));
    for (const name of ["Visualizar", "Imprimir", "Baixar"])
      area.getByRole("button", { name: `${name} assinado.pdf` });
    expect(document.querySelector("input[type=file]")).toBeNull();
    fireEvent.click(area.getByRole("button", { name: "Visualizar assinado.pdf" }));
    await waitFor(() => expect(env.error).toHaveBeenCalledOnce());
    fireEvent.click(area.getByRole("button", { name: "Baixar cnh.pdf" }));
    await waitFor(() => expect(env.error).toHaveBeenCalledTimes(2));
    expect(
      calls.filter((c) => c.path.includes("/storage/")).map((c) => c.path.split("/").at(-1)),
    ).toEqual(["assinado.pdf", "cnh.pdf"]);
    env.error.mockClear();
    calls.length = 0;
    fireEvent.click(area.getByRole("button", { name: /Baixar PDF completo/ }));
    await waitFor(() => expect(env.error).toHaveBeenCalled());
    expect(
      calls
        .filter((c) => c.path.includes("/storage/"))
        .map((c) => c.path.split("/").at(-1))
        .sort(),
    ).toEqual(["assinado.pdf", "cnh.pdf", "matricula.pdf"]);
    noWrites();
  }
  state.docs = [];
  await mount();
  absent(/Baixar PDF completo/);
  noWrites();
});
it("A11 Reunião de 45 dias e desempenho respeitam módulos e papel", async () => {
  for (const role of roles) {
    await mount(role);
    expect(screen.getByText(/A cada 45 dias/)).toBeTruthy();
    expect(screen.getByText("Nota do imóvel")).toBeTruthy();
    expect(screen.getByTestId("anuncio-portais")).toBeTruthy();
    expect(screen.getByText("Propostas")).toBeTruthy();
    fireEvent.click(button(/Registrar reunião/));
    fireEvent.change(screen.getByLabelText(/O que foi combinado/), {
      target: { value: "Revisar preço" },
    });
    fireEvent.click(button("Salvar reunião"));
    await waitFor(() =>
      expect(rpc("exclusive_reuniao_registrar")).toEqual([
        { _capture: CAP, _data: "2026-02-28", _texto: "Revisar preço" },
      ]),
    );
  }
  state.canLink = true;
  await mount();
  expect(screen.getByText(/O anúncio está no ID de outro corretor/)).toBeTruthy();
  state.canLink = false;
  state.modules = false;
  await mount();
  expect(screen.queryByText(/O anúncio está no ID de outro corretor/)).toBeNull();
  absent(/Registrar reunião|Nova proposta/);
  expect(screen.queryByText("Propostas")).toBeNull();
  noWrites();
});
it("A12 Histórico recolhido até tocar para abrir", async () => {
  for (const role of roles) {
    await mount(role);
    const b = button(/Histórico auditado/);
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/· aprovar ·/)).toBeNull();
    fireEvent.click(b);
    expect(screen.getByText(/· aprovar ·/)).toBeTruthy();
  }
});
it("C1 somente leitura mesmo se a RPC vier destravada", async () => {
  for (const role of roles) {
    await mount(role);
    fireEvent.click(button(checklist));
    expect(screen.getByRole("checkbox", { name: /Visitei/ }).hasAttribute("disabled")).toBe(true);
  }
});
it("C2 tocar no rótulo e na caixa não grava", async () => {
  await mount();
  fireEvent.click(button(checklist));
  fireEvent.click(screen.getByText("Visitei o imóvel"));
  const box = screen.getByRole("checkbox", { name: /Visitei/ });
  fireEvent.click(box);
  expect(box.getAttribute("aria-checked")).toBe("true");
  expect(rpc("captacao_checklist_marcar")).toEqual([]);
  noWrites();
});
it("C3 componente ActionsCard da F2, um único checklist", async () => {
  await mount();
  expect(vi.mocked(ActionsCard).mock.calls.at(-1)?.[0]).toMatchObject({
    list: "checklist",
    readOnly: true,
  });
  expect(screen.getAllByRole("button", { name: checklist })).toHaveLength(1);
  expect(rpc("captacao_checklist")).toEqual([{ _capture: CAP }]);
});
for (const ids of [["outro", "adminB"], ["anon"]])
  it(`Acesso negado: ${ids.join(" e ")}`, async () => {
    for (const uid of ids) {
      await mount(uid);
      const read = calls.find((c) => c.path === "exclusive_captures");
      // Sem sessão, nem a consulta inicial deve sair do detalhe.
      if (uid === "anon") expect(read).toBeUndefined();
      else expect(read?.auth).toContain(`.${uid}.`);
      expect(screen.queryByLabelText("Visão de gestão")).toBeNull();
      expect(
        screen.queryByText(
          /Vigência|Contrato e documentos|Nota do imóvel|Anúncio nos portais|Checklist do corretor|Histórico auditado|Propostas|IPTU|Reunião/,
        ),
      ).toBeNull();
      absent(
        /Corrigir|Transferir|Virou venda|Finalizar|Reabrir|Desfazer|Arquivar|Baixar|Registrar|Nova proposta|Visualizar/,
      );
      expect(
        calls.filter((c) =>
          /exclusive_documents|history_view|captacao_checklist|nota_imovel_dados|exclusive_listing_context|\/storage\//.test(
            c.path,
          ),
        ),
      ).toEqual([]);
      noWrites();
    }
  });
