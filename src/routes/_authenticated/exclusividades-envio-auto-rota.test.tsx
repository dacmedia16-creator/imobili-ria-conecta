// @vitest-environment jsdom
/**
 * F2 (cartão t_e37cca2b, devolução 1 do PR #547): a ROTA REAL /exclusividades/$id montada com um banco simulado em
 * memória (supabase.from/rpc/storage). Prova, pelo chamador efetivo (não só o componente):
 * - T25: o envio em `valendo` manda SÓ o id (exclusive_auto_enviar), sem exclusive_save de data e sem
 *   exclusive_transition do navegador; formulário antigo com outra data não entra no payload;
 * - jornada do celular: anexar (toque 1) -> Enviar (toque 2), sem window.confirm, botões h-12 (48px) e w-full;
 * - troca de arquivo antes do envio: avaliação relida, sem leitura -> Enviar desligado;
 * - T17–T20: a–d com o texto exato, Enviar desligado e "Enviar para o gestor" funcional (payload sem data);
 * - T24: "A data está errada" leva o id do contrato MOSTRADO;
 * - erro de avaliação != so_registrar: "Tentar de novo", sem envio legado às cegas;
 * - reavaliação depois de corrigir prazo/comissão no formulário (autosave);
 * - T26: so_registrar = tela de hoje (campo de data, confirm, exclusive_transition); controle = banco sem a F2;
 * - captação própria de gestor/TL: manual usa o mesmo envio; normal do gestor não consulta a F2.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  capture: {} as Record<string, unknown>,
  docs: [] as Record<string, unknown>[],
  tela: null as unknown,
  telaErro: null as null | { message: string; code: string },
  modo: "valendo" as unknown,
  modoErro: false,
  telaChamadas: 0,
  rpcs: [] as [string, unknown][],
  toasts: [] as string[],
  aoEnviar: null as null | ((args: Record<string, unknown>) => unknown),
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
vi.mock("@/lib/exclusive-captures-ai.functions", () => ({
  extractCaptureDocument: () => Promise.resolve({ ok: false }),
  extractSignedContract: () => Promise.resolve({ ok: true, values: {} }),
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
    db.rpcs.push([n, args]);
    const ok = (data: unknown) => Promise.resolve({ data, error: null });
    if (n === "current_org_id") return ok(ORG);
    if (n === "exclusive_auto_modo")
      return db.modoErro
        ? Promise.resolve({ data: null, error: { message: "x", code: "" } })
        : ok(db.modo);
    if (n === "exclusive_auto_tela") {
      db.telaChamadas++;
      return db.telaErro ? Promise.resolve({ data: null, error: db.telaErro }) : ok(db.tela);
    }
    if (n === "exclusive_save") {
      db.capture.form_data = args._form;
      return ok(null);
    }
    if (n === "exclusive_register_document") {
      db.docs = db.docs.filter((d) => d.kind !== args._kind);
      db.docs.push({
        id: `doc-${db.docs.length + 2}`,
        capture_id: db.capture.id,
        kind: args._kind,
        owner_index: args._owner,
        storage_path: args._path,
        file_name: args._file_name,
        created_at: new Date().toISOString(),
      });
      return ok(null);
    }
    if (n === "exclusive_auto_enviar" || n === "exclusive_auto_enviar_gestor") {
      const r = db.aoEnviar?.(args) ?? { status: "aprovada", destino: "auto" };
      db.capture.status = (r as Row).status;
      return ok(r);
    }
    if (n === "exclusive_transition") {
      db.capture.status = "aprovada";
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
import { Route } from "./exclusividades.$id";
import {
  BOTAO_CONFIRMA_SIM,
  BOTAO_DATA_ERRADA,
  BOTAO_ENVIAR_GESTOR,
  BOTAO_TENTAR_DE_NOVO,
  TEXTO_APROVADA,
  TEXTO_ENVIADO_GESTOR_AGUARDA,
  TEXTO_ERRO_TELA_AUTO,
  TEXTO_ERRO_TELA_AUTO_VALENDO,
  TEXTO_ILEGIVEL,
  TEXTO_SEM_DATA,
  TEXTO_SEM_LEITURA,
  TEXTO_SEM_PRAZO,
  TEXTO_TUDO_CERTO,
  TEXTO_VENCIDO,
  type AvaliacaoAuto,
} from "@/lib/captacao-auto-textos";
import { TEXTO_MANUAL_ENVIO } from "@/lib/captacao-textos-proprio";

const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EU = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC = "doc-1";
const av = (p: Partial<AvaliacaoAuto> = {}): AvaliacaoAuto => ({
  bloqueios: [],
  avisos: [],
  motivos_gestor: [],
  destino: "auto",
  tem_leitura: true,
  data_base: "2026-11-28",
  data_fonte: "registro",
  vence_em: "2027-05-27",
  ...p,
});
const telaV = (a: AvaliacaoAuto | null, doc: string | null = DOC) => ({
  modo: "valendo",
  manual: true,
  data_travada: !!a?.data_base,
  avaliacao: a,
  document_id: doc,
  leitura_em: "2026-11-30T12:00:01+00:00",
});

function prepara(
  o: { manual?: boolean; comContrato?: boolean; tela?: unknown; dataForm?: string } = {},
) {
  const manual = o.manual ?? true;
  db.capture = {
    id: ID,
    organization_id: "11111111-1111-4111-8111-111111111111",
    unit_id: null,
    captor_id: EU,
    created_by: EU,
    broker_name: "Corretor Ficticio",
    broker_cpf: "",
    broker_creci: "",
    status: "rascunho",
    manual,
    signed_on: null,
    archived_at: null,
    discarded_at: null,
    finalizada_at: null,
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00Z",
    form_data: {
      dossie: [],
      data_assinatura: o.dataForm,
      imovel: { endereco: "Rua Ficticia 1", municipio: "Cidade Ficticia" },
      condicoes: { prazo_dias_numero: "180", comissao_percentual_numero: "6" },
      proprietario_1: { nome_completo: "Proprietario Ficticio" },
    },
  };
  db.docs =
    (o.comContrato ?? true)
      ? [
          {
            id: DOC,
            capture_id: ID,
            kind: "assinado",
            owner_index: 0,
            storage_path: "org/x/contrato.pdf",
            file_name: "contrato.pdf",
            created_at: "2026-11-30T12:00:00Z",
          },
        ]
      : [];
  // Estes casos isolam o contrato. Os outros documentos já foram enviados.
  for (const kind of ["cnh", "matricula", "iptu"]) {
    db.docs.push({
      id: kind,
      capture_id: ID,
      kind,
      owner_index: kind === "cnh" ? 1 : 0,
      storage_path: `teste/${kind}.pdf`,
      file_name: `${kind}.pdf`,
      created_at: "2026-11-30T12:00:00Z",
    });
  }
  db.tela = o.tela ?? telaV(av());
  db.telaErro = null;
  db.modo = (o.tela as { modo?: string } | undefined)?.modo ?? "valendo";
  db.modoErro = false;
  db.telaChamadas = 0;
  db.rpcs = [];
  db.toasts = [];
  db.aoEnviar = null;
}

let confirmar: ReturnType<typeof vi.fn>;
beforeEach(() => {
  confirmar = vi.fn(() => true);
  window.confirm = confirmar as unknown as typeof window.confirm;
});
afterEach(() => cleanup());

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
const chamadas = (n: string) => db.rpcs.filter(([x]) => x === n).map(([, a]) => a);
const escritas = () =>
  db.rpcs
    .map(([n]) => n)
    .filter((n) =>
      [
        "exclusive_auto_enviar",
        "exclusive_auto_enviar_gestor",
        "exclusive_auto_informar_data",
        "exclusive_transition",
        "exclusive_set_signed_on",
        "exclusive_confirmar_data_assinatura",
      ].includes(n),
    );
async function irParaEnvio() {
  await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(0));
  fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
  return screen.findByTestId("envio-auto");
}

describe("T25 + jornada do celular: anexar (1) -> Enviar (2), payload só com o id", () => {
  it("captação nova em valendo: anexa, vai direto ao envio, Enviar (com confirmação) manda só _id; sem save de data", async () => {
    // Sem contrato ainda: o banco avalia "sem leitura" (a avaliação em `valendo` nunca vem nula).
    prepara({
      comContrato: false,
      tela: telaV(
        av({
          tem_leitura: false,
          bloqueios: ["a"],
          data_base: null,
          data_fonte: null,
          destino: "bloqueado",
        }),
        null,
      ),
      dataForm: "2025-01-15",
    });
    monta();
    const input = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    db.tela = telaV(av(), "doc-2");
    let toques = 0;
    toques++; // toque 1: escolher o arquivo/foto
    fireEvent.change(input, {
      target: { files: [new File(["%PDF-1.4"], "contrato.pdf", { type: "application/pdf" })] },
    });
    const caixa = await screen.findByTestId("envio-auto", {}, { timeout: 4000 });
    await within(caixa).findByText(TEXTO_TUDO_CERTO("28/11/2026"));
    const enviar = within(caixa).getByTestId("auto-enviar");
    expect(enviar.className).toMatch(/\bh-12\b/);
    expect(enviar.className).toMatch(/\bw-full\b/);
    expect(within(caixa).getByTestId("auto-enviar-gestor").className).toMatch(/\bh-12\b/);
    db.rpcs = [];
    toques++; // toque 2: Enviar
    fireEvent.click(enviar);
    await waitFor(() => expect(db.toasts).toContain(TEXTO_APROVADA));
    expect(toques).toBeLessThanOrEqual(3);
    // Fatia 2 (t_ea1d49ed, P2): o Enviar em valendo SEMPRE confirma antes (toque 3 = Sim): 3 toques, dentro da meta.
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(chamadas("exclusive_auto_enviar")).toEqual([{ _id: ID }]);
    expect(escritas()).toEqual(["exclusive_auto_enviar"]);
    // O formulário antigo (2025-01-15) nunca vira data do envio: nenhum exclusive_save leva data diferente dele.
    for (const a of chamadas("exclusive_save") as { _form: { data_assinatura?: string } }[])
      expect(a._form.data_assinatura).toBe("2025-01-15");
  });

  it("alvo do anexo (toque 1): 48px em valendo; em so_registrar o controle é o de hoje", async () => {
    prepara({ comContrato: false });
    monta();
    await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(0));
    const alvo = await screen.findByTestId("auto-anexar");
    expect(alvo.className).toMatch(/\bmin-h-12\b/);
    expect(alvo.querySelector('input[type="file"]')).toBeTruthy();
    cleanup();
    prepara({
      comContrato: false,
      tela: { modo: "so_registrar", manual: true, data_travada: false, avaliacao: null },
    });
    monta();
    const input = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(0));
    expect(screen.queryByTestId("auto-anexar")).toBeNull();
    expect((input.closest("label") as HTMLElement).className).toMatch(/\bpy-1\.5\b/);
  });

  it("troca de arquivo antes do envio: avaliação relida; sem leitura do novo arquivo -> Enviar desligado", async () => {
    prepara();
    monta();
    const caixa = await irParaEnvio();
    await within(caixa).findByText(TEXTO_TUDO_CERTO("28/11/2026"));
    fireEvent.click(screen.getByRole("button", { name: /Contrato assinado/ }));
    const input = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    db.tela = telaV(
      av({ tem_leitura: false, bloqueios: ["a"], data_base: null, destino: "bloqueado" }),
      "doc-2",
    );
    fireEvent.change(input, {
      target: { files: [new File(["x"], "novo.jpg", { type: "image/jpeg" })] },
    });
    const nova = await screen.findByText(TEXTO_SEM_LEITURA, {}, { timeout: 4000 });
    const box = nova.closest("[data-testid='envio-auto']") as HTMLElement;
    expect((within(box).getByTestId("auto-enviar") as HTMLButtonElement).disabled).toBe(true);
    expect(within(box).queryByText(/Tudo certo/)).toBeNull();
    expect(escritas()).toEqual([]);
  });
});

describe("T17–T20 bloqueios a–d na rota: texto exato, Enviar desligado, Enviar para o gestor funcional", () => {
  const casos: [string, AvaliacaoAuto, string][] = [
    [
      "a",
      av({ bloqueios: ["a"], data_base: null, data_fonte: null, destino: "bloqueado" }),
      TEXTO_SEM_DATA,
    ],
    ["b", av({ bloqueios: ["b"], destino: "bloqueado" }), TEXTO_SEM_PRAZO],
    [
      "c",
      av({ bloqueios: ["c"], vence_em: "2026-01-10", destino: "bloqueado" }),
      TEXTO_VENCIDO("10/01/2026"),
    ],
    ["d", av({ bloqueios: ["d"], destino: "bloqueado" }), TEXTO_ILEGIVEL],
  ];
  for (const [cod, a, texto] of casos)
    it(`bloqueio ${cod}`, async () => {
      prepara({ tela: telaV(a) });
      db.aoEnviar = () => ({ status: "enviada", destino: "bloqueado" });
      monta();
      const caixa = await irParaEnvio();
      expect(within(caixa).getByText(texto)).toBeTruthy();
      expect((within(caixa).getByTestId("auto-enviar") as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_ENVIAR_GESTOR }));
      await waitFor(() => expect(db.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
      expect(chamadas("exclusive_auto_enviar_gestor")).toEqual([
        {
          _id: ID,
          _data_errada: false,
          _document_id: null,
          _leitura_em: null,
          _so_encaminhar: false,
        },
      ]);
      expect(escritas()).toEqual(["exclusive_auto_enviar_gestor"]);
      expect(JSON.stringify(chamadas("exclusive_auto_enviar_gestor"))).not.toMatch(
        /\d{4}-\d{2}-\d{2}/,
      );
    });
});

describe("T24 'A data está errada' leva o contrato mostrado", () => {
  it("confirma e envia com _document_id do contrato atual", async () => {
    prepara();
    db.aoEnviar = () => ({ status: "aprovada", destino: "selo" });
    monta();
    const caixa = await irParaEnvio();
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    await waitFor(() => expect(chamadas("exclusive_auto_enviar_gestor")).toHaveLength(1));
    expect(chamadas("exclusive_auto_enviar_gestor")[0]).toEqual({
      _id: ID,
      _data_errada: true,
      _document_id: DOC,
      _leitura_em: "2026-11-30T12:00:01+00:00",
      _so_encaminhar: false,
    });
  });
  it("leitura atualizada entre abrir e confirmar: confirmação cancelada, nada enviado; depois fixa a NOVA", async () => {
    prepara();
    db.aoEnviar = () => ({ status: "aprovada", destino: "selo" });
    monta();
    const caixa = await irParaEnvio();
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    expect(within(caixa).getByRole("button", { name: BOTAO_CONFIRMA_SIM })).toBeTruthy();
    // Releitura com a confirmação aberta, SEM sair do passo: a página recarrega ao voltar o foco (outra aba releu
    // ou trocou o contrato). O reload real da rota traz a leitura nova.
    db.tela = {
      ...telaV(av({ data_base: "2026-11-20" }), "doc-2"),
      leitura_em: "2026-11-30T12:05:00+00:00",
    };
    const antes = db.telaChamadas;
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(agora + 60_000);
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(antes), { timeout: 4000 });
    relogio.mockRestore();
    await within(caixa).findByTestId("auto-contrato-mudou");
    const nova = caixa;
    expect(within(nova).queryByRole("button", { name: BOTAO_CONFIRMA_SIM })).toBeNull();
    expect(within(nova).getByTestId("auto-contrato-mudou")).toBeTruthy();
    expect(chamadas("exclusive_auto_enviar_gestor")).toEqual([]);
    fireEvent.click(within(nova).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(within(nova).getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    await waitFor(() => expect(chamadas("exclusive_auto_enviar_gestor")).toHaveLength(1));
    expect(chamadas("exclusive_auto_enviar_gestor")[0]).toEqual({
      _id: ID,
      _data_errada: true,
      _document_id: "doc-2",
      _leitura_em: "2026-11-30T12:05:00+00:00",
      _so_encaminhar: false,
    });
  });
});

describe("erro de avaliação NÃO é so_registrar (chamador real)", () => {
  it("modo não confirmado: só Tentar de novo, sem Enviar legado nem para o gestor; nova tentativa recupera", async () => {
    prepara();
    db.telaErro = { message: "falha de rede", code: "" };
    db.modoErro = true;
    monta();
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    const erro = await screen.findByTestId("auto-erro");
    expect(within(erro).getByText(TEXTO_ERRO_TELA_AUTO)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Enviar e aprovar/ })).toBeNull();
    expect(screen.queryByTestId("auto-erro-enviar-gestor")).toBeNull();
    expect(screen.queryByLabelText("Data de assinatura do contrato")).toBeNull();
    db.telaErro = null;
    db.modoErro = false;
    fireEvent.click(within(erro).getByRole("button", { name: BOTAO_TENTAR_DE_NOVO }));
    expect(await screen.findByTestId("envio-auto")).toBeTruthy();
    expect(escritas()).toEqual([]);
  });
  it("valendo confirmado + avaliação falhou: Tentar de novo E Enviar para o gestor (payload sem data, não aprova)", async () => {
    prepara();
    db.telaErro = { message: "x", code: "" };
    db.aoEnviar = () => ({ status: "enviada", destino: "erro" });
    monta();
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    const erro = await screen.findByTestId("auto-erro");
    expect(within(erro).getByText(TEXTO_ERRO_TELA_AUTO_VALENDO)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Enviar e aprovar/ })).toBeNull();
    const saida = within(erro).getByTestId("auto-erro-enviar-gestor");
    expect(saida.className).toMatch(/\bh-12\b/);
    fireEvent.click(saida);
    await waitFor(() => expect(db.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
    expect(chamadas("exclusive_auto_enviar_gestor")).toEqual([
      { _id: ID, _data_errada: false, _document_id: null, _leitura_em: null, _so_encaminhar: true },
    ]);
    expect(escritas()).toEqual(["exclusive_auto_enviar_gestor"]);
  });
  it("conferência volta ANTES do toque: a saída do erro pede só encaminhar (servidor deixa enviada, não aprova)", async () => {
    prepara();
    db.telaErro = { message: "x", code: "" };
    // Servidor simulado com a regra: sem a marca explícita, a conferência recuperada aprovaria.
    db.aoEnviar = (a) =>
      (a as Row)._so_encaminhar === true
        ? { status: "enviada", destino: "auto" }
        : { status: "aprovada", destino: "auto" };
    monta();
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    const erro = await screen.findByTestId("auto-erro");
    db.telaErro = null; // a conferência voltou entre a tela e o toque
    fireEvent.click(within(erro).getByTestId("auto-erro-enviar-gestor"));
    await waitFor(() => expect(db.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
    expect(chamadas("exclusive_auto_enviar_gestor")).toHaveLength(1);
    expect((chamadas("exclusive_auto_enviar_gestor")[0] as Row)._so_encaminhar).toBe(true);
    expect(db.capture.status).toBe("enviada");
    expect(db.toasts).not.toContain(TEXTO_APROVADA);
    expect(chamadas("exclusive_auto_enviar")).toEqual([]);
    expect(chamadas("exclusive_transition")).toEqual([]);
  });
  it("retorno inválido (avaliação malformada) = erro, nunca a tela de hoje", async () => {
    prepara({
      tela: { modo: "valendo", manual: true, data_travada: false, avaliacao: { bloqueios: "a" } },
    });
    db.modoErro = true;
    monta();
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    expect(await screen.findByTestId("auto-erro")).toBeTruthy();
    expect(screen.queryByTestId("texto-envio-manual")?.textContent ?? "").not.toBe(
      TEXTO_MANUAL_ENVIO,
    );
    expect(screen.queryByRole("button", { name: /Enviar e aprovar/ })).toBeNull();
  });
});

describe("reavalia depois de corrigir prazo/comissão (autosave)", () => {
  it("bloqueio b some depois que o formulário salva prazo e comissão", async () => {
    prepara({ tela: telaV(av({ bloqueios: ["b"], destino: "bloqueado" })) });
    monta();
    const caixa = await irParaEnvio();
    expect((within(caixa).getByTestId("auto-enviar") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Conferência dos dados/ }));
    const antes = db.telaChamadas;
    db.tela = telaV(av());
    const prazo = await screen.findByLabelText("Prazo em dias (número)");
    fireEvent.change(prazo, { target: { value: "120" } });
    await waitFor(() => expect(chamadas("exclusive_save").length).toBeGreaterThan(0), {
      timeout: 4000,
    });
    await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(antes), { timeout: 4000 });
    const nova = await irParaEnvio();
    expect((within(nova).getByTestId("auto-enviar") as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("T26 so_registrar = tela de hoje (chamador real)", () => {
  const cartao = async () => {
    // Espera a carga terminar (o reload inicial põe o passo em "contrato").
    await waitFor(() => expect(db.telaChamadas).toBeGreaterThan(0));
    await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    return (await screen.findByTestId("texto-envio-manual")).closest(
      "div.space-y-3",
    ) as HTMLElement;
  };
  it("campo de data, confirm e exclusive_transition como hoje; nenhuma escrita da F2", async () => {
    prepara({
      tela: { modo: "so_registrar", manual: true, data_travada: false, avaliacao: null },
      dataForm: "2026-11-20",
    });
    monta();
    const c = await cartao();
    expect(within(c).getByText(TEXTO_MANUAL_ENVIO)).toBeTruthy();
    expect(screen.queryByTestId("envio-auto")).toBeNull();
    fireEvent.click(within(c).getByRole("button", { name: /Enviar e aprovar/ }));
    await waitFor(() => expect(chamadas("exclusive_transition")).toHaveLength(1));
    expect(confirmar).toHaveBeenCalledTimes(1);
    expect(chamadas("exclusive_transition")[0]).toEqual({
      _id: ID,
      _action: "enviar",
      _detail: null,
    });
    expect(escritas()).toEqual(["exclusive_transition"]);
  });
  it("controle: so_registrar desenha o MESMO cartão que o banco sem a F2 (função ausente)", async () => {
    prepara({
      tela: { modo: "so_registrar", manual: true, data_travada: false, avaliacao: null },
      dataForm: "2026-11-20",
    });
    monta();
    const html1 = (await cartao()).innerHTML;
    cleanup();
    prepara({ dataForm: "2026-11-20" });
    db.telaErro = { message: "Could not find the function", code: "PGRST202" };
    db.modo = "so_registrar"; // banco sem a F2: exclusive_auto_modo (F1, produção) confirma o modo
    monta();
    const html2 = (await cartao()).innerHTML;
    expect(html2).toBe(html1);
    // Campo de data editável como hoje (no passo "Conferência dos dados").
    fireEvent.click(screen.getByRole("button", { name: /Conferência dos dados/ }));
    expect(await screen.findByLabelText("Data de assinatura do contrato")).toBeTruthy();
    expect(screen.queryByTestId("auto-data-lida")).toBeNull();
  });
});

describe("captação própria de gestor/TL no chamador real", () => {
  it("manual do próprio gestor em valendo: mesmo envio novo (sem PDF para assinatura)", async () => {
    prepara();
    monta(["gestor"]);
    const caixa = await irParaEnvio();
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    await waitFor(() => expect(chamadas("exclusive_auto_enviar")).toEqual([{ _id: ID }]));
    expect(escritas()).toEqual(["exclusive_auto_enviar"]);
  });
  it("captação NORMAL do próprio gestor: não consulta a F2 e segue o envio de hoje", async () => {
    prepara({ manual: false, comContrato: false });
    monta(["team_leader"]);
    await screen.findByRole("button", { name: /Revisão e envio/ });
    expect(db.telaChamadas).toBe(0);
    expect(chamadas("exclusive_auto_tela")).toEqual([]);
  });
});
