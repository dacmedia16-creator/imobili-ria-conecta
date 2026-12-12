// Nota do imóvel F5 (t_350d6855): JORNADA REAL no Chrome a 390 px na ROTA VIVA /feedback (vite dev + AppShell
// real), logado como o corretor dono fictício. Abre o imóvel, espera a nota, mede todos os alvos de toque da nota
// (getBoundingClientRect + elementFromPoint), confere rolagem lateral, TOCA em "No mercado" (T3) e confere o selo.
// Chamado por src/components/feedback/NotaImovelCard.route.test.tsx (B7). Molde: e2e/entrar-como-390/medir.mjs.
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' CODIGO=<código> [PRINT=<arquivo.png>] node e2e/nota-imovel-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const CODIGO = process.env.CODIGO;
const PRINT = process.env.PRINT || "";
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !CODIGO) {
  console.error("faltam APP, SESSAO ou CODIGO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "nota-chrome-"));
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
  chrome.on("exit", () => falha(new Error("Chrome saiu")));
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
          "document.body ? document.body.innerText.slice(0, 300) : ''",
        ).catch(() => "");
        throw new Error(`tempo esgotado esperando ${nome}. Tela: ${texto}`);
      }
      await espera(250);
    }
  };
  const tocar = async (p) => {
    await em("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: p.x, y: p.y }],
    });
    await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await em("Runtime.enable");
  await em("Page.enable");
  await em("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await em("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await em("Page.addScriptToEvaluateOnNewDocument", {
    source: `try{localStorage.setItem(${JSON.stringify(CHAVE)},${JSON.stringify(SESSAO)})}catch(e){}`,
  });
  await em("Page.navigate", { url: `${APP}/feedback` });
  // 1ª carga do vite dev pode otimizar dependências e recarregar: espera a lista e recarrega aquecido.
  const botaoImovel = `[...document.querySelectorAll('button')].find(b => (b.textContent||'').includes(${JSON.stringify(CODIGO)}))`;
  await ate(
    "a lista do Feedback",
    `(() => location.pathname === '/feedback' && !!${botaoImovel})()`,
  );
  errosPagina.length = 0;
  await em("Page.reload", { ignoreCache: false });
  await espera(500);
  await ate(
    "a lista do Feedback (2ª carga)",
    `(() => location.pathname === '/feedback' && !!${botaoImovel})()`,
  );
  await espera(400);
  // Fecha lembretes do layout (não fazem parte da jornada).
  await avaliar(
    `(() => { const l = [...document.querySelectorAll('button')].find(b => /^(Agora não|Preencher depois)$/.test((b.textContent||'').trim())); if (l) l.click(); return true; })()`,
  );
  const centro = await ate(
    "o botão do imóvel",
    `(() => { const e = ${botaoImovel}; if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`,
  );
  await espera(200);
  await tocar(centro);
  const seloSel = `document.querySelector('[data-testid="nota-imovel-selo"]')`;
  await ate("a nota carregada", `(() => !!${seloSel})()`, 60000);
  await espera(400);
  // Medição de TODOS os alvos clicáveis dentro do card da nota.
  const medirTodos = `(async () => {
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    const card = document.querySelector('[data-testid="nota-imovel"]');
    const alvos = [];
    for (const e of card.querySelectorAll('button, a, input, select')) {
      e.scrollIntoView({ block: 'center' });
      await new Promise(r => setTimeout(r, 30));
      const r = e.getBoundingClientRect();
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      alvos.push({ texto: (e.textContent || '').trim().slice(0, 40), altura: r.height, largura: r.width,
        direita: r.right, livreParaToque: !!t && (t === e || e.contains(t)) });
    }
    const rc = card.getBoundingClientRect();
    return { caminho: location.pathname, viewport: innerWidth,
      rolagemHorizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      cardDentroDaTela: rc.left >= 0 && rc.right <= innerWidth, alvos };
  })()`;
  const medida = await avaliar(medirTodos);
  if (PRINT) {
    await avaliar(
      `(() => { const c = document.querySelector('[data-testid="nota-imovel"]'); window.scrollTo(0, window.scrollY + c.getBoundingClientRect().top - 72); return true; })()`,
    );
    await espera(300);
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    writeFileSync(PRINT, Buffer.from(data, "base64"));
  }
  // 1 toque em "No mercado" (T3), no centro medido.
  const noMercado = await avaliar(`(() => {
    const t = document.querySelector('[data-topico="t3"]');
    const b = [...t.querySelectorAll('button')].find(x => x.textContent.trim() === 'No mercado');
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 };
  })()`);
  await espera(150);
  await tocar(noMercado);
  const depoisDoToque = await ate(
    "a resposta gravada",
    `(() => { const t = document.querySelector('[data-topico="t3"]'); if (!t || !t.textContent.includes('respondido em')) return null;
      return { selo: ${seloSel}.textContent, respondido: true,
        rolagemHorizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth }; })()`,
    30000,
  );
  if (PRINT) {
    await avaliar(
      `(() => { const c = document.querySelector('[data-testid="nota-imovel"]'); window.scrollTo(0, window.scrollY + c.getBoundingClientRect().top - 72); return true; })()`,
    );
    await espera(300);
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    writeFileSync(PRINT.replace(/\.png$/, "-respondido.png"), Buffer.from(data, "base64"));
  }
  saida = { ...medida, depoisDoToque, errosPagina: [...errosPagina] };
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
console.log("MEDIDA_NOTA " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
