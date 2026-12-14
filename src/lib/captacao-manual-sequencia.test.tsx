// @vitest-environment jsdom
/**
 * Captação MANUAL — sequência Contrato → Documentos → Conferência → Plano → Envio (t_f5d57861 / t_913ffdea).
 * Total exato: 11 casos (T1–T11). Só tela: as listas de pendência continuam vindo de manualPendencies.
 * T9, T10 e T11 montam a ROTA REAL /exclusividades/$id com banco e leitores simulados (dados fictícios).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import * as pend from "./captacao-pendencias";
import { passoCompleto, passoDaPendencia, pendenciasPorPasso } from "./captacao-pendencias";
import { ROTULO_PASSO_MANUAL_ENVIO } from "./captacao-textos-proprio";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  capture: {} as Record<string, unknown>,
  docs: [] as Record<string, unknown>[],
  tela: null as unknown,
  modo: "so_registrar" as unknown,
  toasts: [] as string[],
  envios: [] as { nome: string; args: Row }[],
  contratoLido: {} as Record<string, unknown>,
  documentoLido: {} as Record<string, string>,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useParams: () => ({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }),
  }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (o: unknown) => o,
}));
vi.mock("sonner", () => {
  const t = (m: unknown) => void db.toasts.push(String(m));
  return { toast: Object.assign(t, { success: t, error: t, info: t, warning: t }) };
});
// Leitores simulados: o contrato e o documento "lidos" preenchem campos vazios (como a IA).
vi.mock("@/lib/exclusive-captures-ai.functions", () => ({
  extractCaptureDocument: () => Promise.resolve({ ok: true, values: db.documentoLido }),
  extractSignedContract: () => Promise.resolve({ ok: true, values: db.contratoLido }),
}));
vi.mock("@/lib/captacao-remover-documento.functions", () => ({
  limparArquivoSubstituido: () => Promise.resolve(null),
  removerDocumentoCaptacao: () => Promise.resolve(null),
  removerProprietarioCaptacao: () => Promise.resolve(null),
}));
vi.mock("@/lib/captacao-notifications.functions", () => ({
  notifyCaptureTransition: () => Promise.resolve({ notified: 0, sent: 0 }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const tabela = (t: string): Row[] =>
    t === "exclusive_captures" ? [db.capture] : t === "exclusive_documents" ? db.docs : [];
  const q = (t: string) => {
    const b: Record<string, unknown> = {};
    for (const m of [
      "select",
      "eq",
      "neq",
      "order",
      "limit",
      "is",
      "in",
      "gte",
      "lte",
      "range",
      "not",
    ])
      b[m] = () => b;
    b.single = () => Promise.resolve({ data: tabela(t)[0] ?? null, error: null });
    b.maybeSingle = b.single;
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve({ data: tabela(t), error: null }).then(ok, ko);
    return b;
  };
  const rpc = (n: string, args: Record<string, unknown> = {}) => {
    const ok = (data: unknown) => Promise.resolve({ data, error: null });
    if (n === "current_org_id") return ok(ORG);
    if (n === "exclusive_auto_modo") return ok(db.modo);
    if (n === "exclusive_auto_tela") return ok(db.tela);
    if (
      ["exclusive_transition", "exclusive_auto_enviar", "exclusive_auto_enviar_gestor"].includes(n)
    ) {
      db.envios.push({ nome: n, args });
      return ok({ status: "enviada" });
    }
    if (n === "exclusive_save") {
      db.capture.form_data = args._form;
      return ok(null);
    }
    if (n === "exclusive_register_document") {
      db.docs = db.docs.filter((d) => !(d.kind === args._kind && d.owner_index === args._owner));
      db.docs.push({
        id: `doc-${db.docs.length + 2}`,
        capture_id: db.capture.id,
        kind: args._kind,
        owner_index: args._owner,
        storage_path: args._path,
        file_name: args._file_name,
        created_at: "2026-11-30T12:00:00Z",
      });
      return ok(null);
    }
    if (n === "exclusive_history_view" || n === "exclusive_address_conflicts") return ok([]);
    return ok(null);
  };
  return {
    supabase: {
      from: (t: string) => q(t),
      rpc,
      storage: {
        from: () => ({
          upload: () => Promise.resolve({ data: {}, error: null }),
          createSignedUrl: () => Promise.resolve({ data: { signedUrl: "blob:x" }, error: null }),
          download: () => Promise.resolve({ data: new Blob(), error: null }),
          remove: () => Promise.resolve({ data: [], error: null }),
        }),
      },
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
      auth: {
        getSession: () => Promise.resolve({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      },
    },
  };
});

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "@/routes/_authenticated/exclusividades.$id";

const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EU = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const doc = (kind: string, owner = 0) => ({
  id: `d-${kind}-${owner}`,
  capture_id: ID,
  kind,
  owner_index: owner,
  storage_path: `org/x/${kind}-${owner}.pdf`,
  file_name: `${kind}.pdf`,
  created_at: "2026-11-30T12:00:00Z",
});
const DOCS_TODOS = [
  doc("assinado"),
  doc("cnh", 1),
  doc("residencia"),
  doc("iptu"),
  doc("matricula"),
];
function prepara(o: {
  manual?: boolean;
  status?: string;
  docs?: Row[];
  form?: Row;
  modo?: "so_registrar" | "valendo";
}) {
  db.capture = {
    id: ID,
    organization_id: "11111111-1111-4111-8111-111111111111",
    unit_id: null,
    captor_id: EU,
    created_by: EU,
    broker_name: "Corretor Ficticio",
    broker_cpf: "",
    broker_creci: "",
    status: o.status ?? "rascunho",
    manual: o.manual ?? true,
    signed_on: null,
    archived_at: null,
    discarded_at: null,
    finalizada_at: null,
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00Z",
    form_data: o.form ?? {
      dossie: [],
      data_assinatura: "2026-11-28",
      imovel: { endereco: "Rua Ficticia 1", municipio: "Cidade Ficticia" },
      condicoes: { prazo_dias_numero: "180", comissao_percentual_numero: "6" },
      proprietario_1: { nome_completo: "Proprietario Ficticio" },
    },
  };
  db.docs = o.docs ?? [];
  db.modo = o.modo ?? "so_registrar";
  db.tela =
    db.modo === "valendo"
      ? {
          modo: "valendo",
          manual: true,
          data_travada: false,
          document_id: null,
          leitura_em: null,
          avaliacao: {
            bloqueios: ["a"],
            avisos: [],
            motivos_gestor: [],
            destino: "bloqueado",
            tem_leitura: false,
            data_base: null,
            data_fonte: null,
            vence_em: null,
          },
        }
      : { modo: db.modo, manual: true, data_travada: false, avaliacao: null };
  db.toasts = [];
  db.envios = [];
  db.contratoLido = {};
  db.documentoLido = {};
}
function monta(roles: string[] = ["corretor"]) {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const auth = {
    session: null,
    user: { id: EU },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    platformAdmin: false,
    platformContext: null,
    platformReady: true,
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}
const etapas = async () => screen.findByRole("navigation", { name: "Etapas da captação" });
const comCheck = (k: string) => !!screen.queryByTestId(`passo-ok-${k}`);
const passoAtual = async () =>
  within(await etapas())
    .getAllByRole("button")
    .find((b) => b.getAttribute("aria-current") === "step")?.textContent ?? "";
const arquivo = (nome: string) => new File(["%PDF-1.4"], nome, { type: "application/pdf" });
afterEach(() => cleanup());

const rota = readFileSync("src/routes/_authenticated/exclusividades.$id.tsx", "utf8");
const trecho = (inicio: string, fim: string) => {
  const a = rota.indexOf(inicio);
  const b = rota.indexOf(fim, a + 1);
  expect(a, `início não achado: ${inicio}`).toBeGreaterThan(-1);
  expect(b, `fim não achado: ${fim}`).toBeGreaterThan(a);
  return rota.slice(a, b);
};

const DOCS = [
  "RG + CPF ou CNH do proprietário 1",
  "Comprovante de residência",
  "IPTU",
  "Matrícula",
];
const DO_CONTRATO = [
  "Data de assinatura do contrato",
  "Nome do proprietário",
  "Endereço do imóvel (sem ele a captação não aparece no mapa)",
  "Prazo da exclusividade em dias",
];
const PLANO = "Plano de Marketing: marque ao menos 1 ação";
type Opts = { temContrato: boolean };
// Chamadas pela API nova (3º argumento). Antes da correção o argumento é ignorado / não existe.
const passo = (t: string, manual: boolean, o?: Opts) =>
  (passoDaPendencia as (t: string, m: boolean, o?: Opts) => string)(t, manual, o);
const porPasso = (t: string[], manual: boolean, o?: Opts) =>
  (pendenciasPorPasso as (t: string[], m: boolean, o?: Opts) => pend.PendenciaCaptacao[])(
    t,
    manual,
    o,
  );
const completo = (
  p: pend.PassoCaptacao,
  l: pend.PendenciaCaptacao[],
  status: string,
  o?: { manual: true; temContrato: boolean },
) =>
  (
    passoCompleto as (
      p: pend.PassoCaptacao,
      l: pend.PendenciaCaptacao[],
      s: string,
      o?: { manual: true; temContrato: boolean },
    ) => boolean
  )(p, l, status, o);

describe("captação manual — sequência e atalhos das pendências", () => {
  it("T1 PASSOS_MANUAL na ordem contrato, documentos, dados, dossie, revisao", () => {
    const passos = (pend as unknown as { PASSOS_MANUAL?: { key: string; label: string }[] })
      .PASSOS_MANUAL;
    expect(passos?.map((p) => p.key)).toEqual([
      "contrato",
      "documentos",
      "dados",
      "dossie",
      "revisao",
    ]);
    expect(passos?.map((p) => p.label)).toEqual([
      "Contrato assinado",
      "Documentos",
      "Conferência dos dados",
      "Plano de Marketing",
      ROTULO_PASSO_MANUAL_ENVIO,
    ]);
    // A rota usa a lista da lib (não uma cópia local).
    expect(rota).toMatch(/\?\s*PASSOS_MANUAL\b/);
    expect(rota).not.toContain("const manualSteps = [");
  });

  it("T2 manual: documentos (RG/CPF, residência, IPTU, matrícula) → passo Documentos", () => {
    for (const t of DOCS) {
      expect(passo(t, true), t).toBe("documentos");
      expect(passo(t, true, { temContrato: false }), t).toBe("documentos");
    }
  });

  it("T3 manual sem contrato: data, nome, endereço e prazo → Contrato assinado (o leitor preenche)", () => {
    for (const t of DO_CONTRATO) expect(passo(t, true, { temContrato: false }), t).toBe("contrato");
    expect(porPasso(DO_CONTRATO, true, { temContrato: false }).map((p) => p.passo)).toEqual([
      "contrato",
      "contrato",
      "contrato",
      "contrato",
    ]);
    expect(passo("Contrato assinado", true, { temContrato: false })).toBe("contrato");
    expect(passo(PLANO, true, { temContrato: false })).toBe("dossie");
  });

  it("T4 manual com contrato: data, nome, endereço e prazo → Conferência dos dados", () => {
    for (const t of DO_CONTRATO) expect(passo(t, true, { temContrato: true }), t).toBe("dados");
    expect(
      porPasso(DO_CONTRATO, true, { temContrato: true }).every((p) => p.passo === "dados"),
    ).toBe(true);
    expect(passo(PLANO, true, { temContrato: true })).toBe("dossie");
  });

  it("T5 manual sem contrato: Documentos, Conferência e Plano sem ✔ mesmo sem pendências", () => {
    const o = { manual: true as const, temContrato: false };
    expect(completo("documentos", [], "rascunho", o)).toBe(false);
    expect(completo("dados", [], "rascunho", o)).toBe(false);
    expect(completo("dossie", [], "rascunho", o)).toBe(false);
    // Envio mantém a regra do status.
    expect(completo("revisao", [], "rascunho", o)).toBe(false);
  });

  it("T6 manual com contrato: Documentos sem ✔ se faltar doc opcional; com ✔ se não faltar", () => {
    const o = { manual: true as const, temContrato: true };
    const faltaIptu = porPasso(["IPTU"], true, { temContrato: true });
    expect(completo("documentos", faltaIptu, "rascunho", o)).toBe(false);
    expect(completo("documentos", [], "rascunho", o)).toBe(true);
    // Conferência: pendência opcional (nome) também tira o ✔.
    const faltaNome = porPasso(["Nome do proprietário"], true, { temContrato: true });
    expect(completo("dados", faltaNome, "rascunho", o)).toBe(false);
    expect(completo("dados", [], "rascunho", o)).toBe(true);
  });

  it("T7 manual com contrato e Plano sem pendência → ✔ no Plano; com pendência do Plano, sem ✔", () => {
    const o = { manual: true as const, temContrato: true };
    const outras = porPasso(["IPTU", "Nome do proprietário"], true, { temContrato: true });
    expect(completo("dossie", outras, "rascunho", o)).toBe(true);
    expect(completo("dossie", porPasso([PLANO], true, { temContrato: true }), "rascunho", o)).toBe(
      false,
    );
  });

  it("T8 captação normal: atalhos e ✔ iguais ao comportamento anterior", () => {
    expect(passo("Proprietário 1: RG e CPF ou CNH", false)).toBe("documentos");
    expect(passo("Matrícula do imóvel", false)).toBe("documentos");
    expect(passo("IPTU", false)).toBe("documentos");
    expect(passo("Comprovante de residência", false)).toBe("documentos");
    expect(passo("CPF do captador", false)).toBe("dados");
    expect(passo("Data de assinatura do contrato", false)).toBe("dados");
    expect(passo("Nome do proprietário", false)).toBe("dados");
    expect(passo(PLANO, false)).toBe("dossie");
    const p = porPasso(["CPF do captador", "IPTU"], false);
    expect(p.map((x) => x.passo)).toEqual(["dados", "documentos"]);
    expect(passoCompleto("documentos", p, "rascunho")).toBe(false);
    expect(passoCompleto("dados", p, "rascunho")).toBe(false);
    expect(passoCompleto("dossie", p, "rascunho")).toBe(true);
    expect(passoCompleto("revisao", p, "rascunho")).toBe(false);
    expect(passoCompleto("revisao", [], "enviada")).toBe(true);
    expect(passoCompleto("assinado", p, "rascunho")).toBe(true);
  });

  it("T9 rota: Documentos no passo 2 (não no Plano) e ✔ do manual também em leitura (aprovada)", async () => {
    // Fonte: card e outrosCard só no bloco do passo Documentos do manual.
    const docsManual = trecho(
      '{step === "documentos" && manual && (',
      '{step === "documentos" && !manual && (',
    );
    expect(docsManual).toContain("Documentos dos proprietários e do imóvel");
    expect(docsManual).toContain("{outrosCard()}");
    const dossie = trecho(
      '{step === "dossie" && form && (',
      '{step === "assinado" && resumoAssinado}',
    );
    expect(dossie).not.toContain("Documentos dos proprietários e do imóvel");
    expect(dossie).not.toContain("outrosCard()");
    // Rota montada (rascunho, contrato anexado): o card aparece em Documentos e não no Plano.
    prepara({ docs: [doc("assinado")] });
    monta();
    const nav = await etapas();
    fireEvent.click(within(nav).getByRole("button", { name: /Documentos/ }));
    expect(await screen.findByText("Documentos dos proprietários e do imóvel")).toBeTruthy();
    expect(screen.getByText(/Anexe a CNH ou o RG e o CPF de cada proprietário/)).toBeTruthy();
    fireEvent.click(within(nav).getByRole("button", { name: /Plano de Marketing/ }));
    await waitFor(() =>
      expect(screen.queryByText("Documentos dos proprietários e do imóvel")).toBeNull(),
    );
    cleanup();
    // Negativo em leitura: APROVADA com contrato, sem IPTU/matrícula/RG e sem prazo.
    prepara({
      status: "aprovada",
      docs: [doc("assinado")],
      form: {
        dossie: [],
        data_assinatura: "2026-11-28",
        imovel: { endereco: "Rua Ficticia 1", municipio: "Cidade Ficticia" },
        condicoes: { prazo_dias_numero: "", comissao_percentual_numero: "6" },
        proprietario_1: { nome_completo: "Proprietario Ficticio" },
      },
    });
    monta();
    // A aprovada abre a gestão; somente a correção volta a exibir os passos.
    expect(await screen.findByLabelText("Visão de gestão")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
    await etapas();
    await waitFor(() => expect(comCheck("revisao")).toBe(true)); // Envio = status (aprovada)
    expect(comCheck("contrato")).toBe(true);
    expect(comCheck("documentos")).toBe(false);
    expect(comCheck("dados")).toBe(false);
    expect(comCheck("dossie")).toBe(true); // sem catálogo de Plano = sem pendência do Plano
    expect(screen.queryByTestId("pendencias-lista")).toBeNull(); // lista visível segue só na edição
    cleanup();
    // Controle em leitura: aprovada com todos os documentos e dados → ✔ em todos os passos.
    prepara({ status: "aprovada", docs: DOCS_TODOS });
    monta();
    // A aprovada abre a gestão; somente a correção volta a exibir os passos.
    expect(await screen.findByLabelText("Visão de gestão")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
    await etapas();
    await waitFor(() => expect(comCheck("revisao")).toBe(true));
    for (const k of ["contrato", "documentos", "dados", "dossie"])
      expect(comCheck(k), k).toBe(true);
    cleanup();
    // Enviada (leitura) sem contrato: nada depois do contrato tem ✔; Envio pelo status.
    prepara({ status: "enviada", docs: [] });
    monta();
    await etapas();
    await waitFor(() => expect(comCheck("revisao")).toBe(true));
    for (const k of ["documentos", "dados", "dossie"]) expect(comCheck(k), k).toBe(false);
    cleanup();
    // Captação normal aprovada: regra de hoje (✔ pelo status, mesmo faltando documento).
    prepara({ manual: false, status: "aprovada", docs: [] });
    monta();
    // A aprovada abre a gestão; somente a correção volta a exibir os passos.
    expect(await screen.findByLabelText("Visão de gestão")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir dados" }));
    await etapas();
    await waitFor(() => expect(comCheck("revisao")).toBe(true));
    for (const k of ["documentos", "dados", "dossie"]) expect(comCheck(k), k).toBe(true);
  });

  it("T10 rota: leitura do contrato → Próximo: Documentos; valendo → Envio; toast do documento cita Conferência", async () => {
    // Modo comum (so_registrar): anexa o contrato, o leitor preenche e o botão leva a Documentos.
    prepara({
      docs: [],
      form: {
        dossie: [],
        imovel: { endereco: "", municipio: "" },
        condicoes: {},
        proprietario_1: { nome_completo: "" },
      },
    });
    db.contratoLido = { imovel: { endereco: "Rua Ficticia 2", municipio: "Cidade Ficticia" } };
    monta();
    const input = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    fireEvent.change(input, { target: { files: [arquivo("contrato.pdf")] } });
    const proximo = await screen.findByRole(
      "button",
      { name: /Próximo: Documentos/ },
      { timeout: 4000 },
    );
    expect(screen.queryByText(/Conferir os dados/)).toBeNull();
    expect(await passoAtual()).toMatch(/Contrato assinado/);
    fireEvent.click(proximo);
    await waitFor(async () => expect(await passoAtual()).toMatch(/Documentos/));
    expect(await screen.findByText("Documentos dos proprietários e do imóvel")).toBeTruthy();
    // Documento (IPTU) que preenche um campo: toast cita "Conferência dos dados".
    db.documentoLido = { classificacao_fiscal_iptu: "000.111.222" };
    fireEvent.change(screen.getByLabelText("Enviar IPTU"), {
      target: { files: [arquivo("iptu.pdf")] },
    });
    await waitFor(() =>
      expect(db.toasts).toContain(
        'Documento lido • 1 campo preenchido. Confira em "Conferência dos dados".',
      ),
    );
    expect(db.toasts.join("|")).not.toContain("Dados do contrato");
    cleanup();
    // Exceção F2 (valendo): o mesmo anexo leva direto ao Envio, sem passar por Documentos.
    prepara({ docs: [], modo: "valendo" });
    monta();
    const anexo = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    await screen.findByTestId("auto-anexar");
    fireEvent.change(anexo, { target: { files: [arquivo("contrato.pdf")] } });
    await waitFor(
      async () => expect(await passoAtual()).toMatch(new RegExp(ROTULO_PASSO_MANUAL_ENVIO)),
      {
        timeout: 4000,
      },
    );
  });

  it("T11 rota: rascunho e devolvida salvam sem documentos, mas só enviam completos, sem exigir residência", async () => {
    const obrigatorios = [
      "Proprietário 1: RG e CPF ou CNH",
      "Matrícula do imóvel",
      "IPTU do imóvel",
    ];
    const abrirEnvio = async () => {
      const nav = await etapas();
      fireEvent.click(
        within(nav).getByRole("button", { name: new RegExp(ROTULO_PASSO_MANUAL_ENVIO) }),
      );
      expect(screen.queryByLabelText("Visão de gestão")).toBeNull();
      return screen.findByRole<HTMLButtonElement>("button", {
        name: /^(Salvar, )?[Ee]nviar e aprovar$/,
      });
    };
    for (const status of ["rascunho", "devolvida"]) {
      prepara({ status, docs: [doc("assinado")] });
      monta();
      const nav = await etapas();
      expect(screen.queryByLabelText("Visão de gestão")).toBeNull();
      fireEvent.click(within(nav).getByRole("button", { name: /Conferência dos dados/ }));
      fireEvent.change(screen.getByLabelText("Data de assinatura do contrato"), {
        target: { value: "2026-11-29" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
      await waitFor(() => expect(db.toasts).toContain("Rascunho salvo."));
      expect(db.capture).toMatchObject({ status, form_data: { data_assinatura: "2026-11-29" } });
      await waitFor(() =>
        expect(screen.getByDisplayValue<HTMLInputElement>("2026-11-29").disabled).toBe(false),
      );
      const enviar = await abrirEnvio();
      expect(enviar.disabled, status).toBe(true);
      fireEvent.click(enviar);
      expect(db.envios).toEqual([]);
      expect(screen.getByRole("heading", { name: "Faltam 3 documentos para enviar" })).toBeTruthy();
      const lista = within(screen.getByTestId("pendencias-lista"));
      for (const t of obrigatorios) expect(lista.getByText(t)).toBeTruthy();
      expect(lista.getByText("Comprovante de residência (opcional)")).toBeTruthy();
      cleanup();

      const semResidencia = DOCS_TODOS.filter((d) => d.kind !== "residencia");
      prepara({ status, docs: semResidencia });
      monta();
      expect((await abrirEnvio()).disabled, status).toBe(false);
      expect(screen.queryByTestId("auto-enviar-gestor")).toBeNull();
      const bloco = within(screen.getByTestId("bloco-pendencias"));
      expect(bloco.getByRole("heading", { name: "Pendências" })).toBeTruthy();
      expect(bloco.queryByText(/para enviar/i)).toBeNull();
      expect(bloco.getByText("Comprovante de residência (opcional)")).toBeTruthy();
      expect(screen.queryByText(/^Pendências: /)).toBeNull();
      cleanup();

      // Leitura sem bloqueios: só os documentos podem impedir o envio automático.
      for (const completo of [false, true]) {
        const docs = completo ? semResidencia : [doc("assinado")];
        prepara({ status, docs, modo: "valendo" });
        db.tela = {
          modo: "valendo",
          manual: true,
          data_travada: true,
          document_id: docs[0].id,
          leitura_em: docs[0].created_at,
          avaliacao: {
            bloqueios: [],
            avisos: [],
            motivos_gestor: [],
            destino: "auto",
            tem_leitura: true,
            data_base: "2026-11-28",
            data_fonte: "registro",
            vence_em: "2027-05-27",
          },
        };
        monta();
        const automatico = await abrirEnvio();
        const gestor = screen.getByTestId<HTMLButtonElement>("auto-enviar-gestor");
        expect(automatico.disabled).toBe(!completo);
        expect(gestor.disabled).toBe(!completo);
        if (!completo) fireEvent.click(automatico);
        fireEvent.click(gestor);
        if (completo) {
          await waitFor(() =>
            expect(db.envios).toMatchObject([
              { nome: "exclusive_auto_enviar_gestor", args: { _id: ID, _data_errada: false } },
            ]),
          );
        } else expect(db.envios).toEqual([]);
        cleanup();
      }
    }
  }, 15000);
});
