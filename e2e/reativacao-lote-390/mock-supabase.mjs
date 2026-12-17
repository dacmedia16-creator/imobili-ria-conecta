// Supabase FALSO local para a jornada do lote da Reativação (t_fee4419c, F3b). Dados 100% fictícios.
// Estado do lote guardado aqui; GET /__mock/log devolve as chamadas; POST /__mock/set muda o cenário.
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 54399);
const ORG = "0b000000-0000-4000-8000-00000000000b";
export const DENIS = "b0000000-0000-4000-8000-000000000001";
const OPCOES = [
  {
    id: "a1000000-0000-4000-8000-00000000000a",
    nome: "Cliente A",
    data_arquivo: "2027-05-07T12:00:00Z",
  },
  {
    id: "a1000000-0000-4000-8000-00000000000b",
    nome: "Cliente B",
    data_arquivo: "2027-05-06T12:00:00Z",
  },
  {
    id: "a1000000-0000-4000-8000-00000000000c",
    nome: "Cliente C",
    data_arquivo: "2027-02-01T12:00:00Z",
  },
];
const MUITAS = Array.from({ length: 51 }, (_, i) => ({
  id: `a2000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  nome: `Cliente M${i + 1}`,
  data_arquivo: "2027-05-07T12:00:00Z",
}));
const tables = {
  user_roles: [{ organization_id: ORG, user_id: DENIS, role: "admin" }],
  organization_members: [{ organization_id: ORG, user_id: DENIS, ativo: true }],
  organizations: [
    { id: ORG, slug: "unica", nome: "Única Fictícia", status: "ativa", logo_path: null },
  ],
  profiles: [
    {
      id: DENIS,
      organization_id: ORG,
      nome: "Denis Fictício",
      ativo: true,
      avatar_url: null,
      data_nascimento: "1990-01-01",
      creci: "000000-F",
    },
  ],
  leads: [],
  lead_motivos_perda: [],
  lead_config: [],
  sales: [],
};
const base = {
  lote: null,
  total: 0,
  restantes: 0,
  bloqueados: 0,
  aceitos: 0,
  falhas: 0,
  inconclusivos: 0,
  comprometidos: 0,
  chips: [],
  estado: "selecao",
  proxima: null,
  motivos: {},
};
let cfg;
let lote;
let log;
function reset() {
  cfg = {
    atrasoA: 0,
    erroEstado: 0,
    erroPrevia: 0,
    perderResposta: false,
    titular: true,
    estadoForcado: null,
    desligado: false,
    excluidos: [],
    muitas: false,
  };
  lote = null;
  log = [];
}
reset();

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const estadoAtual = () => {
  if (cfg.desligado) return { ...base, estado: "desligado" }; // formato real: objeto completo, lote nulo
  if (cfg.estadoForcado) return { ...(lote ?? base), ...cfg.estadoForcado };
  return lote ?? base;
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204);
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    let corpo = "";
    for await (const ch of req) corpo += ch;
    if (url.pathname === "/__mock/log") return send(res, 200, log);
    if (url.pathname === "/__mock/reset") return (reset(), send(res, 200, {}));
    if (url.pathname === "/__mock/set")
      return (Object.assign(cfg, JSON.parse(corpo || "{}")), send(res, 200, cfg));
    if (url.pathname.startsWith("/auth/v1/user"))
      return send(res, 200, {
        id: DENIS,
        aud: "authenticated",
        role: "authenticated",
        email: "denis@example.test",
        app_metadata: {},
        user_metadata: {},
      });
    if (url.pathname.startsWith("/auth/v1/")) return send(res, 200, {});
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const fn = url.pathname.slice("/rest/v1/rpc/".length);
      const a = JSON.parse(corpo || "{}");
      if (fn === "lead_reativo_lote_previa") {
        const ids = a._ids ?? [];
        log.push({ fn: "previa", n: ids.length });
        if (cfg.erroPrevia > 0)
          return (cfg.erroPrevia--, send(res, 500, { code: "XX000", message: "falha simulada" }));
        if (!cfg.titular) return send(res, 403, { code: "42501", message: "acesso negado" });
        if (cfg.atrasoA && ids.length === 1 && ids[0] === OPCOES[0].id) await sleep(cfg.atrasoA);
        if (ids.length > 50) return send(res, 403, { code: "42501", message: "acesso negado" });
        const todas = cfg.muitas ? MUITAS : OPCOES;
        const validas = todas.filter((o) => !cfg.excluidos.includes(o.id));
        const sel = validas.filter((o) => ids.includes(o.id));
        const usados = lote?.comprometidos ?? 0;
        if (ids.length && sel.length !== ids.length)
          return send(res, 200, {
            opcoes: validas,
            exclusoes: {},
            selecionados: sel.map((o) => ({
              id: o.id,
              nome: o.nome,
              primeira: `Olá, ${o.nome}!`,
              lembrete: "Ainda posso ajudar?",
            })),
            saldo: 50 - usados,
            impedimento: "exclusao",
            revisao: null,
          });
        return send(res, 200, {
          opcoes: validas,
          exclusoes: { telefone: 1, historico: 2 },
          selecionados: sel.map((o) => ({
            id: o.id,
            nome: o.nome,
            primeira: `Olá, ${o.nome}! Você ainda procura um imóvel? Se preferir não receber, é só avisar.`,
            lembrete: "Ainda posso ajudar na busca?",
          })),
          saldo: 50 - usados,
          impedimento: sel.length ? null : "vazio",
          revisao: sel.length
            ? `rev-${sel
                .map((x) => x.id.slice(-1))
                .sort()
                .join("")}`
            : null,
        });
      }
      if (fn === "lead_reativo_lote_iniciar") {
        log.push({ fn: "iniciar", revisao: a._revisao });
        if (!cfg.titular) return send(res, 403, { code: "42501", message: "acesso negado" });
        if (!lote) {
          const total = log.filter((l) => l.fn === "previa").length ? 1 : 1;
          lote = {
            ...base,
            lote: "30000000-0000-4000-8000-000000000001",
            total,
            restantes: total,
            comprometidos: total,
            estado: "horario",
            proxima: "2027-05-10T12:00:00Z",
          };
        }
        if (cfg.perderResposta)
          return (
            (cfg.perderResposta = false),
            send(res, 500, { code: "XX000", message: "resposta perdida" })
          );
        return send(res, 200, lote);
      }
      if (fn === "lead_reativo_lote_estado") {
        log.push({ fn: "estado" });
        if (cfg.erroEstado > 0)
          return (cfg.erroEstado--, send(res, 500, { code: "XX000", message: "falha simulada" }));
        if (!cfg.titular) return send(res, 403, { code: "42501", message: "acesso negado" });
        return send(res, 200, estadoAtual());
      }
      if (fn === "lead_reativo_importar_estado")
        return send(res, 200, {
          pendentes: 120,
          elegiveis: 120,
          saldo: 50,
          ativo: false,
          importacao: null,
          ultima: null,
        });
      if (fn === "lead_reativo_sou_dono") return send(res, 200, true);
      if (fn === "lead_reativo_placar")
        return send(res, 200, {
          aptos_total: 300,
          importados: 8,
          enviados: 8,
          lembretes: 0,
          interesse: 2,
          nao_ou_sair: 0,
          sem_resposta: 6,
          faltam_falar: 300,
          falhas_envio: 0,
          no_reativo: 2,
          distribuidos: 0,
          visita_agendada: 0,
          proposta: 0,
          ganho: 0,
        });
      if (fn === "lead_reativo_pagina") return send(res, 200, []);
      if (["crm_enabled", "leads_enabled"].includes(fn)) return send(res, 200, true);
      if (fn === "lead_opcoes") return send(res, 200, { responsaveis: [], capturas: [] });
      if (fn === "current_org_id") return send(res, 200, ORG);
      if (["is_platform_super_admin", "exclusive_capture_enabled"].includes(fn))
        return send(res, 200, false);
      if (fn === "ficha_minha_situacao") return send(res, 200, { aplica: false });
      return send(res, 200, null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const t = url.pathname.slice("/rest/v1/".length);
      const rows = tables[t] ?? [];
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
