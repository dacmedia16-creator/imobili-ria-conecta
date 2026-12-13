// Banco falso local para a prova visual do cartão Imovelweb (F3, t_5b6cc20a). Dados 100% fictícios, sem rede
// externa. Simula a RLS: portal_listing_snapshots (dono/gestor do liderado/admin) e portal_collection_runs
// (só admin pelo JWT; a chave de servidor fictícia lê tudo, como o supabaseAdmin da server function).
// Uso: MOCK_PORT=54470 CENARIO=normal|falha|vencido node e2e/feedback-imovelweb-390/mock-supabase.mjs
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54470);
const SERVICO = process.env.MOCK_SERVICE_KEY || "sb_secret_mock_ficticio";
let CENARIO = process.env.CENARIO || "normal";
const ORG = "11111111-1111-4111-8111-111111111111";
const users = {
  "tok-admin": {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    nome: "Admin Fictício",
    role: "admin",
  },
  "tok-gestor": {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    nome: "Gestora Fictícia",
    role: "gestor",
  },
  "tok-corretor": {
    id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    nome: "Corretor Fictício",
    role: "corretor",
  },
};
const DONO = users["tok-corretor"].id;
const COD = "630601001-12";
const dia = (n) =>
  new Date(Date.now() - n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

const base30 = (d) => ({
  window_kind: "last30",
  window_from: dia(d + 30),
  window_to: dia(d + 1),
  impressions: 1840,
  views: 55,
  contacts: 2,
  error: null,
});
const janelas = {
  views_180d: 416,
  impressions_180d: 9000,
  contacts_180d: 7,
  window_180_from: dia(184),
  window_180_to: dia(4),
  error_180d: null,
  views_total: 1231,
  impressions_total: 20000,
  contacts_total: 21,
  error_total: null,
};
const iw = (d) => ({
  organization_id: ORG,
  portal: "imovelweb",
  collected_on: dia(d),
  listing_code: COD,
  broker_id: DONO,
  ...base30(d),
  ...janelas,
});
const zap = (d) => ({
  organization_id: ORG,
  portal: "zap",
  collected_on: dia(d),
  listing_code: COD,
  broker_id: DONO,
  window_kind: "cumulative",
  window_from: null,
  window_to: null,
  impressions: null,
  views: 777,
  contacts: 9,
  error: null,
});
function dados() {
  // so30 (t_bb5100d2): leitura pela janela "Conecte seus portais", só com os 30 dias (153 / 5 contatos).
  if (CENARIO === "so30") {
    const nulas = Object.fromEntries(Object.keys(janelas).map((k) => [k, null]));
    return {
      snaps: [{ ...iw(1), ...nulas, views: 153, contacts: 5 }, zap(1)],
      runs: [],
      xml: false,
    };
  }
  // Variantes do mesmo imóvel (devolução 2): a de 4 dias + outra só lida há 9 ou 23 dias.
  // variante7 (devolução do ajuste 12/12): as duas válidas, 4 e 7 dias → soma 536 / 1.455, data mais antiga.
  if (CENARIO === "variante7" || CENARIO === "variante9" || CENARIO === "variante23") {
    const idade = CENARIO === "variante7" ? 7 : CENARIO === "variante9" ? 9 : 23;
    const outra = {
      ...iw(idade),
      listing_code: COD.replace("-", "x"),
      views_180d: 120,
      views_total: 224,
    };
    return {
      snaps: [iw(4), outra, zap(4)],
      runs: [
        {
          organization_id: ORG,
          portal: "imovelweb",
          collected_on: dia(4),
          status: "ok",
          message: null,
        },
      ],
      xml: false,
    };
  }
  if (CENARIO === "vencido")
    // Ativo no XML; última leitura do Imovelweb há 23 dias (fora do recorte de 22 dias da tela).
    return {
      snaps: [iw(23), zap(4)],
      runs: [
        {
          organization_id: ORG,
          portal: "imovelweb",
          collected_on: dia(23),
          status: "ok",
          message: null,
        },
      ],
      xml: true,
    };
  if (CENARIO === "falha")
    // Último snapshot bom há 4 dias; depois só portal_mark_failed (sem snapshot).
    return {
      snaps: [iw(4), zap(4)],
      runs: [
        {
          organization_id: ORG,
          portal: "imovelweb",
          collected_on: dia(4),
          status: "ok",
          message: null,
        },
        {
          organization_id: ORG,
          portal: "imovelweb",
          collected_on: dia(1),
          status: "failed",
          message: "Imovelweb: sessão caiu no Chrome 9224; Denis precisa entrar pelo VNC",
        },
      ],
      xml: false,
    };
  return {
    snaps: [iw(4), zap(4)],
    runs: [
      {
        organization_id: ORG,
        portal: "imovelweb",
        collected_on: dia(4),
        status: "ok",
        message: null,
      },
    ],
    xml: false,
  };
}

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
function filtrar(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    const i = v.indexOf(".");
    const op = v.slice(0, i);
    const alvo = v.slice(i + 1);
    const val = (r) => String(r[k] ?? "");
    if (op === "eq") out = out.filter((r) => val(r) === alvo);
    else if (op === "gte") out = out.filter((r) => val(r) >= alvo);
    else if (op === "lt") out = out.filter((r) => val(r) < alvo);
    else if (op === "like") out = out.filter((r) => val(r).startsWith(alvo.replace(/[%*]$/, "")));
    else if (op === "in") {
      const s = new Set(
        alvo
          .slice(1, -1)
          .split(",")
          .map((x) => x.replace(/^"|"$/g, "")),
      );
      out = out.filter((r) => s.has(val(r)));
    }
  }
  if ((params.get("order") || "").startsWith("collected_on.desc"))
    out = [...out].sort((a, b) => b.collected_on.localeCompare(a.collected_on));
  const lim = Number(params.get("limit") || 0);
  return lim ? out.slice(0, lim) : out;
}
const cols = (rows, sel) => {
  if (!sel || sel === "*") return rows;
  const cs = sel.split(",").map((c) => c.trim());
  return rows.map((r) => Object.fromEntries(cs.map((c) => [c, r[c] ?? null])));
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    for await (const _ of req) void _;
    if (url.pathname === "/__cenario") {
      CENARIO = url.searchParams.get("c") || CENARIO;
      return send(res, 200, { CENARIO });
    }
    const servico = req.headers.apikey === SERVICO && !userFrom(req);
    const u = userFrom(req);
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!u) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, {
        id: u.id,
        aud: "authenticated",
        role: "authenticated",
        email: `${u.role}@example.com`,
        app_metadata: {},
        user_metadata: { nome: u.nome },
      });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    const d = dados();
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      if (fn === "current_org_id") return send(res, 200, u ? ORG : null);
      if (fn === "owner_feedback_enabled") return send(res, 200, Boolean(u));
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "is_active_user") return send(res, 200, true);
      if (fn === "owner_feedback_can_edit") return send(res, 200, false);
      if (fn === "feedback_xml_base")
        return send(
          res,
          200,
          d.xml && u ? [{ code: COD, code_key: COD, broker_id: DONO, corretor_xml: null }] : [],
        );
      if (fn === "metas_progresso") return send(res, 200, { corretor: [], equipes: [] });
      if (fn === "dashboard_stats") return send(res, 200, {});
      return send(res, 200, []);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = [];
      // "Complete seu cadastro" (CompletarPerfil) não é da F3: sem leitura do perfil o componente libera a
      // tela (catch → liberado), então o mock recusa só essa leitura.
      if (table === "profiles" && (url.searchParams.get("select") || "").includes("avatar_url"))
        return send(res, 500, { message: "fora do escopo da prova" });
      if (table === "user_roles")
        rows = u ? [{ role: u.role, organization_id: ORG, user_id: u.id }] : [];
      if (table === "profiles")
        rows = Object.values(users).map((x) => ({
          id: x.id,
          nome: x.nome,
          ativo: true,
          organization_id: ORG,
          email: `${x.role}@example.com`,
        }));
      if (table === "organization_members")
        rows = u ? [{ organization_id: ORG, user_id: u.id, ativo: true }] : [];
      if (table === "organizations")
        rows = [
          {
            id: ORG,
            slug: "ficticia",
            nome: "Imobiliária Fictícia",
            status: "ativa",
            legacy_default: true,
          },
        ];
      if (table === "organization_modules")
        rows = [{ organization_id: ORG, module: "feedback_proprietario", enabled: true }];
      if (table === "portal_listing_snapshots")
        rows = u
          ? d.snaps.filter((r) => u.role === "admin" || r.broker_id === u.id || u.role === "gestor")
          : servico
            ? d.snaps
            : [];
      if (table === "portal_collection_runs") rows = servico || u?.role === "admin" ? d.runs : [];
      rows = cols(filtrar(rows, url.searchParams), url.searchParams.get("select"));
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
  .listen(PORT, "127.0.0.1", () => console.log(`mock supabase on ${PORT} cenario=${CENARIO}`));
