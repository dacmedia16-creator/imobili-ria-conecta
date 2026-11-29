import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { checarPorta, segredoIgual, type Satelite } from "./logic.ts";

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
// verify_jwt=false: autenticação pelo segredo já usado na sincronização (ESTUDO/VISITA_SYNC_SECRET).
// Nunca devolve dados de usuários; apenas permitido/erro genérico. Nenhum CORS.
Deno.serve(async (req) => {
  if (req.method !== "POST") return resp({ error: "method_not_allowed" }, 405);
  const raw = await req.text();
  if (raw.length > 1024) return resp({ error: "invalid_body" }, 400);
  let body: unknown;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return resp({ error: "invalid_body" }, 400);
  }
  const pedido = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const satelite = pedido.satelite;
  if (satelite !== "estudo" && satelite !== "visita") return resp({ error: "invalid_body" }, 400);
  const segredo =
    satelite === "estudo" ? Deno.env.get("ESTUDO_SYNC_SECRET") : Deno.env.get("VISITA_SYNC_SECRET");
  if (!segredoIgual(req.headers.get("x-porta-secret"), segredo))
    return resp({ error: "unauthorized" }, 401);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    typeof pedido.sub !== "string" ||
    pedido.sub.length > 160 ||
    typeof pedido.email !== "string" ||
    pedido.email.length > 320 ||
    !pedido.email.includes("@") ||
    typeof pedido.org !== "string" ||
    (pedido.org !== "platform" && !uuid.test(pedido.org))
  ) {
    return resp({ error: "invalid_body" }, 400);
  }
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !service) return resp({ error: "verification_unavailable" }, 503);
  const admin = createClient(url, service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const result = await checarPorta(admin, {
      satelite: satelite as Satelite,
      sub: pedido.sub,
      email: pedido.email.trim().toLowerCase(),
      org: pedido.org,
    });
    return resp(result.status === 200 ? { allowed: true } : { error: result.error }, result.status);
  } catch {
    return resp({ error: "verification_unavailable" }, 503);
  }
});
