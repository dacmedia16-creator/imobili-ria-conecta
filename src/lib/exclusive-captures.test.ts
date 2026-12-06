import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import {
  applySuggestedFields,
  captureNextAction,
  captureValidity,
  contractYearSuffix,
  validityText,
  emptyForm,
  fillExclusiveTemplate,
  missingRequirements,
  ownerDocumentsComplete,
  PROPERTY_REQUIRED_DOCS,
  propertyDocumentsMissing,
  type Capture,
  type CaptureDocument,
  type ExclusiveUnit,
  type Template,
} from "./exclusive-captures";

const fixture: Capture = {
  id: "00000000-0000-4000-8000-000000000001",
  captor_id: "actor",
  template: "campolim",
  status: "rascunho",
  created_on_sp: "2026-09-25",
  created_at: "2026-09-26T02:59:00Z",
  broker_name: "Fulano de Tal",
  broker_cpf: "12345678900",
  broker_creci: "12345-F",
  form_data: emptyForm(),
};
const doc = (kind: CaptureDocument["kind"], owner_index = 0) =>
  ({ kind, owner_index }) as CaptureDocument;

describe("captação exclusiva", () => {
  it("vigência conta da data de assinatura pelo prazo em dias", () => {
    const form = emptyForm();
    expect(
      captureValidity({ status: "aprovada", signed_on: null, form_data: form }, "2026-10-03"),
    ).toBeNull();
    const v = captureValidity(
      { status: "aprovada", signed_on: "2026-10-01", form_data: form },
      "2026-10-03",
    )!;
    expect(v.end).toBe("2027-03-30");
    expect(v.daysLeft).toBe(178);
    expect(v.level).toBe("ok");
    expect(
      captureValidity(
        { status: "aprovada", signed_on: "2026-10-01", form_data: form },
        "2027-03-05",
      )!.level,
    ).toBe("atencao");
    expect(
      captureValidity(
        { status: "aprovada", signed_on: "2026-10-01", form_data: form },
        "2027-03-25",
      )!.level,
    ).toBe("urgente");
    const late = captureValidity(
      { status: "aprovada", signed_on: "2026-10-01", form_data: form },
      "2027-04-01",
    )!;
    expect(late.level).toBe("vencida");
    expect(validityText(late)).toBe("Vencida em 30/03/2027");
    expect(validityText(v)).toBe("Vence em 178 dias (30/03/2027)");
  });
  it("mostra próxima ação conforme status e papel, sem usar dados de vendas", () => {
    expect(captureNextAction("rascunho", false)).toContain("documentos");
    expect(captureNextAction("devolvida", false)).toContain("reenviar");
    expect(captureNextAction("enviada", false)).toBe("Aguardar revisão do gestor");
    expect(captureNextAction("enviada", true)).toContain("assinatura");
    // PR3b: em assinatura o gestor espera (ou anexa o assinado de fora com a data); não há mais "aprovar".
    expect(captureNextAction("em_assinatura", true)).toContain("anexar o assinado");
    expect(captureNextAction("em_assinatura", true)).not.toMatch(/aprovar/i);
    expect(captureNextAction("aprovada", false)).toBe("Captação concluída");
  });
  it("confere RG + CPF ou CNH por proprietário, ignorando anexos opcionais", () => {
    expect(ownerDocumentsComplete([doc("rg", 1), doc("cpf", 1)], 1)).toBe(true);
    expect(ownerDocumentsComplete([doc("cnh", 2), doc("residencia")], 2)).toBe(true);
    expect(ownerDocumentsComplete([doc("rg", 1), doc("cpf", 1)], 2)).toBe(false);
    expect(ownerDocumentsComplete([doc("rg", 1), doc("iptu")], 1)).toBe(false);
  });
  it("mantém em branco as entradas já conferidas ao aplicar sugestões", () => {
    const form = emptyForm();
    form.proprietario_1.nome_completo = "Nome conferido";
    const result = applySuggestedFields(form, "proprietario_1", {
      nome_completo: "Outro",
      rg: "88",
      invalido: "não",
    });
    expect(result.proprietario_1.nome_completo).toBe("Nome conferido");
    expect(result.proprietario_1.rg).toBe("88");
    expect(form.proprietario_1.rg).toBe("");
  });
  it("RG+CPF ou CNH são exigidos para cada proprietário, inclusive o segundo", () => {
    const form = emptyForm();
    for (const key of Object.keys(form.proprietario_1) as (keyof typeof form.proprietario_1)[])
      form.proprietario_1[key] = "x";
    for (const key of Object.keys(form.imovel) as (keyof typeof form.imovel)[])
      form.imovel[key] = "x";
    const imovel = [doc("matricula"), doc("iptu")];
    const ready = [doc("rg", 1), doc("cpf", 1), doc("gerado"), ...imovel];
    expect(missingRequirements(form, ready, "123", "CRECI")).toEqual([]);
    form.proprietario_2 = { ...form.proprietario_1 };
    expect(missingRequirements(form, ready, "123", "CRECI")).toContain(
      "Proprietário 2: RG e CPF ou CNH",
    );
    expect(missingRequirements(form, [...ready, doc("cnh", 2)], "123", "CRECI")).toEqual([]);
    expect(
      missingRequirements(
        form,
        [doc("cpf", 1), doc("cnh", 2), doc("gerado"), ...imovel],
        "123",
        "CRECI",
      ),
    ).toContain("Proprietário 1: RG e CPF ou CNH");
    // Corretor envia sem contrato: quem gera é o gestor, team leader ou ADM.
    form.proprietario_2 = null as never;
    expect(
      missingRequirements(form, [doc("rg", 1), doc("cpf", 1), ...imovel], "123", "CRECI"),
    ).toEqual([]);
  });
  it("matrícula e IPTU do imóvel travam o envio; comprovante de residência é opcional (Denis, 15/10)", () => {
    const form = emptyForm();
    for (const key of Object.keys(form.proprietario_1) as (keyof typeof form.proprietario_1)[])
      form.proprietario_1[key] = "x";
    for (const key of Object.keys(form.imovel) as (keyof typeof form.imovel)[])
      form.imovel[key] = "x";
    const dono = [doc("cnh", 1)];
    // Sem documentos do imóvel: envio travado, com os nomes do que falta.
    expect(missingRequirements(form, dono, "123", "CRECI")).toEqual([
      "Matrícula do imóvel",
      "IPTU do imóvel",
    ]);
    expect(propertyDocumentsMissing([...dono, doc("matricula")])).toEqual(["IPTU do imóvel"]);
    // Documento do imóvel anexado em proprietário (owner_index ≠ 0) não conta.
    expect(propertyDocumentsMissing([doc("iptu", 1), doc("matricula", 1)])).toHaveLength(2);
    // Com matrícula e IPTU: liberado, mesmo sem comprovante de residência.
    expect(
      missingRequirements(form, [...dono, doc("matricula"), doc("iptu")], "123", "CRECI"),
    ).toEqual([]);
    // Sem documentos do proprietário: continua travado.
    expect(missingRequirements(form, [doc("matricula"), doc("iptu")], "123", "CRECI")).toEqual([
      "Proprietário 1: RG e CPF ou CNH",
    ]);
    expect(PROPERTY_REQUIRED_DOCS.map(([k]) => k)).toEqual(["matricula", "iptu"]);
  });
  it("ano do contrato completa o '202' impresso no modelo (sem dígito a mais)", () => {
    expect(contractYearSuffix(2026)).toBe("6");
    expect(contractYearSuffix(2029)).toBe("9");
    expect(() => contractYearSuffix(2030)).toThrow();
  });
  for (const template of ["campolim", "barao-de-tatui", "remax-padrao"] as Template[]) {
    const tpl = new URL(`../../assets/exclusividade/${template}.pdf`, import.meta.url);
    it.skipIf(!existsSync(tpl))(
      `data do modelo ${template} sai "2026" e não "20226"`,
      async () => {
        const generated = await fillExclusiveTemplate(
          await readFile(tpl),
          { ...fixture, template, form_data: emptyForm() },
          false,
          "2026-11-25",
          template === "remax-padrao"
            ? ({
                id: "u1",
                nome: "Unidade Teste",
                creci: "99999-J",
                razao_social: "TESTE LTDA",
                endereco: "Rua X, 1",
                cidade: "Sorocaba",
                estado: "São Paulo",
                cnpj: "11.222.333/0001-81",
                nome_comercial: "RE/MAX TESTE",
                legacy_template: null,
                contrato_antigo: false,
                ativo: true,
              } as ExclusiveUnit)
            : null,
        );
        const form = (await PDFDocument.load(generated)).getForm();
        // O modelo traz "202" impresso antes do campo "Name".
        expect(`202${form.getTextField("Name").getText()}`).toBe("2026");
        expect(form.getTextField("NamEe").getText()).toBe("novembro");
      },
      120000,
    );
  }
  for (const template of ["campolim", "barao-de-tatui"] as Template[]) {
    const privateTemplate = new URL(`../../assets/exclusividade/${template}.pdf`, import.meta.url);
    // Modelos originais ficam fora do Git público; sem eles, a prova local é pulada explicitamente.
    it.skipIf(!existsSync(privateTemplate))(
      `preenche o modelo original ${template} e preserva seis páginas`,
      async () => {
        const bytes = await readFile(privateTemplate);
        const form = emptyForm();
        form.proprietario_1.nome_completo = "José Ávila";
        const generated = await fillExclusiveTemplate(
          bytes,
          { ...fixture, template, form_data: form },
          false,
        );
        const pdf = await PDFDocument.load(generated);
        expect(pdf.getPageCount()).toBe(6);
        expect(pdf.getForm().getTextField("07fggfAd").getText()).toBe("José Ávila");
        expect(pdf.getForm().getTextField("NameGF").getText()).toBe("12345678900");
        expect(pdf.getForm().getTextField("NamBe").getText()).toBe("25");
        const dated = await PDFDocument.load(
          await fillExclusiveTemplate(
            bytes,
            { ...fixture, template, form_data: form },
            false,
            "2026-10-03",
          ),
        );
        expect(dated.getForm().getTextField("NamBe").getText()).toBe("3");
        const flattened = await fillExclusiveTemplate(bytes, {
          ...fixture,
          template,
          form_data: form,
        });
        expect((await PDFDocument.load(flattened)).getForm().getFields()).toHaveLength(0);
      },
      120000,
    );
  }
});
