// Supabase FALSO local para a jornada "+ Novo lead" com Imóvel de interesse em texto (t_4ee24958; base: mock do
// t_d0b4389b). Dados 100% fictícios. MOCK_PAPEL=gestor|corretor define o papel da pessoa logada.
// Guarda os leads criados por rpc/lead_criar (com _funil e _imovel_interesse) e os devolve em GET /rest/v1/leads, para
// a rota /crm real mostrar o lead e o detalhe. GET /__mock/log devolve os payloads (chaves, funil, imóvel, captação).
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54398);
const PAPEL = process.env.MOCK_PAPEL === "gestor" ? "gestor" : "corretor";
const ORG = "0b000000-0000-4000-8000-00000000000b";
export const ANA = "b0000000-0000-4000-8000-000000000001";
const tables = {
  leads: [],
  user_roles: [{ organization_id: ORG, user_id: ANA, role: PAPEL }],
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
      avatar_url: null,
      data_nascimento: "1990-01-01",
      creci: "000000-F",
    },
  ],
  lead_motivos_perda: [],
  lead_config: [],
  sales: [],
};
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
    else if (v === "is.null") out = out.filter((r) => r[k] == null);
  }
  return out;
}

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    let corpo = "";
    for await (const ch of req) corpo += ch;
    if (url.pathname === "/__mock/log") return send(res, 200, log);
    const pessoa = subDe(req) === ANA ? ANA : null;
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
      if (fn === "lead_criar") {
        const a = JSON.parse(corpo || "{}");
        log.push({
          chaves: Object.keys(a).sort(),
          funil: a._funil ?? null,
          imovel: a._imovel_interesse ?? null,
          captura: a._capture_id ?? null,
        });
        if (!["venda", "captacao", "locacao"].includes(a._funil ?? "venda"))
          return send(res, 400, { code: "22023", message: "Funil invalido" });
        const id = `c0000000-0000-4000-8000-${String(tables.leads.length + 1).padStart(12, "0")}`;
        const agora = new Date().toISOString();
        tables.leads.push({
          id,
          organization_id: ORG,
          nome: a._nome,
          origem: a._origem,
          mensagem: a._mensagem,
          etapa: "novo",
          etapa_em: agora,
          responsavel_id: ANA,
          atribuido_em: agora,
          aceito_em: agora,
          created_at: agora,
          updated_at: agora,
          simulado: false,
          funil: a._funil ?? "venda",
          imovel_interesse: a._imovel_interesse ?? null,
          capture_id: null,
          captador_id: null,
          contato_liberado: true,
          arquivado_em: null,
          proximo_contato_em: null,
        });
        return send(res, 200, id);
      }
      if (fn === "lead_contatos")
        return send(
          res,
          200,
          tables.leads.map((l) => ({ id: l.id, telefone: "15900000000", email: null })),
        );
      if (["crm_enabled", "leads_enabled"].includes(fn)) return send(res, 200, true);
      // Uma captação fictícia: prova que a lista antiga NÃO aparece mais no diálogo mesmo havendo captações.
      if (fn === "lead_opcoes")
        return send(res, 200, {
          responsaveis: [{ id: ANA, nome: "Ana Fictícia" }],
          capturas: [
            { id: "cap-ficticia", tipo: "Casa", bairro: "Centro", captador: "Captador Fictício" },
          ],
        });
      if (fn === "lead_eventos_listar" || fn === "lead_eventos") return send(res, 200, []);
      if (fn === "lead_tarefas_resumo") return send(res, 200, []);
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (["is_platform_super_admin", "exclusive_capture_enabled"].includes(fn))
        return send(res, 200, false);
      if (fn === "ficha_minha_situacao") return send(res, 200, { aplica: false });
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const tabela = url.pathname.slice("/rest/v1/".length);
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
