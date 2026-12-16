import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertSessaoPodeAgir } from "@/lib/impersonation-guard";

/**
 * F2 · Registro de arquivo enviado com reserva (fronteira de efeitos). O navegador devolve só o selo opaco
 * recebido no preparo; caminho, ficha e reserva saem do selo, nunca do corpo da requisição.
 * consumir (ficha ativa, não arquivada, mesmo ciclo) → RPC de registro com o login de quem clicou e a
 * sucessora da reserva em x-locacao-revisao → liberar, também na falha.
 */
const UUID = z.string().uuid();
const nome = z.string().min(1).max(200);
const entrada = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("documento"), item: z.string().min(1).max(200), nome }),
  z.object({
    tipo: z.literal("anexo"),
    anexo: z.enum(["apolice", "loft_termos"]),
    nome,
    numero: z.string().max(80).nullable(),
  }),
  z.object({
    tipo: z.literal("minuta"),
    nome,
    origem: z.enum(["anexo", "gerada"]),
    modelo: z.object({ chave: z.string().min(1).max(80), versao: z.number().int() }).nullable(),
  }),
  z.object({
    tipo: z.literal("texto_guardar"),
    nome,
    revisaoBase: z.number().int(),
    hashAtual: z.string().max(128),
    dadosAtuais: z.record(z.string(), z.string().max(2000)),
    confirmaTrava: z.boolean(),
    conferiDados: z.boolean(),
  }),
  z.object({
    tipo: z.literal("texto_guardar_gerada"),
    nome,
    modelo: z.object({ chave: z.string().min(1).max(80), versao: z.number().int() }),
    conteudo: z.unknown(),
    hash: z.string().max(128),
    dados: z.record(z.string(), z.string().max(2000)),
  }),
]);
export type RegistroEnvio = z.infer<typeof entrada>;
const pasta: Record<z.infer<typeof entrada>["tipo"], RegExp> = {
  documento: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z]+$/,
  anexo: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/anexos\/[0-9a-f-]{36}\.[a-z]+$/,
  minuta: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/minutas\/[0-9a-f-]{36}\.[a-z]+$/,
  texto_guardar: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/minutas\/[0-9a-f-]{36}\.[a-z]+$/,
  texto_guardar_gerada: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/minutas\/[0-9a-f-]{36}\.[a-z]+$/,
};

function chamada(
  e: z.infer<typeof entrada>,
  id: string,
  path: string,
): [string, Record<string, unknown>] {
  switch (e.tipo) {
    case "documento":
      return [
        "locacao_documento_registrar",
        { _id: id, _item: e.item, _path: path, _nome: e.nome },
      ];
    case "anexo":
      return [
        "locacao_anexo_registrar",
        { _id: id, _tipo: e.anexo, _path: path, _nome: e.nome, _numero: e.numero?.trim() || null },
      ];
    case "minuta":
      return [
        "locacao_minuta_registrar",
        {
          _id: id,
          _path: path,
          _nome: e.nome,
          _origem: e.origem,
          ...(e.modelo ? { _modelo_chave: e.modelo.chave, _modelo_versao: e.modelo.versao } : {}),
        },
      ];
    case "texto_guardar":
      return [
        "locacao_texto_guardar",
        {
          _id: id,
          _revisao_base: e.revisaoBase,
          _path: path,
          _nome: e.nome,
          _hash_atual: e.hashAtual,
          _dados_atuais: e.dadosAtuais,
          _confirma_trava: e.confirmaTrava,
          _conferi_dados: e.conferiDados,
        },
      ];
    case "texto_guardar_gerada":
      return [
        "locacao_texto_guardar_gerada",
        {
          _id: id,
          _path: path,
          _nome: e.nome,
          _modelo_chave: e.modelo.chave,
          _modelo_versao: e.modelo.versao,
          _conteudo: e.conteudo,
          _hash: e.hash,
          _dados: e.dados,
        },
      ];
  }
}

/**
 * Envio abandonado (upload falhou no navegador): drena a reserva do selo, sem registrar nada.
 * Selo de outra pessoa, vencido ou adulterado falha fechado; a reserva já drenada não muda nada.
 */
export const descartarEnvioLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ locacaoId: UUID, selo: z.string().min(20).max(2000) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    const { abrirSelo, liberar, FronteiraRecusada } =
      await import("@/lib/locacao-fronteira.server");
    const selo = await abrirSelo(data.selo, context.userId);
    if (selo.l !== data.locacaoId) throw new FronteiraRecusada();
    await liberar(selo.l, selo.r);
    return { ok: true };
  });

export const registrarEnvioLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ locacaoId: UUID, selo: z.string().min(20).max(2000), registro: entrada })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertSessaoPodeAgir(context);
    const { abrirSelo, concluirEnvioComReserva, FronteiraRecusada } =
      await import("@/lib/locacao-fronteira.server");
    const selo = await abrirSelo(data.selo, context.userId);
    if (selo.l !== data.locacaoId || selo.f !== "upload" || !pasta[data.registro.tipo].test(selo.p))
      throw new FronteiraRecusada();
    const user = context.supabase as unknown as SupabaseClient;
    const [rpc, args] = chamada(data.registro, selo.l, selo.p);
    const { dados, revisao } = await concluirEnvioComReserva(selo, async (rev) => {
      let q = user.rpc(rpc, args);
      if (rev) q = q.setHeader("x-locacao-revisao", rev);
      const { data: r, error } = await q;
      if (error) throw new Error(error.message);
      return (r ?? {}) as Record<string, unknown>;
    });
    return {
      id: typeof dados.id === "string" ? dados.id : null,
      versao: typeof dados.versao === "number" ? dados.versao : null,
      revisao: typeof dados.revisao === "number" ? dados.revisao : null,
      revisaoFicha: revisao,
    };
  });
