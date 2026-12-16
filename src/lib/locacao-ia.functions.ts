import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AI_TIMEOUT_MS, isAiTimeoutError } from "@/lib/ai-timeout";
import { geminiHttpError, isAiUnavailableError } from "@/lib/ai-indisponivel";
import { reportAiUnavailableSafe } from "@/lib/ai-indisponivel.server";
import {
  promptDoDocumento,
  SISTEMA_IA,
  sugestoesDoDocumento,
  tipoDoItem,
  type ErroLeitura,
  type GrupoDoc,
} from "@/lib/locacao-ia";
import { assertSessaoPodeAgir } from "@/lib/impersonation-guard";

/**
 * Leitura de um documento da locação por IA (t_127811ca). MESMA IA e MESMA chave do módulo de Vendas
 * (GEMINI_API_KEY, gemini-flash-latest; chave no cabeçalho, nunca na URL), mesma regra de nova tentativa
 * (uma só, em 5xx ou JSON inválido) e mesmo aviso à plataforma quando a IA fica sem crédito/cota.
 *
 * 1) `locacao_leitura_preparar` com o login de quem clicou: o banco confere imobiliária, módulo, corretor, etapa
 *    e documento, e marca "IA lendo".
 * 2) O arquivo é baixado do bucket privado pela chave de serviço (o bucket não tem política para o navegador).
 * 3) A resposta da IA vira sugestões LIMPAS (locacao-ia.ts) e `locacao_leitura_gravar` (só service_role) preenche
 *    APENAS campo vazio. Nada do documento vai para o log: só o código do erro.
 * Se a IA falhar ou estiver fora do ar, o selo fica "IA falhou" e o corretor digita; a leitura nunca bloqueia.
 */
const MODEL = "gemini-flash-latest";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const BUCKET = "locacao-documentos";
const GRUPOS = new Set<GrupoDoc>([
  "locatario",
  "fiador",
  "proprietario",
  "caucao",
  "seguro_fianca",
  "outro",
]);

type GeminiResponse = {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  modelVersion?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
};

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export function lerJson(text: string): Record<string, unknown> | null {
  const t = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  for (const c of [t, t.match(/\{[\s\S]*\}/)?.[0]]) {
    if (!c) continue;
    try {
      const p: unknown = JSON.parse(c);
      if (p && typeof p === "object" && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      // tenta o próximo formato
    }
  }
  return null;
}

function mimeDe(path: string): string {
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  if (ext === "pdf") return "application/pdf";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

export type ResultadoLeitura = (
  | { ok: true; status: "ok"; preenchidos: number }
  | { ok: true; status: "sem_leitura" }
  | { ok: false; status: "falhou"; erro: ErroLeitura }
) & {
  /** F2: só a revisão confirmada pelo banco; null = a aba recarrega antes da próxima escrita. */
  revisaoFicha?: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOu = (v: unknown) => (typeof v === "string" && UUID_RE.test(v) ? v : null);

export const lerDocumentoLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ documentoId: z.string().uuid(), revisao: z.string().uuid().nullable().optional() })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<ResultadoLeitura> => {
    await assertSessaoPodeAgir(context);
    const user = context.supabase as unknown as SupabaseClient;
    const intencao = data.revisao ?? null;
    let qp = user.rpc("locacao_leitura_preparar", { _doc: data.documentoId });
    if (intencao) qp = qp.setHeader("x-locacao-revisao", intencao);
    const { data: prep, error } = await qp;
    if (error) throw new Error(error.message);
    const p = (prep ?? {}) as {
      path?: unknown;
      item?: unknown;
      grupo?: unknown;
      valores?: unknown;
      revisao_ficha?: unknown;
    };
    // Cadeia: preparar → (reserva IA) → gravar → liberar. Só a sucessora devolvida, nunca relida.
    let cabecalho: string | null = intencao ? uuidOu(p.revisao_ficha) : null;
    if (intencao && !cabecalho) throw new Error("Atualize a ficha antes de continuar.");
    const path = typeof p.path === "string" ? p.path : "";
    const item = typeof p.item === "string" ? p.item : "";
    const grupo: GrupoDoc = GRUPOS.has(p.grupo as GrupoDoc) ? (p.grupo as GrupoDoc) : "outro";
    const atuais: Record<string, string> = {};
    if (p.valores && typeof p.valores === "object")
      for (const [k, v] of Object.entries(p.valores as Record<string, unknown>))
        if (typeof v === "string") atuais[k] = v;
    if (!path || !item) throw new Error("Documento indisponível.");

    const sb = await admin();
    const gravar = async (
      status: "ok" | "falhou" | "sem_leitura",
      erro: ErroLeitura | null,
      sug = {},
    ) => {
      let q = sb.rpc("locacao_leitura_gravar", {
        _doc: data.documentoId,
        _uid: context.userId,
        _status: status,
        _erro: erro,
        _sugestoes: sug,
      });
      if (cabecalho) q = q.setHeader("x-locacao-revisao", cabecalho);
      const { data: g, error: e } = await q;
      if (e) throw new Error("Não foi possível registrar a leitura.");
      const r = (g ?? {}) as { preenchidos?: unknown; revisao_ficha?: unknown };
      cabecalho = cabecalho ? uuidOu(r.revisao_ficha) : null;
      return Number(r.preenchidos ?? 0) || 0;
    };
    // Legado (sem intenção): o JSON de retorno não muda.
    const fim = (r: ResultadoLeitura): ResultadoLeitura =>
      intencao ? { ...r, revisaoFicha: cabecalho } : r;

    const tipo = tipoDoItem(item);
    if (tipo === "outro") {
      await gravar("sem_leitura", null);
      return fim({ ok: true, status: "sem_leitura" });
    }

    const apiKey: string = process.env.GEMINI_API_KEY ?? "";
    if (!apiKey) {
      await gravar("falhou", "NAO_CONFIGURADA");
      return fim({ ok: false, status: "falhou", erro: "NAO_CONFIGURADA" });
    }

    // F2: reservar `ia` ANTES do download e da IA externa; consumir no uso; liberar também nas falhas.
    const fronteira = await import("@/lib/locacao-fronteira.server");
    const { fichaDoCaminho } = fronteira;
    const locacaoId = fichaDoCaminho(path);
    const reserva = await fronteira.reservar(
      locacaoId,
      "ia",
      cabecalho ?? (await fronteira.revisaoInterna(locacaoId)),
    );
    if (cabecalho) cabecalho = reserva.revisao;
    let resultado: ResultadoLeitura;
    try {
      resultado = await usarIa();
    } catch (e) {
      await fronteira.liberar(locacaoId, reserva.reserva);
      throw e;
    }
    const sucessora = await fronteira.liberar(locacaoId, reserva.reserva, cabecalho);
    cabecalho = cabecalho ? sucessora : null;
    return fim(resultado);

    async function usarIa(): Promise<ResultadoLeitura> {
      await fronteira.consumir(locacaoId, reserva.reserva);
      const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(path);
      if (dlErr || !blob) {
        await gravar("falhou", "FALHA");
        return { ok: false, status: "falhou", erro: "FALHA" };
      }
      const b64 = Buffer.from(await blob.arrayBuffer()).toString("base64");
      const prompt = promptDoDocumento(tipo, grupo, item);

      const chamar = async (): Promise<Record<string, unknown>> => {
        const t0 = Date.now();
        const res = await fetch(GEMINI_URL, {
          method: "POST",
          signal: AbortSignal.timeout(AI_TIMEOUT_MS),
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SISTEMA_IA }] },
            contents: [
              {
                role: "user",
                parts: [{ text: prompt }, { inline_data: { mime_type: mimeDe(path), data: b64 } }],
              },
            ],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 4096 },
          }),
        });
        if (!res.ok) {
          // Só o status: o corpo da resposta do Google não vai para log nem para o banco.
          const err = geminiHttpError(res.status);
          throw Object.assign(err, { retry: err.retryable });
        }
        const json = (await res.json()) as GeminiResponse;
        // Só números para medir custo (modelo resolvido, tokens, tempo); nenhum dado do documento.
        const u = json.usageMetadata ?? {};
        console.info(
          `leitura IA locação: tipo=${tipo} modelo=${String(json.modelVersion ?? "?").slice(0, 60)} ` +
            `entrada=${n(u.promptTokenCount)} saida=${n(u.candidatesTokenCount)} ` +
            `raciocinio=${n(u.thoughtsTokenCount)} total=${n(u.totalTokenCount)} ms=${Date.now() - t0}`,
        );
        const parsed = lerJson(json.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
        if (!parsed) throw Object.assign(new Error("Resposta inválida da IA"), { retry: true });
        return parsed;
      };

      let raw: Record<string, unknown>;
      try {
        try {
          raw = await chamar();
        } catch (err) {
          // Tempo esgotado e 402/429 não repetem na hora.
          if (!(err as { retry?: boolean }).retry) throw err;
          raw = await chamar();
        }
      } catch (err) {
        let erro: ErroLeitura = "FALHA";
        if (isAiTimeoutError(err)) erro = "TEMPO";
        else if (isAiUnavailableError(err)) {
          erro = err.aiUnavailable;
          const { data: doc } = await sb
            .from("locacao_documentos")
            .select("organization_id")
            .eq("id", data.documentoId)
            .maybeSingle();
          const org = (doc as { organization_id?: string } | null)?.organization_id;
          if (org)
            await reportAiUnavailableSafe({
              orgId: org,
              userId: context.userId,
              origem: "locacao_documento",
              code: err.aiUnavailable,
              httpStatus: err.httpStatus,
              documentId: data.documentoId,
            });
        }
        console.error(`leitura IA da locação falhou (doc ${data.documentoId}): ${erro}`);
        await gravar("falhou", erro);
        return { ok: false, status: "falhou", erro };
      }

      const sug = sugestoesDoDocumento(tipo, grupo, raw, atuais);
      const preenchidos = await gravar("ok", null, sug);
      return { ok: true, status: "ok", preenchidos };
    }
  });
