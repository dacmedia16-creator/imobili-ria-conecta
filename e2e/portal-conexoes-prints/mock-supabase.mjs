// Mock local de Supabase para os prints de "Conexões dos portais" (t_029b1996). Dados 100% fictícios,
// nenhuma chamada externa. Simula a RLS: só o admin recebe linhas de portal_connections.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54432);
const ORG = "11111111-1111-4111-8111-111111111111";
const users = {
  "tok-admin": {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    email: "admin@example.com",
    nome: "Admin Fictício",
    role: "admin",
  },
  "tok-corretor": {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    email: "corretor@example.com",
    nome: "Corretor Fictício",
    role: "corretor",
  },
};
const h = (n) => new Date(Date.now() - n * 3_600_000).toISOString();
const connections = [
  {
    portal: "zap",
    status: "disconnected",
    last_checked_at: h(2),
    last_read_at: h(330),
    listings_count: 794,
    expires_at: null,
    disconnected_at: h(2),
  },
  {
    portal: "imovelweb",
    status: "disconnected",
    last_checked_at: h(2),
    last_read_at: h(190),
    listings_count: 720,
    expires_at: null,
    disconnected_at: h(2),
  },
  {
    portal: "cliqueimudei",
    status: "connected",
    last_checked_at: h(2),
    last_read_at: h(20),
    listings_count: 686,
    expires_at: new Date(Date.now() + 9 * 3_600_000).toISOString(),
    disconnected_at: null,
  },
  {
    portal: "chavesnamao",
    status: "connected",
    last_checked_at: h(2),
    last_read_at: h(14),
    listings_count: 720,
    expires_at: null,
    disconnected_at: null,
  },
].map((c) => ({ organization_id: ORG, ...c }));

function send(res, status, body, extra = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
    "access-control-expose-headers": "content-range",
    ...extra,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
const userFrom = (req) => {
  const tok = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  for (const [k, u] of Object.entries(users)) if (tok.includes(k)) return u;
  return null;
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    for await (const _ of req);
    const u = userFrom(req);
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!u) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, {
        id: u.id,
        aud: "authenticated",
        role: "authenticated",
        email: u.email,
        app_metadata: {},
        user_metadata: { nome: u.nome },
      });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    if (url.pathname.startsWith("/functions/v1/")) return send(res, 200, { ok: true });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "owner_feedback_enabled") return send(res, 200, true);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const one = (req.headers.accept || "").includes("vnd.pgrst.object");
      let rows = [];
      if (table === "user_roles")
        rows = u ? [{ role: u.role, organization_id: ORG, user_id: u.id }] : [];
      if (table === "profiles")
        rows = u
          ? [{ id: u.id, nome: u.nome, ativo: true, organization_id: ORG, email: u.email }]
          : [];
      if (table === "organization_members")
        rows = u ? [{ organization_id: ORG, user_id: u.id, ativo: true }] : [];
      if (table === "organizations")
        rows = [{ id: ORG, slug: "ficticia", nome: "Imobiliária Fictícia", status: "ativa" }];
      if (table === "organization_modules")
        rows = [{ organization_id: ORG, module: "feedback_proprietario", enabled: true }];
      // RLS simulada: corretor/proprietário recebem lista vazia.
      if (table === "portal_connections") rows = u?.role === "admin" ? connections : [];
      if (one)
        return rows.length === 1
          ? send(res, 200, rows[0])
          : send(res, 406, { code: "PGRST116", message: "no rows" });
      return send(res, 200, rows, {
        "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`,
      });
    }
    return send(res, 404, { message: "not found" });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT}`));
