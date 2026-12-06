import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { TETO_CORPO_PADRAO, lerJsonLimitado } from "../_shared/ler-corpo.ts";
import { handleVendasReais } from "./core.ts";

// Servidor-para-servidor (Worker do Estudo de Mercado -> esta função). Sem CORS de propósito:
// navegador nenhum deve chamar esta rota. Chave por imobiliária no header x-estudo-vendas-key.
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}

function getPresentedToken(req: Request): string {
  const direct = req.headers.get("x-estudo-vendas-key");
  if (direct) return direct.trim();
  const authorization = req.headers.get("authorization") ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return response({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceRoleKey) return response({ error: "function_not_configured" }, 503);

  // Teto de 64 KB: os maiores corpos legítimos têm poucos KB (ver PR do A2-02).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mesmo tipo que req.json() devolvia
  const lido = await lerJsonLimitado<any>(req, TETO_CORPO_PADRAO, {});
  if (!lido.ok) return response(lido.body, lido.status);
  const body = lido.json;
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const result = await handleVendasReais(admin, getPresentedToken(req), body);
  return response(result.body, result.status);
});
