// E2b da Lista Multiunidade (t_ec256222): prints e medidas da rota VIVA /vendas no Google Chrome, PC (1280) e celular (390).
// Sobe um banco falso local (só 127.0.0.1) + o `vite dev` do repositório + o Chrome headless. Dados 100% fictícios. Só leitura.
// Cenários: multi (3 imobiliárias), muitas (42), uma (1 imobiliária, chave ligada), desligada (2 imobiliárias, chave desligada).
// Uso: SAIDA=/pasta/dos/prints node e2e/vendas-multiunidade-390/capturar.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const raiz = process.cwd();
const SAIDA = process.env.SAIDA || path.join(raiz, "prints-e2b");
mkdirSync(SAIDA, { recursive: true });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- dados fictícios
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const UID = "a0000000-0000-4000-8000-000000000001";
const ORG = (n) => `0${(n % 16).toString(16)}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOMES = ["Centro", "Norte", "Sul", "Leste", "Oeste", "Jardins", "Praça", "Litoral", "Serra", "Vale"];
const imob = (n) => ({
  organization_id: ORG(n),
  sigla: `UE${n}`,
  nome: `Imobiliária Exemplo ${NOMES[(n - 1) % NOMES.length]} ${n}`,
});
const hoje = new Date();
const mes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-01`;
const STATUS = ["rascunho", "em_analise", "aguardando_documentos", "contrato_emitido"];
const venda = (i, o) => ({
  id: `s-${o.sigla}-${i}`,
  organization_id: o.organization_id,
  org_sigla: o.sigla,
  org_nome: o.nome,
  status: STATUS[i % STATUS.length],
  valor_negociado: 300000 + i * 25000,
  imovel_id: null,
  codigo_interno: `AP-${String(100 + i)}-${o.sigla}`,
  updated_at: `${mes}T10:${String(59 - (i % 50)).padStart(2, "0")}:00Z`,
  created_at: mes,
  corretor_id: "c1",
  modalidade: "venda",
  data_assinatura: null,
  data_venda: mes,
  corretores_ids: ["c1"],
  corretores: [{ id: "c1", nome: `Corretor Fictício ${o.sigla}` }],
  lideres: [{ id: "l1", nome: `Líder Fictício ${o.sigla}` }],
  desde_etapa: mes,
  assinada_historico: false,
});

const CEN = {
  multi: { ligada: true, imobs: [1, 2, 3].map(imob), usadas: 3 },
  muitas: { ligada: true, imobs: Array.from({ length: 42 }, (_, i) => imob(i + 1)), usadas: 5 },
  uma: { ligada: true, imobs: [imob(1)], usadas: 1 },
  desligada: { ligada: false, imobs: [1, 2, 3].map(imob), usadas: 3 },
};
let atual = "multi";
const vendasDo = (c) => {
  const lista = [];
  for (let i = 0; i < 30; i++) lista.push(venda(i, CEN[c].imobs[i % Math.min(CEN[c].imobs.length, c === "muitas" ? 6 : 3)]));
  return lista;
};

// ---------------------------------------------------------------- banco falso
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
  "access-control-expose-headers": "content-range",
};
const banco = (url, corpo, objeto) => {
  const erro = (s, code, message) => ({ status: s, body: { code, message, details: null, hint: null } });
  if (url.startsWith("/auth/v1/user"))
    return { status: 200, body: { id: UID, aud: "authenticated", role: "authenticated", email: "pessoa@example.test", app_metadata: {}, user_metadata: {} } };
  if (url.startsWith("/auth/v1/")) return { status: 200, body: {} };
  if (url.startsWith("/rest/v1/user_roles")) return { status: 200, body: [{ role: "admin" }] };
  if (url.startsWith("/rest/v1/profiles")) {
    const p = { id: UID, ativo: true, nome: "Pessoa Fictícia", telefone: "(15) 90000-0000", avatar_url: null, organization_id: CEN[atual].imobs[0].organization_id };
    return objeto ? { status: 200, body: p } : { status: 200, body: [p] };
  }
  if (url.startsWith("/rest/v1/rpc/")) {
    const rpc = url.slice("/rest/v1/rpc/".length).split("?")[0];
    const c = CEN[atual];
    if (rpc === "is_platform_super_admin") return { status: 200, body: false };
    if (rpc === "current_org_id") return { status: 200, body: c.imobs[0].organization_id };
    if (rpc === "ficha_minha_situacao") return { status: 200, body: { aplica: false } };
    if (rpc === "mu_lista_unificada_estado") return { status: 200, body: { ligada: c.ligada, imobiliarias: c.imobs } };
    if (rpc === "minhas_unidades")
      return { status: 200, body: c.imobs.map((o, i) => ({ organization_id: o.organization_id, nome: o.nome, atual: i === 0, origem: i === 0 })) };
    if (rpc === "vendas_lista_unificada") {
      const org = corpo?._org ?? null;
      const lim = corpo?._filtros?.limite ?? 50;
      const base = vendasDo(atual).filter((v) => !org || v.organization_id === org);
      const cursor = corpo?._cursor;
      const ini = cursor ? base.findIndex((v) => v.id === cursor.id) + 1 : 0;
      const rows = base.slice(ini, ini + lim);
      const mais = ini + lim < base.length;
      const ult = rows.at(-1);
      return { status: 200, body: { rows, tem_mais: mais, proximo_cursor: mais && ult ? { updated_at: ult.updated_at, id: ult.id } : null, total_count: base.length, total_valor: base.length * 400000, total_limitado: false } };
    }
    if (rpc.startsWith("list_vendas_comerciais_paginadas")) {
      const rows = vendasDo(atual).filter((v) => v.organization_id === c.imobs[0].organization_id).map(({ org_sigla, org_nome, organization_id, corretores, lideres, desde_etapa, assinada_historico, ...r }) => r);
      return { status: 200, body: { rows, total_count: rows.length, total_valor: rows.length * 400000 } };
    }
    if (/financeiro|resumo|summary/i.test(rpc)) return erro(403, "42501", "sem acesso");
    return { status: 200, body: null };
  }
  return objeto ? erro(406, "PGRST116", "sem linha") : { status: 200, body: [] };
};
const servidor = http.createServer(async (req, res) => {
  let cru = "";
  for await (const b of req) cru += String(b);
  const envia = (s, body) => {
    res.writeHead(s, { "content-type": "application/json", ...cors });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return envia(204, undefined);
  let corpo = null;
  try {
    corpo = cru ? JSON.parse(cru) : null;
  } catch {
    corpo = null;
  }
  const r = banco(req.url ?? "/", corpo, (req.headers.accept ?? "").includes("vnd.pgrst.object"));
  return envia(r.status, r.body);
});
await new Promise((ok) => servidor.listen(0, "127.0.0.1", ok));
const urlBanco = `http://127.0.0.1:${servidor.address().port}`;
const livre = await new Promise((ok) => {
  const s = http.createServer().listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const app = `http://127.0.0.1:${livre}`;

const vite = spawn(
  process.execPath,
  [path.join(raiz, "node_modules/vite/bin/vite.js"), "dev", "--port", String(livre), "--strictPort", "--host", "127.0.0.1"],
  {
    cwd: raiz,
    env: { ...process.env, VITE_SUPABASE_URL: urlBanco, SUPABASE_URL: urlBanco, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio", NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  },
);
let logVite = "";
vite.stdout.on("data", (b) => (logVite += String(b)));
vite.stderr.on("data", (b) => (logVite += String(b)));

const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "vmu-chrome-"));
const chrome = spawn(
  process.env.CHROME || "google-chrome",
  ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", `--user-data-dir=${perfil}`, "--remote-debugging-port=0", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const limpar = async () => {
  try { chrome.kill("SIGKILL"); } catch {}
  try { process.kill(-vite.pid, "SIGKILL"); } catch {}
  servidor.close();
  await espera(200);
  rmSync(perfil, { recursive: true, force: true });
};
const saida = { medidas: [], errosPagina: [] };
try {
  const fim = Date.now() + 180000;
  for (;;) {
    const ok = await new Promise((p) => {
      const q = http.get(`${app}/vendas`, (s) => { s.resume(); p((s.statusCode ?? 500) < 500); });
      q.on("error", () => p(false));
      q.setTimeout(60000, () => q.destroy());
    });
    if (ok) break;
    if (Date.now() > fim || vite.exitCode !== null) throw new Error("vite dev não subiu: " + logVite.slice(-800));
    await espera(500);
  }
  let errChrome = "";
  const wsUrl = await new Promise((ok, falha) => {
    const t = setTimeout(() => falha(new Error("Chrome não abriu")), 30000);
    chrome.stderr.on("data", (b) => {
      errChrome += String(b);
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(errChrome);
      if (m) { clearTimeout(t); ok(m[1]); }
    });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, falha) => { ws.onopen = ok; ws.onerror = () => falha(new Error("ws")); });
  let seq = 0;
  const pend = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pend.has(m.id)) {
      const { ok, falha } = pend.get(m.id);
      pend.delete(m.id);
      m.error ? falha(new Error(m.error.message)) : ok(m.result);
    } else if (m.method === "Runtime.exceptionThrown")
      saida.errosPagina.push(m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "erro");
  };
  const cdp = (method, params = {}, sessionId) =>
    new Promise((ok, falha) => {
      const id = ++seq;
      pend.set(id, { ok, falha });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessao = JSON.stringify({
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp, role: "authenticated" })}.assinatura-ficticia`,
    refresh_token: "refresh-ficticio",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: { id: UID, aud: "authenticated", role: "authenticated", email: "pessoa@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  });

  for (const cenario of ["multi", "muitas", "uma", "desligada"]) {
    for (const tela of ["pc", "celular"]) {
      atual = cenario;
      const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
      const { sessionId: s } = await cdp("Target.attachToTarget", { targetId, flatten: true });
      const em = (m, p) => cdp(m, p, s);
      const avaliar = async (expr) => {
        const r = await em("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "evaluate");
        return r.result.value;
      };
      await em("Runtime.enable");
      await em("Page.enable");
      const mobile = tela === "celular";
      await em("Emulation.setDeviceMetricsOverride", { width: mobile ? 390 : 1280, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile });
      await em("Page.addScriptToEvaluateOnNewDocument", {
        source: `(() => { try { localStorage.setItem("sb-127-auth-token", ${JSON.stringify(sessao)}); } catch (e) {} })();`,
      });
      await em("Page.navigate", { url: `${app}/vendas` });
      const t0 = Date.now();
      for (;;) {
        const ok = await avaliar(`!!document.querySelector('[data-testid="vendas-encontradas"]') && !document.querySelector('[aria-label="Carregando vendas"]')`).catch(() => false);
        if (ok) break;
        if (Date.now() - t0 > 120000) throw new Error(`tempo esgotado: ${cenario}/${tela}`);
        await espera(300);
      }
      // Dispensa lembretes do layout, se houver, e espera assentar.
      await avaliar(`[...document.querySelectorAll('button')].filter(e => /^(Agora não|Preencher depois)$/.test((e.textContent||'').trim())).forEach(e => e.click())`).catch(() => null);
      await espera(1200);
      const medir = `(() => {
        const el = document.documentElement;
        const etq = [...document.querySelectorAll('[data-testid="etiqueta-imobiliaria"]')];
        const visiveis = etq.filter(e => e.getBoundingClientRect().width > 0);
        const fora = visiveis.filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).length;
        const f = document.querySelector('[data-testid="filtro-imobiliaria"]');
        return {
          scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, bodyScrollWidth: document.body.scrollWidth,
          etiquetasVisiveis: visiveis.length, etiquetasForaDaTela: fora,
          filtroImobiliaria: f ? f.textContent.trim() : null,
          contador: document.querySelector('[data-testid="vendas-encontradas"]')?.textContent.trim() ?? null,
          proibidas: /unidade|tenant|contexto/i.test(document.body.innerText), proibidasNaLista: /unidade|tenant|contexto/i.test((document.querySelector("main, #conteudo-principal") || document.body).innerText), trechoProibido: (document.body.innerText.match(/.{0,30}(unidade|tenant|contexto).{0,30}/i) || [null])[0],
        };
      })()`;
      const m = await avaliar(medir);
      const nome = `${cenario}-${tela}`;
      const shot = async (arq) => {
        const { data } = await em("Page.captureScreenshot", { format: "png" });
        writeFileSync(path.join(SAIDA, arq), Buffer.from(data, "base64"));
      };
      await shot(`${nome}.png`);
      saida.medidas.push({ cenario, tela, largura: mobile ? 390 : 1280, ...m, semRolagemHorizontal: m.scrollWidth <= (mobile ? 390 : 1280) });
      // Com o menu do filtro aberto (multi e muitas).
      if (m.filtroImobiliaria && (cenario === "multi" || cenario === "muitas")) {
        await avaliar(`document.querySelector('[data-testid="filtro-imobiliaria"]').scrollIntoView({block:'center'}); document.querySelector('[data-testid="filtro-imobiliaria"]').click()`);
        await espera(700);
        const aberto = await avaliar(`(() => { const o = document.querySelectorAll('[role="option"]').length; return { opcoes: o, busca: !!document.querySelector('[role="dialog"] input, [cmdk-input], input[placeholder*="Buscar"], input[placeholder*="buscar"]'), scrollWidth: document.documentElement.scrollWidth }; })()`);
        saida.medidas.push({ cenario, tela, menuAberto: aberto });
        await shot(`${nome}-menu.png`);
      }
      await cdp("Target.closeTarget", { targetId });
    }
  }
} catch (e) {
  saida.erro = e.message;
} finally {
  await limpar();
}
writeFileSync(path.join(SAIDA, "medidas.json"), JSON.stringify(saida, null, 2));
console.log("MEDIDA_VMU " + JSON.stringify(saida));
process.exit(saida.erro ? 1 : 0);
