/**
 * Captação MANUAL — sequência Contrato → Documentos → Conferência → Plano → Envio (t_f5d57861 / t_913ffdea).
 * Total exato: 10 casos (T1–T10). Só tela: as listas de pendência continuam vindo de manualPendencies.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as pend from "./captacao-pendencias";
import { passoCompleto, passoDaPendencia, pendenciasPorPasso } from "./captacao-pendencias";
import { ROTULO_PASSO_MANUAL_ENVIO } from "./captacao-textos-proprio";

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

  it("T9 rota: no manual, Documentos (opcionais) e outrosCard ficam no passo Documentos, não no Plano", () => {
    const docsManual = trecho(
      '{step === "documentos" && manual && (',
      '{step === "documentos" && !manual && (',
    );
    expect(docsManual).toContain("Documentos (opcionais)");
    expect(docsManual).toContain("{outrosCard()}");
    expect(docsManual).toContain("renderBody={ownerDocs}");
    expect(docsManual).toContain('fileInput("IPTU", "iptu", 0)');
    expect(docsManual).toContain('fileInput("Matrícula", "matricula", 0, {})');
    expect(docsManual).toContain('fileInput("Comprovante de residência", "residencia", 0, {})');
    expect(docsManual.replace(/\s+/g, " ")).toContain(
      "Anexe o que tiver: o sistema lê cada documento e preenche a conferência. O que faltar fica pendente, sem impedir o envio.",
    );
    expect(docsManual).toMatch(/setStep\("dados"\)[\s\S]*Próximo: Conferência dos dados/);
    const dossie = trecho(
      '{step === "dossie" && form && (',
      '{step === "assinado" && signedStep && (',
    );
    expect(dossie).not.toContain("Documentos (opcionais)");
    expect(dossie).not.toContain("outrosCard()");
    expect(dossie).not.toContain("renderBody={ownerDocs}");
    // A rota passa se há contrato aos atalhos e ao ✔.
    expect(rota).toContain("pendenciasPorPasso(missing, manual, { temContrato })");
    expect(rota).toMatch(/passoCompleto\([\s\S]{0,200}\{\s*manual: true,\s*temContrato,?\s*\}/);
  });

  it("T10 depois da leitura do contrato: Próximo: Documentos; toast do documento cita o passo certo", () => {
    const leitura = trecho(
      '{step === "contrato" && manual && (',
      '{step === "documentos" && manual && (',
    );
    expect(leitura).toMatch(/setStep\("documentos"\)[\s\S]{0,80}Próximo: Documentos/);
    expect(leitura).not.toContain("Conferir os dados");
    // Exceção F2 (valendo) intacta: vai direto ao envio.
    expect(rota).toContain('if (valendo) setStep("revisao");');
    const texto = (
      pend as unknown as { textoDocumentoLido?: (n: number, manual: boolean) => string }
    ).textoDocumentoLido;
    expect(texto?.(2, true)).toBe(
      'Documento lido • 2 campos preenchidos. Confira em "Conferência dos dados".',
    );
    expect(texto?.(1, false)).toBe(
      'Documento lido • 1 campo preenchido. Confira em "Dados do contrato".',
    );
    expect(rota).toContain("textoDocumentoLido(filled.length, manual)");
    expect(rota).not.toContain('Confira em "Dados do contrato".`');
  });
});
