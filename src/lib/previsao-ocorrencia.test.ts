// @vitest-environment jsdom
/**
 * t_8f18d797 — Previsão de recebimento: depois que a Ocorrência existe, o Resumo só mostra (não edita) e
 * aponta para a etapa 5; o Finalizar explica a recusa 23514 com os dois valores.
 * Erro de origem (diagnóstico t_74830310): a 2ª parcela digitada no Resumo gravava só na venda (204) e o
 * Finalizar seguia barrado com uma frase genérica.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import {
  ALVO_PREVISAO_OCORRENCIA,
  AVISO_PREVISAO_NA_OCORRENCIA,
  mensagemErroFinalizar,
  previsaoEditavelNoResumo,
} from "./previsao-ocorrencia";
import { PrevisaoNaOcorrenciaAviso } from "@/components/vendas/PrevisaoNaOcorrenciaAviso";

afterEach(cleanup);

const pagina = readFileSync(
  path.join(process.cwd(), "src/routes/_authenticated/vendas.$id.tsx"),
  "utf8",
);
// Trecho do Resumo com os campos de previsão (do texto explicativo até o fim das parcelas).
const blocoResumo = (() => {
  const ini = pagina.lastIndexOf(
    '<div className="mt-4 border-t pt-4">',
    pagina.indexOf("Previsão de recebimento da comissão — se for parcelada"),
  );
  const fim = pagina.indexOf("Partes extras da divisão", ini);
  return pagina.slice(ini, fim);
})();

describe("(a) venda sem Ocorrência: Resumo continua como hoje", () => {
  it("quem edita a comissão continua editando a previsão no Resumo", () => {
    expect(previsaoEditavelNoResumo(true, false)).toBe(true);
  });
  it("quem não edita a comissão continua sem editar (regra de hoje)", () => {
    expect(previsaoEditavelNoResumo(false, false)).toBe(false);
  });
});

describe("(b) com Ocorrência: previsão travada no Resumo + aviso e atalho", () => {
  it("trava mesmo para Financeiro/gestor/admin", () => {
    expect(previsaoEditavelNoResumo(true, true)).toBe(false);
  });

  it("os campos e botões de parcela do Resumo usam a trava nova, não só editableComissao", () => {
    expect(blocoResumo.length).toBeGreaterThan(0);
    expect(blocoResumo).not.toMatch(/disabled=\{!editableComissao\}/);
    expect(blocoResumo).not.toMatch(/\{editableComissao &&/);
    expect((blocoResumo.match(/disabled=\{!editPrevisaoResumo\}/g) ?? []).length).toBe(9);
    expect(blocoResumo).toMatch(/<PrevisaoNaOcorrenciaAviso/);
    expect(pagina).toMatch(
      /editPrevisaoResumo = previsaoEditavelNoResumo\(editableComissao, temOcorrencia\)/,
    );
  });

  it("o quadro da etapa 5 tem o alvo do atalho", () => {
    expect(pagina).toMatch(/id=\{ALVO_PREVISAO_OCORRENCIA\}/);
    expect(ALVO_PREVISAO_OCORRENCIA).toBe("ocorrencia-previsao-recebimento");
  });

  it("aviso mostra o texto pedido e o botão leva à Ocorrência", () => {
    const ir = vi.fn();
    render(createElement(PrevisaoNaOcorrenciaAviso, { onIrParaOcorrencia: ir }));
    expect(screen.getByText(AVISO_PREVISAO_NA_OCORRENCIA)).toBeTruthy();
    expect(AVISO_PREVISAO_NA_OCORRENCIA).toBe("A previsão agora é editada na Ocorrência (etapa 5)");
    fireEvent.click(screen.getByRole("button", { name: /Ir para a Ocorrência/ }));
    expect(ir).toHaveBeenCalledTimes(1);
  });

  it("sem acesso à etapa 5, mostra só o aviso, sem botão", () => {
    render(createElement(PrevisaoNaOcorrenciaAviso, {}));
    expect(screen.getByTestId("aviso-previsao-na-ocorrencia")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("(c) Finalizar recusado pela previsão: mensagem com os dois valores", () => {
  // Texto real devolvido pelo gatilho (validar_previsao_recebimento, errcode 23514).
  const erroBanco = {
    code: "23514",
    message:
      "Não é possível concluir a Ocorrência desta venda: Previsão de recebimento (R$ 12150.00) não bate com a comissão própria da Ocorrência (R$ 24300.00, já descontada a parceria externa) — confira os valores das parcelas previstas.",
  };

  it("mostra soma das parcelas × comissão e onde corrigir", () => {
    const m = mensagemErroFinalizar(erroBanco);
    expect(m.previsao).toBe(true);
    expect(m.titulo).toContain("R$ 12.150,00");
    expect(m.titulo).toContain("R$ 24.300,00");
    expect(m.descricao).toContain("5. Ocorrência");
    expect(m.descricao).toContain("Previsão de recebimento da comissão");
    expect(m.descricao).not.toContain("Também falta");
  });

  it("previsão vazia também vira mensagem clara", () => {
    const m = mensagemErroFinalizar({
      code: "23514",
      message:
        "Não é possível concluir a Ocorrência desta venda: Previsão de recebimento não informada — a comissão própria da Ocorrência (descontada eventual parceria externa) é R$ 24300.00 mas nenhuma parcela prevista foi cadastrada.",
    });
    expect(m.previsao).toBe(true);
    expect(m.titulo).toContain("R$ 24.300,00");
  });

  it("não esconde outra pendência que veio junto", () => {
    const m = mensagemErroFinalizar({
      code: "23514",
      message: `${erroBanco.message.replace(" — confira", "; Líquido do captador negativo — confira")}`,
    });
    expect(m.descricao).toContain("Também falta resolver: Líquido do captador negativo");
  });

  it("outros erros seguem o tradutor de hoje", () => {
    const m = mensagemErroFinalizar({ code: "42501", message: "permission denied for table x" });
    expect(m.previsao).toBe(false);
    expect(m.titulo).toMatch(/permissão/);
  });

  it("o Finalizar da Revisão usa a mensagem nova", () => {
    expect(pagina).toMatch(/mensagemErroFinalizar\(error\)/);
  });
});
