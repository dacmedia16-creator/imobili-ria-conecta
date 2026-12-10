// @vitest-environment jsdom
/**
 * t_492f6aaa (Plano B, decisão de Denis 10/12): "Gerar PDF de novo" no aviso de testemunhas, pela
 * ROTA REAL /exclusividades/$id (ExclusiveDetail) com um banco simulado COM ESTADO (testemunhas
 * impressas, documentos, falhas sob comando). Sem rede, sem Clicksign, dados fictícios. A montagem
 * do PDF (modelo + compressão) é trocada por bytes fixos: o conteúdo impresso é conferido no
 * navegador (pdftotext) e a regra do banco (pdf_ok) na suíte SQL clicksign_testemunhas_auto.
 * O botão fecha a janela, gera com a mesma função do cartão e reabre a janela lendo tudo do zero
 * (quem assina pela imobiliária é marcado de novo). Falhou: a janela não reabre; o cartão mostra o
 * erro com "Tentar de novo". Quem não gera (Jurídico, em_assinatura) recebe a quem pedir.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

const CAP = "0a1b2c3d-0000-4000-8000-000000000001";
const ORG = "0a1b2c3d-0000-4000-8000-0000000000a0";
const GESTOR = "0a1b2c3d-0000-4000-8000-0000000000b1";
const CORRETOR = "0a1b2c3d-0000-4000-8000-0000000000c1";
const JURIDICO = "0a1b2c3d-0000-4000-8000-0000000000d1";
const ANTIGO = "0a1b2c3d-0000-4000-8000-0000000000e1";
const NOVO = "0a1b2c3d-0000-4000-8000-0000000000e2";
const IMOB = "11111111-1111-4111-8111-111111111111";
const AVISO =
  "As testemunhas impressas no PDF não são as atuais. Gere o PDF para assinatura de novo.";

type Row = Record<string, unknown>;
const st = vi.hoisted(() => ({
  capture: {} as Row,
  docs: [] as Row[],
  objetos: [] as string[],
  rpcs: [] as string[],
  /** Testemunha 2 atual × a impressa no PDF salvo (pdf_ok = iguais). */
  gestorAtual: "",
  impresso: "",
  /** Quantas vezes exclusive_testemunhas_fixar ainda vai recusar. */
  fixarFalhas: 0,
  /** Quantas leituras de clicksign_capture_config ainda vão falhar (erro de rede). */
  configFalhas: 0,
  configFalharAposGerar: 0,
  /** Revisão 2: depois de fixar, segura a resposta de clicksign_capture_config até soltar(). */
  segurarConfigAposFixar: false,
  segurar: null as null | { p: Promise<void>; soltar: () => void },
  /** Revisão 2: depois de fixar, as próximas N leituras de exclusive_testemunhas falham. */
  twFalharAposFixar: 0,
  twFalhas: 0,
  uploadFalha: false,
  /** Segura o upload até soltar() (para ver "Gerando PDF…"). */
  segurarUpload: null as null | { p: Promise<void>; soltar: () => void },
  /** exclusive_register_document grava no banco, mas a resposta se perde (erro de rede). */
  registroPerdeResposta: false,
  /** Revisão 3: leituras de exclusive_testemunhas contadas a partir da fixação (-1 = antes). */
  twAposFixar: -1,
  /** Revisão 3: segura (e depois faz falhar) a leitura de testemunhas de índice N após fixar. */
  segurarTwIdx: -1,
  segurarTw: null as null | { p: Promise<void>; soltar: () => void },
  invocacoes: [] as string[],
  toasts: [] as string[],
}));

const pessoa = (id: string, nome: string, cpf: string) => ({ id, nome, cpf, ok: true, falta: [] });
function testemunhas() {
  const gestor =
    st.gestorAtual === NOVO
      ? pessoa(NOVO, "Tiago Novo Teste", "39053344705")
      : pessoa(ANTIGO, "Gustavo Antigo Teste", "11144477735");
  return {
    aplica: true,
    ok: true,
    problemas: [],
    pdf_gerado: st.docs.some((d) => d.kind === "gerado"),
    pdf_ok: st.impresso === st.gestorAtual,
    pode_gerir: true,
    modo: "padrao",
    corretor: pessoa(CORRETOR, "Ana Corretora Teste", "52998224725"),
    gestor,
    dados: `fp-${st.gestorAtual}`,
    extras: [],
    extras_max: 10,
    envelope_ativo: false,
  };
}
const erro = (message: string, code = "P0001") => ({ data: null, error: { message, code } });

function rpc(
  nome: string,
  a: Row,
): { data: unknown; error: { message: string; code: string } | null } {
  st.rpcs.push(nome);
  switch (nome) {
    case "current_org_id":
      return { data: ORG, error: null };
    case "exclusive_history_view":
    case "exclusive_address_conflicts":
      return { data: [], error: null };
    case "exclusive_venda_da_captacao":
      return { data: { pode_virar: false, venda: null }, error: null };
    case "exclusive_testemunhas":
      if (st.twFalhas > 0) {
        st.twFalhas--;
        return erro("Failed to fetch", "");
      }
      return { data: testemunhas(), error: null };
    case "clicksign_capture_config":
      if (st.configFalhas > 0) {
        st.configFalhas--;
        return erro("Failed to fetch", "");
      }
      return {
        data: {
          enabled: true,
          test_mode: true,
          can_send: true,
          witnesses: 2,
          deadline_days: 30,
          imobiliaria: [{ id: IMOB, nome: "Vera Imobiliaria" }],
          corretor_email_ok: true,
          pdf_size: 1000,
          envelope: null,
        },
        error: null,
      };
    case "exclusive_register_document": {
      if (!st.objetos.includes(String(a._path))) return erro("Arquivo ausente");
      st.docs = st.docs.filter((d) => d.kind !== a._kind);
      st.docs.push({
        id: crypto.randomUUID(),
        capture_id: CAP,
        kind: a._kind,
        owner_index: a._owner,
        storage_path: a._path,
        file_name: a._file_name,
        created_at: new Date().toISOString(),
      });
      // PDF novo sem testemunhas fixadas: o banco considera desatualizado até fixar.
      st.impresso = "";
      if (st.registroPerdeResposta) {
        st.registroPerdeResposta = false;
        return erro("Failed to fetch", "");
      }
      return { data: null, error: null };
    }
    case "exclusive_testemunhas_fixar": {
      const gerado = st.docs.find((d) => d.kind === "gerado");
      if (st.fixarFalhas > 0) {
        st.fixarFalhas--;
        return erro("Apenas quem gera o PDF pode registrar as testemunhas", "42501");
      }
      if (!gerado || gerado.storage_path !== a._path) return erro("Outro PDF foi gerado");
      st.impresso = String(a._gestor);
      st.twAposFixar = 0;
      if (st.configFalharAposGerar) {
        st.configFalhas = st.configFalharAposGerar;
        st.configFalharAposGerar = 0;
      }
      if (st.twFalharAposFixar) {
        st.twFalhas = st.twFalharAposFixar;
        st.twFalharAposFixar = 0;
      }
      if (st.segurarConfigAposFixar) {
        st.segurarConfigAposFixar = false;
        let soltar = () => undefined as void;
        const p = new Promise<void>((r) => (soltar = r));
        st.segurar = { p, soltar };
      }
      return { data: null, error: null };
    }
    default:
      return { data: null, error: null };
  }
}

vi.mock("@/integrations/supabase/client", () => {
  const tabela = (t: string): Row[] =>
    t === "exclusive_captures" ? [st.capture] : t === "exclusive_documents" ? st.docs : [];
  const q = (t: string) => {
    let rows = () => tabela(t);
    let unico = false;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "range", "is", "in", "neq", "gte", "lte", "not"])
      b[m] = () => b;
    b.eq = (k: string, v: unknown) => {
      const ant = rows;
      rows = () => ant().filter((r) => !(k in r) || String(r[k]) === String(v));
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
        if (st.segurarUpload) await st.segurarUpload.p;
        if (st.uploadFalha) return { data: null, error: { message: "Falha de rede simulada" } };
        st.objetos.push(p);
        return { data: { path: p }, error: null };
      },
      download: async () => ({
        data: { arrayBuffer: async () => new TextEncoder().encode("%PDF-1.4 modelo").buffer },
        error: null,
      }),
      createSignedUrl: async () => ({ data: { signedUrl: "blob:x" }, error: null }),
      remove: async () => ({ data: [], error: null }),
    }),
  };
  return {
    supabase: {
      from: q,
      rpc: (n: string, a: Row = {}) => {
        if (n === "exclusive_testemunhas" && st.twAposFixar >= 0) {
          const idx = st.twAposFixar++;
          if (idx === st.segurarTwIdx) {
            let soltar = () => undefined as void;
            const p = new Promise<void>((r) => (soltar = r));
            st.segurarTw = { p, soltar };
            // Resposta antiga que chega por último, e com falha.
            return p.then(() => (st.rpcs.push(n), erro("Failed to fetch", "")));
          }
        }
        return n === "clicksign_capture_config" && st.segurar
          ? st.segurar.p.then(() => rpc(n, a))
          : Promise.resolve(rpc(n, a));
      },
      storage,
      functions: {
        invoke: async (nome: string) => {
          st.invocacoes.push(nome);
          return { data: null, error: new Error("nada sai daqui") };
        },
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
// Montagem do PDF trocada por bytes fixos (o conteúdo foi conferido no navegador).
vi.mock("@/lib/exclusive-captures", async (orig) => ({
  ...(await orig<typeof import("@/lib/exclusive-captures")>()),
  fillExclusiveTemplate: async () => new TextEncoder().encode("%PDF-1.4 contrato ficticio"),
}));
vi.mock("@/lib/pdf-compress", async (orig) => ({
  ...(await orig<typeof import("@/lib/pdf-compress")>()),
  compressPdfBytes: async (bytes: Uint8Array) => ({ bytes }),
}));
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
vi.mock("sonner", () => {
  const t = (m: unknown) => void st.toasts.push(String(m));
  return {
    toast: Object.assign(t, { success: t, error: t, warning: t, info: t }),
    Toaster: () => null,
  };
});

import { AuthContextParaTeste } from "@/lib/auth";
import { Route } from "./exclusividades.$id";

function estadoInicial(status = "enviada") {
  st.capture = {
    id: CAP,
    organization_id: ORG,
    unit_id: null,
    captor_id: CORRETOR,
    broker_name: "Ana Corretora Teste",
    broker_cpf: "529.982.247-25",
    broker_creci: "123456-F",
    // Modelo antigo (sem unidade): o download do modelo cai no storage simulado.
    template: "campolim",
    status,
    manual: false,
    archived_at: null,
    discarded_at: null,
    signed_on: null,
    created_on_sp: "2026-12-01",
    created_at: "2026-12-01T12:00:00Z",
    updated_at: "2026-12-01T12:00:00Z",
    form_data: {
      proprietario_1: {
        nome_completo: "Paulo Ficticio Souza",
        email: "paulo@example.com",
        cpf: "",
        rg: "",
        telefone_1: "",
      },
      imovel: { endereco: "Rua Ficticia, 1", municipio: "Sorocaba", estado: "São Paulo" },
    },
  };
  const antigo = `${ORG}/${CAP}/gerado-antigo.pdf`;
  st.objetos = [antigo];
  st.docs = [
    {
      id: crypto.randomUUID(),
      capture_id: CAP,
      kind: "gerado",
      owner_index: 0,
      file_name: "contrato-para-assinatura.pdf",
      storage_path: antigo,
      created_at: "2026-12-02T12:00:00Z",
    },
  ];
  if (status === "em_assinatura") st.capture.status = "em_assinatura";
  // A testemunha 2 já foi trocada depois do PDF: impresso = antigo, atual = novo.
  st.impresso = ANTIGO;
  st.gestorAtual = NOVO;
  st.fixarFalhas = 0;
  st.configFalhas = 0;
  st.configFalharAposGerar = 0;
  st.segurarConfigAposFixar = false;
  st.segurar = null;
  st.twFalharAposFixar = 0;
  st.twFalhas = 0;
  st.uploadFalha = false;
  st.segurarUpload = null;
  st.registroPerdeResposta = false;
  st.twAposFixar = -1;
  st.segurarTwIdx = -1;
  st.segurarTw = null;
  st.rpcs = [];
  st.invocacoes = [];
  st.toasts = [];
}

function montar(papel: "gestor" | "juridico" | "corretor") {
  const Pagina = (Route as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const roles: string[] = [papel];
  const uid = papel === "gestor" ? GESTOR : papel === "juridico" ? JURIDICO : CORRETOR;
  const auth = {
    session: null,
    user: { id: uid },
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}

async function irParaRevisao() {
  fireEvent.click(
    await screen.findByRole("button", { name: /Revisão e envio/ }, { timeout: 8000 }),
  );
}

/** Gestor em 'enviada': "Como vai ser assinado?" → Clicksign → janela. */
async function abrirJanelaGestor() {
  montar("gestor");
  await irParaRevisao();
  const card = await screen.findByTestId("escolha-assinatura", {}, { timeout: 8000 });
  fireEvent.click(within(card).getByTestId("escolha-clicksign"));
  fireEvent.click(within(card).getByText("Continuar com a Clicksign"));
  return screen.findByRole("dialog");
}

const enviarBtn = (dlg: HTMLElement) =>
  within(dlg).getByRole("button", { name: "Enviar para assinatura" }) as HTMLButtonElement;

beforeEach(() => {
  estadoInicial();
  window.confirm = () => true;
});
afterEach(cleanup);

describe("t_492f6aaa — Gerar PDF de novo pela rota real (Plano B)", () => {
  const gerarBtn = (dlg: HTMLElement) =>
    within(dlg).getByRole("button", { name: "Gerar PDF de novo" });
  const marcado = (dlg: HTMLElement) =>
    within(dlg).getByRole("checkbox").getAttribute("data-state");

  it("deu certo: fecha a janela, mostra 'Gerando PDF…', reabre sem o aviso e o envio libera ao marcar quem assina", async () => {
    let soltar = () => undefined as void;
    st.segurarUpload = { p: new Promise<void>((r) => (soltar = r)), soltar: () => soltar() };
    const dlg = await abrirJanelaGestor();
    fireEvent.click(within(dlg).getByRole("checkbox"));
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);

    fireEvent.click(gerarBtn(dlg));
    // Durante a geração: janela fechada e "Gerando PDF…" no cartão.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await screen.findByTestId("regerar-pdf-gerando")).textContent).toMatch(/^Gerando PDF…/);
    st.segurarUpload.soltar();

    // Reabre sozinha, lida do zero: sem aviso, PDF com a testemunha atual, escolha desmarcada.
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(screen.queryByTestId("regerar-pdf-gerando")).toBeNull();
    expect(screen.queryByTestId("regerar-pdf-erro")).toBeNull();
    expect(st.impresso).toBe(NOVO);
    expect(st.docs.filter((d) => d.kind === "gerado")).toHaveLength(1);
    expect(marcado(dlg2)).toBe("unchecked");
    expect(enviarBtn(dlg2).disabled).toBe(true);
    fireEvent.click(within(dlg2).getByRole("checkbox"));
    await waitFor(() => expect(enviarBtn(dlg2).disabled).toBe(false));
    expect(st.toasts).toContain("PDF gerado de novo com as testemunhas atuais.");
    expect(st.invocacoes).toEqual([]); // nada foi à Clicksign
  });

  it("falhou no upload: a janela NÃO reabre; erro simples no cartão e 'Gerar PDF de novo' resolve", async () => {
    st.uploadFalha = true;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    const alerta = await screen.findByTestId("regerar-pdf-erro", {}, { timeout: 8000 });
    expect(alerta.getAttribute("role")).toBe("alert");
    expect(alerta.textContent).toMatch(/^Não consegui confirmar o PDF novo: /);
    expect(alerta.textContent).toMatch(/Toque em "Gerar PDF de novo"/);
    // Não afirma qual PDF ficou valendo nem reabre como se estivesse certo.
    expect(alerta.textContent).not.toMatch(/continua o anterior|não precisa/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(st.rpcs).not.toContain("exclusive_register_document");
    expect(st.toasts.some((t) => /gerado/.test(t))).toBe(false);

    st.uploadFalha = false;
    fireEvent.click(within(alerta).getByRole("button", { name: "Gerar PDF de novo" }));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(screen.queryByTestId("regerar-pdf-erro")).toBeNull();
    expect(st.impresso).toBe(NOVO);
    expect(st.invocacoes).toEqual([]);
  });

  it("fixar as testemunhas recusado depois do upload: não reabre; 'Gerar PDF de novo' confirma e reabre", async () => {
    st.fixarFalhas = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    const alerta = await screen.findByTestId("regerar-pdf-erro", {}, { timeout: 8000 });
    expect(alerta.textContent).toMatch(/Apenas quem gera o PDF pode registrar as testemunhas/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(st.rpcs).toContain("exclusive_register_document");
    expect(st.impresso).toBe(""); // o banco segue sem PDF válido: envio continua impossível

    fireEvent.click(within(alerta).getByRole("button", { name: "Gerar PDF de novo" }));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(st.impresso).toBe(NOVO);
  });

  it("registro gravado mas resposta perdida: não reabre, não diz que o anterior ficou; trava e a saída é gerar de novo", async () => {
    st.registroPerdeResposta = true;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    const alerta = await screen.findByTestId("regerar-pdf-erro", {}, { timeout: 8000 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(alerta.textContent).not.toMatch(/continua o anterior|não foi refeito|não precisa/);
    // O banco trocou o caminho ativo (novo PDF, ainda sem testemunhas fixadas).
    const gerado = st.docs.filter((d) => d.kind === "gerado");
    expect(gerado).toHaveLength(1);
    expect(String(gerado[0].storage_path)).not.toMatch(/gerado-antigo/);
    // Não confirmado: o botão normal fica "Aguarde…" desabilitado; a saída é gerar de novo.
    expect(alerta.textContent).toMatch(/^Não consegui confirmar o PDF novo/);
    const card = await screen.findByTestId("escolha-assinatura");
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    expect(
      (within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(within(alerta).getByRole("button", { name: "Gerar PDF de novo" }));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(st.impresso).toBe(NOVO);
    expect(st.invocacoes).toEqual([]);
  });

  it("R4-1a. leitura da Clicksign retida após gerar: segue 'Gerando PDF…', o cartão não abre a janela antes; solta OK e reabre", async () => {
    st.segurarConfigAposFixar = true;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    await waitFor(() => expect(st.segurar).not.toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(st.rpcs).toContain("exclusive_testemunhas_fixar"));
    expect(screen.getByTestId("regerar-pdf-gerando")).toBeTruthy();
    // Tentar abrir pelo cartão durante a espera não abre a janela com a configuração anterior.
    const card = await screen.findByTestId("escolha-assinatura");
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    const aguarde = within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement;
    expect(aguarde.disabled).toBe(true);
    fireEvent.click(aguarde);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
    st.segurar!.soltar();
    st.segurar = null;
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(screen.queryByTestId("regerar-pdf-gerando")).toBeNull();
    expect(st.invocacoes).toEqual([]);
  });

  it("R4-1b. leitura da Clicksign falha após gerar: o cartão fica, 'Abrir envio de novo' só reabre (sem gerar outro PDF)", async () => {
    st.configFalharAposGerar = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    const falha = await screen.findByTestId("regerar-pdf-abrir-falhou", {}, { timeout: 8000 });
    expect(falha.getAttribute("role")).toBe("alert");
    expect(falha.textContent).toMatch(/PDF gerado, mas não consegui abrir o envio/);
    expect(screen.getByTestId("clicksign-envio")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("regerar-pdf-gerando")).toBeNull();
    // As outras entradas do cartão não abrem a janela com a configuração anterior.
    const card = screen.getByTestId("escolha-assinatura");
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    const aguarde = within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement;
    expect(aguarde.disabled).toBe(true);
    fireEvent.click(aguarde);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("dialog")).toBeNull();
    const registros = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    fireEvent.click(within(falha).getByRole("button", { name: "Abrir envio de novo" }));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(screen.queryByTestId("regerar-pdf-abrir-falhou")).toBeNull();
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(registros);
    expect(st.rpcs.filter((r) => r === "exclusive_testemunhas_fixar").length).toBe(1);
    fireEvent.click(within(dlg2).getByRole("checkbox"));
    await waitFor(() => expect(enviarBtn(dlg2).disabled).toBe(false));
    expect(st.invocacoes).toEqual([]);
  });

  it("R4-2. reabertura lê as testemunhas uma vez só: uma leitura atrasada com falha não volta a travar o Enviar", async () => {
    // Índice 0 após fixar = leitura da confirmação; índice 1 = releitura paralela (se existir).
    st.segurarTwIdx = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    fireEvent.click(within(dlg2).getByRole("checkbox"));
    await waitFor(() => expect(enviarBtn(dlg2).disabled).toBe(false));
    // Solta por último a falha de uma leitura antiga, se ela tiver sido disparada.
    st.segurarTw?.soltar();
    await new Promise((r) => setTimeout(r, 50));
    expect(within(dlg2).queryByText(/Não foi possível conferir as testemunhas/)).toBeNull();
    expect(within(dlg2).queryByText(AVISO)).toBeNull();
    expect(enviarBtn(dlg2).disabled).toBe(false);
    expect(st.twAposFixar).toBe(1); // uma leitura só depois de fixar
    expect(st.invocacoes).toEqual([]);
  });

  it("R5-1. falha ambígua com leitura anterior pdf_ok=true: nunca reaproveita a confirmação antiga; 'Não consegui confirmar o PDF novo' + 'Gerar PDF de novo'", async () => {
    // Outro gestor regularizou o PDF entre o aviso aberto e o clique: a leitura pré-upload diz pdf_ok.
    const dlg = await abrirJanelaGestor();
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    st.impresso = NOVO;
    st.registroPerdeResposta = true;
    fireEvent.click(gerarBtn(dlg));
    const alerta = await screen.findByTestId("regerar-pdf-erro", {}, { timeout: 8000 });
    expect(alerta.textContent).toMatch(/^Não consegui confirmar o PDF novo/);
    expect(alerta.textContent).not.toMatch(/continua o anterior|não foi refeito|não precisa/);
    // O banco trocou o caminho ativo e o PDF novo ficou sem testemunhas fixadas.
    const gerado = st.docs.filter((d) => d.kind === "gerado");
    expect(String(gerado[0].storage_path)).not.toMatch(/gerado-antigo/);
    expect(testemunhas().pdf_ok).toBe(false);
    // A única saída é gerar de novo; o botão normal da Clicksign fica em "Aguarde…" e desabilitado.
    const card = screen.getByTestId("escolha-assinatura");
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    const normal = within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement;
    expect(normal.disabled).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Gerar de novo (seguro) confirma e reabre lida do zero.
    fireEvent.click(within(alerta).getByRole("button", { name: "Gerar PDF de novo" }));
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(st.impresso).toBe(NOVO);
    expect(st.invocacoes).toEqual([]);
  });

  it("R5-1b. falha ambígua: a confirmação antiga nunca volta; só uma leitura nova com pdf_ok (gerar pelo cartão da tela) libera", async () => {
    const dlg = await abrirJanelaGestor();
    st.impresso = NOVO; // leitura pré-upload com pdf_ok=true
    st.registroPerdeResposta = true;
    fireEvent.click(gerarBtn(dlg));
    await screen.findByTestId("regerar-pdf-erro", {}, { timeout: 8000 });
    const card = screen.getByTestId("escolha-assinatura");
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    expect(
      (within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // Saída alternativa: "Gerar PDF para assinatura" na tela confirma (fixa e relê pdf_ok).
    fireEvent.click(screen.getByRole("button", { name: "Gerar PDF para assinatura" }));
    await waitFor(() => expect(screen.queryByTestId("regerar-pdf-erro")).toBeNull(), {
      timeout: 8000,
    });
    expect(st.impresso).toBe(NOVO);
    fireEvent.click(within(card).getByText("Continuar com a Clicksign"));
    const dlg2 = await screen.findByRole("dialog");
    expect(within(dlg2).queryByText(AVISO)).toBeNull();
    expect(st.invocacoes).toEqual([]);
  });

  it("R5-2. durante 'Gerando PDF…' e em 'Abrindo envio…' o botão normal fica 'Aguarde…' desabilitado; papel segue escolhível", async () => {
    let soltar = () => undefined as void;
    st.segurarUpload = { p: new Promise<void>((r) => (soltar = r)), soltar: () => soltar() };
    st.configFalharAposGerar = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(gerarBtn(dlg));
    await screen.findByTestId("regerar-pdf-gerando", {}, { timeout: 8000 });
    const card = screen.getByTestId("escolha-assinatura");
    const aguarde = within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement;
    expect(aguarde.disabled).toBe(true);
    expect(within(card).queryByText("Continuar com a Clicksign")).toBeNull();
    // Papel: a opção continua disponível (não é bloqueada pela recuperação da Clicksign).
    fireEvent.click(within(card).getByTestId("escolha-manual"));
    const papel = within(card).getByRole("button", {
      name: /Continuar com assinatura manual/,
    }) as HTMLButtonElement;
    expect(papel.disabled).toBe(false);
    fireEvent.click(within(card).getByTestId("escolha-clicksign"));
    st.segurarUpload.soltar();
    const falha = await screen.findByTestId("regerar-pdf-abrir-falhou", {}, { timeout: 8000 });
    expect(
      (within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // Retentativa só de abrir: mostra "Abrindo envio…", nunca "Gerando PDF…".
    st.segurar = (() => {
      let s = () => undefined as void;
      const p = new Promise<void>((r) => (s = r));
      return { p, soltar: () => s() };
    })();
    const registros = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    fireEvent.click(within(falha).getByRole("button", { name: "Abrir envio de novo" }));
    expect((await screen.findByTestId("regerar-pdf-abrindo")).textContent).toMatch(
      /^Abrindo envio…/,
    );
    expect(screen.queryByTestId("regerar-pdf-gerando")).toBeNull();
    expect(
      (within(card).getByRole("button", { name: /Aguarde…/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    st.segurar.soltar();
    st.segurar = null;
    const dlg2 = await screen.findByRole("dialog", {}, { timeout: 8000 });
    await waitFor(() => expect(within(dlg2).queryByText(AVISO)).toBeNull());
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(registros);
    // Fim da recuperação: o botão normal volta.
    expect(within(card).getByText("Continuar com a Clicksign")).toBeTruthy();
    expect(st.invocacoes).toEqual([]);
  });

  it("3a. Jurídico (envia, não gera): sem o botão, aviso diz a quem pedir; envio travado", async () => {
    montar("juridico");
    await irParaRevisao();
    expect(screen.queryByTestId("escolha-assinatura")).toBeNull();
    expect(screen.queryByRole("button", { name: "Gerar PDF para assinatura" })).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: "Enviar pela Clicksign" }, { timeout: 8000 }),
    );
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).queryByRole("button", { name: /Gerar PDF de novo/ })).toBeNull();
    expect(within(dlg).getByTestId("pdf-orientacao-sem-botao").textContent).toMatch(
      /Quem gera o PDF é o gestor da equipe \(ou o administrador\)\. Peça para ele/,
    );
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(st.rpcs).not.toContain("exclusive_register_document");
  });

  it("3b. papel → Clicksign em em_assinatura (gestor): sem o botão; aponta 'Devolver', que está na tela", async () => {
    estadoInicial("em_assinatura");
    montar("gestor");
    await irParaRevisao();
    fireEvent.click(await screen.findByTestId("trocar-clicksign", {}, { timeout: 8000 }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).queryByRole("button", { name: /Gerar PDF de novo/ })).toBeNull();
    expect(within(dlg).getByTestId("pdf-orientacao-sem-botao").textContent).toMatch(
      /Nesta etapa o PDF não pode ser gerado de novo\. Feche esta janela, escreva o motivo e toque em "Devolver" no cartão "Conferência do gestor"/,
    );
    expect(enviarBtn(dlg).disabled).toBe(true);
    // A saída indicada existe nesta etapa para este papel.
    fireEvent.click(within(dlg).getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByTestId("cartao-gestor-conferencia")).toBeTruthy();
  });

  it("3c. em_assinatura sem papel de gestor (Jurídico): manda pedir ao gestor; não oferece 'Devolver'", async () => {
    estadoInicial("em_assinatura");
    montar("juridico");
    await irParaRevisao();
    fireEvent.click(await screen.findByTestId("trocar-clicksign", {}, { timeout: 8000 }));
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).queryByRole("button", { name: /Gerar PDF de novo/ })).toBeNull();
    const txt = within(dlg).getByTestId("pdf-orientacao-sem-botao").textContent ?? "";
    expect(txt).toMatch(
      /Peça ao gestor da equipe \(ou ao administrador\) para devolver a captação/,
    );
    expect(txt).not.toMatch(/toque em "Devolver"/);
    expect(screen.queryByTestId("cartao-gestor-conferencia")).toBeNull();
  });
});
