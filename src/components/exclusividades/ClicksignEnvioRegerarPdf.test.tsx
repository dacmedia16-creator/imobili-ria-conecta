// @vitest-environment jsdom
// t_492f6aaa: botão "Gerar PDF de novo" dentro do aviso amarelo da janela "Enviar para assinatura"
// (Clicksign da captação). Monta o ClicksignEnvio REAL com o banco simulado (sem rede, dados
// fictícios): trocar testemunha → aviso → botão → PDF novo → aviso some e o envio libera, sem fechar
// a janela nem perder quem foi marcado para assinar pela imobiliária.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React, { useState } from "react";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: (...a: unknown[]) => rpc(...a) },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { ClicksignEnvio } from "./ClicksignEnvio";
import {
  AVISO_PDF_TESTEMUNHAS,
  parseTestemunhas,
  type TestemunhasCaptacao,
} from "@/lib/exclusive-clicksign";

const CAP = "11111111-1111-4111-8111-111111111111";
const pessoa = (id: string, nome: string) => ({
  id,
  nome,
  cpf: "52998224725",
  ok: true,
  falta: [],
});
const twRaw = (pdfOk: boolean, gestor = "Bruno Modelo") => ({
  aplica: true,
  ok: true,
  problemas: [],
  pdf_gerado: true,
  pdf_ok: pdfOk,
  pode_gerir: true,
  modo: "padrao",
  corretor: pessoa("c", "Ana Exemplo"),
  gestor: pessoa("g2", gestor),
});
const tw = (pdfOk: boolean, gestor?: string) => parseTestemunhas(twRaw(pdfOk, gestor))!;
/** O que exclusive_testemunhas devolve agora (a janela relê depois de gerar). */
let twBanco: unknown = twRaw(false);
const FORM = {
  proprietario_1: { nome_completo: "Paulo Ficticio", email: "paulo@exemplo.test" },
};

beforeEach(() => {
  twBanco = twRaw(false);
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string) =>
    fn === "clicksign_capture_config"
      ? {
          data: {
            enabled: true,
            test_mode: true,
            can_send: true,
            deadline_days: 30,
            imobiliaria: [{ id: "imob-1", nome: "Diretora Teste" }],
            envelope: null,
          },
          error: null,
        }
      : fn === "exclusive_testemunhas"
        ? { data: twBanco, error: null }
        : { data: [], error: null },
  );
});
afterEach(cleanup);

/** Tela mínima: guarda as testemunhas como a página da captação (setTestemunhas). */
function Tela({
  inicial,
  regerar,
}: {
  inicial: TestemunhasCaptacao;
  regerar?: (set: (t: TestemunhasCaptacao) => void) => Promise<void>;
}) {
  const [t, setT] = useState<TestemunhasCaptacao | null>(inicial);
  return (
    <ClicksignEnvio
      captureId={CAP}
      status="enviada"
      form={FORM}
      hasGerado
      dirty={false}
      onSent={() => undefined}
      testemunhas={t}
      onTestemunhas={setT}
      onRegerarPdf={regerar ? () => regerar((n) => setT(n)) : undefined}
    />
  );
}

async function abrirJanela() {
  fireEvent.click(await screen.findByRole("button", { name: "Enviar pela Clicksign" }));
  return screen.findByRole("dialog");
}

describe("Gerar PDF de novo no aviso de testemunhas (t_492f6aaa)", () => {
  it("regera, o aviso some, o envio libera e a escolha da imobiliária continua marcada", async () => {
    let soltar!: () => void;
    const regerar = vi.fn(
      (set: (t: TestemunhasCaptacao) => void) =>
        new Promise<void>((ok) => {
          soltar = () => {
            twBanco = twRaw(true, "Tiago Lider");
            set(tw(true, "Tiago Lider"));
            ok();
          };
        }),
    );
    render(<Tela inicial={tw(false)} regerar={regerar} />);
    const dlg = await abrirJanela();
    fireEvent.click(within(dlg).getByRole("checkbox"));
    expect(within(dlg).getByText(AVISO_PDF_TESTEMUNHAS)).toBeTruthy();
    const enviar = within(dlg).getByRole("button", { name: "Enviar para assinatura" });
    expect((enviar as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    // Durante a geração: "Gerando PDF…", botões travados, janela aberta.
    const gerando = await within(dlg).findByRole("button", { name: "Gerando PDF…" });
    expect((gerando as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(dlg).getByRole("button", { name: "Cancelar" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    soltar();

    await waitFor(() => expect(within(dlg).queryByText(AVISO_PDF_TESTEMUNHAS)).toBeNull());
    expect(regerar).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog")).toBe(dlg);
    expect(within(dlg).getByRole("checkbox").getAttribute("data-state")).toBe("checked");
    expect(
      (within(dlg).getByRole("button", { name: "Enviar para assinatura" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(within(dlg).queryByRole("button", { name: /Gerar PDF de novo/ })).toBeNull();
  });

  it("erro na geração: mensagem simples com o que fazer, janela aberta e pode tentar de novo", async () => {
    const regerar = vi.fn(async () => {
      throw new Error("Marque ao menos 1 ação no Plano de Marketing antes de gerar o contrato.");
    });
    render(<Tela inicial={tw(false)} regerar={regerar} />);
    const dlg = await abrirJanela();
    fireEvent.click(within(dlg).getByRole("button", { name: "Gerar PDF de novo" }));
    const erro = await within(dlg).findByRole("alert");
    expect(erro.textContent).toBe(
      'Não foi possível gerar o PDF: Marque ao menos 1 ação no Plano de Marketing antes de gerar o contrato. O PDF não foi refeito: continua o anterior, com as testemunhas antigas. Tente de novo. Se continuar, feche esta janela e use "Gerar PDF para assinatura" na tela da captação.',
    );
    expect(within(dlg).getByText(AVISO_PDF_TESTEMUNHAS)).toBeTruthy();
    const botao = within(dlg).getByRole("button", {
      name: "Gerar PDF de novo",
    }) as HTMLButtonElement;
    expect(botao.disabled).toBe(false);
    expect(
      (within(dlg).getByRole("button", { name: "Enviar para assinatura" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("sem permissão de gerar (onRegerarPdf ausente): aviso fica, sem o botão", async () => {
    render(<Tela inicial={tw(false)} />);
    const dlg = await abrirJanela();
    expect(within(dlg).getByText(AVISO_PDF_TESTEMUNHAS)).toBeTruthy();
    expect(within(dlg).queryByRole("button", { name: "Gerar PDF de novo" })).toBeNull();
  });

  it("PDF já com as testemunhas atuais: sem aviso e sem o botão", async () => {
    render(<Tela inicial={tw(true)} regerar={vi.fn(async () => undefined)} />);
    const dlg = await abrirJanela();
    expect(within(dlg).queryByText(AVISO_PDF_TESTEMUNHAS)).toBeNull();
    expect(within(dlg).queryByRole("button", { name: "Gerar PDF de novo" })).toBeNull();
  });

  it("a página liga o botão à mesma geração do cartão, só para quem já pode gerar", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/routes/_authenticated/exclusividades.$id.tsx", "utf8");
    expect(src).toContain(
      'onRegerarPdf={\n                  // Mesma permissão do cartão "Gerar PDF para assinatura" (gestor/TL/ADM, enviada).\n                  manager && capture.status === "enviada" ? regerarPdfNaJanela : undefined',
    );
    expect(src).toMatch(
      /const regerarPdfNaJanela = async \(\) => \{[\s\S]*?gerarPdfAssinatura\(false, \{ baixar: false \}\);[\s\S]*?\};/,
    );
  });
});
