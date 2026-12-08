import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import {
  AI_READABLE_KINDS,
  buildCapturePrompt,
  buildSignedContractPrompt,
  sanitizeCaptureAi,
  sanitizeSignedContractAi,
} from "./exclusive-captures-ai";
import { AI_TIMEOUT_MESSAGE, AI_TIMEOUT_MS, isAiTimeoutError } from "./ai-timeout";
import { AI_UNAVAILABLE_MESSAGE, geminiHttpError, isAiUnavailableError } from "./ai-indisponivel";
import { reportAiUnavailableSafe } from "./ai-indisponivel.server";

const MODEL = "gemini-flash-latest";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

const Input = z.object({
  captureId: z.string().uuid(),
  storagePath: z.string().min(10).max(300),
  kind: z.enum(AI_READABLE_KINDS),
  scope: z.enum(["owner", "property"]),
});
const ContractInput = z.object({
  captureId: z.string().uuid(),
  storagePath: z.string().min(10).max(300),
});

type GeminiResponse = {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
};

function parseJson(text: string): Record<string, unknown> | null {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  for (const candidate of [t, t.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!candidate) continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        return parsed as Record<string, unknown>;
    } catch {
      // tenta o próximo formato
    }
  }
  return null;
}

type Supa = SupabaseClient;

/**
 * Baixa o documento pela RLS do próprio usuário (confere que é da captação e que ele enxerga) e
 * pergunta à mesma IA das Vendas (GEMINI_API_KEY, gemini-flash-latest). Uma nova tentativa em erro
 * 5xx ou JSON inválido. Nada do documento é gravado nem vai para o log.
 */
/** Documento baixado uma única vez: os mesmos bytes vão para a IA, para o SHA-256 e para o registro (F1). */
type ArquivoBaixado = { docId: string; storagePath: string; bytes: Uint8Array };

async function readWithGemini(
  supabase: Supa,
  args: { captureId: string; storagePath: string; kind?: string },
  system: string,
  prompt: string,
  maxOutputTokens: number,
  quem: { userId: string; origem: "captacao_documento" | "captacao_contrato" },
): Promise<
  | { ok: true; raw: Record<string, unknown>; arquivo: ArquivoBaixado }
  | {
      ok: false;
      error: string;
      timedOut?: boolean;
      aiUnavailable?: boolean;
      arquivo?: ArquivoBaixado;
    }
> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return { ok: false, error: "Leitura por IA não configurada" };

  let q = supabase
    .from("exclusive_documents")
    .select("id, kind, file_name, organization_id")
    .eq("capture_id", args.captureId)
    .eq("storage_path", args.storagePath);
  if (args.kind) q = q.eq("kind", args.kind);
  const { data: doc, error: docErr } = await q.maybeSingle();
  if (docErr || !doc) return { ok: false, error: "Documento não encontrado" };

  const { data: blob, error: dlErr } = await supabase.storage
    .from("exclusive-captures")
    .download(args.storagePath);
  if (dlErr || !blob) return { ok: false, error: "Falha ao baixar o documento" };

  const ext = (args.storagePath.split(".").pop() ?? "").toLowerCase();
  const mime =
    ext === "pdf"
      ? "application/pdf"
      : ext === "png"
        ? "image/png"
        : ext === "webp"
          ? "image/webp"
          : "image/jpeg";
  const arquivo: ArquivoBaixado = {
    docId: (doc as { id: string }).id,
    storagePath: args.storagePath,
    bytes: new Uint8Array(await blob.arrayBuffer()),
  };
  const b64 = Buffer.from(arquivo.bytes).toString("base64");

  const call = async () => {
    const res = await fetch(GEMINI_URL, {
      method: "POST",
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: b64 } }],
          },
        ],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens },
      }),
    });
    if (!res.ok) {
      // 402 (crédito) / 429 (cota) ganham código identificável; só 5xx repete.
      const err = geminiHttpError(res.status);
      throw Object.assign(err, { retry: err.retryable });
    }
    const json = (await res.json()) as GeminiResponse;
    const parsed = parseJson(json.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
    if (!parsed) throw Object.assign(new Error("Resposta inválida da IA"), { retry: true });
    return parsed;
  };

  try {
    try {
      return { ok: true, raw: await call(), arquivo };
    } catch (err) {
      // Tempo esgotado não repete: a tela libera e o corretor preenche manualmente.
      if (!(err as { retry?: boolean }).retry) throw err;
      return { ok: true, raw: await call(), arquivo };
    }
  } catch (err) {
    // Sem conteúdo do documento no log: só o código do erro.
    console.error(`leitura IA da captação falhou (doc ${doc.id}):`, (err as Error).message);
    if (isAiTimeoutError(err))
      return { ok: false, error: AI_TIMEOUT_MESSAGE, timedOut: true, arquivo };
    if (isAiUnavailableError(err)) {
      const d = doc as { id: string; organization_id?: string | null };
      if (d.organization_id)
        await reportAiUnavailableSafe({
          orgId: d.organization_id,
          userId: quem.userId,
          origem: quem.origem,
          code: err.aiUnavailable,
          httpStatus: err.httpStatus,
          documentId: d.id,
        });
      return { ok: false, error: AI_UNAVAILABLE_MESSAGE, aiUnavailable: true, arquivo };
    }
    return { ok: false, error: "Não foi possível ler o documento por IA", arquivo };
  }
}

/**
 * Lê um documento da captação com a mesma IA das Vendas e devolve SUGESTÕES de campos.
 * O acesso ao arquivo passa pelo RLS do próprio usuário; nada do documento é gravado.
 */
export const extractCaptureDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => Input.parse(input))
  .handler(async ({ data, context }) => {
    const res = await readWithGemini(
      context.supabase as unknown as Supa,
      data,
      "Você extrai dados de documentos brasileiros (RG, CPF, CNH, comprovantes, IPTU, matrícula de imóvel). Responda APENAS com JSON válido.",
      buildCapturePrompt(data.kind, data.scope),
      4096,
      { userId: context.userId, origem: "captacao_documento" },
    );
    if (!res.ok)
      return {
        ok: false as const,
        error: res.error,
        timedOut: res.timedOut === true,
        ...(res.aiUnavailable ? { aiUnavailable: true as const } : {}),
      };
    return { ok: true as const, values: sanitizeCaptureAi(res.raw, data.scope) };
  });

/**
 * Cadastro manual: lê o contrato de exclusividade JÁ ASSINADO (PDF ou foto) de uma vez — proprietários,
 * imóvel, prazo, comissão, foro e data de assinatura. Mesma IA/chave das Vendas; o resultado são
 * sugestões que o corretor confere. Se falhar, o preenchimento manual continua.
 */
export const extractSignedContract = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => ContractInput.parse(input))
  .handler(async ({ data, context }) => {
    const res = await readWithGemini(
      context.supabase as unknown as Supa,
      { ...data, kind: "assinado" },
      "Você extrai dados de contratos imobiliários brasileiros. Responda APENAS com JSON válido.",
      buildSignedContractPrompt(),
      8192,
      { userId: context.userId, origem: "captacao_contrato" },
    );
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    );
    return respostaContratoAssinado(res, { captureId: data.captureId, hoje: today });
  });

type ResultadoLeitura = Awaited<ReturnType<typeof readWithGemini>>;

/**
 * Resposta do extractSignedContract + medição da aprovação automática (t_5e4d5f24, F1 "medir"). Exportada para teste.
 * A medição grava a leitura no servidor (registro de assinaturas + IA) com o ID, o caminho e os MESMOS bytes que a
 * IA leu (sem segundo download nem nova consulta: a RPC recusa documento substituído no meio da leitura). Ela NUNCA
 * muda a resposta para a tela nem derruba a leitura: carregar o módulo, ler o PDF ou gravar pode falhar e a tela
 * recebe exatamente a resposta legada.
 */
export async function respostaContratoAssinado(
  res: ResultadoLeitura,
  args: { captureId: string; hoje: string },
  deps: { medir?: typeof import("./captacao-auto-leitura.server").gravarLeituraAuto } = {},
) {
  let values: ReturnType<typeof sanitizeSignedContractAi> | null = null;
  if (res.ok) values = sanitizeSignedContractAi(res.raw, args.hoje);
  if (res.arquivo) {
    try {
      const medir =
        deps.medir ?? (await import("./captacao-auto-leitura.server")).gravarLeituraAuto;
      await medir({
        captureId: args.captureId,
        documentId: res.arquivo.docId,
        storagePath: res.arquivo.storagePath,
        bytes: res.arquivo.bytes,
        ia: values,
        hoje: args.hoje,
      });
    } catch {
      // medição é telemetria: a resposta legada da leitura segue igual
    }
  }
  if (!res.ok)
    return {
      ok: false as const,
      error: res.error,
      timedOut: res.timedOut === true,
      ...(res.aiUnavailable ? { aiUnavailable: true as const } : {}),
    };
  // A tela recebe os mesmos campos de antes (os sinais da leitura ficam só no servidor).
  const { sinais: _sinais, ...paraTela } = values!;
  return { ok: true as const, values: paraTela };
}
