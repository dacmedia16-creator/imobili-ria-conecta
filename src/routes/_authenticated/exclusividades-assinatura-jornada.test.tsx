// @vitest-environment jsdom
/**
 * B1 rodada 3 (t_2f8dfddf) — item 5 da spec: TODA opção de "Como vai ser assinado?" chega a `aprovada`, exercitada pelo
 * CHAMADOR EFETIVO: a página real da captação (ExclusiveDetail) é montada, o gestor clica nas opções da tela e:
 * - Clicksign: o diálogo real chama `sendToClicksign` -> functions.invoke("clicksign-send") -> o `handleSend` VERDADEIRO
 *   (edge) com o provedor Clicksign SIMULADO; depois o webhook VERDADEIRO (`handleWebhook`) recebe "todos assinaram".
 * - Papel: a confirmação real chama exclusive_transition('assinatura'); o cartão real "Anexar contrato assinado" sobe o
 *   PDF e chama exclusive_anexar_assinado_papel.
 * O banco aqui é um ESPELHO MÍNIMO com estado (status, documentos, envelope, histórico, fila); as regras reais do banco
 * (quem pode, trava papel × Clicksign, aviso na fila) são provadas na suíte SQL (run-captacao-assinado-papel.sh).
 * Se qualquer ligação da tela for desligada (onManual, o envio do diálogo, o onEnviar do cartão), o estado final não
 * chega a `aprovada` e o teste falha — ver supabase/tests/run-captacao-papel-jornada-mutacoes.sh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const CAP = "0a1b2c3d-0000-4000-8000-000000000001";
const ORG = "0a1b2c3d-0000-4000-8000-0000000000a0";
const GESTOR = "0a1b2c3d-0000-4000-8000-0000000000b1";
const CORRETOR = "0a1b2c3d-0000-4000-8000-0000000000c1";
const IMOB = "11111111-1111-4111-8111-111111111111";
const GERADO = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;
type Estado = {
  capture: Row;
  docs: Row[];
  envelopes: Row[];
  history: Row[];
  fila: Row[];
  objetos: string[];
  provedor: string[];
  rpcs: string[];
};
const st = vi.hoisted(() => ({ e: null as unknown as Estado, invoke: null as unknown }));

function novoEstado(): Estado {
  return {
    capture: {
      id: CAP,
      organization_id: ORG,
      unit_id: null,
      captor_id: CORRETOR,
      broker_name: "Cris Corretor",
      broker_cpf: "000.000.001-91",
      broker_creci: "000000-F",
      template: "remax-padrao",
      status: "enviada",
      manual: false,
      archived_at: null,
      discarded_at: null,
      signed_on: null,
      created_on_sp: "2026-12-01",
      created_at: "2026-12-01T12:00:00Z",
      updated_at: "2026-12-01T12:00:00Z",
      form_data: {
        proprietario_1: {
          nome_completo: "Ana Ficticia Silva",
          email: "ana@example.com",
          cpf: "",
          rg: "",
          telefone_1: "",
        },
        imovel: { endereco: "Rua Ficticia, 1", municipio: "Sorocaba", estado: "São Paulo" },
      },
    },
    docs: [
      {
        id: GERADO,
        capture_id: CAP,
        kind: "gerado",
        owner_index: 0,
        file_name: "contrato-para-assinatura.pdf",
        storage_path: `${ORG}/${CAP}/gerado.pdf`,
        created_at: "2026-12-02T12:00:00Z",
      },
    ],
    envelopes: [],
    history: [],
    fila: [],
    objetos: [],
    provedor: [],
    rpcs: [],
  };
}

const ativo = (e: Estado) =>
  e.envelopes.find((x) => ["sending", "running"].includes(String(x.status)));
const hist = (e: Estado, action: string, detail: string | null = null) =>
  e.history.push({
    id: crypto.randomUUID(),
    capture_id: CAP,
    action,
    detail,
    created_at: new Date().toISOString(),
  });
const pgErro = (message: string, code = "P0001") => ({ data: null, error: { message, code } });

/** Espelho mínimo das RPCs que a jornada toca (a regra real está na migration e na suíte SQL). */
function rpc(
  nome: string,
  a: Row,
): { data: unknown; error: { message: string; code: string } | null } {
  const e = st.e;
  e.rpcs.push(nome);
  const c = e.capture;
  switch (nome) {
    case "current_org_id":
      return { data: ORG, error: null };
    case "exclusive_history_view":
      return { data: [...e.history].reverse(), error: null };
    case "exclusive_address_conflicts":
      return { data: [], error: null };
    case "exclusive_venda_da_captacao":
      return { data: { pode_virar: false, venda: null }, error: null };
    case "exclusive_testemunhas":
      return {
        data: {
          modo: "padrao",
          aplica: true,
          ok: true,
          pdf_gerado: true,
          pdf_ok: true,
          problemas: [],
          corretor: { id: CORRETOR, nome: "Cris Corretor", ok: true, falta: [] },
          gestor: { id: GESTOR, nome: "Gil Gestor", ok: true, falta: [] },
        },
        error: null,
      };
    case "clicksign_capture_config": {
      const env = e.envelopes.at(-1);
      return {
        data: {
          enabled: true,
          test_mode: false,
          can_send: true,
          witnesses: 2,
          deadline_days: 30,
          imobiliaria: [{ id: IMOB, nome: "Vera Imobiliaria" }],
          corretor_email_ok: true,
          pdf_size: 1000,
          envelope: env
            ? {
                status: env.status,
                is_test: false,
                created_at: env.created_at,
                error_code: null,
                signed: env.status === "closed",
              }
            : null,
        },
        error: null,
      };
    }
    case "exclusive_transition":
      // Espelho do ramo 'devolver' em em_assinatura (gestor, motivo): devolvida, o PDF gerado sai para ser refeito.
      if (a._action === "devolver" && ["enviada", "em_assinatura"].includes(String(c.status))) {
        if (!String(a._detail ?? "").trim()) return pgErro("Informe o motivo da devolução");
        c.status = "devolvida";
        e.docs = e.docs.filter((d) => d.kind !== "gerado");
        hist(e, "devolver", String(a._detail));
        return { data: null, error: null };
      }
      // Espelho do ramo 'assinatura' (papel): gestor, captação normal 'enviada', com PDF gerado.
      if (a._action !== "assinatura" || c.status !== "enviada" || c.manual)
        return pgErro("Ação não permitida");
      if (!e.docs.some((d) => d.kind === "gerado"))
        return pgErro("Gere o contrato antes de enviar para assinatura");
      c.status = "em_assinatura";
      hist(e, "assinatura");
      return { data: null, error: null };
    case "exclusive_anexar_assinado_papel": {
      // Espelho de exclusive_anexar_assinado_papel + exclusive_aprovar_auto('papel').
      if (c.manual || c.status !== "em_assinatura" || ativo(e))
        return pgErro("Contrato assinado não pode ser anexado agora");
      if (!e.objetos.includes(String(a._path)))
        return pgErro("Arquivo ausente ou formato inválido");
      if (!e.docs.some((d) => d.kind === "gerado"))
        return pgErro("Gere o PDF para assinatura antes de anexar o contrato assinado");
      const d = String(a._signed_on ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < "2000-01-01")
        return pgErro("Informe a data de assinatura");
      e.docs.push({
        id: crypto.randomUUID(),
        capture_id: CAP,
        kind: "assinado",
        owner_index: 0,
        file_name: a._file_name,
        storage_path: a._path,
        created_at: new Date().toISOString(),
      });
      c.status = "aprovada";
      c.signed_on = d;
      hist(e, "aprovar", "Aprovada automaticamente: contrato assinado em papel anexado");
      e.fila.push({ evento: "aprovada_papel", capture_id: CAP });
      return { data: null, error: null };
    }
    default:
      return { data: null, error: null };
  }
}

vi.mock("@/integrations/supabase/client", () => {
  const tabela = (t: string): Row[] =>
    t === "exclusive_captures" ? [st.e.capture] : t === "exclusive_documents" ? st.e.docs : [];
  const q = (t: string) => {
    let rows = () => tabela(t);
    let unico = false;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "range", "is", "in", "neq", "gte", "lte", "not"])
      b[m] = () => b;
    b.eq = (k: string, v: unknown) => {
      const ant = rows;
      rows = () => ant().filter((r) => String(r[k]) === String(v));
      return b;
    };
    b.single = () => ((unico = true), b);
    b.maybeSingle = () => ((unico = true), b);
    b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      const r = rows().map((x) => structuredClone(x));
      const res = unico
        ? r.length === 1
          ? { data: r[0], error: null }
          : { data: null, error: { message: "no rows", code: "PGRST116" } }
        : { data: r, error: null };
      return Promise.resolve(res).then(ok, ko);
    };
    return b;
  };
  const storage = {
    from: () => ({
      upload: async (p: string) => {
        st.e.objetos.push(p);
        return { data: { path: p }, error: null };
      },
      download: async () => ({ data: new Blob(["%PDF-1.4 ficticio"]), error: null }),
      createSignedUrl: async () => ({ data: { signedUrl: "blob:x" }, error: null }),
      remove: async () => ({ data: [], error: null }),
    }),
  };
  return {
    supabase: {
      from: q,
      rpc: (n: string, a: Row = {}) => Promise.resolve(rpc(n, a)),
      storage,
      functions: {
        invoke: (nome: string, o: { body: unknown }) =>
          (st.invoke as (n: string, b: unknown) => Promise<unknown>)(nome, o.body),
      },
      auth: {
        getSession: () => Promise.resolve({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      channel: () => ({
        on() {
          return this;
        },
        subscribe() {
          return this;
        },
      }),
      removeChannel: () => undefined,
    },
  };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useParams: () => ({ id: CAP }),
  }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useNavigate: () => () => Promise.resolve(),
  redirect: (o: unknown) => o,
}));
vi.mock("@/lib/captacao-notifications.functions", () => ({
  notifyCaptureTransition: vi.fn(async () => ({})),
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
vi.mock("@/lib/exclusive-captures-guard", () => ({ guardExclusiveRoute: () => undefined }));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
  Toaster: () => null,
}));

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./exclusividades.$id";
import { handleSend, type SendDeps } from "../../../supabase/functions/clicksign-send/core.ts";
import {
  handleWebhook,
  type WebhookDeps,
} from "../../../supabase/functions/clicksign-webhook/core.ts";
import { hmacSha256Hex } from "../../../supabase/functions/_shared/clicksign.ts";

/** Provedor Clicksign SIMULADO: registra cada chamada; nada sai da máquina. */
const provedor = vi.fn(async (u: string, init?: RequestInit) => {
  st.e.provedor.push(`${init?.method ?? "GET"} ${u}`);
  if (u.includes("/documents/") && (init?.method ?? "GET") === "GET")
    return Response.json({
      data: { links: { files: { signed: "https://app.clicksign.com/signed.pdf" } } },
    });
  if (u.endsWith("signed.pdf"))
    return new Response(new TextEncoder().encode("%PDF-1.7 assinado"), { status: 200 });
  if (init?.method === "DELETE") return new Response(null, { status: 204 });
  return new Response(JSON.stringify({ data: { id: crypto.randomUUID() } }), { status: 201 });
});

/** A edge clicksign-send REAL (handleSend) ligada ao espelho do banco e ao provedor simulado. */
const depsEnvio = (): SendDeps => ({
  actorId: GESTOR,
  fetch: provedor as unknown as SendDeps["fetch"],
  authorize: async () => {
    if (st.e.capture.status !== "enviada" || ativo(st.e)) throw new Error("Envio não autorizado");
    return ORG;
  },
  loadContext: async () => ({
    organizationId: ORG,
    form: st.e.capture.form_data as Record<string, unknown>,
    testemunhas: {
      corretor: { nome: "Teo Testemunha", email: "teo@example.com" },
      gestor: { nome: "Gil Gestor", email: "gil@example.com" },
      contrato: null,
      captadorNome: "Cris Corretor",
      problemas: [],
      pdfOk: true,
    } as unknown as Awaited<ReturnType<SendDeps["loadContext"]>>["testemunhas"],
    imobiliaria: [{ id: IMOB, nome: "Vera Imobiliaria", email: "vera@example.com" }],
    testMode: false,
    allowlistSha256: [],
    deadlineDays: 30,
    token: "tok-ficticio",
    gerado: { id: GERADO, fileName: "contrato-para-assinatura.pdf" },
  }),
  loadPdf: async () => new TextEncoder().encode("%PDF-1.4 TESTE"),
  insertEnvelope: async (row) => {
    // Espelho do gatilho de reserva (MXC01): só com a captação 'enviada' e sem envelope ativo.
    if (st.e.capture.status !== "enviada") throw new Error("captacao_mudou");
    if (ativo(st.e)) throw new Error("duplicate");
    const id = crypto.randomUUID();
    st.e.envelopes.push({ ...row, id, status: "sending", created_at: new Date().toISOString() });
    return id;
  },
  updateEnvelope: async (id, patch) => {
    Object.assign(
      st.e.envelopes.find((x) => x.id === id)!,
      patch,
    );
  },
  markSent: async (id) => {
    // Espelho de clicksign_mark_sent: envelope em assinatura e captação em_assinatura.
    Object.assign(
      st.e.envelopes.find((x) => x.id === id)!,
      { status: "running" },
    );
    st.e.capture.status = "em_assinatura";
    hist(st.e, "assinatura", "Enviado pela Clicksign");
  },
});

const SEGREDO = "segredo-de-teste-123456";
const SLUG = "a".repeat(32);
/** O webhook REAL (handleWebhook): a Clicksign avisa que todos assinaram. */
async function todosAssinaram() {
  const env = st.e.envelopes.at(-1)!;
  const docKey = String(env.document_key ?? "");
  const deps: WebhookDeps = {
    findOrg: async () => ({ organizationId: ORG, secret: SEGREDO, token: "tok-ficticio" }),
    recordEvent: async () => ({ id: 1, fresh: true }),
    finishEvent: async () => undefined,
    findEnvelope: async (_o, k) =>
      k === docKey
        ? ({
            id: env.id,
            envelope_key: env.envelope_key,
            document_key: docKey,
            capture_id: CAP,
            organization_id: ORG,
            origem: "captacao",
            sale_id: null,
          } as never)
        : null,
    updateEnvelope: async (_id, patch) => void Object.assign(env, patch),
    storePdf: async () => {
      const p = `${ORG}/${CAP}/assinado-clicksign.pdf`;
      st.e.objetos.push(p);
      return p;
    },
    attachSigned: async (_id, path, fileName) => {
      // Espelho de clicksign_attach_signed + exclusive_aprovar_auto('clicksign').
      if (st.e.capture.status !== "em_assinatura") return "stale";
      st.e.docs.push({
        id: crypto.randomUUID(),
        capture_id: CAP,
        kind: "assinado",
        owner_index: 0,
        file_name: fileName,
        storage_path: path,
        created_at: new Date().toISOString(),
      });
      env.status = "closed";
      st.e.capture.status = "aprovada";
      hist(st.e, "aprovar", "Aprovada automaticamente: contrato assinado na Clicksign");
      return "attached";
    },
    removeObject: async () => undefined,
    fetch: provedor as unknown as WebhookDeps["fetch"],
  };
  const raw = new TextEncoder().encode(
    JSON.stringify({
      event: { name: "document_closed", occurred_at: "2026-12-08T12:00:00Z" },
      document: { key: docKey },
    }),
  );
  return handleWebhook(deps, SLUG, raw, {
    hmac: `sha256=${await hmacSha256Hex(SEGREDO, raw)}`,
    event: "document_closed",
  });
}

function montar(quem: "gestor" | "captador" = "gestor") {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const roles = quem === "gestor" ? ["gestor"] : ["corretor"];
  const auth = {
    session: null,
    user: { id: quem === "gestor" ? GESTOR : CORRETOR },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}

async function abrirRevisao() {
  montar();
  fireEvent.click(
    await screen.findByRole("button", { name: /Revisão e envio/ }, { timeout: 8000 }),
  );
  return screen.findByTestId("escolha-assinatura", {}, { timeout: 8000 });
}

beforeEach(() => {
  st.e = novoEstado();
  provedor.mockClear();
  st.invoke = async (nome: string, body: unknown) => {
    if (nome !== "clicksign-send") return { data: null, error: new Error("função inesperada") };
    const r = await handleSend(depsEnvio(), body);
    return r.status === 200
      ? { data: r.body, error: null }
      : {
          data: null,
          error: Object.assign(new Error("edge"), {
            context: Response.json(r.body, { status: r.status }),
          }),
        };
  };
  window.confirm = () => true;
});
afterEach(cleanup);

describe("item 5 — 'Como vai ser assinado?' pela página real: toda opção chega a 'aprovada'", () => {
  it("as opções que a página oferece são exatamente Clicksign e papel (nenhuma sem caminho)", async () => {
    const card = await abrirRevisao();
    const opcoes = within(card)
      .getAllByRole("radio")
      .map((r) => r.getAttribute("data-testid"))
      .sort();
    expect(opcoes).toEqual(["escolha-clicksign", "escolha-manual"]);
  });

  it("Clicksign: escolha -> diálogo -> clicksign-send REAL (provedor simulado) -> webhook REAL -> aprovada", async () => {
    const card = await abrirRevisao();
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    fireEvent.click(within(card).getByText("Continuar com a Clicksign"));
    const dialogo = await screen.findByRole("dialog");
    fireEvent.click(within(dialogo).getByRole("checkbox"));
    const enviar = within(dialogo).getByRole("button", { name: "Enviar para assinatura" });
    await waitFor(() => expect((enviar as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(enviar);
    await waitFor(() => expect(st.e.capture.status).toBe("em_assinatura"), { timeout: 8000 });
    expect(st.e.envelopes).toHaveLength(1);
    expect(st.e.envelopes[0].status).toBe("running");
    expect(st.e.provedor.length).toBeGreaterThan(0); // passou pelo provedor (simulado)
    const r = await todosAssinaram();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(st.e.capture.status).toBe("aprovada");
    expect(st.e.docs.filter((d) => d.kind === "assinado")).toHaveLength(1);
    expect(st.e.rpcs).not.toContain("exclusive_anexar_assinado_papel");
  });

  it("Papel: escolha -> confirmação -> em_assinatura -> cartão 'Anexar contrato assinado' -> aprovada (aviso na fila)", async () => {
    const card = await abrirRevisao();
    fireEvent.click(within(card).getByTestId("escolha-manual"));
    fireEvent.click(within(card).getByText("Continuar com assinatura manual"));
    fireEvent.click(await screen.findByText("Confirmar: assinatura manual"));
    await waitFor(() => expect(st.e.capture.status).toBe("em_assinatura"), { timeout: 8000 });
    expect(st.e.envelopes).toHaveLength(0);
    const cartao = await screen.findByTestId("cartao-anexar-papel", {}, { timeout: 8000 });
    fireEvent.change(within(cartao).getByLabelText(/Data em que o contrato foi assinado/), {
      target: { value: "2026-12-05" },
    });
    const pdf = new File(["%PDF-1.4 papel"], "contrato-assinado.pdf", { type: "application/pdf" });
    fireEvent.change(within(cartao).getByLabelText("Escolher o PDF do contrato assinado"), {
      target: { files: [pdf] },
    });
    const botao = within(cartao).getByTestId("enviar-assinado-papel");
    await waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(botao);
    await waitFor(() => expect(st.e.capture.status).toBe("aprovada"), { timeout: 8000 });
    expect(st.e.capture.signed_on).toBe("2026-12-05");
    expect(st.e.history.filter((h) => h.action === "aprovar").map((h) => h.detail)).toEqual([
      "Aprovada automaticamente: contrato assinado em papel anexado",
    ]);
    expect(st.e.fila).toEqual([{ evento: "aprovada_papel", capture_id: CAP }]);
    expect(st.e.provedor).toEqual([]); // nada foi à Clicksign
  });
});

/** Captação em_assinatura no papel SEM o PDF para assinatura no sistema (o caso do erro "Gere o PDF…"). */
function semPdfGerado() {
  st.e.capture.status = "em_assinatura";
  st.e.docs = [];
  hist(st.e, "assinatura");
}
async function tentarAnexar(quem: "gestor" | "captador") {
  montar(quem);
  fireEvent.click(
    await screen.findByRole("button", { name: /Revisão e envio/ }, { timeout: 8000 }),
  );
  const cartao = await screen.findByTestId("cartao-anexar-papel", {}, { timeout: 8000 });
  fireEvent.change(within(cartao).getByLabelText(/Data em que o contrato foi assinado/), {
    target: { value: "2026-12-05" },
  });
  fireEvent.change(within(cartao).getByLabelText("Escolher o PDF do contrato assinado"), {
    target: { files: [new File(["%PDF-1.4"], "assinado.pdf", { type: "application/pdf" })] },
  });
  const botao = within(cartao).getByTestId("enviar-assinado-papel");
  await waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(botao);
  return within(cartao).findByRole("alert", {}, { timeout: 8000 });
}

describe("item 2 da rodada 2 — sem PDF gerado em em_assinatura: a saída é uma recuperação que existe NESTA etapa", () => {
  it("gestor: a saída manda usar 'Devolver' do cartão 'Conferência do gestor', que está na tela; devolver funciona", async () => {
    semPdfGerado();
    const alerta = await tentarAnexar("gestor");
    expect(alerta.textContent).toMatch(/ainda não tem o PDF para assinatura/);
    expect(alerta.textContent).toMatch(/Devolver/);
    // Nunca aponta o cartão "Gerar PDF para assinatura": ele só aparece em 'enviada' (e o banco recusa nesta etapa).
    expect(alerta.textContent).not.toMatch(/Gerar PDF para assinatura/);
    expect(screen.queryByRole("button", { name: "Gerar PDF para assinatura" })).toBeNull();
    // A saída indicada está mesmo disponível: o cartão com "Devolver" aparece e devolve.
    const conf = screen.getByTestId("cartao-gestor-conferencia");
    fireEvent.change(within(conf).getByLabelText("Motivo da devolução"), {
      target: { value: "Refazer o PDF para assinatura" },
    });
    fireEvent.click(within(conf).getByRole("button", { name: "Devolver" }));
    await waitFor(() => expect(st.e.capture.status).toBe("devolvida"), { timeout: 8000 });
  });

  it("captador (corretor): a saída manda pedir ao gestor; ele não vê 'Devolver' nem 'Trocar para Clicksign'", async () => {
    semPdfGerado();
    const alerta = await tentarAnexar("captador");
    expect(alerta.textContent).toMatch(/Peça ao gestor da equipe/);
    expect(alerta.textContent).not.toMatch(
      /Devolver"|Trocar para Clicksign|Gerar PDF para assinatura/,
    );
    expect(screen.queryByTestId("cartao-gestor-conferencia")).toBeNull();
    expect(screen.queryByRole("button", { name: "Devolver" })).toBeNull();
    expect(st.e.capture.status).toBe("em_assinatura");
  });
});
