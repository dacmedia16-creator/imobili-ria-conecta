// F2 de "Metas 2027 — Corretor × Imobiliária" (t_7818adca): jornada no Google Chrome headless a 390 px, na ROTA VIVA
// /painel-metas com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/lib/metas-2027/corretor-x-imobiliaria.route.test.ts (jornada_390px…), que sobe o banco falso e o
// vite. Molde: e2e/captacao-envio-auto-390/medir.mjs. Sem dependências: DevTools Protocol pelo WebSocket do Node 24.
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios. Só leitura.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' node e2e/metas-cxi-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO) {
  console.error("faltam APP ou SESSAO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "cxi-chrome-"));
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
  chrome.on("exit", () => falha(new Error("Chrome saiu antes de abrir")));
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

let saida = null;
try {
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
  const ate = async (nome, expr, prazo = PRAZO) => {
    const fim = Date.now() + prazo;
    for (;;) {
      const v = await avaliar(expr).catch(() => null);
      if (v) return v;
      if (Date.now() > fim) throw new Error(`tempo esgotado esperando ${nome}`);
      await espera(250);
    }
  };
  const tocar = async (p) => {
    await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await em("Runtime.enable");
  await em("Page.enable");
  const celular = (mobile) =>
    em("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile,
    });
  await celular(true);
  await em("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await em("Page.addScriptToEvaluateOnNewDocument", {
    source: `try{localStorage.setItem(${JSON.stringify(CHAVE)},${JSON.stringify(SESSAO)})}catch(e){}`,
  });
  // 1) Entra pelo item que já existe (Metas 2027 · Equipes = /painel-metas), na visão geral.
  await em("Page.navigate", { url: `${APP}/painel-metas` });
  // 2) TOCA na aba "Metas 2027 — Corretor × Imobiliária" (dispensa lembretes do layout, se houver).
  const achaAba = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } const a = document.querySelector('[data-testid="aba-cxi"]'); if (!a || a.getBoundingClientRect().height === 0) return null; a.scrollIntoView({block:'center'}); const r = a.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
  // Só toca quando a posição da aba fica igual em duas leituras seguidas (um lembrete do layout pode surgir e ser
  // dispensado no meio; aí a leitura volta null e espera de novo).
  let ponto = null;
  for (const fim = Date.now() + PRAZO; !ponto;) {
    const a = await ate("a aba", achaAba);
    await espera(300);
    const b = await avaliar(achaAba).catch(() => null);
    if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) ponto = b;
    else if (Date.now() > fim) throw new Error("a aba não ficou parada para o toque");
  }
  await tocar(ponto);
  await ate(
    "os cartões da aba",
    `location.search.includes('v=corretor-x-imobiliaria') && document.querySelectorAll('[data-testid^="cxi-corretor-"]').length > 0`,
    60000,
  );

  const medir = `(async () => {
    let antes = '';
    for (let i = 0; i < 40; i++) {
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
      const r = document.querySelector('[data-testid="cxi"]').getBoundingClientRect();
      const agora = JSON.stringify([r.top, r.height, r.width]);
      if (agora === antes) break;
      antes = agora;
      await new Promise(r => setTimeout(r, 150));
    }
    const el = document.documentElement;
    const caixa = document.querySelector('[data-testid="cxi"]');
    const principal = document.getElementById('conteudo-principal');
    // F3: a tabela do computador (display:none no celular) também tem botões; só conta alvo que está na tela.
    const naTela = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const alvos = [...document.querySelectorAll('[data-testid="aba-visao-geral"], [data-testid="aba-cxi"]'),
                   ...caixa.querySelectorAll('a, button, [role="tab"], input, select')].filter(naTela);
    const toques = alvos.map(e => {
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { texto: (e.textContent || '').trim().slice(0, 60), altura: r.height, largura: r.width,
        esquerda: r.left, direita: r.right, livreParaToque: !!topo && (topo === e || e.contains(topo)) };
    });
    const visivel = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const tabelasVisiveis = [...caixa.querySelectorAll('[data-testid^="cxi-tabela-"]')].filter(visivel).length;
    const cartoes = [...caixa.querySelectorAll('[data-testid^="cxi-corretor-"]')].filter(visivel).map(c => {
      const r = c.getBoundingClientRect();
      return { esquerda: r.left, direita: r.right, largura: r.width };
    });
    // Nenhum texto de valor cortado: elementos de número não podem passar da borda do cartão.
    const vazando = [...caixa.querySelectorAll('[data-testid="imob"], [data-testid="orig"], [data-testid="dif"]')]
      .filter(e => { const r = e.getBoundingClientRect(); const c = e.closest('article, [data-testid^="cxi-total-"]').getBoundingClientRect(); return r.right > c.right + 0.5 || r.left < c.left - 0.5; }).length;
    return {
      caminho: location.pathname + location.search,
      viewport: innerWidth,
      larguraUtil: el.clientWidth,
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      dentroDoAppShell: !!principal && principal.contains(caixa),
      titulo: (caixa.querySelector('[data-testid="cxi-titulo"]') || {}).textContent || null,
      toques, cartoes, vazando, tabelasVisiveis,
    };
  })()`;
  const sobreposta = await avaliar(medir);
  await celular(false);
  await em("Emulation.setScrollbarsHidden", { hidden: false }).catch(() => null);
  await avaliar(
    `(() => { const s = document.createElement('style'); s.textContent = '::-webkit-scrollbar{width:15px;height:15px;background:#ddd}'; document.head.appendChild(s); document.documentElement.style.overflowY = 'scroll'; return true; })()`,
  );
  await espera(400);
  const classica = await avaliar(medir);
  // 3) Computador (1280 px): a mesma rota viva vira tabela por equipe (SPEC §4); os cartões somem.
  await avaliar(`(() => { document.documentElement.style.overflowY = ''; return true; })()`);
  await em("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await espera(600);
  const computador = await avaliar(`(() => {
    const caixa = document.querySelector('[data-testid="cxi"]');
    const visivel = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const tabelas = [...caixa.querySelectorAll('[data-testid^="cxi-tabela-"]')].filter(visivel);
    const t = tabelas[0];
    const el = document.documentElement;
    const caixaT = t ? t.parentElement.getBoundingClientRect() : null;
    const so = (x) => (x || '').split(String.fromCharCode(160)).join(' ').split(String.fromCharCode(10)).join(' ').trim();
    return {
      viewport: innerWidth,
      cartoesVisiveis: [...caixa.querySelectorAll('[data-testid^="cxi-corretor-"]')].filter(visivel).length,
      tabelasVisiveis: tabelas.length,
      rolagemHorizontal: el.scrollWidth > el.clientWidth,
      tabelaCabe: !!t && t.getBoundingClientRect().width <= caixaT.width + 0.5,
      cabecalho: t ? [...t.querySelectorAll('thead th')].map(th => th.getAttribute('data-rotulo')) : [],
      linhas: t ? t.querySelectorAll('tbody tr').length : 0,
      total: t ? [...t.querySelector('[data-testid="t-total"]').children].map(c => so(c.textContent)).join(' | ') : '',
      autoria: t ? [...t.querySelectorAll('[data-testid="t-ultimo-ajuste"]')].map(e => so(e.textContent)) : [],
    };
  })()`);
  saida = { sobreposta, classica, computador, errosPagina };
} catch (e) {
  saida = { erro: e.message, errosPagina };
} finally {
  try {
    ws.close();
  } catch {
    /* já fechado */
  }
  chrome.kill("SIGKILL");
  await espera(200);
  rmSync(perfil, { recursive: true, force: true });
}
console.log("MEDIDA_CXI " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
