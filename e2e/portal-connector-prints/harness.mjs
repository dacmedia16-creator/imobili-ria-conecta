// Harness LOCAL para prints de "Conecte seus portais" (t_c149cd68). Dados 100% fictícios; nenhum portal real.
// 1) Supabase falso (porta MOCK_PORT) com RLS simulada: só o admin vê/emite tickets.
// 2) Janela segura real (connector.mjs) com banco e docker falsos: o "navegador" é um contêiner já aberto em
//    página neutra (VNC_PORT); a "leitura" devolve N anúncios fictícios após alguns segundos.
// Uso: VNC_PORT=<porta do noVNC local> node e2e/portal-connector-prints/harness.mjs
import http from "node:http";
import { randomBytes } from "node:crypto";
import { createConnector } from "../../services/portal-connector/connector.mjs";

const MOCK_PORT = Number(process.env.MOCK_PORT || 54433);
const WIN_PORT = Number(process.env.WIN_PORT || 8188);
const VNC_PORT = Number(process.env.VNC_PORT || 0);
const APP = process.env.APP || "http://127.0.0.1:8133";
const FAKE_LISTINGS = Number(process.env.FAKE_LISTINGS || 794);
const ORG = "11111111-1111-4111-8111-111111111111";
const users = {
  "tok-admin": { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "admin@example.com", nome: "Admin Fictício", role: "admin" },
  "tok-corretor": { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", email: "corretor@example.com", nome: "Corretor Fictício", role: "corretor" },
};
const tickets = [
  { id: "t-old-1", portal: "imovelweb", status: "done", issued_at: new Date(Date.now() - 26 * 3600e3).toISOString(), completed_at: null, listings_updated: 721, token: null },
];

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
const pub = (t) => ({ id: t.id, portal: t.portal, status: t.status, issued_at: t.issued_at, completed_at: t.completed_at, listings_updated: t.listings_updated });

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const u = userFrom(req);
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!u) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, { id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: {}, user_metadata: { nome: u.nome } });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    if (url.pathname.startsWith("/functions/v1/")) return send(res, 200, { ok: true });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "owner_feedback_enabled") return send(res, 200, true);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "portal_login_issue") {
        if (u?.role !== "admin") return send(res, 403, { message: "Não autorizado" });
        tickets.filter((t) => t.portal === body._portal && ["issued", "claimed"].includes(t.status)).forEach((t) => (t.status = "revoked"));
        const token = randomBytes(32).toString("hex");
        tickets.unshift({ id: `t-${Date.now()}`, portal: body._portal, status: "issued", issued_at: new Date().toISOString(), completed_at: null, listings_updated: null, token });
        return send(res, 200, token);
      }
      if (fn === "portal_login_revoke") {
        const t = tickets.find((x) => x.id === body._id);
        if (u?.role === "admin" && t && ["issued", "claimed", "collecting"].includes(t.status)) t.status = "revoked";
        return send(res, 200, true);
      }
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const one = (req.headers.accept || "").includes("vnd.pgrst.object");
      let rows = [];
      if (table === "user_roles") rows = u ? [{ role: u.role, organization_id: ORG, user_id: u.id }] : [];
      if (table === "profiles") rows = u ? [{ id: u.id, nome: u.nome, ativo: true, organization_id: ORG, email: u.email }] : [];
      if (table === "organization_members") rows = u ? [{ organization_id: ORG, user_id: u.id, ativo: true }] : [];
      if (table === "organizations") rows = [{ id: ORG, slug: "ficticia", nome: "Imobiliária Fictícia", status: "ativa" }];
      if (table === "organization_modules") rows = [{ organization_id: ORG, module: "feedback_proprietario", enabled: true }];
      if (table === "portal_login_tickets") rows = u?.role === "admin" ? tickets.map(pub) : []; // RLS simulada
      if (one) return rows.length === 1 ? send(res, 200, rows[0]) : send(res, 406, { code: "PGRST116", message: "no rows" });
      return send(res, 200, rows, { "content-range": `0-${Math.max(rows.length - 1, 0)}/${rows.length}` });
    }
    return send(res, 404, { message: "not found" });
  })
  .listen(MOCK_PORT, "127.0.0.1", () => console.log(`mock supabase em ${MOCK_PORT}`));

// Janela segura com dependências falsas (nenhum portal é acessado).
const db = {
  async claim(token) {
    const t = tickets.find((x) => x.token && x.token === token && x.status === "issued");
    if (!t) throw new Error("403");
    t.status = "claimed";
    t.token = null;
    return { id: t.id, organization_id: ORG, portal: t.portal };
  },
  async finish(id, status) {
    const t = tickets.find((x) => x.id === id);
    if (t) t.status = status;
  },
  async ingest(id, _w, items) {
    const t = tickets.find((x) => x.id === id);
    if (!t || t.status !== "collecting") throw new Error("revogado");
    t.status = "done";
    t.listings_updated = items.length;
    t.completed_at = new Date().toISOString();
    return { ok: items.length, error: 0 };
  },
  async ticketStatus(id) {
    return tickets.find((x) => x.id === id)?.status ?? "revoked";
  },
};
const docker = {
  async start() {
    if (!VNC_PORT) throw new Error("VNC_PORT não definido");
    return { name: "harness", port: VNC_PORT };
  },
  async collect() {
    await new Promise((r) => setTimeout(r, Number(process.env.FAKE_COLLECT_MS || 6000)));
    return { online: FAKE_LISTINGS, items: Array.from({ length: FAKE_LISTINGS }, (_, i) => ({ code: `FICT-${i + 1}`, views: (i * 7) % 300, contacts: i % 5 })) };
  },
  async stop() {}, // o contêiner do harness não é parado aqui
};
const winOrigin = `http://127.0.0.1:${WIN_PORT}`;
const { server } = createConnector({ origin: winOrigin, appOrigin: new URL(APP).origin, allowedOrgs: [ORG] }, { docker, db });
server.listen(WIN_PORT, "127.0.0.1", () => console.log(`janela segura (harness) em ${winOrigin}`));
