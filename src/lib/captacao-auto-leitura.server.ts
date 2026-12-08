/**
 * Grava a leitura do contrato assinado do cadastro manual (t_5e4d5f24, F1). Só roda no servidor.
 * O vínculo documento↔captação é provado pela RLS do PRÓPRIO usuário; quem chama (extractSignedContract) passa
 * os MESMOS bytes já baixados para a IA — sem segundo download, o SHA-256 e o registro são deste mesmo arquivo.
 * A gravação usa service_role, a única que tem EXECUTE em exclusive_auto_gravar_leitura. Falha aqui nunca
 * atrapalha o corretor: no modo "só registrar" a medição apenas fica sem leitura (o avaliador marca "sem data").
 * Nenhum conteúdo do contrato vai para o log.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { montarLeituraAuto, sha256Hex } from "./captacao-auto-leitura";
import {
  registroAssinaturas,
  textoDoPdf,
  type RegistroAssinaturas,
} from "./clicksign-data-assinatura";
import type { SignedContractValues } from "./exclusive-captures-ai";

type Gravar = (args: {
  captureId: string;
  documentId: string;
  json: Record<string, unknown>;
}) => Promise<{ error: { message: string } | null }>;

/**
 * Leitor do registro de assinaturas no servidor. O pdfjs não tem Web Worker aqui: carregar o módulo do worker antes
 * define `globalThis.pdfjsWorker` e o pdfjs roda o "worker" no mesmo processo (sem import dinâmico de arquivo, que o
 * Worker da Cloudflare não faz). null = não deu para ler (a medição grava pdf_lido=false; nada quebra para o
 * corretor). Validado no runtime do Worker empacotado por scripts/captacao-auto/worker-leitura/.
 */
export async function lerRegistroNoServidor(
  bytes: Uint8Array,
  hoje: string,
): Promise<RegistroAssinaturas | null> {
  try {
    await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    const pdfjs = (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as Parameters<
      typeof textoDoPdf
    >[0];
    const texto = await textoDoPdf(pdfjs, bytes);
    return registroAssinaturas(texto, hoje);
  } catch {
    return null;
  }
}

export async function gravarLeituraAuto(
  supabase: SupabaseClient,
  args: {
    captureId: string;
    storagePath: string;
    ia: SignedContractValues | null;
    hoje: string;
    /** Os MESMOS bytes lidos para a IA (extractSignedContract); sem eles, baixa uma vez aqui. */
    bytes?: Uint8Array;
  },
  deps: {
    gravar?: Gravar;
    lerRegistro?: (bytes: Uint8Array, hoje: string) => Promise<RegistroAssinaturas | null>;
  } = {},
): Promise<{ ok: boolean }> {
  try {
    const { data: doc } = await supabase
      .from("exclusive_documents")
      .select("id")
      .eq("capture_id", args.captureId)
      .eq("storage_path", args.storagePath)
      .eq("kind", "assinado")
      .maybeSingle();
    if (!doc) return { ok: false };
    let bytes = args.bytes ?? null;
    if (!bytes) {
      const { data: blob } = await supabase.storage
        .from("exclusive-captures")
        .download(args.storagePath);
      if (!blob) return { ok: false };
      bytes = new Uint8Array(await blob.arrayBuffer());
    }
    const ehPdf = /\.pdf$/i.test(args.storagePath);
    let pdf_lido: boolean | null = null;
    let registro: RegistroAssinaturas | null = null;
    if (ehPdf) {
      // Um leitor que quebra não pode derrubar a medição inteira: grava pdf_lido=false (sem data base).
      try {
        registro = await (deps.lerRegistro ?? lerRegistroNoServidor)(bytes, args.hoje);
      } catch {
        registro = null;
      }
      pdf_lido = registro !== null;
    }
    const leitura = montarLeituraAuto({
      sha256: await sha256Hex(bytes),
      pdfLido: pdf_lido,
      registro,
      ia: args.ia,
    });
    const gravar: Gravar =
      deps.gravar ??
      (async ({ captureId, documentId, json }) => {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin as unknown as SupabaseClient;
        const { error } = await admin.rpc("exclusive_auto_gravar_leitura", {
          _capture: captureId,
          _doc: documentId,
          _json: json,
        });
        return { error };
      });
    const { error } = await gravar({
      captureId: args.captureId,
      documentId: (doc as { id: string }).id,
      json: leitura as unknown as Record<string, unknown>,
    });
    if (error) {
      console.error(
        `leitura automática da captação não gravada (doc ${(doc as { id: string }).id})`,
      );
      return { ok: false };
    }
    return { ok: true };
  } catch {
    console.error("leitura automática da captação falhou");
    return { ok: false };
  }
}
