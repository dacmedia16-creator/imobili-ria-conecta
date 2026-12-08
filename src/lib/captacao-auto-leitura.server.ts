/**
 * Grava a leitura do contrato assinado do cadastro manual (t_5e4d5f24, F1). Só roda no servidor.
 * Identidade do documento (revisão 2 do PR #543): quem chama (extractSignedContract) passa o ID do documento e o
 * caminho ORIGINAIS — os mesmos que a RLS do próprio usuário resolveu antes de baixar — junto dos MESMOS bytes já
 * lidos pela IA. Aqui não há consulta nova nem segundo download: IA, SHA-256, registro e gravação são do mesmo
 * arquivo. A RPC (service_role) recusa se o documento foi substituído no meio da leitura (outro storage_path no
 * mesmo ID), então uma troca nunca recebe leitura velha.
 * Falha aqui nunca atrapalha o corretor: no modo "só registrar" a medição apenas fica sem leitura (o avaliador
 * marca "sem data"). Nenhum conteúdo do contrato vai para o log.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { montarLeituraAuto, sha256Hex } from "./captacao-auto-leitura";
import {
  registroAssinaturas,
  textoDoPdf,
  type RegistroAssinaturas,
} from "./clicksign-data-assinatura";
import type { SignedContractValues } from "./exclusive-captures-ai";

export type Gravar = (args: {
  captureId: string;
  documentId: string;
  storagePath: string;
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

/** Gravação real: service_role, a única com EXECUTE em exclusive_auto_gravar_leitura. */
const gravarComServico: Gravar = async ({ captureId, documentId, storagePath, json }) => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const { error } = await admin.rpc("exclusive_auto_gravar_leitura", {
    _capture: captureId,
    _doc: documentId,
    _path: storagePath,
    _json: json,
  });
  return { error };
};

export async function gravarLeituraAuto(
  args: {
    captureId: string;
    /** ID do documento 'assinado' resolvido pela RLS do usuário ANTES do download. */
    documentId: string;
    /** Caminho do arquivo de onde vieram os bytes (o mesmo da consulta acima). */
    storagePath: string;
    /** Os MESMOS bytes lidos para a IA. */
    bytes: Uint8Array;
    ia: SignedContractValues | null;
    hoje: string;
  },
  deps: {
    gravar?: Gravar;
    lerRegistro?: (bytes: Uint8Array, hoje: string) => Promise<RegistroAssinaturas | null>;
  } = {},
): Promise<{ ok: boolean }> {
  try {
    if (!args.documentId || !args.storagePath || !args.bytes?.length) return { ok: false };
    const ehPdf = /\.pdf$/i.test(args.storagePath);
    let pdf_lido: boolean | null = null;
    let registro: RegistroAssinaturas | null = null;
    if (ehPdf) {
      // Um leitor que quebra não pode derrubar a medição inteira: grava pdf_lido=false (sem data base).
      try {
        registro = await (deps.lerRegistro ?? lerRegistroNoServidor)(args.bytes, args.hoje);
      } catch {
        registro = null;
      }
      pdf_lido = registro !== null;
    }
    const leitura = montarLeituraAuto({
      sha256: await sha256Hex(args.bytes),
      pdfLido: pdf_lido,
      registro,
      ia: args.ia,
    });
    const { error } = await (deps.gravar ?? gravarComServico)({
      captureId: args.captureId,
      documentId: args.documentId,
      storagePath: args.storagePath,
      json: leitura as unknown as Record<string, unknown>,
    });
    if (error) {
      // Sem texto do banco no log: só o ID do documento.
      console.error(`leitura automática da captação não gravada (doc ${args.documentId})`);
      return { ok: false };
    }
    return { ok: true };
  } catch {
    console.error("leitura automática da captação falhou");
    return { ok: false };
  }
}
