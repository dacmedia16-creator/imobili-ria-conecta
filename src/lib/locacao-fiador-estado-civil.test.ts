// Fiador: estado civil obrigatório e certidão de casamento só se casado/união estável; LOC visível na lista, na
// Esteira e no Consultar imóvel. Decisão de Denis em 03/12/2026 (t_2e01a599, diagnóstico t_c10aeab9). A suíte do
// banco é supabase/tests/locacao-fiador-estado-civil.sql (run-locacao-fiador-estado-civil.sh).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docConjugal, faltasContrato } from "./locacao-contrato";
import { itensDoLink } from "./locacao-links";
import { lerConsulta } from "./locacao-consulta";
import { lerLocacao, subcodigoLocacao } from "./locacao";

const MIG = readFileSync(
  "supabase/migrations/20270209120000_locacao_fiador_estado_civil.sql",
  "utf8",
);
const RB = readFileSync(
  "supabase/rollback/20270209120000_locacao_fiador_estado_civil.rollback.sql",
  "utf8",
);
const CERT = "Certidão de casamento do fiador (se casado)";

describe("certidão de casamento só para casado ou união estável", () => {
  it('reconhece o item "(se casado)" e variações; os demais não', () => {
    expect(docConjugal(CERT)).toBe(true);
    expect(docConjugal("Certidão de casamento (se casada)")).toBe(true);
    expect(docConjugal("Certidão (Se Casado(a))")).toBe(true);
    expect(docConjugal("RG/CNH do fiador")).toBe(false);
    expect(docConjugal("Certidão de estado civil do representante da proprietária")).toBe(false);
    expect(docConjugal("Boleto do condomínio (opcional)")).toBe(false);
  });

  it("link do fiador: certidão só aparece com casado(a) ou união estável", () => {
    const itens = [
      { item: "RG/CNH do fiador", enviado: false, conjugal: false },
      { item: CERT, enviado: false, conjugal: true },
    ];
    const nomes = (ec: string) => itensDoLink(itens, ec).map((x) => x.item);
    for (const ec of ["", "solteiro(a)", "divorciado(a)", "viúvo(a)", "separado(a)"])
      expect(nomes(ec)).toEqual(["RG/CNH do fiador"]);
    expect(nomes("casado(a)")).toEqual(["RG/CNH do fiador", CERT]);
    expect(nomes("união estável")).toEqual(["RG/CNH do fiador", CERT]);
  });

  it("link: arquivo já anexado na certidão continua visível (não some da tela)", () => {
    const itens = [{ item: CERT, enviado: true, conjugal: true }];
    expect(itensDoLink(itens, "solteiro(a)").map((x) => x.item)).toEqual([CERT]);
  });

  it("link: resposta antiga sem a marca conjugal usa o nome do item", () => {
    expect(itensDoLink([{ item: CERT, enviado: false }], "solteiro(a)")).toEqual([]);
  });
});

describe("estado civil do fiador obrigatório", () => {
  const tres = ["prazo (meses)", "dia de vencimento", "moradores"];
  it("residencial com fiador: continua cobrando (já cobrava)", () => {
    expect(faltasContrato("residencial", "fiador", {})).toContain("estado civil do fiador");
  });
  it("comercial com fiador PF: passa a cobrar o estado civil do fiador", () => {
    expect(faltasContrato("comercial", "fiador", {})).toEqual(["estado civil do fiador", ...tres]);
    expect(faltasContrato("comercial", "fiador", { fia_estado_civil: "solteiro(a)" })).toEqual(
      tres,
    );
  });
  it("fiador PJ e outras garantias: não cobra", () => {
    expect(faltasContrato("comercial", "fiador", {}, { fiadorPj: true })).toEqual(tres);
    expect(faltasContrato("residencial", "caucao", {})).toEqual(tres);
    expect(faltasContrato("residencial", "seguro_fianca", {})).toEqual(tres);
  });
});

describe("LOC-0000 sempre visível", () => {
  const raw = (ficha: Record<string, string>, numero = 28) => ({
    id: "x",
    numero,
    codigo: ficha.imovel_id || `LOC-00${numero}`,
    ficha,
  });
  it("com ID do imóvel: LOC aparece embaixo, menor", () => {
    expect(subcodigoLocacao(lerLocacao(raw({ imovel_id: "AP123" }, 28)))).toBe("LOC-0028");
    expect(subcodigoLocacao(lerLocacao(raw({ imovel_id: "AP123" }, 29)))).toBe("LOC-0029");
  });
  it("sem ID o nome já é o LOC: não repete", () => {
    expect(subcodigoLocacao(lerLocacao(raw({}, 28)))).toBeNull();
  });
  it("Consultar imóvel: lê os códigos LOC dos processos ativos", () => {
    const [i] = lerConsulta([
      {
        imovel_id: "AP123",
        status: "documentacao",
        processos_ativos: 2,
        codigos: ["LOC-0028", "LOC-0029", 5, "<b>"],
      },
    ]);
    expect(i.codigos).toEqual(["LOC-0028", "LOC-0029"]);
    expect(lerConsulta([{ imovel_id: "AP1", status: "livre" }])[0].codigos).toEqual([]);
  });
});

describe("migration 20270209120000 e rollback", () => {
  it("número posterior a 20270208120000 e sem alterar dados", () => {
    // Fora dos corpos das funções (o INSERT de locacao_link_enviar já existia e só roda quando o cliente envia).
    const fora = MIG.replace(/\$function\$[\s\S]*?\$function\$/g, "");
    expect(fora).not.toMatch(/\b(UPDATE|DELETE FROM|INSERT INTO|TRUNCATE|ALTER TABLE)\b/i);
    expect(MIG).toMatch(/^BEGIN;/m);
    expect(MIG).toMatch(/^COMMIT;/m);
  });
  it("certidão: checklist, partes e link usam a mesma regra (locacao_casado)", () => {
    expect(MIG).toMatch(/locacao_docs_parte\(_l, p\.parte, p\.grupo\)/);
    expect(MIG.match(/locacao_docs_parte\(_l, p\.parte, p\.grupo\)/g)?.length).toBe(2);
    expect(MIG).toMatch(/public\.locacao_casado\(public\.locacao_contrato_valores\(_l\)/);
    expect(MIG).toMatch(/'conjugal', public\.locacao_doc_conjugal\(x\.i\)/);
  });
  it("link do fiador não envia sem estado civil; LOC no Consultar imóvel", () => {
    expect(MIG).toMatch(/'erro', 'estado_civil'/);
    expect(MIG).toMatch(/'estado civil do fiador'/);
    expect(MIG).toMatch(/'codigos', to_jsonb/);
  });
  it("auxiliares sem acesso direto; rollback volta as 6 funções e apaga as auxiliares", () => {
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.locacao_doc_conjugal\(text\)/);
    expect(MIG).toMatch(/REVOKE ALL ON FUNCTION public\.locacao_docs_parte/);
    for (const f of [
      "locacao_checklist_l",
      "locacao_partes_json",
      "locacao_contrato_faltando",
      "locacao_link_ler",
      "locacao_link_enviar",
      "locacao_consultar_imovel",
    ])
      expect(RB).toContain(`CREATE OR REPLACE FUNCTION public.${f}(`);
    expect(RB).toMatch(/DROP FUNCTION IF EXISTS public\.locacao_docs_parte/);
    expect(RB).toMatch(/DROP FUNCTION IF EXISTS public\.locacao_doc_conjugal/);
    expect(RB).not.toMatch(/locacao_docs_parte\(_l/);
  });
});
