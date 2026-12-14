import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  type CaptureDocument,
  captureOwners,
  documentosObrigatoriosFaltantes,
  emptyForm,
  emptyOwner,
  manualPendencies,
  missingRequirements,
  withOwners,
} from "./exclusive-captures";
import { pendenciasPorPasso } from "./captacao-pendencias";

const doc = (kind: CaptureDocument["kind"], owner_index = 0) =>
  ({ kind, owner_index }) as CaptureDocument;
const assinado = doc("assinado");
const imovel = [doc("matricula"), doc("iptu")];
const cnh = doc("cnh", 1);
const rgCpf = [doc("rg", 1), doc("cpf", 1)];
const rotulo = (n: number) => `Proprietário ${n}: RG e CPF ou CNH`;
const matricula = "Matrícula do imóvel";
const iptu = "IPTU do imóvel";
const residencia = "Comprovante de residência";
const ok = { dono: [], imovel: [], rotulos: [] };
const falta = (n: number) => ({ ...ok, dono: [n], rotulos: [rotulo(n)] });
const semMatricula = { ...ok, imovel: ["matricula"], rotulos: [matricula] };
function cadastro(n = 1) {
  const form = withOwners(emptyForm(), Array.from({ length: n }, emptyOwner));
  form.data_assinatura = "2026-02-01";
  // Campos completos para comparar as saídas inteiras, sem filtrar por texto.
  for (const obj of [...captureOwners(form), form.imovel])
    for (const key of Object.keys(obj)) Object.assign(obj, { [key]: "teste" });
  return form;
}
const casos = [
  ["1 RG e CPF", 1, [...rgCpf, ...imovel], ok],
  ["2 CNH", 1, [cnh, ...imovel], ok],
  ["3 RG sem CPF", 1, [doc("rg", 1), doc("cpf", 2), ...imovel], falta(1)],
  ["4 segundo sem nada", 2, [cnh, ...imovel], falta(2)],
  ["5 segundo só com CNH", 2, [...rgCpf, doc("cnh", 2), ...imovel], ok],
  ["6 terceiro sem nada", 3, [cnh, doc("cnh", 2), ...imovel], falta(3)],
  ["7 sem matrícula", 1, [cnh, doc("iptu")], semMatricula],
  ["8 sem IPTU", 1, [cnh, doc("matricula")], { ...ok, imovel: ["iptu"], rotulos: [iptu] }],
  ["9 sem residência", 2, [...rgCpf, doc("rg", 2), doc("cpf", 2), ...imovel], ok],
  [
    "10 matrícula de proprietário não conta",
    1,
    [cnh, doc("matricula", 1), doc("iptu")],
    semMatricula,
  ],
] as const;
let executados = 0;
beforeEach(() => {
  executados++;
});
afterAll(() => expect(executados).toBe(10 + 8 + 4 + 1));

describe("F1 — matriz documental", () => {
  for (const [nome, n, docs, esperado] of casos) {
    it(nome, () => {
      expect(documentosObrigatoriosFaltantes(cadastro(n), [...docs])).toEqual(esperado);
    });
  }
  for (const [nome, n, docs, esperado] of casos.slice(0, 8)) {
    it(`paridade ${nome}`, () => {
      const form = cadastro(n);
      const normal = missingRequirements(form, [...docs], "teste", "");
      expect(normal).toEqual(esperado.rotulos);
      expect(manualPendencies(form, [assinado, ...docs]).required).toEqual(normal);
    });
  }
  it("outros e residência não substituem os obrigatórios nem os tornam opcionais", () => {
    const docs = [assinado, doc("outros"), doc("residencia", 1), doc("iptu", 1)];
    expect(manualPendencies(cadastro(2), docs)).toEqual({
      required: [rotulo(1), rotulo(2), matricula, iptu],
      optional: [residencia],
    });
  });
  it("residência só em optional", () => {
    expect(manualPendencies(cadastro(), [assinado, cnh, ...imovel])).toEqual({
      required: [],
      optional: [residencia],
    });
  });
  it("assinado basta, sem gerar contrato, Clicksign ou nova assinatura", () => {
    const docs = [doc("residencia"), cnh, ...imovel];
    expect(manualPendencies(cadastro(), docs).required).toEqual(["Contrato assinado"]);
    expect(manualPendencies(cadastro(), [...docs, assinado])).toEqual({
      required: [],
      optional: [],
    });
  });
  it("nome, endereço/município e prazo opcionais; data obrigatória", () => {
    const form = emptyForm();
    form.condicoes.prazo_dias_numero = "";
    for (const campo of ["municipio", "endereco"] as const) {
      form.imovel = { ...emptyForm().imovel, [campo]: "teste" };
      expect(manualPendencies(form, [assinado, doc("residencia"), cnh, ...imovel])).toEqual({
        required: ["Data de assinatura do contrato"],
        optional: [
          "Nome do proprietário",
          "Endereço do imóvel (sem ele a captação não aparece no mapa)",
          "Prazo da exclusividade em dias",
        ],
      });
    }
  });
  it("cada documento faltante leva a Documentos mesmo antes de anexar o contrato", () => {
    for (const temContrato of [true, false]) {
      const { required } = manualPendencies(cadastro(3), temContrato ? [assinado] : []);
      expect(pendenciasPorPasso(required, true, { temContrato })).toEqual([
        ...(temContrato ? [] : [{ texto: "Contrato assinado", passo: "contrato" }]),
        ...[rotulo(1), rotulo(2), rotulo(3), matricula, iptu].map((texto) => ({
          texto,
          passo: "documentos",
        })),
      ]);
    }
  });
});
