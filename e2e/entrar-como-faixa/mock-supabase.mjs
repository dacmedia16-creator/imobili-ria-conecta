// Mock local de Supabase (GoTrue + PostgREST) para a faixa "Você está como…" (F5, t_23df8555).
// Dados 100% fictícios, sem rede externa. Um corretor ("Pessoa Sintética Faixa") cuja sessão está aberta por
// um líder; um usuário comum para o controle sem faixa. Responde o mínimo para o AppShell montar.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54396);
const ORG = "11111111-1111-4111-8111-111111111111";
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LIDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const users = {
  "tok-corretor": { id: CORRETOR, email: "corretor@example.test", nome: "Pessoa Sintética Faixa" },
  "tok-lider": { id: LIDER, email: "lider@example.test", nome: "Líder Sintético" },
};
const tables = {
  user_roles: [
    { organization_id: ORG, user_id: CORRETOR, role: "corretor" },
    { organization_id: ORG, user_id: LIDER, role: "gestor" },
  ],
  organization_members: [
    { organization_id: ORG, user_id: CORRETOR, ativo: true },
    { organization_id: ORG, user_id: LIDER, ativo: true },
  ],
  organizations: [
    {
      id: ORG,
      slug: "ficticia",
      nome: "Imobiliária Fictícia",
      status: "ativa",
      legacy_default: true,
    },
  ],
  profiles: [
    { id: CORRETOR, nome: users["tok-corretor"].nome, organization_id: ORG, ativo: true },
    { id: LIDER, nome: users["tok-lider"].nome, organization_id: ORG, ativo: true },
  ],
};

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
function filterRows(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (v.startsWith("eq.")) out = out.filter((r) => String(r[k]) === v.slice(3));
    else if (v.startsWith("in.(")) {
      const set = new Set(
        v
          .slice(4, -1)
          .split(",")
          .map((s) => s.replace(/^"|"$/g, "")),
      );
      out = out.filter((r) => set.has(String(r[k])));
    }
  }
  return out;
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    for await (const _ of req) void _;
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
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "is_active_user") return send(res, 200, true);
      // Início: formato mínimo que a tela lê (sem dados).
      if (fn === "metas_progresso") return send(res, 200, { corretor: [], equipes: [] });
      if (fn === "dashboard_stats") return send(res, 200, {});
      return send(res, 200, []);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = tables[table] ?? [];
      if (u && table === "user_roles") rows = rows.filter((r) => r.user_id === u.id);
      rows = filterRows(rows, url.searchParams);
      if ((req.headers.accept || "").includes("vnd.pgrst.object")) {
        if (rows.length !== 1) return send(res, 406, { code: "PGRST116", message: "no rows" });
        return send(res, 200, rows[0]);
      }
      return send(res, 200, rows, {
        "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}`,
      });
    }
    return send(res, 404, { message: "not found" });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT}`));
