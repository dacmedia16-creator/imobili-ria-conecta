// @vitest-environment jsdom
/**
 * t_492f6aaa (revisão 1 do PR #580): "Gerar PDF de novo" no aviso de testemunhas, pela ROTA REAL
 * /exclusividades/$id (ExclusiveDetail) com um banco simulado COM ESTADO (testemunhas impressas,
 * documentos, falhas sob comando). Sem rede, sem Clicksign, dados fictícios. A montagem do PDF em
 * si (modelo + compressão) é trocada por bytes fixos: o conteúdo impresso foi conferido no
 * navegador (pdftotext) e a regra do banco (pdf_ok) na suíte SQL clicksign_testemunhas_auto.
 * Cobre:
 * 1. upload/registro OK e exclusive_testemunhas_fixar negado: erro na janela, escolha mantida, envio
 *    travado, sem anunciar sucesso; 2ª tentativa confirmada libera.
 * 2. falha transitória ao reler a configuração da Clicksign depois da geração: a janela NÃO fecha,
 *    escolha mantida, envio travado e "Conferir de novo" recupera sem reabrir.
 * R2. (revisão 2) um único "confirmando" do clique até as releituras de testemunhas E Clicksign
 *    voltarem: envio travado enquanto a Clicksign não responde (OK ou falha) e quando só a releitura
 *    das testemunhas falha; "Conferir de novo" relê sem novo upload e libera.
 * 3. sem o botão: Jurídico (envia, não gera) e troca papel → Clicksign em em_assinatura recebem o
 *    próximo passo que existe para eles; o botão só aparece para quem já gera (gestor, enviada).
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
      if (st.segurarTwN) st.contarTw = 0;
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

describe("t_492f6aaa — Gerar PDF de novo pela rota real", () => {
  it("caminho feliz: gera, fixa as testemunhas atuais, aviso some e envio libera sem fechar a janela", async () => {
    const dlg = await abrirJanelaGestor();
    fireEvent.click(within(dlg).getByRole("checkbox"));
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(within(dlg).queryByText(AVISO)).toBeNull(), { timeout: 8000 });
    expect(st.impresso).toBe(NOVO);
    expect(st.docs.filter((d) => d.kind === "gerado")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
    expect(st.invocacoes).toEqual([]); // nada foi à Clicksign
  });

  it("1. fixar negado após upload/registro: erro na janela, sem sucesso, escolha mantida; 2ª tentativa libera", async () => {
    st.fixarFalhas = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const alerta = await within(dlg).findByRole("alert", {}, { timeout: 8000 });
    expect(alerta.textContent).toMatch(
      /^Não foi possível gerar o PDF: o PDF novo foi salvo, mas as testemunhas não ficaram registradas nele/,
    );
    expect(alerta.textContent).toMatch(/Tente de novo\./);
    expect(st.rpcs).toContain("exclusive_register_document");
    expect(st.toasts.some((t) => /PDF para assinatura gerado e salvo/.test(t))).toBe(false);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(enviarBtn(dlg).disabled).toBe(true);

    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(within(dlg).queryByText(AVISO)).toBeNull(), { timeout: 8000 });
    expect(within(dlg).queryByRole("alert")).toBeNull();
    expect(st.impresso).toBe(NOVO);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
  });

  it("2. releitura da Clicksign falha depois de gerar: janela fica, envio travado, 'Conferir de novo' recupera", async () => {
    st.configFalharAposGerar = 1;
    const dlg = await abrirJanelaGestor();
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const conferir = await within(dlg).findByRole(
      "button",
      { name: "Conferir de novo" },
      { timeout: 8000 },
    );
    expect(
      within(dlg).getByText(/Não foi possível conferir agora as testemunhas e a Clicksign/),
    ).toBeTruthy();
    expect(within(dlg).queryByText(AVISO)).toBeNull(); // o PDF ficou certo
    // PDF atual confirmado: aqui (e só aqui) a janela pode dizer que não precisa refazer.
    expect(
      within(dlg).getByText(/O PDF já está certo e não precisa ser gerado de novo/),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(screen.getByTestId("clicksign-envio")).toBeTruthy();
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(enviarBtn(dlg).disabled).toBe(true);

    fireEvent.click(conferir);
    await waitFor(() =>
      expect(
        within(dlg).queryByText(/Não foi possível conferir agora as testemunhas e a Clicksign/),
      ).toBeNull(),
    );
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
  });

  it("R2-1a. Clicksign ainda respondendo depois de gerar: envio travado com espera; libera só quando volta OK", async () => {
    const dlg = await abrirJanelaGestor();
    st.segurarConfigAposFixar = true;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(st.impresso).toBe(NOVO), { timeout: 8000 });
    await waitFor(() => expect(within(dlg).queryByText(AVISO)).toBeNull(), { timeout: 8000 });
    // Upload, fixação e testemunhas OK; só a configuração está pendente.
    expect(await within(dlg).findByTestId("confirmando-envio")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    st.segurar!.soltar();
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
    expect(within(dlg).queryByTestId("confirmando-envio")).toBeNull();
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.invocacoes).toEqual([]);
  });

  it("R2-1b. Clicksign segura e depois falha: envio nunca libera; 'Conferir de novo' recupera na mesma janela", async () => {
    const dlg = await abrirJanelaGestor();
    st.segurarConfigAposFixar = true;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(st.impresso).toBe(NOVO), { timeout: 8000 });
    expect(await within(dlg).findByTestId("confirmando-envio")).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    st.configFalhas = 1;
    st.segurar!.soltar();
    const conferir = await within(dlg).findByRole("button", { name: "Conferir de novo" });
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    st.segurar = null;
    const uploads = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    fireEvent.click(conferir);
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(uploads);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.invocacoes).toEqual([]);
  });

  it("R2-2. só a releitura das testemunhas falha depois de fixar: sem 'Atualize a página', envio travado, 'Conferir de novo' recupera sem novo PDF", async () => {
    const dlg = await abrirJanelaGestor();
    // Falham as releituras de depois da fixação (geração, recarga da página e janela); só a do
    // "Conferir de novo" responde.
    st.twFalharAposFixar = 3;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const conferir = await within(dlg).findByRole(
      "button",
      { name: "Conferir de novo" },
      { timeout: 8000 },
    );
    expect(st.impresso).toBe(NOVO); // PDF já fixado com a testemunha atual
    expect(within(dlg).queryByText(/Atualize a página/)).toBeNull();
    expect(
      within(dlg).getByText(/Não foi possível conferir agora as testemunhas e a Clicksign/),
    ).toBeTruthy();
    expect(within(dlg).getByText(/Tiago|Gustavo/)).toBeTruthy(); // testemunhas não foram zeradas
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    const registros = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    const fixacoes = st.rpcs.filter((r) => r === "exclusive_testemunhas_fixar").length;
    fireEvent.click(conferir);
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false));
    expect(within(dlg).queryByText(AVISO)).toBeNull();
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(registros);
    expect(st.rpcs.filter((r) => r === "exclusive_testemunhas_fixar").length).toBe(fixacoes);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.invocacoes).toEqual([]);
  });

  it("2b. upload falha e a releitura também: janela fica, erro do PDF e 'Conferir de novo'", async () => {
    const dlg = await abrirJanelaGestor();
    st.uploadFalha = true;
    st.configFalhas = 1;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const alerta = await within(dlg).findByRole("alert", {}, { timeout: 8000 });
    expect(alerta.textContent).toMatch(/^Não foi possível gerar o PDF: /);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("button", { name: "Conferir de novo" })).toBeTruthy();
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
  });

  it("R3-1. leitura antiga da recarga da página falha DEPOIS da confirmação: o envio continua liberado", async () => {
    const dlg = await abrirJanelaGestor();
    // Depois de fixar: 1ª leitura = a da geração; 2ª = a da recarga da página (segurada, falha ao soltar).
    st.segurarTwN = 2;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(st.twSegurado).not.toBeNull(), { timeout: 8000 });
    // A confirmação da janela (testemunhas + Clicksign) termina com sucesso: envio libera.
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false), { timeout: 8000 });
    const registros = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    // Solta por último a falha da leitura antiga.
    st.twSegurado!.soltar();
    await new Promise((r) => setTimeout(r, 50));
    expect(enviarBtn(dlg).disabled).toBe(false);
    expect(within(dlg).queryByRole("button", { name: "Conferir de novo" })).toBeNull();
    expect(within(dlg).queryByText(AVISO)).toBeNull();
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(registros);
    expect(st.invocacoes).toEqual([]);
  });

  it("R3-2. upload falha e a Clicksign também: não diz que o PDF está certo; diz que NÃO foi refeito e oferece gerar de novo", async () => {
    const dlg = await abrirJanelaGestor();
    st.uploadFalha = true;
    st.configFalhas = 1;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await within(dlg).findByRole("alert", {}, { timeout: 8000 });
    const conferir = await within(dlg).findByRole("button", { name: "Conferir de novo" });
    expect(within(dlg).queryByText(/não precisa ser gerado de novo/)).toBeNull();
    expect(within(dlg).getByTestId("leitura-estado-pdf").textContent).toMatch(
      /O PDF não foi refeito/,
    );
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Gerar PDF de novo" })).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    // Recupera só a configuração: o PDF antigo continua pedindo para gerar de novo.
    fireEvent.click(conferir);
    await waitFor(() =>
      expect(within(dlg).queryByRole("button", { name: "Conferir de novo" })).toBeNull(),
    );
    expect(within(dlg).queryByText(/não precisa ser gerado de novo/)).toBeNull();
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Gerar PDF de novo" })).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(screen.getByRole("dialog")).toBe(dlg);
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

  it("R3-1. leitura antiga da recarga da página chega por último e falha: não volta a travar o envio já confirmado", async () => {
    const dlg = await abrirJanelaGestor();
    // Após fixar: 0 = leitura da geração, 1 = a da recarga da página (reload), 2 = confirmação da janela.
    st.segurarTwIdx = 1;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    await waitFor(() => expect(st.segurarTw).not.toBeNull(), { timeout: 8000 });
    // A confirmação da janela (testemunhas + Clicksign) termina OK com a leitura antiga pendente.
    await waitFor(() => expect(enviarBtn(dlg).disabled).toBe(false), { timeout: 8000 });
    expect(within(dlg).queryByText(AVISO)).toBeNull();
    const registros = st.rpcs.filter((r) => r === "exclusive_register_document").length;
    const leituras = st.rpcs.filter((r) => r === "exclusive_testemunhas").length;
    // Solta por último a falha da leitura antiga.
    st.segurarTw!.soltar();
    await waitFor(() =>
      expect(st.rpcs.filter((r) => r === "exclusive_testemunhas").length).toBe(leituras + 1),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(enviarBtn(dlg).disabled).toBe(false);
    expect(within(dlg).queryByRole("button", { name: "Conferir de novo" })).toBeNull();
    expect(within(dlg).queryByText(/Não foi possível conferir agora/)).toBeNull();
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.rpcs.filter((r) => r === "exclusive_register_document").length).toBe(registros);
    expect(st.invocacoes).toEqual([]);
  });

  it("R3-2. upload falha junto com a leitura da Clicksign: nunca diz que o PDF não precisa ser refeito; recuperar a Clicksign mantém o pedido de gerar", async () => {
    const dlg = await abrirJanelaGestor();
    st.uploadFalha = true;
    st.configFalhas = 1;
    fireEvent.click(within(dlg).getByRole("checkbox"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const alerta = await within(dlg).findByRole("alert", {}, { timeout: 8000 });
    expect(alerta.textContent).toMatch(/O PDF não foi refeito/);
    const conferir = await within(dlg).findByRole("button", { name: "Conferir de novo" });
    expect(within(dlg).queryByText(/não precisa ser gerado de novo/)).toBeNull();
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Gerar PDF de novo" })).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(st.rpcs).not.toContain("exclusive_register_document");
    // Só a Clicksign volta: o PDF antigo continua pedindo para gerar de novo.
    fireEvent.click(conferir);
    await waitFor(() =>
      expect(within(dlg).queryByText(/Não foi possível conferir agora/)).toBeNull(),
    );
    expect(within(dlg).queryByText(/não precisa ser gerado de novo/)).toBeNull();
    expect(within(dlg).getByText(AVISO)).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Gerar PDF de novo" })).toBeTruthy();
    expect(enviarBtn(dlg).disabled).toBe(true);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(st.invocacoes).toEqual([]);
  });
});
