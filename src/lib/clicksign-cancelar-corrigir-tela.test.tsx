// @vitest-environment jsdom
// "Cancelar envio e corrigir" (SPEC t_b5013681 §12 U1..U3, cartão t_56fe674e) — jornada de tela com mock do
// banco/edge (sem rede, sem Clicksign real, dados fictícios). Testa o PAYLOAD enviado à edge e a faixa
// "Cancelado por…" que aparece depois de recarregar.
import { createElement } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { ClicksignGestaoEnvelope } from "@/components/exclusividades/ClicksignGestaoEnvelope";
import { CancelarEnvioCorrigir } from "@/components/exclusividades/CancelarEnvioCorrigir";
import { CartaoConferenciaGestor } from "@/components/exclusividades/CartaoGestorCaptacao";
import { readFileSync } from "node:fs";
import {
  orientacaoDevolver,
  podeCancelarCorrigir,
  type ClicksignCaptureConfig,
  type ClicksignEnvelopeInfo,
} from "./exclusive-clicksign";
import { eventoDaAcao, textoAvisoCaptacao, ultimoCancelamentoCorrigir } from "./captacao-auditoria";
import { CORRIGIR_TEXTOS } from "../../supabase/functions/_shared/clicksign-corrigir";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const CAP = "11111111-1111-4111-8111-111111111111";
const env = {
  id: "e",
  status: "running",
  created_at: "2026-12-08T00:00:00.000Z",
  last_notified_at: null,
} as unknown as ClicksignEnvelopeInfo;
const signer = (signed: boolean) => ({
  idx: 0,
  papel: "proprietario_1",
  label: "Proprietário 1",
  nome: "Luiz Exemplo",
  email: "lu***@example.com",
  signed,
  found: true,
  editable: !signed,
});
const config = (p: Partial<{ can_send: boolean; status: string }> = {}): ClicksignCaptureConfig =>
  ({
    enabled: true,
    test_mode: true,
    can_send: p.can_send ?? true,
    witnesses: 2,
    deadline_days: 30,
    imobiliaria: [],
    corretor_email_ok: true,
    envelope: { ...env, status: p.status ?? "running" },
  }) as ClicksignCaptureConfig;

function fakeDb(opts: { signed?: boolean; cancel?: Record<string, unknown> | "erro" } = {}) {
  const invoke = vi.fn(async (_fn: string, o: { body: Record<string, unknown> }) => {
    if (o.body.action === "status")
      return { data: { ok: true, signers: [signer(!!opts.signed)] }, error: null };
    if (opts.cancel === "erro")
      return {
        data: null,
        error: {
          context: new Response(JSON.stringify({ error: CORRIGIR_TEXTOS.falhaClicksign }), {
            status: 502,
          }),
        },
      };
    return { data: opts.cancel ?? { ok: true, result: "canceled" }, error: null };
  });
  return { db: { functions: { invoke }, rpc: vi.fn() } as unknown as SupabaseClient, invoke };
}

describe("U1 quem vê o botão", () => {
  it("só em_assinatura + envio running + (quem envia OU captador)", () => {
    expect(podeCancelarCorrigir(config(), "em_assinatura", false)).toBe(true);
    expect(podeCancelarCorrigir(config({ can_send: false }), "em_assinatura", true)).toBe(true);
    // outro corretor (não envia, não é captador)
    expect(podeCancelarCorrigir(config({ can_send: false }), "em_assinatura", false)).toBe(false);
    expect(podeCancelarCorrigir(config(), "enviada", false)).toBe(false);
    expect(podeCancelarCorrigir(config(), "devolvida", true)).toBe(false);
    expect(podeCancelarCorrigir(config({ status: "canceled" }), "em_assinatura", true)).toBe(true); // recuperação após webhook
    expect(podeCancelarCorrigir(config({ status: "closed" }), "em_assinatura", true)).toBe(false);
    expect(podeCancelarCorrigir({ enabled: false }, "em_assinatura", true)).toBe(false);
  });

  const montar = (signed: boolean) => {
    const { db } = fakeDb({ signed });
    render(
      createElement(ClicksignGestaoEnvelope, {
        db,
        captureId: CAP,
        envelope: env,
        testMode: true,
        canManage: false,
        onChanged: vi.fn(),
        acaoExtra: (algum: boolean) =>
          createElement(CancelarEnvioCorrigir, {
            db,
            captureId: CAP,
            envio: env.created_at,
            algumAssinou: algum,
            onCanceled: vi.fn(),
          }),
      }),
    );
  };
  it("0 assinaturas: botão aparece (≥44 px: min-h-11)", async () => {
    montar(false);
    const b = await screen.findByTestId("cancelar-envio-corrigir");
    expect(b.textContent).toContain("Cancelar envio e corrigir");
    expect(b.className).toContain("min-h-11");
  });
  it("1 assinou: botão some e fica o aviso", async () => {
    montar(true);
    expect(await screen.findByTestId("corrigir-ja-assinou")).toBeTruthy();
    expect(screen.queryByTestId("cancelar-envio-corrigir")).toBeNull();
  });
  it("sem permissão (acaoExtra ausente): nada", async () => {
    const { db } = fakeDb();
    render(
      createElement(ClicksignGestaoEnvelope, {
        db,
        captureId: CAP,
        envelope: env,
        testMode: true,
        canManage: false,
        onChanged: vi.fn(),
      }),
    );
    await screen.findByText(/Luiz Exemplo/);
    expect(screen.queryByTestId("cancelar-envio-corrigir")).toBeNull();
  });
});

describe("U2/U3 diálogo, payload e resultado", () => {
  const abrir = (db: SupabaseClient, onCanceled = vi.fn()) => {
    render(
      createElement(CancelarEnvioCorrigir, {
        db,
        captureId: CAP,
        envio: env.created_at,
        algumAssinou: false,
        onCanceled,
      }),
    );
    fireEvent.click(screen.getByTestId("cancelar-envio-corrigir"));
    return onCanceled;
  };

  it("aviso exato, confirmar travado sem motivo e PAYLOAD {action, capture_id, motivo}", async () => {
    const { db, invoke } = fakeDb();
    const onCanceled = abrir(db);
    expect((await screen.findByTestId("corrigir-aviso")).textContent).toBe(
      "O envio atual será cancelado na Clicksign. Depois de corrigir, gere o PDF e envie de novo: todos recebem um link novo.",
    );
    const ok = screen.getByTestId("corrigir-confirmar") as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "abc" },
    });
    expect(ok.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "  Valor do imóvel errado  " },
    });
    expect(ok.disabled).toBe(false);
    fireEvent.click(ok);
    await waitFor(() => expect(onCanceled).toHaveBeenCalledWith({ already: false }));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0]).toBe("clicksign-manage");
    expect(invoke.mock.calls[0][1].body).toEqual({
      capture_id: CAP,
      action: "cancel_corrigir",
      motivo: "Valor do imóvel errado",
      envio: env.created_at,
    });
    expect(toast.success).toHaveBeenCalledWith(CORRIGIR_TEXTOS.sucesso);
  });

  it("motivo com e-mail: confirmar continua travado e mostra o porquê", async () => {
    const { db, invoke } = fakeDb();
    abrir(db);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "trocar para x@example.com" },
    });
    expect((screen.getByTestId("corrigir-confirmar") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("corrigir-motivo-erro").textContent).toMatch(/e-mail/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("erro da Clicksign: toast 'Nada mudou', não recarrega", async () => {
    const { db } = fakeDb({ cancel: "erro" });
    const onCanceled = abrir(db);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(CORRIGIR_TEXTOS.falhaClicksign));
    expect(onCanceled).not.toHaveBeenCalled();
  });

  it("já cancelado em outra aba: toast informativo e recarrega (sem aviso ao gestor)", async () => {
    const { db } = fakeDb({ cancel: { ok: true, result: "already", already: true } });
    const onCanceled = abrir(db);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() => expect(onCanceled).toHaveBeenCalledWith({ already: true }));
    expect(toast.info).toHaveBeenCalledWith(CORRIGIR_TEXTOS.ja);
  });

  it("registro falhou após cancelamento: mantém diálogo para repetir com o mesmo envio", async () => {
    const { db, invoke } = fakeDb({
      cancel: { ok: true, result: "unrecorded", warning: CORRIGIR_TEXTOS.registroFalhou },
    });
    const onCanceled = abrir(db);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(onCanceled).not.toHaveBeenCalled();
    expect(screen.getByTestId("corrigir-confirmar")).toBeTruthy();
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls[1][1].body.envio).toBe(env.created_at);
  });

  it("registro falhou depois do cancelamento: toast de aviso", async () => {
    const { db } = fakeDb({
      cancel: { ok: true, result: "unrecorded", warning: CORRIGIR_TEXTOS.registroFalhou },
    });
    abrir(db);
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(CORRIGIR_TEXTOS.registroFalhou, {
        duration: 12000,
      }),
    );
  });

  it("faixa 'Cancelado por … em …: motivo' a partir do histórico recarregado", () => {
    const hist = [
      {
        action: "devolver",
        detail: "Falta IPTU",
        created_at: "2026-12-01T12:00:00Z",
        actor_nome: "G",
      },
      {
        action: "clicksign_cancelado",
        detail: "Cancelado para correção: Valor do imóvel errado (TESTE)",
        created_at: "2026-12-08T12:00:00Z",
        actor_nome: "Carlos Corretor",
      },
    ];
    expect(ultimoCancelamentoCorrigir(hist)).toEqual({
      motivo: "Valor do imóvel errado (TESTE)",
      quem: "Carlos Corretor",
      quando: "08/12/2026",
    });
    // devolução depois do cancelamento: vale a faixa da devolução
    expect(
      ultimoCancelamentoCorrigir([
        ...hist,
        { action: "devolver", detail: "x", created_at: "2026-12-09T12:00:00Z", actor_nome: "G" },
      ]),
    ).toBeNull();
    // "assinar no papel" também grava clicksign_cancelado, mas não é correção
    expect(
      ultimoCancelamentoCorrigir([
        {
          action: "clicksign_cancelado",
          detail: "Assinatura cancelada na Clicksign: segue a assinatura manual (papel)",
          created_at: "2026-12-08T12:00:00Z",
          actor_nome: "G",
        },
      ]),
    ).toBeNull();
  });
});

describe("aviso ao gestor (decisão 3) e Fatia 2 na tela", () => {
  it("aviso ao gestor só pelo banco: o caminho direto (sino + WhatsApp no navegador) não aceita o evento", () => {
    // Revisão 2: o aviso é gravado na transação de clicksign_capture_canceled_corrigir (sino + fila com chave
    // única; ver supabase/tests/clicksign_cancelar_corrigir.sql, retry = mesmas 2 linhas). Não há 2º caminho.
    const fonte = readFileSync("src/lib/captacao-notifications.functions.ts", "utf8");
    expect(fonte).not.toContain("cancelada_corrigir");
    expect(fonte).toContain('evento: z.enum(["enviada", "devolvida", "aprovada_manual"])');
    expect(eventoDaAcao("cancelar_corrigir")).toBeNull();
    const rota = readFileSync("src/routes/_authenticated/exclusividades.$id.tsx", "utf8");
    expect(rota).not.toMatch(/avisarTransicao\(\s*["']cancelar_corrigir/);
    const comp = readFileSync("src/components/exclusividades/CancelarEnvioCorrigir.tsx", "utf8");
    expect(comp).not.toMatch(/notifyCaptureTransition|avisarTransicao/);
    // Eventos legados seguem iguais.
    expect(eventoDaAcao("enviar")).toBe("enviada");
    expect(eventoDaAcao("devolver")).toBe("devolvida");
    expect(eventoDaAcao("enviar", true)).toBe("aprovada_manual");
    const t = textoAvisoCaptacao({
      evento: "devolvida",
      captureId: CAP,
      corretor: "Carlos",
      motivo: "Falta IPTU",
      appUrl: "https://app.exemplo",
    });
    expect(t.whatsapp).toContain("Captação devolvida para ajuste");
  });

  const orient = (p: Partial<Parameters<typeof orientacaoDevolver>[0]>) =>
    orientacaoDevolver({
      status: "em_assinatura",
      envelope: { status: "running" },
      algumAssinou: false,
      temAssinado: false,
      podeCancelar: true,
      podeConferir: false,
      ...p,
    });
  it("orientação do Devolver leva a uma ação que a tela oferece", () => {
    expect(orient({})).toBe(CORRIGIR_TEXTOS.devolverBloqueado);
    // Assinatura parcial remota SEM PDF assinado anexado (temAssinado false): não manda cancelar.
    expect(orient({ algumAssinou: true })).toBe(CORRIGIR_TEXTOS.devolverAssinado);
    expect(orient({ temAssinado: true })).toBe(CORRIGIR_TEXTOS.devolverAssinado);
    // Lista ainda não carregou: o botão também espera a lista; texto de cancelar (servidor confere).
    expect(orient({ algumAssinou: null })).toBe(CORRIGIR_TEXTOS.devolverBloqueado);
    // Quem não pode cancelar (gestor/TL de outra equipe vê o card): pede a quem enviou.
    expect(orient({ podeCancelar: false })).toBe(CORRIGIR_TEXTOS.devolverPecaQuemEnviou);
    // sending: "Conferir na Clicksign" só quando o botão existe; senão aguardar.
    expect(orient({ envelope: { status: "sending" }, podeConferir: true })).toBe(
      CORRIGIR_TEXTOS.devolverSending,
    );
    expect(orient({ envelope: { status: "sending" } })).toBe(
      CORRIGIR_TEXTOS.devolverSendingAguarde,
    );
    expect(CORRIGIR_TEXTOS.devolverSending).toContain("Conferir na Clicksign");
    expect(CORRIGIR_TEXTOS.devolverSendingAguarde).not.toContain("Conferir na Clicksign");
    // Nada vivo na Clicksign: Devolver livre (o banco também não trava).
    for (const st of ["canceled", "closed", "error"] as const)
      expect(orient({ envelope: { status: st } })).toBeNull();
    expect(orient({ envelope: null })).toBeNull();
    expect(orient({ status: "enviada" })).toBeNull();
  });

  it("Devolver com assinatura não indica cancelamento impossível", () => {
    expect(CORRIGIR_TEXTOS.devolverAssinado).toContain("Já há assinatura");
    expect(CORRIGIR_TEXTOS.devolverAssinado).not.toContain("Cancelar envio e corrigir");
  });

  it("Devolver travado com envio ativo, com a orientação", () => {
    const onDevolver = vi.fn();
    render(
      createElement(CartaoConferenciaGestor, {
        status: "em_assinatura",
        busy: false,
        temAssinado: false,
        dossieMissing: false,
        instrucoes: "x",
        avisoClicksign: "y",
        registrarEnvioExterno: null,
        reason: "motivo qualquer",
        onReason: vi.fn(),
        onDevolver,
        onVerPlano: vi.fn(),
        devolverBloqueado: CORRIGIR_TEXTOS.devolverBloqueado,
      }),
    );
    expect(screen.getByTestId("devolver-bloqueado-clicksign").textContent).toContain(
      "Cancelar envio e corrigir",
    );
    const b = screen.getByRole("button", { name: "Devolver" }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
  });
});

describe("diálogo preso ao envio exibido (revisão 2)", () => {
  it("tela recarrega com outro envio enquanto o diálogo está aberto: fecha, não envia para o novo", async () => {
    const { db, invoke } = fakeDb();
    const props = {
      db,
      captureId: CAP,
      envio: env.created_at,
      algumAssinou: false,
      onCanceled: vi.fn(),
    };
    const { rerender } = render(createElement(CancelarEnvioCorrigir, props));
    fireEvent.click(screen.getByTestId("cancelar-envio-corrigir"));
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    rerender(createElement(CancelarEnvioCorrigir, { ...props, envio: "2026-12-09T10:00:00.000Z" }));
    await waitFor(() => expect(screen.queryByTestId("corrigir-confirmar")).toBeNull());
    expect(toast.info).toHaveBeenCalledWith(CORRIGIR_TEXTOS.envioMudou);
    expect(invoke).not.toHaveBeenCalled();
    // Reabrindo, vale o envio NOVO (o que a pessoa está vendo agora).
    fireEvent.click(screen.getByTestId("cancelar-envio-corrigir"));
    fireEvent.change(screen.getByLabelText("Por que está corrigindo?"), {
      target: { value: "Prazo errado no contrato" },
    });
    fireEvent.click(screen.getByTestId("corrigir-confirmar"));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke.mock.calls[0][1].body.envio).toBe("2026-12-09T10:00:00.000Z");
  });

  it("mesma identidade re-renderizada (refresh sem mudança): diálogo continua aberto", async () => {
    const { db } = fakeDb();
    const props = {
      db,
      captureId: CAP,
      envio: env.created_at,
      algumAssinou: false,
      onCanceled: vi.fn(),
    };
    const { rerender } = render(createElement(CancelarEnvioCorrigir, props));
    fireEvent.click(screen.getByTestId("cancelar-envio-corrigir"));
    rerender(createElement(CancelarEnvioCorrigir, { ...props }));
    expect(screen.getByTestId("corrigir-confirmar")).toBeTruthy();
  });
});
