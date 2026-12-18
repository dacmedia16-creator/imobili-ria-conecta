import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Link do cliente na PRÉ-APROVAÇÃO da locação (t_b2ce1207). Escopo próprio: as RPCs locacao_pre_link_* só leem a
// tabela locacao_pre_links e só valem com a locação na pré-análise; o link da Documentação (PR #316) não abre aqui
// e este não abre lá. Mesmo padrão de segurança: token de 256 bits do pgcrypto, banco guarda só o SHA-256,
// funções públicas apenas com service_role, limite por IP (hash do IP da Cloudflare com a chave do servidor).
const tokenSchema = z.string().regex(/^[0-9a-f]{64}$/);
const envelope = z.object({ token: tokenSchema });
const bucket = "locacao-documentos";

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

async function ipHash(): Promise<string | null> {
  // Somente o IP definido pela Cloudflare (não aceitar X-Forwarded-For do visitante).
  const ip = getRequest()?.headers.get("cf-connecting-ip");
  if (!ip || ip.length > 64) return null;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}:${ip}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type PreLinkResult = {
  ok: boolean;
  parte?: "locatario" | "fiador";
  status?: string;
  dados?: Record<string, string>;
  expira_em?: string;
  garantia?: string;
  pede_renda?: boolean;
  anexo_matricula?: boolean;
  /** t_e5abad95: caução — o locatário escolhe holerites/extratos e anexa de 1 a 3 arquivos. */
  pede_comprovante_renda?: boolean;
  /** Locatário PJ: opções da empresa (extratos ou balanço/DRE). */
  locatario_pj?: boolean;
  arquivos?: string[];
  faltando?: string[];
  path?: string;
  /** t_97233feb: arquivos ativos que o corretor já anexou no item (renda/matrícula); contam no limite de 3. */
  ja_anexados?: number;
  /** t_97233feb: nomes dos arquivos do link que não couberam no limite (só nomes). Vem no envio e ao reabrir o link enviado. */
  nao_aceitos?: string[];
  /** t_97233feb: quantos arquivos do link foram aceitos no envio. */
  aceitos?: number;
};
async function publico(
  nome: string,
  token: string,
  args: Record<string, unknown> = {},
): Promise<PreLinkResult> {
  const hash = await ipHash();
  if (!hash) return { ok: false };
  const { data, error } = await (
    await admin()
  ).rpc(nome, { _token: token, _ip_hash: hash, ...args });
  if (error) return { ok: false };
  return (data ?? { ok: false }) as PreLinkResult;
}

export const emitirLinkPreLocacao = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        locacaoId: z.string().uuid(),
        parte: z.enum(["locatario", "fiador"]),
        revisao: z.string().uuid().nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    // Revisão da aba por requisição (#4239); nunca relida no servidor nem repetida após 42501.
    let q = (context.supabase as unknown as SupabaseClient).rpc("locacao_pre_links_emitir", {
      _id: data.locacaoId,
      _parte: data.parte,
    });
    if (data.revisao) q = q.setHeader("x-locacao-revisao", data.revisao);
    const { data: r, error } = await q;
    if (error) throw new Error(error.message);
    const convite = r as { token?: string; expira_em?: string } | null;
    if (!convite?.token || !tokenSchema.safeParse(convite.token).success || !convite.expira_em)
      throw new Error("Convite indisponível.");
    return { token: convite.token, expiraEm: convite.expira_em };
  });

export const lerLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) => envelope.parse(input))
  .handler(async ({ data }) => publico("locacao_pre_link_ler", data.token));

export const salvarLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    envelope
      .extend({
        dados: z.record(z.string(), z.string().max(200)).refine((v) => Object.keys(v).length <= 10),
      })
      .parse(input),
  )
  .handler(async ({ data }) =>
    publico("locacao_pre_link_salvar", data.token, { _dados: data.dados }),
  );

export const prepararArquivoLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    envelope.extend({ ext: z.enum(["pdf", "jpg", "jpeg", "png", "webp"]) }).parse(input),
  )
  .handler(async ({ data }) => {
    const prep = await publico("locacao_pre_link_preparar", data.token, { _ext: data.ext });
    if (
      !prep.ok ||
      typeof prep.path !== "string" ||
      // Matrícula do fiador (pre-fiador/) ou comprovante de renda da caução (pre-locatario/, t_e5abad95).
      !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/pre-(fiador|locatario)\/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp)$/.test(
        prep.path,
      )
    )
      return { ok: false };
    // F2: o preparo já passou por pre_link_validar (ficha aberta); reservar antes de assinar.
    try {
      const f = await import("@/lib/locacao-fronteira.server");
      const s = await f.assinarEnvioPublico(
        f.fichaDoCaminho(prep.path),
        prep.path,
        await f.atorDoConvite(data.token),
      );
      return { ok: true, path: prep.path, token: s.token, selo: s.selo };
    } catch {
      return { ok: false };
    }
  });

/** Registro: o caminho vem do selo; consumir (ficha ativa, mesmo ciclo) → registrar → liberar sempre. */
export const registrarArquivoLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    envelope
      .extend({
        path: z.string().max(220),
        nome: z.string().min(1).max(200),
        selo: z.string().min(20).max(2000),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    try {
      const f = await import("@/lib/locacao-fronteira.server");
      const selo = await f.abrirSelo(data.selo, await f.atorDoConvite(data.token));
      if (selo.p !== data.path || selo.f !== "upload") return { ok: false };
      const { dados } = await f.concluirEnvioComReserva(selo, async () => {
        const r = await publico("locacao_pre_link_registrar", data.token, {
          _path: selo.p,
          _nome: data.nome,
        });
        if (!r.ok) throw new f.FronteiraRecusada();
        return r;
      });
      return dados;
    } catch {
      return { ok: false };
    }
  });

/** Upload falhou no navegador: drena a reserva do selo (mesmo token e caminho), sem registrar. */
export const descartarArquivoLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    envelope.extend({ path: z.string().max(220), selo: z.string().min(20).max(2000) }).parse(input),
  )
  .handler(async ({ data }) => {
    try {
      const f = await import("@/lib/locacao-fronteira.server");
      await f.descartarEnvioPublico(data.token, data.path, data.selo);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

export const enviarLinkPreLocacao = createServerFn({ method: "POST" })
  .validator((input: unknown) => envelope.parse(input))
  .handler(async ({ data }) => publico("locacao_pre_link_enviar", data.token));
