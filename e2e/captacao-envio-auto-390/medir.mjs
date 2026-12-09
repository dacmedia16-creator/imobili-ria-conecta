// V16 da Fatia 2 (t_ea1d49ed): mede o cartão de envio automático na ROTA VIVA /exclusividades/$id, no Google Chrome
// headless a 390 px, com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/components/exclusividades/EnvioAutoManual.test.tsx (V16), que sobe o banco falso e o vite.
// Sem dependências: fala com o Chrome pelo DevTools Protocol usando o WebSocket nativo do Node 24.
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' CAPTURA=<uuid> node e2e/captacao-envio-auto-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const CAPTURA = process.env.CAPTURA;
const SESSAO = process.env.SESSAO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !CAPTURA || !SESSAO) {
  console.error("faltam APP, CAPTURA ou SESSAO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "v16-chrome-"));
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
  chrome.on("exit", () => falha(new Error("Chrome saiu: " + erroChrome.slice(-400))));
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
      if (Date.now() > fim) {
        const texto = await avaliar(
          "document.body ? document.body.innerText.slice(0, 600) : ''",
        ).catch(() => "");
        throw new Error(`tempo esgotado esperando ${nome}. Tela: ${texto}`);
      }
      await espera(250);
    }
  };
  await em("Runtime.enable");
  await em("Page.enable");
  // Celular (390 px, toque, barra de rolagem sobreposta). A 2ª medição usa a barra clássica.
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
  await em("Page.navigate", { url: `${APP}/exclusividades/${CAPTURA}` });

  // Abre o passo "Envio e aprovação" com um TOQUE de verdade no centro do botão da rota.
  // Se o layout autenticado mostrar um lembrete de perfil/ficha ("Agora não"/"Preencher depois"), dispensa e segue.
  const achaPasso = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } const b = [...document.querySelectorAll('button')].find(e => /Envio e aprovação/.test(e.textContent || '') && e.getBoundingClientRect().height > 0); if (!b) return null; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
  await ate("o passo 'Envio e aprovação'", achaPasso);
  await espera(300);
  const p = await avaliar(achaPasso);
  await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
  await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await ate(
    "o cartão de envio",
    `!!document.querySelector('[data-testid="envio-auto"] [data-testid="auto-enviar-gestor"]')`,
    30000,
  );

  const medir = `(async () => {
    const ids = ['auto-enviar', 'auto-data-errada', 'auto-enviar-gestor'];
    // Espera transições/animações acabarem e a posição ficar estável.
    let antes = '';
    for (let i = 0; i < 40; i++) {
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
      const agora = JSON.stringify(ids.map(id => { const e = document.querySelector('[data-testid="'+id+'"]'); const r = e ? e.getBoundingClientRect() : {}; return [r.top, r.height, r.width]; }));
      if (agora === antes) break;
      antes = agora;
      await new Promise(r => setTimeout(r, 150));
    }
    const el = document.documentElement;
    const caixa = document.querySelector('[data-testid="envio-auto"]');
    const principal = document.getElementById('conteudo-principal');
    const botoes = {};
    for (const id of ids) {
      const e = caixa.querySelector('[data-testid="'+id+'"]');
      if (!e) continue;
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      botoes[id] = { altura: r.height, largura: r.width, esquerda: r.left, direita: r.right,
        topoPagina: r.top + scrollY, livreParaToque: !!topo && (topo === e || e.contains(topo)) };
    }
    const pv = caixa.querySelector('[data-testid="auto-previa-gestor"]');
    const rp = pv.getBoundingClientRect();
    return {
      caminho: location.pathname,
      viewport: innerWidth,
      larguraUtil: el.clientWidth,
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      dentroDoAppShell: !!principal && principal.contains(caixa),
      previa: { texto: pv.textContent, topoPagina: rp.top + scrollY, fundoPagina: rp.bottom + scrollY },
      botoes,
    };
  })()`;
  const sobreposta = await avaliar(medir);
  // Barra de rolagem clássica (15 px, como no Chrome de computador): o headless esconde a barra, então ela é
  // forçada por CSS na página viva e tira largura útil (larguraUtil < 390).
  await celular(false);
  await em("Emulation.setScrollbarsHidden", { hidden: false }).catch(() => null);
  await avaliar(
    `(() => { const s = document.createElement('style'); s.textContent = '::-webkit-scrollbar{width:15px;height:15px;background:#ddd}'; document.head.appendChild(s); document.documentElement.style.overflowY = 'scroll'; return true; })()`,
  );
  await espera(400);
  const classica = await avaliar(medir);
  saida = { sobreposta, classica, errosPagina };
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
console.log("MEDIDA_V16 " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
