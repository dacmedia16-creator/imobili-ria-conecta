// t_33900b4d — Captação exclusiva: "Outros documentos" (certidão, procuração, planta, habite-se…).
// Regra da tela + PDF completo (dados 100% fictícios) + texto da migration/rollback. O comportamento
// no banco foi ensaiado em transação desfeita (ver o cartão).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  OUTROS_DESCRICAO_MAX,
  OUTROS_MAX,
  descricaoOutroErro,
  outrosDocumentos,
  podeEnviarOutro,
  podeRemoverOutro,
} from "./captacao-outros-documentos";
import { completePdfDocs } from "./capture-pdfs";
import { juntarDocumentosEmPdf } from "./document-actions";
import type { CaptureDocument, DocumentKind } from "./exclusive-captures";

const doc = (
  kind: DocumentKind,
  owner = 0,
  extra: Partial<CaptureDocument> = {},
): CaptureDocument => ({
  id: `${kind}${owner}`,
  capture_id: "c1",
  kind,
  owner_index: owner,
  storage_path: `org/c1/${kind}${owner}.pdf`,
  file_name: `${kind}${owner}.pdf`,
  ...extra,
});
const outro = (slot: number, descricao: string, created_at: string) =>
  doc("outros", -slot, { descricao, created_at, file_name: `outro-${slot}.pdf` });

describe("Outros documentos: quem envia e remove", () => {
  it("só envia com a captação editável (rascunho/devolvida, mesma regra dos outros documentos)", () => {
    expect(podeEnviarOutro({ editable: true, busy: false, total: 0 })).toBe(true);
    expect(podeEnviarOutro({ editable: false, busy: false, total: 0 })).toBe(false);
    expect(podeEnviarOutro({ editable: true, busy: true, total: 0 })).toBe(false);
  });
  it("aceita vários arquivos até o limite de 10", () => {
    expect(OUTROS_MAX).toBe(10);
    expect(podeEnviarOutro({ editable: true, busy: false, total: 9 })).toBe(true);
    expect(podeEnviarOutro({ editable: true, busy: false, total: 10 })).toBe(false);
  });
  it("remove só enquanto editável (gestor com a captação enviada/aprovada só vê e baixa)", () => {
    expect(podeRemoverOutro({ editable: true, busy: false })).toBe(true);
    expect(podeRemoverOutro({ editable: false, busy: false })).toBe(false);
    expect(podeRemoverOutro({ editable: true, busy: true })).toBe(false);
  });
  it("descrição curta obrigatória (1 a 80 caracteres, sem contar espaços nas pontas)", () => {
    expect(OUTROS_DESCRICAO_MAX).toBe(80);
    expect(descricaoOutroErro("Certidão de ônus reais")).toBeNull();
    expect(descricaoOutroErro("   ")).toMatch(/Descreva/);
    expect(descricaoOutroErro("")).toMatch(/Descreva/);
    expect(descricaoOutroErro("x".repeat(80))).toBeNull();
    expect(descricaoOutroErro(` ${"x".repeat(80)} `)).toBeNull();
    expect(descricaoOutroErro("x".repeat(81))).toMatch(/80/);
  });
  it("lista só os 'outros', na ordem de envio (vários arquivos, nenhum substitui o anterior)", () => {
    const docs = [
      doc("rg", 1),
      outro(2, "Planta", "2026-12-02T10:05:00Z"),
      doc("iptu"),
      outro(1, "Procuração", "2026-12-02T10:00:00Z"),
      outro(3, "Habite-se", "2026-12-02T10:09:00Z"),
    ];
    expect(outrosDocumentos(docs).map((d) => d.descricao)).toEqual([
      "Procuração",
      "Planta",
      "Habite-se",
    ]);
  });
});

describe("PDF completo com os outros documentos", () => {
  const docs = [
    doc("gerado"),
    outro(2, "Planta do imóvel", "2026-12-02T10:05:00Z"),
    doc("rg", 1),
    doc("assinado"),
    outro(1, "Certidão de matrícula atualizada", "2026-12-02T10:00:00Z"),
    doc("iptu"),
    doc("matricula"),
  ];
  it("entram depois dos documentos existentes, na ordem de envio, com a descrição como título", () => {
    const list = completePdfDocs(docs);
    expect(list.map((d) => d.kind)).toEqual([
      "assinado",
      "rg",
      "iptu",
      "matricula",
      "outros",
      "outros",
    ]);
    expect(list.slice(-2).map((d) => d.descricao)).toEqual([
      "Certidão de matrícula atualizada",
      "Planta do imóvel",
    ]);
  });

  it("junta: cada outro documento ganha uma folha de título com a descrição", async () => {
    const fake = async (t: string) => {
      const pdf = await PDFDocument.create();
      const f = await pdf.embedFont(StandardFonts.Helvetica);
      pdf.addPage([595, 842]).drawText(t, { x: 50, y: 780, size: 14, font: f });
      return `data:application/pdf;base64,${Buffer.from(await pdf.save()).toString("base64")}`;
    };
    const list = await Promise.all(
      completePdfDocs(docs).map(async (d) => ({
        file_name: d.file_name,
        url: await fake(`${d.kind} fictício`),
        titulo: d.kind === "outros" ? (d.descricao ?? undefined) : undefined,
      })),
    );
    const bytes = await juntarDocumentosEmPdf(list);
    const merged = await PDFDocument.load(bytes);
    // 4 documentos (1 página cada) + 2 outros (folha de título + 1 página cada).
    expect(merged.getPageCount()).toBe(4 + 2 * 2);
    const out = process.env.CAPTURE_PDF_OUT;
    if (out) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${out}/pdf-completo-outros-documentos.pdf`, bytes);
    }
  });
});

const V = "20270125120000";
const migration = readFileSync(
  new URL(`../../supabase/migrations/${V}_captacao_outros_documentos.sql`, import.meta.url),
  "utf8",
);
const rollback = readFileSync(
  new URL(`../../supabase/rollback/${V}_captacao_outros_documentos.rollback.sql`, import.meta.url),
  "utf8",
);
const removerAnterior = readFileSync(
  new URL(
    `../../supabase/migrations/20261030120000_captacao_remover_documento.sql`,
    import.meta.url,
  ),
  "utf8",
);
const corpo = (sql: string, fn: string) => {
  const i = sql.indexOf(`FUNCTION public.${fn}(`);
  return sql.slice(i, sql.indexOf("END $function$;", i));
};

describe(`migration ${V}: outros documentos no banco`, () => {
  it("tipo 'outros' com vaga -1..-10 (limite de 10 garantido pelo UNIQUE da tabela)", () => {
    expect(migration).toMatch(/'matricula','gerado','assinado','outros'/);
    expect(migration).toMatch(/kind = 'outros' AND owner_index BETWEEN -10 AND -1/);
    expect(migration).toMatch(/owner_index BETWEEN -10 AND 60/);
  });
  it("descrição obrigatória só nos 'outros', 1 a 80 caracteres", () => {
    expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS descricao text/);
    expect(migration).toMatch(
      /\(kind = 'outros'\) = \(descricao IS NOT NULL\)\s+AND \(descricao IS NULL OR length\(btrim\(descricao\)\) BETWEEN 1 AND 80\)/,
    );
  });
  it("envio: só o editor (rascunho/devolvida), arquivo do bucket com formato aceito, vaga livre", () => {
    const f = corpo(migration, "exclusive_register_outro");
    expect(f).toContain("FOR UPDATE");
    expect(f).toContain("public.exclusive_is_editor(_id, auth.uid())");
    expect(f).toContain("generate_series(1, 10)");
    expect(f).toContain("'application/pdf','image/jpeg','image/png','image/webp'");
    expect(f).toContain("public.current_org_id()::text || '/' || _id::text");
    expect(f).toContain("'documento_anexado'");
    expect(f).not.toMatch(/ON CONFLICT/); // nunca substitui o anterior
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.exclusive_register_outro\(uuid,text,text,text\) FROM PUBLIC, anon;/,
    );
  });
  it("remoção: mesma função e mesmas travas; só acrescenta a vaga dos 'outros'", () => {
    const nova = corpo(migration, "exclusive_remove_document");
    expect(nova).toContain("(_kind = 'outros' AND _owner BETWEEN -10 AND -1)");
    const semOutros = nova.replace(
      " OR\n          (_kind = 'outros' AND _owner BETWEEN -10 AND -1)",
      "",
    );
    expect(semOutros).toBe(corpo(removerAnterior, "exclusive_remove_document"));
  });
  it("rollback: tira a função nova, devolve a remoção e as regras antigas, apaga a coluna", () => {
    expect(corpo(rollback, "exclusive_remove_document")).toBe(
      corpo(removerAnterior, "exclusive_remove_document"),
    );
    expect(rollback).toMatch(/exclusive_register_outro\(uuid,text,text,text\)/);
    // Linhas 'outros' saem ANTES de voltar o CHECK antigo (senão o rollback falha).
    const apaga = rollback.indexOf("WHERE kind = 'outros'");
    const check = rollback.indexOf("ADD CONSTRAINT exclusive_documents_kind_check");
    expect(apaga).toBeGreaterThan(-1);
    expect(apaga).toBeLessThan(check);
    expect(rollback).toMatch(
      /'iptu','matricula','gerado','assinado'\]|'iptu','matricula','gerado','assinado'\)/,
    );
    expect(rollback).toMatch(/COLUMN IF EXISTS descricao/);
  });
});
