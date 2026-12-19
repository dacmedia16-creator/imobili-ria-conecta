// F5 de "Metas 2027" (t_dee500c4): a barra de 3 abas do menu único no Google Chrome headless a 390 px, na ROTA VIVA
// (/painel-metas e /minha-carreira/plano?v=equipe) com o layout autenticado real (AppShell) servido pelo `vite dev`.
// Chamado por src/lib/metas-2027/menu-unico.route.test.ts (M19), que sobe o banco falso e o vite.
// Molde: e2e/metas-acompanhar-todos-390/medir.mjs (F4). DevTools Protocol pelo WebSocket do Node 24, sem dependências.
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios. Só leitura.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' AGORA=<ms> node e2e/metas-menu-unico-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const AGORA = Number(process.env.AGORA || 0);
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !AGORA) {
  console.error("faltam APP, SESSAO ou AGORA");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "menu-chrome-"));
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
  // Acha o alvo, centraliza, e só toca quando a posição fica igual em duas leituras (um lembrete do layout pode surgir
  // e ser dispensado no meio).
  const tocarEm = async (nome, seletor) => {
    const acha = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } const a = document.querySelector(${JSON.stringify(seletor)}); if (!a || a.getBoundingClientRect().height === 0) return null; a.scrollIntoView({block:'center'}); const r = a.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
    for (const fim = Date.now() + PRAZO; ;) {
      const a = await ate(nome, acha);
      await espera(300);
      const b = await avaliar(acha).catch(() => null);
      if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) return tocar(b);
      if (Date.now() > fim) throw new Error(`${nome} não ficou parado para o toque`);
    }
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
    source: `(() => {
      const desloc = ${AGORA} - Date.now();
      const D = Date;
      class DataFixa extends D {
        constructor(...a) { if (a.length === 0) super(D.now() + desloc); else super(...a); }
        static now() { return D.now() + desloc; }
      }
      globalThis.Date = DataFixa;
      try { localStorage.setItem(${JSON.stringify(CHAVE)}, ${JSON.stringify(SESSAO)}); } catch (e) {}
    })();`,
  });
  // Jornada (toques reais): entra no menu único (/painel-metas, sem ?v=) → mede (Acompanhar) → TOCA em Ajustar metas →
  // mede → TOCA em Preenchimento (vai para /minha-carreira/plano?v=equipe) → barra de rolagem clássica → mede.
  await em("Page.navigate", { url: `${APP}/painel-metas` });
  await ate(
    "a aba Acompanhar",
    `!!document.querySelector('[data-testid="aba-preenchimento"]') && !!document.querySelector('[data-testid="acomp-nivel"]')`,
    120000,
  );
  // `esperada` = data-testid da aba que já deve estar marcada (aria-current) antes de medir: evita medir a tela anterior
  // enquanto a rota nova ainda troca (a aba Preenchimento só aparece depois de ler o módulo).
  const medirAba = (esperada) => `(async () => {
    for (let i = 0; i < 400; i++) {
      if (document.querySelector('[data-testid="abas-metas-2027"] [data-testid="' + ${JSON.stringify(esperada)} + '"][aria-current="page"]')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    let antes = '';
    for (let i = 0; i < 40; i++) {
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
      const r = document.querySelector('[data-testid="abas-metas-2027"]').getBoundingClientRect();
      const agora = JSON.stringify([r.top, r.height, r.width]);
      if (agora === antes) break;
      antes = agora;
      await new Promise(r => setTimeout(r, 150));
    }
    window.scrollTo(0, 0);
    const el = document.documentElement;
    const barra = document.querySelector('[data-testid="abas-metas-2027"]');
    barra.scrollIntoView({ block: 'center' });
    const principal = document.getElementById('conteudo-principal');
    const abas = [...barra.querySelectorAll('a')].map(e => {
      const r = e.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { texto: (e.textContent || '').trim(), altura: r.height, largura: r.width, esquerda: r.left, direita: r.right,
        // Texto inteiro dentro da aba (sem corte nem reticências).
        cortado: e.scrollWidth > e.clientWidth + 0.5 || getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth,
        livreParaToque: !!topo && (topo === e || e.contains(topo)), topo: r.top };
    });
    return {
      caminho: location.pathname + location.search,
      atual: (barra.querySelector('[aria-current="page"]')?.textContent || '').trim(),
      marcadas: [...barra.querySelectorAll('a')].map(a => [(a.textContent || '').trim(), a.getAttribute('aria-current'), a.getAttribute('data-status'), a.getAttribute('href')]),
      viewport: innerWidth,
      larguraUtil: el.clientWidth,
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      dentroDoAppShell: !!principal && principal.contains(barra),
      linhas: new Set(abas.map(a => Math.round(a.topo))).size,
      barras: document.querySelectorAll('[data-testid="abas-metas-2027"]').length,
      marcadas: [...barra.querySelectorAll('a[aria-current="page"]')].length,
      abas: abas.map(({ topo, ...a }) => a),
    };
  })()`;
  const medidas = [];
  medidas.push(await avaliar(medirAba("aba-acompanhar"))); // Acompanhar (padrão)
  // TOCA em Ajustar metas.
  await tocarEm("a aba Ajustar metas", '[data-testid="aba-cxi"]');
  await ate(
    "Ajustar metas",
    `location.search.includes('v=corretor-x-imobiliaria') && !!document.querySelector('[data-testid="cxi-titulo"]') && document.querySelectorAll('[data-testid="abas-metas-2027"]').length === 1`,
    60000,
  );
  medidas.push(await avaliar(medirAba("aba-cxi")));
  // TOCA em Preenchimento → /minha-carreira/plano?v=equipe (com a mesma barra).
  await tocarEm("a aba Preenchimento", '[data-testid="aba-preenchimento"]');
  await ate(
    "Preenchimento",
    // Uma barra só (a da página antiga já saiu) e é ela que marca Preenchimento.
    `location.pathname === '/minha-carreira/plano' && document.querySelectorAll('[data-testid="abas-metas-2027"]').length === 1 && !!document.querySelector('[data-testid="abas-metas-2027"] [aria-current="page"][data-testid="aba-preenchimento"]')`,
    60000,
  );
  await celular(false);
  await em("Emulation.setScrollbarsHidden", { hidden: false }).catch(() => null);
  await avaliar(
    `(() => { const s = document.createElement('style'); s.textContent = '::-webkit-scrollbar{width:15px;height:15px;background:#ddd}'; document.head.appendChild(s); document.documentElement.style.overflowY = 'scroll'; return true; })()`,
  );
  await espera(400);
  medidas.push(await avaliar(medirAba("aba-preenchimento")));
  saida = { medidas, errosPagina };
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
console.log("MEDIDA_MENU " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
