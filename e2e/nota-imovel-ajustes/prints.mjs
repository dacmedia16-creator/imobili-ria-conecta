// Prints antes/depois dos ajustes da Nota do imóvel (cartão t_4e14c8ed) no Google Chrome headless, a 390 px e a
// 1280 px, na ROTA VIVA (vite dev + AppShell real). Banco Supabase fictício neste próprio script (só 127.0.0.1;
// rede externa bloqueada no Chrome). Dados 100% fictícios. Saída: só nomes de arquivo e medidas.
//
// Cenas:
//   selo      — /minha-carreira como corretor: captação SEM anúncio (provisória) + uma com anúncio.
//   gestor    — /feedback como gestor líder lendo a captação do liderado (card só leitura).
//   t4        — /feedback como corretor dono, plano em 20,01% (perto do corte de 20%).
//   captacao  — /exclusividades/$id da captação SEM anúncio, como corretor dono (só existe depois).
//
// Uso: RAIZ=<repo com node_modules> OUT=<pasta> ROTULO=antes|depois [CENAS=selo,gestor,t4,captacao] node prints.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const RAIZ = process.env.RAIZ;
const OUT = process.env.OUT;
const ROTULO = process.env.ROTULO || "depois";
const CENAS = (process.env.CENAS || "selo,gestor,t4,captacao").split(",");
if (!RAIZ || !OUT) {
  console.error("faltam RAIZ ou OUT");
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- fixtures
const ORG = "0a000000-0000-4000-8000-00000000000a";
const DONO = "a0000000-0000-4000-8000-000000000005";
const GESTOR = "a0000000-0000-4000-8000-000000000003";
const PAPEL = { [DONO]: "corretor", [GESTOR]: "gestor" };
const CAP_COM = "c0000000-0000-4000-8000-0000000000c1"; // com anúncio ligado
const CAP_SEM = "c0000000-0000-4000-8000-0000000000c2"; // sem anúncio ligado
const COD = "630601001-12";
const notaBase = (id, imovel) => ({
  capture_id: id,
  status: "aprovada",
  imovel,
  signed_on: "2026-09-03",
  dias_gestao: 100,
  prazo_contrato_dias: 180,
  leads30: 0,
  contatos_portal30: 2,
  contatos_portal_confirmado: true,
  visitas30: 1,
  propostas30: 0,
  plano_pontos_feitos_vencidos: 10,
  plano_pontos_vencidos: 100,
  plano_acoes_vencidas: 10,
  plano_acoes_feitas_vencidas: 1,
  plano_essenciais_atrasadas: 0,
  t3_posicao_preco: null,
  t3_em: null,
  t5_posicionamento: null,
  t5_em: null,
});
let planoPerto = false; // cena t4: 2001 de 10000 pontos = 20,01%
const notas = () => [
  {
    ...notaBase(CAP_COM, "Apartamento — Bairro Fictício"),
    ...(planoPerto
      ? {
          plano_pontos_feitos_vencidos: 2001,
          plano_pontos_vencidos: 10000,
          t3_posicao_preco: 3,
          t3_em: "2026-12-01T12:00:00Z",
          t5_posicionamento: 4,
          t5_em: "2026-12-01T12:00:00Z",
        }
      : {}),
  },
  notaBase(CAP_SEM, "Casa — Bairro Fictício"),
];
const minhasCaptacoes = [
  {
    capture_id: CAP_SEM,
    imovel: "Casa — Bairro Fictício",
    status: "aprovada",
    listing_code: null,
    coletado_em: null,
    views: null,
    contacts: null,
    parado: null,
    vence_em: null,
    dias_restantes: 80,
  },
  {
    capture_id: CAP_COM,
    imovel: "Apartamento — Bairro Fictício",
    status: "aprovada",
    listing_code: COD,
    coletado_em: null,
    views: 120,
    contacts: 2,
    parado: false,
    vence_em: null,
    dias_restantes: 80,
  },
];
const captacao = (id) => ({
  id,
  organization_id: ORG,
  unit_id: null,
  captor_id: DONO,
  broker_name: "Corretor Fictício",
  broker_cpf: "",
  broker_creci: "",
  template: "campolim",
  status: "aprovada",
  manual: false,
  archived_at: null,
  discarded_at: null,
  finalizada_at: null,
  signed_on: "2026-09-03",
  created_on_sp: "2026-09-01",
  created_at: "2026-09-01T12:00:00Z",
  updated_at: "2026-09-01T12:00:00Z",
  form_data: {
    proprietario_1: { nome_completo: "Proprietário Fictício" },
    imovel: { tipo_imovel: "Casa", bairro: "Bairro Fictício", municipio: "Sorocaba" },
  },
});

// ---------------------------------------------------------------- banco fictício
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const subDe = (auth) => {
  const p = String(auth || "")
    .replace(/^Bearer\s+/i, "")
    .split(".");
  if (p.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(p[1], "base64url").toString()).sub ?? null;
  } catch {
    return null;
  }
};
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
  "access-control-expose-headers": "content-range",
};
const servidor = http.createServer(async (req, res) => {
  let bruto = "";
  for await (const parte of req) bruto += String(parte);
  const envia = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", ...cors });
    res.end(body === undefined || status === 204 ? "" : JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return envia(204);
  const u = new URL(req.url || "/", "http://x");
  const caminho = u.pathname;
  const uid = subDe(req.headers.authorization);
  const objeto = String(req.headers.accept || "").includes("vnd.pgrst.object");
  let corpo = null;
  try {
    corpo = bruto ? JSON.parse(bruto) : null;
  } catch {
    corpo = null;
  }
  if (caminho === "/auth/v1/user")
    return uid
      ? envia(200, {
          id: uid,
          aud: "authenticated",
          role: "authenticated",
          email: "pessoa@example.test",
          app_metadata: {},
          user_metadata: { full_name: "Pessoa Fictícia" },
        })
      : envia(401, { msg: "invalid jwt" });
  if (caminho.startsWith("/auth/v1/")) return envia(200, {});
  if (caminho === "/rest/v1/user_roles")
    return envia(200, uid ? [{ role: PAPEL[uid], organization_id: ORG, user_id: uid }] : []);
  // "Complete seu cadastro" não é desta prova (mesmo recurso de e2e/nota-selo-390).
  if (
    caminho === "/rest/v1/profiles" &&
    (u.searchParams.get("select") || "").includes("avatar_url")
  )
    return envia(500, { message: "fora do escopo da prova" });
  if (caminho === "/rest/v1/profiles") {
    const p = uid
      ? {
          id: uid,
          ativo: true,
          nome: "Pessoa Fictícia",
          telefone: null,
          avatar_url: null,
          organization_id: ORG,
        }
      : null;
    return objeto
      ? p
        ? envia(200, p)
        : envia(406, { code: "PGRST116" })
      : envia(200, p ? [p] : []);
  }
  if (caminho.startsWith("/rest/v1/rpc/")) {
    const rpc = caminho.slice(13);
    if (!uid) return envia(401, { code: "42501", message: "permission denied" });
    const fixas = {
      current_org_id: ORG,
      exclusive_capture_enabled: true,
      owner_feedback_enabled: true,
      owner_feedback_can_edit: false,
      is_platform_super_admin: false,
      ficha_minha_situacao: { aplica: false },
      exclusive_venda_da_captacao: { pode_virar: false, venda: null },
    };
    if (rpc in fixas) return envia(200, fixas[rpc]);
    if (rpc === "minhas_captacoes") return envia(200, uid === DONO ? minhasCaptacoes : []);
    if (rpc === "nota_imovel_dados") {
      const f = corpo?._capture;
      return envia(
        200,
        notas().filter((n) => !f || n.capture_id === f),
      );
    }
    if (rpc === "owner_feedback_captacao")
      return envia(
        200,
        String(corpo?._code) === COD
          ? {
              capture_id: CAP_COM,
              link_status: "ativo",
              listing_code: COD,
              tipo: "Apartamento",
              bairro: "Bairro Fictício",
              proprietario: "Proprietário Fictício",
              creci: null,
              corretor: "Corretor Fictício",
              codigo_atual: null,
            }
          : null,
      );
    return envia(200, []);
  }
  if (caminho === "/rest/v1/portal_listing_snapshots") {
    if (u.searchParams.get("portal") === "eq.imovelweb") return envia(200, []);
    const sel = (u.searchParams.get("select") || "").split(",");
    const linha = {
      portal: "zap",
      collected_on: "2026-12-08",
      listing_code: COD,
      broker_id: DONO,
      window_kind: "last30",
      window_from: "2026-11-08",
      window_to: "2026-12-07",
      impressions: null,
      views: 120,
      contacts: 2,
      error: null,
    };
    return envia(200, [Object.fromEntries(sel.map((c) => [c, linha[c] ?? null]))]);
  }
  if (caminho === "/rest/v1/exclusive_captures") {
    const id = (u.searchParams.get("id") || "").replace(/^eq\./, "");
    const linhas = [CAP_COM, CAP_SEM].includes(id) ? [captacao(id)] : [];
    const sel = u.searchParams.get("select");
    const proj =
      sel && sel !== "*"
        ? linhas.map((l) => Object.fromEntries(sel.split(",").map((c) => [c, l[c] ?? null])))
        : linhas;
    return objeto
      ? proj.length
        ? envia(200, proj[0])
        : envia(406, { code: "PGRST116" })
      : envia(200, proj);
  }
  return objeto ? envia(406, { code: "PGRST116" }) : envia(200, []);
});
await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
const urlBanco = `http://127.0.0.1:${servidor.address().port}`;

// ---------------------------------------------------------------- vite dev
const porta = await new Promise((ok) => {
  const s = http.createServer().listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const APP = `http://127.0.0.1:${porta}`;
const vite = spawn(
  process.execPath,
  [
    path.join(RAIZ, "node_modules/vite/bin/vite.js"),
    "dev",
    "--port",
    String(porta),
    "--strictPort",
    "--host",
    "127.0.0.1",
  ],
  {
    cwd: RAIZ,
    env: {
      ...process.env,
      VITE_SUPABASE_URL: urlBanco,
      SUPABASE_URL: urlBanco,
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_teste_ficticio",
      NODE_ENV: "development",
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  },
);
let logVite = "";
vite.stdout.on("data", (b) => (logVite += String(b)));
vite.stderr.on("data", (b) => (logVite += String(b)));

// ---------------------------------------------------------------- Chrome (CDP)
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "nota-ajustes-chrome-"));
const chrome = spawn(
  process.env.CHROME || "google-chrome",
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    `--user-data-dir=${perfil}`,
    "--remote-debugging-port=0",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
let resultado = { rotulo: ROTULO, prints: [], medidas: {} };
let codigo = 0;
try {
  const fimVite = Date.now() + 240000;
  for (;;) {
    const ok = await new Promise((pronto) => {
      const q = http.get(`${APP}/minha-carreira`, (s) => {
        s.resume();
        pronto((s.statusCode ?? 500) < 500);
      });
      q.on("error", () => pronto(false));
      q.setTimeout(60000, () => q.destroy());
    });
    if (ok) break;
    if (Date.now() > fimVite || vite.exitCode !== null)
      throw new Error("vite dev não subiu: " + logVite.slice(-400));
    await espera(500);
  }
  let erroChrome = "";
  const wsUrl = await new Promise((ok, falha) => {
    const t = setTimeout(() => falha(new Error("Chrome não abriu o DevTools")), 30000);
    chrome.stderr.on("data", (b) => {
      erroChrome += b.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(erroChrome);
      if (m) {
        clearTimeout(t);
        ok(m[1]);
      }
    });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, falha) => {
    ws.onopen = ok;
    ws.onerror = () => falha(new Error("websocket do Chrome"));
  });
  let seq = 0;
  const pendentes = new Map();
  const errosPagina = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pendentes.has(m.id)) {
      const { ok, falha } = pendentes.get(m.id);
      pendentes.delete(m.id);
      if (m.error) falha(new Error(m.error.message));
      else ok(m.result);
    } else if (m.method === "Runtime.exceptionThrown")
      errosPagina.push(m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "erro");
  };
  const cdp = (method, params = {}, sessionId) =>
    new Promise((ok, falha) => {
      const id = ++seq;
      pendentes.set(id, { ok, falha });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
  const { sessionId: s } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  const em = (m, p) => cdp(m, p, s);
  const avaliar = async (expr) => {
    const r = await em("Runtime.evaluate", {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? "evaluate");
    return r.result.value;
  };
  const ate = async (nome, expr, prazo = 120000) => {
    const fim = Date.now() + prazo;
    for (;;) {
      const v = await avaliar(expr).catch(() => null);
      if (v) return v;
      if (Date.now() > fim) throw new Error(`tempo esgotado esperando ${nome}`);
      await espera(200);
    }
  };
  await em("Runtime.enable");
  await em("Page.enable");
  const sessao = (uid) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return JSON.stringify({
      access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, exp, role: "authenticated" })}.assinatura-ficticia`,
      refresh_token: "refresh-ficticio",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: exp,
      user: {
        id: uid,
        aud: "authenticated",
        role: "authenticated",
        email: "pessoa@example.test",
        app_metadata: {},
        user_metadata: {},
      },
    });
  };
  const fecharAvisos = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) d.click(); return true; })()`;
  let scriptSessao = null;
  const entrar = async (uid, largura, url) => {
    await em("Emulation.setDeviceMetricsOverride", {
      width: largura,
      height: largura === 390 ? 844 : 900,
      deviceScaleFactor: 1,
      mobile: largura === 390,
    });
    if (scriptSessao)
      await em("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptSessao });
    ({ identifier: scriptSessao } = await em("Page.addScriptToEvaluateOnNewDocument", {
      source: `try{localStorage.setItem('sb-127-auth-token',${JSON.stringify(sessao(uid))})}catch(e){}`,
    }));
    await em("Page.navigate", { url: `${APP}${url}` });
  };
  const print = async (nome, seletor) => {
    await avaliar(fecharAvisos);
    await avaliar(
      `(() => { const c = document.querySelector(${JSON.stringify(seletor)}); if (c) window.scrollTo(0, window.scrollY + c.getBoundingClientRect().top - 72); return true; })()`,
    );
    await espera(500);
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    const arq = path.join(OUT, `${nome}-${ROTULO}.png`);
    writeFileSync(arq, Buffer.from(data, "base64"));
    resultado.prints.push(path.basename(arq));
  };
  const rolagem = `document.documentElement.scrollWidth > document.documentElement.clientWidth`;
  const abrirImovelFeedback = async () => {
    const botao = `[...document.querySelectorAll('button')].find(b => (b.textContent||'').includes(${JSON.stringify(COD)}))`;
    await ate("a lista do Feedback", `!!${botao}`);
    await avaliar(fecharAvisos);
    await avaliar(`(${botao}).click(), true`);
    await ate("a nota", `!!document.querySelector('[data-testid=nota-imovel-selo]')`, 60000);
  };

  for (const largura of [390, 1280]) {
    const sufixo = largura === 390 ? "390" : "desktop";
    if (CENAS.includes("selo")) {
      planoPerto = false;
      await entrar(DONO, largura, "/minha-carreira?aba=pendencias");
      const UL = "[data-testid=minhas-captacoes]";
      await ate(
        "os selos",
        `document.querySelectorAll('${UL} [data-testid^=nota-selo-]:not([data-testid^=nota-selo-reserva])').length === 2`,
      );
      resultado.medidas[`selo-${sufixo}`] = await avaliar(`(() => {
        const s = document.querySelector('[data-testid="nota-selo-${CAP_SEM}"]'); const r = s.getBoundingClientRect();
        const d = document.querySelector('[data-testid="nota-dica-${CAP_SEM}"]');
        const dr = d ? d.getBoundingClientRect() : null;
        return { caixa: [Math.round(r.width), Math.round(r.height)], link: s.tagName === 'A', dicaVisivel: !!dr && dr.width > 0 && dr.right <= innerWidth, rolagemHorizontal: ${rolagem} };
      })()`);
      await print(`selo-sem-anuncio-${sufixo}`, UL);
    }
    if (CENAS.includes("gestor")) {
      planoPerto = false;
      await entrar(GESTOR, largura, "/feedback");
      await abrirImovelFeedback();
      resultado.medidas[`gestor-${sufixo}`] = await avaliar(
        `(() => { const c = document.querySelector('[data-testid=nota-imovel]').textContent; return { doCorretor: c.includes('do corretor'), sua: /sua resposta|respostas? suas?\\b/.test(c), rolagemHorizontal: ${rolagem} }; })()`,
      );
      await print(`card-gestor-${sufixo}`, "[data-testid=nota-imovel]");
    }
    if (CENAS.includes("t4")) {
      planoPerto = true;
      await entrar(DONO, largura, "/feedback");
      await abrirImovelFeedback();
      resultado.medidas[`t4-${sufixo}`] = await avaliar(
        `(() => { const t = document.querySelector('[data-topico=t4]'); return { frase: t.querySelector('p').textContent, nota: t.querySelector('[data-nota]').textContent, rolagemHorizontal: ${rolagem} }; })()`,
      );
      await print(`t4-corte-${sufixo}`, "[data-topico=t4]");
    }
    if (CENAS.includes("captacao")) {
      planoPerto = false;
      await entrar(DONO, largura, `/exclusividades/${CAP_SEM}`);
      await ate("o card na captação", `!!document.querySelector('[data-testid=nota-imovel-selo]')`);
      resultado.medidas[`captacao-${sufixo}`] = await avaliar(
        `(() => { const c = document.querySelector('[data-testid=nota-imovel]'); const r = c.getBoundingClientRect(); return { selo: document.querySelector('[data-testid=nota-imovel-selo]').textContent, dentro: r.left >= 0 && r.right <= innerWidth, rolagemHorizontal: ${rolagem} }; })()`,
      );
      await print(`captacao-sem-anuncio-${sufixo}`, "[data-testid=nota-imovel]");
    }
  }
  resultado.errosPagina = errosPagina;
  ws.close();
} catch (e) {
  resultado.erro = String(e.message).slice(0, 300);
  codigo = 1;
} finally {
  chrome.kill("SIGKILL");
  try {
    process.kill(-vite.pid, "SIGKILL");
  } catch {
    /* já saiu */
  }
  servidor.close();
  await espera(200);
  rmSync(perfil, { recursive: true, force: true });
}
console.log("PRINTS " + JSON.stringify(resultado));
process.exit(codigo);
