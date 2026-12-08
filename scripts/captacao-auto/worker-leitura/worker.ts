/**
 * Prova do leitor de registro de assinaturas (captacao-auto-leitura.server.ts) EMPACOTADO e executado no runtime do
 * Worker da Cloudflare (workerd, via `wrangler dev --local`), não só no Vitest/Node (revisão 1 do PR #543).
 * Gera PDFs sintéticos com nomes fictícios (pdf-lib) DENTRO do Worker e roda lerRegistroNoServidor + montarLeituraAuto.
 * Uso: bash scripts/captacao-auto/worker-leitura/run.sh  (sem rede externa; nenhum dado de cliente).
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { lerRegistroNoServidor } from "../../../src/lib/captacao-auto-leitura.server";
import { montarLeituraAuto } from "../../../src/lib/captacao-auto-leitura";

async function pdf(linhas: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  linhas.forEach((t, i) => page.drawText(t, { x: 20, y: 760 - i * 20, size: 9, font }));
  return new Uint8Array(await doc.save());
}

const CAB = "Datas e horarios em GMT -03:00 Brasilia. Clicksign";
const IA = { proprietario_1: {}, imovel: {}, condicoes: {}, data_assinatura: "2026-10-01" };

export default {
  async fetch(): Promise<Response> {
    const hoje = "2026-10-29";
    const casos: Record<string, Uint8Array> = {
      finalizado: await pdf([
        CAB,
        "08 out 2026, 10:00:00 Fulana Ficticia assinou como contratante. Pontos de autenticacao",
        "09 out 2026, 11:00:00 Ciclano Ficticio assinou como testemunha. Pontos de autenticacao",
        "09 out 2026, 12:07:00 Processo de assinatura finalizado automaticamente. Motivo: ok.",
      ]),
      data_limite: await pdf([
        CAB,
        "10 set 2026, 10:00:00 Fulana Ficticia assinou como contratante. Pontos de autenticacao",
        "20 set 2026, 00:00:00 Processo de assinatura finalizado automaticamente. Motivo: data limite para assinatura foi atingida.",
      ]),
      data_limite_sem_assinaturas: await pdf([
        CAB,
        "20 set 2026, 00:00:00 Processo de assinatura finalizado automaticamente. Motivo: data limite para assinatura foi atingida.",
      ]),
      papel: await pdf(["CONTRATO DE EXCLUSIVIDADE FICTICIO. Sorocaba, 01 de outubro de 2026."]),
      falha: new Uint8Array([37, 80, 68, 70, 1, 2, 3]),
    };
    const out: Record<string, unknown> = {};
    for (const [nome, bytes] of Object.entries(casos)) {
      const reg = await lerRegistroNoServidor(bytes, hoje);
      const l = montarLeituraAuto({
        sha256: null,
        pdfLido: reg !== null,
        registro: reg,
        ia: IA as never,
      });
      out[nome] = {
        pdf_lido: l.pdf_lido,
        registro_lido: l.registro_lido,
        data_registro: l.data_registro,
        data_base: l.data_base,
        data_fonte: l.data_fonte,
        rodadas: l.rodadas,
        envelope_incompleto: l.envelope_incompleto,
      };
    }
    return Response.json({
      runtime: typeof navigator !== "undefined" ? navigator.userAgent : "?",
      out,
    });
  },
};
