// @vitest-environment jsdom
// Kit modelo-rota-real: componente, botões, handlers, lib de dados e supabase-js reais.
// O contexto fornece a sessão e o id da rota. A autorização do banco é simulada no fetch.
import { createClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement as h, StrictMode, type ReactNode } from "react";
import { toast } from "sonner";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const CAP = "c0000000-0000-4000-8000-000000000001";
const ORG = "a0000000-0000-4000-8000-000000000001";
const DIA = "2026-02-01";
const SEGUNDO = "Proprietário 2: RG e CPF ou CNH";
const RECUSA = "Anexe os documentos que faltam antes de enviar: IPTU do imóvel";
const EDITORES = ["corretor", "gestor", "team_leader", "admin"];
const NEGADOS = ["outro_corretor", "outra_imobiliaria", "vistoria", "contratos", "gestora"];
const inicial = () => ({
  uid: "corretor",
  modo: "so_registrar",
  status: "rascunho",
  segundo: true,
  residencia: true,
  data: DIA,
  plano: true,
});
let estado = inicial();
const chamadas: {
  path: string;
  metodo: string;
  corpo: Record<string, unknown>;
  auth: string | null;
}[] = [];
const envios = () =>
  chamadas.filter((c) => /exclusive_(transition|auto_.*enviar|auto_encaminhar)/.test(c.path));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
async function fetchFalso(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const path = url.pathname.replace("/rest/v1/", "");
  const auth = new Headers(init?.headers).get("authorization");
  const uid = auth?.split(".")[1];
  const corpo = JSON.parse(String(init?.body ?? "{}"));
  chamadas.push({ path, metodo: init?.method ?? "GET", corpo, auth });
  const doc = (kind: string, owner_index = 0) => ({
    id: `${kind}-${owner_index}`,
    capture_id: CAP,
    kind,
    owner_index,
    file_name: `${kind}.pdf`,
    storage_path: `teste/${kind}-${owner_index}.pdf`,
    created_at: DIA + "T12:00:00Z",
  });
  switch (path) {
    case "rpc/current_org_id":
      return json(uid === "outra_imobiliaria" ? "org-b" : ORG);
    case "rpc/exclusive_capture_enabled":
      return json(true);
    case "exclusive_captures":
      if (!uid || !EDITORES.includes(uid) || url.searchParams.get("id") !== `eq.${CAP}`)
        return json({ code: "PGRST116", message: "Sem acesso" }, 406);
      return json({
        id: CAP,
        organization_id: ORG,
        captor_id: "corretor",
        manual: true,
        status: estado.status,
        broker_name: "Captador fictício",
        broker_cpf: "",
        broker_creci: "",
        template: "campolim",
        created_at: DIA + "T12:00:00Z",
        updated_at: DIA + "T12:00:00Z",
        created_on_sp: DIA,
        form_data: {
          proprietario_1: { nome_completo: "Titular A" },
          proprietario_2: { nome_completo: "Titular B" },
          imovel: { endereco: "Endereço fictício", municipio: "Município fictício" },
          condicoes: { prazo_dias_numero: "180" },
          data_assinatura: estado.data,
          dossie: estado.plano ? ["fotos"] : [],
        },
      });
    case "exclusive_documents":
      return json([
        doc("assinado"),
        doc("rg", 1),
        doc("cpf", 1),
        doc("matricula"),
        doc("iptu"),
        ...(estado.segundo ? [doc("cnh", 2)] : []),
        ...(estado.residencia ? [doc("residencia")] : []),
      ]);
    case "owner_feedback_actions":
      return json([
        {
          id: "fotos",
          list: "marketing",
          label: "Fotos",
          category: "Imóvel",
          sort: 1,
          active: true,
          weight: "normal",
        },
      ]);
    case "rpc/exclusive_auto_modo":
      return json("valendo");
    case "rpc/exclusive_auto_tela":
      return json({
        modo: estado.modo,
        manual: true,
        data_travada: estado.modo === "valendo",
        document_id: "assinado-0",
        leitura_em: DIA + "T12:00:00Z",
        avaliacao:
          estado.modo === "valendo"
            ? {
                bloqueios: [],
                avisos: [],
                motivos_gestor: [],
                destino: "auto",
                tem_leitura: true,
                data_base: DIA,
                data_fonte: "registro",
              }
            : null,
      });
    case "rpc/exclusive_save":
      estado.data = corpo._form.data_assinatura;
      return json(null);
    case "rpc/exclusive_transition":
      // Outra aba removeu o IPTU depois da leitura. Nenhuma notificação deve sair.
      return json({ code: "P0001", message: RECUSA }, 400);
    default:
      return json([]);
  }
}
vi.mock("@/integrations/supabase/client", () => ({
  supabase: createClient("https://teste.supabase.co", "ficticio", {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => (estado.uid ? `teste.${estado.uid}.ficticio` : null),
    global: { fetch: fetchFalso },
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ options, useParams: () => ({ id: CAP }) }),
  Link: ({ children }: { children: ReactNode }) => h("a", null, children),
  useNavigate: () => vi.fn(),
  redirect: vi.fn(),
}));
const { AuthContextParaTeste } = await import("@/lib/auth");
const { Route } = await import("@/routes/_authenticated/exclusividades.$id");
const Detail = Route.options.component as () => ReactNode;
let executados = 0;
beforeEach(() => {
  executados++;
  vi.stubGlobal("fetch", fetchFalso);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => expect(executados).toBe(4 + 2 + 1));
async function montar(opcoes: Partial<typeof estado> = {}) {
  cleanup();
  chamadas.length = 0;
  estado = { ...inicial(), ...opcoes };
  const { uid } = estado;
  const papel =
    uid === "outro_corretor"
      ? "corretor"
      : uid === "outra_imobiliaria"
        ? "admin"
        : NEGADOS.includes(uid)
          ? "locacao"
          : uid;
  const value = {
    user: uid ? { id: uid } : null,
    roles: uid ? [papel] : [],
    loading: false,
    hasRole: (r: string) => r === papel,
    hasAny: (rs: string[]) => rs.includes(papel),
  } as never;
  render(h(StrictMode, null, h(AuthContextParaTeste.Provider, { value }, h(Detail))));
  if (!uid || NEGADOS.includes(uid))
    await screen.findByText("Captação não encontrada ou sem acesso.");
  else await screen.findByRole("navigation", { name: "Etapas da captação" });
  if (!uid) {
    // A guarda da rota deve negar antes de consultar até mesmo a captação.
    expect(chamadas).toHaveLength(0);
    return;
  }
  const leitura = chamadas.find((c) => c.path === "exclusive_captures");
  expect(leitura?.auth).toBe(`Bearer teste.${uid}.ficticio`);
}
function passo(name: RegExp) {
  const nav = screen.getByRole("navigation", { name: "Etapas da captação" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}
const enviar = () => screen.getByRole<HTMLButtonElement>("button", { name: /enviar e aprovar/i });
const revisao = () => passo(/Envio e aprovação/);
it("R1 2º sem documento: desabilita o envio, lista a falta e leva a Documentos", async () => {
  for (const uid of EDITORES) {
    await montar({ uid, segundo: false });
    revisao();
    expect(enviar().disabled, uid).toBe(true);
    fireEvent.click(enviar());
    expect(envios()).toHaveLength(0);
    const lista = within(screen.getByTestId("bloco-pendencias"));
    expect(lista.getByText("Falta 1 documento para enviar")).toBeTruthy();
    expect(lista.getByText(SEGUNDO)).toBeTruthy();
    expect(screen.queryByText("Nenhuma pendência.")).toBeNull();
    fireEvent.click(lista.getByRole("button", { name: "Ir para Documentos" }));
    const docs = screen.getByTestId("passo-documentos-manual");
    expect(docs.textContent).toContain("documento pendente");
    expect(docs.querySelector("input[type=file]:not(:disabled)")).toBeTruthy();
  }
  for (const modo of ["valendo", "erro_valendo"]) {
    await montar({ segundo: false, modo, status: "devolvida" });
    revisao();
    if (modo === "valendo") {
      expect(enviar().disabled).toBe(true);
      expect(screen.queryByTestId("auto-tudo-certo")).toBeNull();
      fireEvent.click(screen.getByTestId("auto-data-errada"));
      expect(
        within(screen.getByTestId("auto-confirma-data")).getAllByRole<HTMLButtonElement>(
          "button",
        )[0].disabled,
      ).toBe(true);
    }
    const gestor = screen.getByTestId<HTMLButtonElement>(
      modo === "valendo" ? "auto-enviar-gestor" : "auto-erro-enviar-gestor",
    );
    expect(gestor.disabled).toBe(true);
    fireEvent.click(gestor);
    expect(envios()).toHaveLength(0);
  }
}, 15000);
it("R2 CNH do segundo libera o envio para cada editor, inclusive devolvida", async () => {
  vi.stubGlobal("confirm", () => true);
  const erro = vi.spyOn(toast, "error");
  for (const uid of EDITORES) {
    await montar({ uid, status: "devolvida" });
    revisao();
    expect(enviar().disabled, uid).toBe(false);
    erro.mockClear();
    fireEvent.click(enviar());
    await waitFor(() => expect(erro).toHaveBeenCalledWith(RECUSA));
    expect(envios()).toMatchObject([
      {
        path: "rpc/exclusive_transition",
        auth: `Bearer teste.${uid}.ficticio`,
        corpo: { _id: CAP, _action: "enviar" },
      },
    ]);
    expect(chamadas.every((c) => c.path.startsWith("rpc/") || c.metodo === "GET")).toBe(true);
  }
  for (const uid of EDITORES) {
    await montar({ uid, modo: "valendo" });
    revisao();
    if (uid === "corretor") {
      expect(enviar().disabled).toBe(false);
      expect(screen.getByTestId<HTMLButtonElement>("auto-enviar-gestor").disabled).toBe(false);
    } else {
      expect(screen.queryByTestId("auto-enviar-gestor")).toBeNull();
      expect(screen.queryByTestId("auto-enviar")).toBeNull();
    }
  }
}, 15000);
it("R3 sem residência habilita; sem Plano de Marketing não", async () => {
  await montar({ residencia: false });
  revisao();
  expect(screen.getByText("Comprovante de residência (opcional)")).toBeTruthy();
  expect(enviar().disabled).toBe(false);
  await montar({ plano: false });
  revisao();
  expect(screen.getByText("Plano de Marketing: marque ao menos 1 ação")).toBeTruthy();
  expect(enviar().disabled).toBe(true);
});
it("R4 assinado anexado: sem aviso para assinar ou gerar; data ainda obrigatória", async () => {
  await montar();
  revisao();
  expect(screen.getByTestId("texto-envio-manual").textContent).toContain(
    "Contrato assinado anexado",
  );
  expect(document.body.textContent).not.toMatch(
    /clicksign|assine|assinar|gerar (o )?(contrato|pdf)/i,
  );
  expect(enviar().disabled).toBe(false);
  await montar({ data: "" });
  revisao();
  expect(screen.getByText("Data de assinatura do contrato")).toBeTruthy();
  expect(enviar().disabled).toBe(true);
});
for (const [nome, grupo] of [
  ["outro corretor, outra imobiliária e só locação", NEGADOS],
  ["sem login", [""]],
] as const) {
  it(`nega: ${nome} não vê lista, anexos nem envio`, async () => {
    for (const uid of grupo) {
      await montar({ uid, segundo: false });
      expect(screen.queryByRole("button", { name: /enviar/i })).toBeNull();
      expect(screen.queryByTestId("bloco-pendencias")).toBeNull();
      expect(document.body.textContent).not.toContain(SEGUNDO);
      expect(document.querySelector("input[type=file]")).toBeNull();
      expect(
        chamadas.some((c) => c.path === "exclusive_documents" || c.path === "rpc/exclusive_save"),
      ).toBe(false);
      expect(envios()).toHaveLength(0);
    }
  });
}
it("Rascunho manual sem documento salva sem erro e sem enviar", async () => {
  const sucesso = vi.spyOn(toast, "success");
  const erro = vi.spyOn(toast, "error");
  await montar({ segundo: false });
  passo(/Conferência dos dados/);
  fireEvent.change(screen.getByLabelText("Data de assinatura do contrato"), {
    target: { value: "2026-01-31" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
  await waitFor(() => expect(sucesso).toHaveBeenCalledWith("Rascunho salvo."));
  expect(chamadas.filter((c) => c.path === "rpc/exclusive_save")).toMatchObject([
    { metodo: "POST", corpo: { _id: CAP, _form: { data_assinatura: "2026-01-31" } } },
  ]);
  await waitFor(() =>
    expect(screen.getByDisplayValue<HTMLInputElement>("2026-01-31").disabled).toBe(false),
  );
  expect(
    chamadas
      .slice(chamadas.findIndex((c) => c.path === "rpc/exclusive_save") + 1)
      .some((c) => c.path === "exclusive_captures"),
  ).toBe(true);
  expect(erro).not.toHaveBeenCalled();
  expect(envios()).toHaveLength(0);
  revisao();
  expect(enviar().disabled).toBe(true);
});
