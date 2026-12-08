// Mock local de Supabase (GoTrue + PostgREST) para a jornada da busca de Vendas pelo nome do corretor
// (t_aef944a2). Dados 100% fictícios, sem rede externa. Um corretor logado; duas vendas: a dele e a
// compartilhada com a colega "Bvtk Colega Sintética" (captadora). A RPC da lista aplica a mesma regra da
// migration: casa por código ou pelo nome de algum corretor vinculado (≥ 2 caracteres).
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54398);
const ORG = "11111111-1111-4111-8111-111111111111";
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COLEGA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const users = {
  "tok-corretor": { id: CORRETOR, email: "corretor@example.test", nome: "Bvtk Corretor Teste" },
};
const perfis = { [CORRETOR]: "Bvtk Corretor Teste", [COLEGA]: "Bvtk Colega Sintética" };
const hoje = new Date();
const dia = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const venda = (id, codigo, corretores, valor) => ({
  id,
  status: "rascunho",
  valor_negociado: valor,
  imovel_id: codigo,
  codigo_interno: null,
  corretor_captador: null,
  corretor_vendedor: null,
  updated_at: `${dia}T12:00:00Z`,
  created_at: `${dia}T12:00:00Z`,
  corretor_id: CORRETOR,
  modalidade: "pronto",
  data_assinatura: null,
  midia: null,
  midia_outro_detalhe: null,
  pagamento_tipo: null,
  pagamento_banco: null,
  pagamento_correspondente: null,
  pagamento_oba: null,
  data_venda: dia,
  corretores_ids: corretores,
});
const vendas = [
  venda("aaaaaaaa-0000-4000-8000-000000000001", "FICT-SO-MINHA", [CORRETOR], 400000),
  venda("aaaaaaaa-0000-4000-8000-000000000002", "FICT-COMPARTILHADA", [COLEGA, CORRETOR], 650000),
];
const tables = {
  user_roles: [{ organization_id: ORG, user_id: CORRETOR, role: "corretor" }],
  organization_members: [{ organization_id: ORG, user_id: CORRETOR, ativo: true }],
  organizations: [
    {
      id: ORG,
      slug: "ficticia",
      nome: "Imobiliária Fictícia",
      status: "ativa",
      legacy_default: true,
    },
  ],
  profiles: Object.entries(perfis).map(([id, nome]) => ({
    id,
    nome,
    organization_id: ORG,
    ativo: true,
  })),
};
const log = [];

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
const casa = (v, q) => {
  const t = q.toLowerCase();
  if (v.imovel_id.toLowerCase().includes(t)) return true;
  return (
    t.length >= 2 && v.corretores_ids.some((id) => (perfis[id] || "").toLowerCase().includes(t))
  );
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    let body = "";
    for await (const ch of req) body += ch;
    const json = body
      ? (() => {
          try {
            return JSON.parse(body);
          } catch {
            return {};
          }
        })()
      : {};
    const u = userFrom(req);
    if (url.pathname === "/__mock/log") return send(res, 200, log.splice(0));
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
      if (fn.startsWith("list_vendas_comerciais_paginadas")) {
        const q = (json._q || "").trim();
        log.push(`${fn} q=${q ? "termo" : "vazio"}`);
        const rows = q ? vendas.filter((v) => casa(v, q)) : vendas;
        return send(res, 200, {
          rows,
          total_count: rows.length,
          total_valor: rows.reduce((s, v) => s + v.valor_negociado, 0),
        });
      }
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (fn === "is_platform_super_admin") return send(res, 200, false);
      return send(res, 200, []);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = filterRows(tables[table] ?? [], url.searchParams);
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
