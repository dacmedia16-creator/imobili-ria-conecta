import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  ZIONTALK_TIMEOUT_MS,
  ZIONTALK_URL,
  avisosSuprimidosNoContexto,
  normalizePhone,
  paraWhatsapp,
} from "@/lib/sale-notifications.functions";
import { docsFinaisWhatsappLigado, mensagemFinal, nomeAnexoFinal } from "@/lib/locacao-finais";
import { assertSessaoPodeAgir } from "@/lib/impersonation-guard";

const BUCKET = "locacao-documentos";
const MAX_BYTES = 16 * 1024 * 1024;
const tipo = z.enum(["contrato_locacao", "contrato_adm", "laudo"]);
const revisao = z.string().uuid().nullable().optional();
const pastaFinais = (locacaoId: string) =>
  new RegExp(`^[0-9a-f-]{36}/${locacaoId}/finais/[0-9a-f-]{36}\\.pdf$`);

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/**
 * Preparação: RPC com a identidade autenticada e a revisão da aba → F2 reserva o upload → URL assinada.
 * A reserva segue num selo opaco até o registro, que consome e libera.
 */
export const prepararFinalLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ locacaoId: z.string().uuid(), tipo, revisao }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    const { prepararEnvioComReserva } = await import("@/lib/locacao-fronteira.server");
    const r = await prepararEnvioComReserva({
      user: context.supabase as unknown as SupabaseClient,
      rpc: "locacao_final_preparar",
      args: { _id: data.locacaoId, _tipo: data.tipo },
      locacaoId: data.locacaoId,
      revisao: data.revisao ?? null,
      ator: context.userId,
      falha: "Não foi possível preparar o documento.",
      valido: (p) => pastaFinais(data.locacaoId).test(p),
    });
    return { path: r.path, token: r.token, selo: r.selo };
  });

export const registrarFinalLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        locacaoId: z.string().uuid(),
        tipo,
        selo: z.string().min(20).max(2000),
        nome: z.string().min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    const { abrirSelo, concluirEnvioComReserva, FronteiraRecusada } =
      await import("@/lib/locacao-fronteira.server");
    const selo = await abrirSelo(data.selo, context.userId);
    // Caminho, ficha e reserva vêm só do selo; fora desta locação/pasta falha fechado antes do service_role.
    if (
      selo.l !== data.locacaoId ||
      selo.f !== "upload" ||
      !pastaFinais(data.locacaoId).test(selo.p)
    )
      throw new FronteiraRecusada();
    const user = context.supabase as unknown as SupabaseClient;
    const storage = (await admin()).storage.from(BUCKET);
    const { dados: result, revisao: revisaoFicha } = await concluirEnvioComReserva(
      selo,
      async (rev) => {
        // A RPC confere papel, etapa, caminho/objeto e tipo; o hash vem do arquivo, não do navegador.
        const { data: blob, error: e1 } = await storage.download(selo.p);
        if (
          e1 ||
          !blob ||
          blob.size < 5 ||
          blob.size > MAX_BYTES ||
          blob.type !== "application/pdf"
        )
          throw new Error("Envie um PDF válido de até 16 MB.");
        const bytes = await blob.arrayBuffer();
        if (new Uint8Array(bytes).slice(0, 5).toString() !== "37,80,68,70,45")
          throw new Error("O arquivo não parece ser um PDF.");
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        const hash = Array.from(new Uint8Array(digest), (x) =>
          x.toString(16).padStart(2, "0"),
        ).join("");
        let q = user.rpc("locacao_final_registrar", {
          _id: data.locacaoId,
          _tipo: data.tipo,
          _path: selo.p,
          _nome: data.nome,
          _sha256: hash,
        });
        if (rev) q = q.setHeader("x-locacao-revisao", rev);
        const { data: reg, error } = await q;
        if (error) throw new Error(error.message);
        const r = (reg ?? {}) as { id?: unknown; repetido?: unknown; revisao_ficha?: unknown };
        if (typeof r.id !== "string") throw new Error("Documento não registrado.");
        return { id: r.id, repetido: r.repetido === true, revisao_ficha: r.revisao_ficha };
      },
    );
    if (result.repetido) await storage.remove([selo.p]).catch(() => undefined);
    // A chamada automática é executada ANTES da resposta ao navegador: fechar a aba após o retorno não corta o envio.
    // O PDF continua guardado se a integração falhar; a chave própria, desligada por padrão, protege o envio real.
    let envio: ResultadoEnvio | null = null;
    let revisaoFinal = revisaoFicha;
    if (!result.repetido) {
      try {
        envio = await enviarFinalInterno(
          result.id,
          "auto",
          null,
          user,
          context.userId,
          revisaoFicha,
        );
        if (envio.revisao !== undefined) revisaoFinal = envio.revisao;
      } catch {
        envio = { desligado: false, enviados: 0, falhas: 1, semTelefone: 0 };
        // A cadeia terminou com falha: a aba recarrega, sem reusar a revisão.
        revisaoFinal = null;
      }
    }
    return {
      id: result.id,
      repetido: result.repetido,
      envio: envio && {
        desligado: envio.desligado,
        enviados: envio.enviados,
        falhas: envio.falhas,
        semTelefone: envio.semTelefone,
      },
      revisaoFicha: revisaoFinal,
    };
  });

/** Leitura interna do final: o banco confere quem vê (inclusive arquivada); bytes pelo servidor, sem URL. */
export const linkFinalLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ documentoId: z.string().uuid(), baixar: z.boolean().optional() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const user = context.supabase as unknown as SupabaseClient;
    const { data: doc, error } = await user.rpc("locacao_final_ver", { _doc: data.documentoId });
    if (error) throw new Error(error.message);
    const { path, nome } = (doc ?? {}) as { path?: unknown; nome?: unknown };
    if (typeof path !== "string" || !path) throw new Error("Documento indisponível.");
    const limpo =
      typeof nome === "string"
        ? nome
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^\w .()-]/g, "_") || "documento.pdf"
        : "documento.pdf";
    const { lerBytes } = await import("@/lib/locacao-fronteira.server");
    const r = await lerBytes(path, BUCKET);
    if (!r) throw new Error("Documento indisponível.");
    return { ...r, nome: limpo };
  });

type Reserva = {
  envio_id: string;
  destinatario: string;
  telefone: string;
  storage_path: string;
  tipo: "contrato_locacao" | "contrato_adm" | "laudo";
  codigo: string;
};

type ResultadoEnvio = {
  desligado: boolean;
  enviados: number;
  falhas: number;
  semTelefone: number;
  /** F2: sucessora confirmada pela liberação; null = recarregar; ausente = nada foi reservado. */
  revisao?: string | null;
};

/**
 * Trava separada dos avisos internos da locação. NUNCA habilitar sem teste controlado e autorização de Denis.
 * F2: com a trava ligada, reserva `assinatura` com a revisão da intenção ANTES de final_reservar, propaga a
 * sucessora como cabeçalho, consome (revalida) antes de cada transporte e libera também nas falhas.
 * Sem revisão da aba (legado sem ciclo), a reserva usa a revisão interna; nada sai sem reserva.
 */
async function enviarFinalInterno(
  documentoId: string,
  origem: "auto" | "reenvio",
  destinatario: "locatario" | "proprietario" | null,
  user: SupabaseClient,
  userId: string,
  revisaoIntencao: string | null,
): Promise<ResultadoEnvio> {
  if (!docsFinaisWhatsappLigado(process.env.LOCACAO_DOCS_FINAIS_WHATSAPP))
    return { desligado: true, enviados: 0, falhas: 0, semTelefone: 0 };
  const { data: doc, error } = await user.rpc("locacao_final_ver", { _doc: documentoId });
  if (error || !doc) throw new Error("Sem acesso ao documento.");
  if (await avisosSuprimidosNoContexto(user))
    return { desligado: true, enviados: 0, falhas: 0, semTelefone: 0 };
  const key = process.env.ZIONTALK_API_KEY;
  if (!key) return { desligado: true, enviados: 0, falhas: 0, semTelefone: 0 };
  const a = await admin();
  const fronteira = await import("@/lib/locacao-fronteira.server");
  // Ficha dona pelo caminho autorizado por final_ver (<org>/<locação>/finais/...); fora do formato falha fechado.
  const caminho = (doc as { path?: unknown }).path;
  const locacaoId = fronteira.fichaDoCaminho(typeof caminho === "string" ? caminho : "");
  const base = revisaoIntencao ?? (await fronteira.revisaoInterna(locacaoId));
  const reserva = await fronteira.reservar(locacaoId, "assinatura", base);
  let enviados = 0,
    falhas = 0;
  try {
    let q = a.rpc("locacao_final_reservar", {
      _doc: documentoId,
      _origem: origem,
      _destinatario: destinatario,
      _ator: userId,
    });
    if (reserva.revisao) q = q.setHeader("x-locacao-revisao", reserva.revisao);
    const { data: reservados, error: e2 } = await q;
    if (e2 || !Array.isArray(reservados))
      throw new Error("Não foi possível registrar a tentativa de envio.");
    for (const r of (reservados as Reserva[]).slice(0, 2)) {
      const phone = normalizePhone(r.telefone);
      let status: "enviado" | "falhou" | "incerto" = "incerto";
      let motivo: string | null = null;
      if (!phone || !/^55\d{10,11}$/.test(phone)) {
        status = "falhou";
        motivo = "telefone inválido";
      } else {
        // Revalida no uso: ficha ativa, não arquivada e no mesmo ciclo. Recusada = nada é transportado.
        let liberado = true;
        try {
          await fronteira.consumir(locacaoId, reserva.reserva);
        } catch {
          liberado = false;
          status = "falhou";
          motivo = "ficha indisponível";
        }
        if (liberado) {
          try {
            const { data: file, error: downloadError } = await a.storage
              .from(BUCKET)
              .download(r.storage_path);
            if (
              downloadError ||
              !file ||
              file.size < 5 ||
              file.size > MAX_BYTES ||
              file.type !== "application/pdf"
            )
              throw new Error("Arquivo indisponível");
            const form = new FormData();
            form.append("msg", paraWhatsapp(mensagemFinal(r.tipo)));
            form.append("mobile_phone", phone);
            // Nome genérico: não revelar dados pessoais do arquivo no texto nem no nome do anexo.
            form.append("attachments", file, nomeAnexoFinal(r.tipo));
            const response = await fetch(ZIONTALK_URL, {
              method: "POST",
              headers: { Authorization: `Basic ${btoa(`${key}:`)}` },
              body: form,
              signal: AbortSignal.timeout(ZIONTALK_TIMEOUT_MS),
            });
            status =
              response.status === 201 ? "enviado" : response.status >= 500 ? "incerto" : "falhou";
            if (status !== "enviado") motivo = `HTTP ${response.status}`;
          } catch (err) {
            // Download falhou antes do POST = falha certa; timeout/rede durante o POST = entrega incerta, sem retry.
            motivo =
              err instanceof Error && err.message === "Arquivo indisponível"
                ? "arquivo indisponível"
                : "rede ou timeout";
            status = motivo === "arquivo indisponível" ? "falhou" : "incerto";
          }
        }
      }
      const { error: concluirErro } = await a.rpc("locacao_final_concluir", {
        _envio: r.envio_id,
        _status: status,
        _erro: motivo,
      });
      if (concluirErro)
        throw new Error("Envio registrado, mas não foi possível atualizar o histórico.");
      if (status === "enviado") enviados++;
      else falhas++;
    }
  } catch (e) {
    // Drena também na falha, sem continuar a cadeia.
    await fronteira.liberar(locacaoId, reserva.reserva);
    throw e;
  }
  // Só devolve a sucessora quando o cabeçalho da intenção ainda é a versão exata.
  const sucessora = await fronteira.liberar(
    locacaoId,
    reserva.reserva,
    revisaoIntencao ? reserva.revisao : null,
  );
  return {
    desligado: false,
    enviados,
    falhas,
    semTelefone: 0,
    revisao: revisaoIntencao ? sucessora : null,
  };
}

export const enviarFinalLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        documentoId: z.string().uuid(),
        origem: z.literal("reenvio"),
        destinatario: z.enum(["locatario", "proprietario"]),
        revisao,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    const r = await enviarFinalInterno(
      data.documentoId,
      "reenvio",
      data.destinatario,
      context.supabase as unknown as SupabaseClient,
      context.userId,
      data.revisao ?? null,
    );
    return {
      desligado: r.desligado,
      enviados: r.enviados,
      falhas: r.falhas,
      semTelefone: r.semTelefone,
      revisaoFicha: r.revisao ?? null,
    };
  });
