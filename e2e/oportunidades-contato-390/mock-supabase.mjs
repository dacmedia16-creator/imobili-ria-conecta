// Supabase falso local (GoTrue + PostgREST) para a jornada do botão "Falar com o corretor" (F2 de
// Oportunidades, t_f58842a6) na ROTA real /oportunidades. Dados 100% fictícios, sem rede externa.
// - Usuário pelo `sub` do JWT; opportunity_viewer pela pessoa; tabelas só da organização pedida.
// - O telefone (profiles com select telefone) responde com atraso de ATRASO_MS (resposta lenta).
// - POST /__mock/modo {"falhaTelefone":true} faz a leitura do telefone falhar (erro do servidor).
// Uso: MOCK_PORT=54399 node e2e/oportunidades-contato-390/mock-supabase.mjs
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54399);
const ATRASO_MS = Number(process.env.ATRASO_MS || 1500);
const ORG = "0a000000-0000-4000-8000-00000000000a";
export const ANA = "a0000000-0000-4000-8000-000000000001";
const BRUNO = "a0000000-0000-4000-8000-000000000002";
const agora = Date.now();
const iso = (h) => new Date(agora - h * 3_600_000).toISOString();
const post = (o) => ({
  organization_id: ORG,
  tipo: "Casa",
  finalidade: "Venda",
  bairro: "Mangal",
  valor_min: null,
  valor_max: null,
  valor: null,
  ...o,
});
const tables = {
  opportunity_posts: [
    post({
      id: "c0000000-0000-4000-8000-000000000001",
      kind: "procura",
      valor_max: 1000000,
      corretor: "Ana Fictícia",
      texto: "Procuro casa 3 quartos no Mangal até 1 milhão",
      posted_at: iso(1),
      author_profile_id: ANA,
    }),
    post({
      id: "c0000000-0000-4000-8000-000000000010",
      kind: "oferta",
      valor: 900000,
      corretor: "Bruno Fictício",
      texto: "Casa à venda no Mangal, 3 dorms, R$ 900 mil",
      posted_at: iso(2),
      author_profile_id: BRUNO,
    }),
    post({
      id: "c0000000-0000-4000-8000-000000000013",
      kind: "oferta",
      valor: 850000,
      corretor: "Davi Fictício",
      texto: "Casa no Mangal 3 dorms, 850 mil",
      posted_at: iso(3),
      author_profile_id: null,
    }),
  ],
  exclusive_captures: [],
  opportunity_hidden_pairs: [],
  user_roles: [{ organization_id: ORG, user_id: ANA, role: "corretor" }],
  organization_members: [{ organization_id: ORG, user_id: ANA, ativo: true }],
  organizations: [
    { id: ORG, slug: "ficticia", nome: "Imobiliária Fictícia", status: "ativa", logo_path: null },
  ],
  profiles: [
    {
      id: ANA,
      organization_id: ORG,
      nome: "Ana Fictícia",
      ativo: true,
      telefone: "(15) 99999-0001",
      avatar_url: null,
      data_nascimento: "1990-01-01",
      creci: "000000-F",
    },
    {
      id: BRUNO,
      organization_id: ORG,
      nome: "Bruno Fictício",
      ativo: true,
      telefone: "(15) 99999-0002",
      avatar_url: null,
    },
  ],
};
const modo = { falhaTelefone: false };
const log = [];

function send(res, status, body, extra = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
    ...extra,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
function subDe(req) {
  const p = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").split(".");
  if (p.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(p[1], "base64url").toString()).sub ?? null;
  } catch {
    return null;
  }
}
function filtrar(rows, params) {
  let out = rows;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "offset", "columns"].includes(k)) continue;
    if (v.startsWith("eq.")) out = out.filter((r) => !(k in r) || String(r[k]) === v.slice(3));
    else if (v.startsWith("in.(")) {
      const set = new Set(
        v
          .slice(4, -1)
          .split(",")
          .map((s) => s.replace(/^"|"$/g, "")),
      );
      out = out.filter((r) => !(k in r) || set.has(String(r[k])));
    }
  }
  return out;
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    let corpo = "";
    for await (const ch of req) corpo += ch;
    if (url.pathname === "/__mock/log") return send(res, 200, log.splice(0));
    if (url.pathname === "/__mock/modo") {
      Object.assign(modo, JSON.parse(corpo || "{}"));
      return send(res, 200, modo);
    }
    const sub = subDe(req);
    const pessoa = sub === ANA ? ANA : null;
    if (url.pathname.startsWith("/auth/v1/user")) {
      if (!pessoa) return send(res, 401, { msg: "invalid jwt" });
      return send(res, 200, {
        id: ANA,
        aud: "authenticated",
        role: "authenticated",
        email: "ana@example.test",
        app_metadata: {},
        user_metadata: {},
      });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      log.push(`rpc ${fn}`);
      if (fn === "opportunities_enabled") return send(res, 200, true);
      if (fn === "opportunity_viewer")
        return send(res, 200, pessoa ? [{ org_id: ORG, is_staff: false }] : []);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      if (fn === "ficha_minha_situacao") return send(res, 200, { aplica: false });
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const tabela = url.pathname.slice("/rest/v1/".length);
      const select = url.searchParams.get("select") || "";
      const telefone = tabela === "profiles" && select.includes("telefone");
      if (telefone) {
        log.push("telefone");
        await new Promise((r) => setTimeout(r, ATRASO_MS));
        if (modo.falhaTelefone) return send(res, 500, { code: "XX000", message: "falha simulada" });
      }
      const rows = filtrar(tables[tabela] ?? [], url.searchParams);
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
