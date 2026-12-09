// Mock local de Supabase para medir os avisos de prazo do contrato (F3 v2, t_64a1823a) no Chrome.
// Dados 100% fictícios (@example.com); nenhuma chamada externa. Hoje do "banco" = dia de SP real.
// Usuários: admin e gestor (logins) + 5 corretores com 60/70/40 e prazos variados.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54451);
const ORG = "11111111-1111-4111-8111-111111111111";
const id = (n) => `c0000000-0000-4000-8000-0000000000${n}`;
const logins = {
  "tok-admin": { id: id(90), email: "admin@example.com", nome: "Admin Fictício", role: "admin" },
  "tok-gestor": {
    id: id(91),
    email: "gestor@example.com",
    nome: "Gestor Fictício",
    role: "gestor",
  },
};
const hojeSp = () => {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const v = (t) => p.find((x) => x.type === t).value;
  return `${v("year")}-${v("month")}-${v("day")}`;
};
const mais = (iso, d) => {
  const [y, m, dd] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, dd + d)).toISOString().slice(0, 10);
};
// [id, nome, percentual, dias até o prazo (null = sem prazo)]
const CORRETORES = [
  [id(41), "Ana Trinta Fictícia", 70, 12],
  [id(42), "Beto Sessenta Fictício", 60, 45],
  [id(43), "Carla Vencida Fictícia", 70, -3],
  [id(44), "Davi Quarenta Fictício", 40, null],
  [id(45), "Eva Sem Prazo Fictícia", 60, null],
];
const aviso = (pct, dias) =>
  pct !== 60 && pct !== 70
    ? null
    : dias === null
      ? null
      : dias < 0
        ? "vencido"
        : dias <= 30
          ? "aviso_30"
          : dias <= 60
            ? "aviso_60"
            : null;
const pessoas = [
  ...Object.values(logins),
  ...CORRETORES.map(([i, nome]) => ({
    id: i,
    nome,
    email: `${i.slice(-2)}@example.com`,
    role: "corretor",
  })),
];
const calls = [];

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
  for (const [k, u] of Object.entries(logins)) if (tok.includes(k)) return u;
  if (tok.includes("mock-service-key") || (req.headers.apikey || "").includes("mock-service-key"))
    return { id: null, role: "service" };
  return null;
};
const profile = (u) => ({
  id: u.id,
  nome: u.nome,
  email: u.email,
  telefone: "(15) 99123-4567",
  ativo: true,
  avatar_url: null,
  remax_id: null,
  organization_id: ORG,
  pagina_pessoal_url: null,
  instagram_url: null,
});

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    for await (const _ of req);
    const u = userFrom(req);
    if (url.pathname === "/__mock/calls") return send(res, 200, calls);
    if (url.pathname === "/__mock/reset") return ((calls.length = 0), send(res, 200, { ok: true }));
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!u || !u.id) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, {
        id: u.id,
        aud: "authenticated",
        role: "authenticated",
        email: u.email,
        created_at: "2026-01-01T00:00:00Z",
        app_metadata: {},
        user_metadata: { nome: u.nome },
      });
    }
    if (url.pathname.startsWith("/auth/v1/admin/users")) return send(res, 200, { users: [] });
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    if (url.pathname.startsWith("/functions/v1/")) return send(res, 200, { ok: true });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      calls.push({ fn, by: u?.role ?? null });
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "platform_current_org") return send(res, 200, null);
      if (fn === "exclusive_capture_enabled") return send(res, 200, true);
      if (fn === "exclusive_profile_registration") return send(res, 200, []);
      if (fn === "contratos_corretores_listar") {
        if (!["admin", "super_admin", "staff"].includes(u?.role))
          return send(res, 403, { code: "42501", message: "42501" });
        const hoje = hojeSp();
        const corretores = CORRETORES.map(([i, nome, pct, dias]) => {
          const prazo = dias === null ? null : mais(hoje, dias);
          return {
            user_id: i,
            nome,
            equipes: [],
            data_contrato: "2025-01-10",
            prazo_meses: 12,
            pendente: false,
            percentual: pct,
            prazo_final: prazo,
            aviso_prazo: aviso(pct, dias),
            sem_percentual: false,
            sem_prazo_final: (pct === 60 || pct === 70) && prazo === null,
            sem_data_inicio: false,
          };
        });
        return send(res, 200, {
          hoje,
          imobiliaria: "Imobiliária Fictícia",
          equipes_opcoes: [],
          corretores,
        });
      }
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const one = (req.headers.accept || "").includes("vnd.pgrst.object");
      const eqId = (url.searchParams.get("id") || url.searchParams.get("user_id") || "").replace(
        /^eq\./,
        "",
      );
      const todos = ["admin", "service", "gestor"].includes(u?.role);
      let rows = [];
      if (table === "user_roles") {
        rows = (todos ? pessoas : u ? [u] : []).map((x) => ({
          role: x.role,
          organization_id: ORG,
          user_id: x.id,
          notificar_whatsapp: true,
          notificar_toda_atualizacao: true,
        }));
        if (eqId) rows = rows.filter((r) => r.user_id === eqId);
      }
      if (table === "profiles") {
        rows = (todos ? pessoas : u ? [u] : []).map(profile);
        if (eqId) rows = rows.filter((r) => r.id === eqId);
      }
      if (table === "organization_members")
        rows = (todos ? pessoas : u ? [u] : []).map((x) => ({
          organization_id: ORG,
          user_id: x.id,
          ativo: true,
          participa_sessenta: false,
        }));
      if (table === "organizations")
        rows = [{ id: ORG, slug: "ficticia", nome: "Imobiliária Fictícia", status: "ativa" }];
      if (table === "teams" && u?.role === "gestor")
        rows = [
          {
            id: "e0000000-0000-4000-8000-000000000001",
            nome: "Equipe Fictícia",
            lider_id: u.id,
            parent_team_id: null,
          },
        ];
      if (table === "team_members" && u?.role === "gestor")
        rows = CORRETORES.map(([i]) => ({
          membro_id: i,
          team_id: "e0000000-0000-4000-8000-000000000001",
        }));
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
