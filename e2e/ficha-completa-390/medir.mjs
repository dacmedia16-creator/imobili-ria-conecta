// F3 de "Ficha do colaborador completa" (t_c4231a16; SPEC t_76608e99 §5/§14 F3): mede o CARTÃO COMPLETO no Google
// Chrome headless a 390 px, na ROTA VIVA /ficha-colaboradores com o layout autenticado real (vite dev do repositório).
// Chamado por src/components/ficha/FichaColaboradorCard.completo.route.test.tsx, que sobe o banco falso e o vite.
// Molde: e2e/ficha-foto-390/medir.mjs (mesma abertura por toque e espera da animação). Sem dependências: DevTools
// Protocol pelo WebSocket do Node. Rede externa bloqueada: só 127.0.0.1. Dados 100% fictícios. Só leitura.
// Uso: APP=http://127.0.0.1:<vite> SESSAO=<json> NOME_LONGO=<nome> node e2e/ficha-completa-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const NOME_LONGO = process.env.NOME_LONGO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !NOME_LONGO) {
  console.error("faltam APP, SESSAO ou NOME_LONGO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "ficha-completa-chrome-"));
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
let gravando = false;
let ultimaRede = Date.now();
const rede = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(String(ev.data));
  if (m.id && pendentes.has(m.id)) {
    const { ok, falha } = pendentes.get(m.id);
    pendentes.delete(m.id);
    if (m.error) falha(new Error(m.error.message));
    else ok(m.result);
  } else if (m.method === "Runtime.exceptionThrown")
    errosPagina.push(m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "erro");
  else if (m.method === "Network.requestWillBeSent") {
    ultimaRede = Date.now();
    if (!gravando) return;
    const u = new URL(m.params.request.url);
    // Só o caminho (sem host/consulta): nada de dado pessoal no relatório.
    rede.push(u.protocol === "data:" ? "data:" : u.pathname);
  }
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
      await espera(150);
    }
  };
  const tocar = async (p) => {
    await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await em("Runtime.enable");
  await em("Page.enable");
  await em("Network.enable");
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
  await em("Page.navigate", { url: `${APP}/ficha-colaboradores` });

  // Seletores sempre escopados ao diálogo ABERTO (APRENDIZADOS 09/12: o que fecha continua no DOM).
  const CARTAO = `[role="dialog"][data-state="open"][data-testid="ficha-card"]`;
  // Espera as animações (zoom-in-95 do cartão, fade da foto) e o transform voltar a none antes de medir.
  const parado = (sel) => `(async () => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    const t = getComputedStyle(el).transform;
    return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)' || /^matrix\\(1, 0, 0, 1, /.test(t);
  })()`;

  /** Abre o cartão da pessoa tocando no nome dela na lista (dispensa lembretes do layout, se houver). */
  const abrirCartao = async (nome) => {
    const acha = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; }
      const b = [...document.querySelectorAll('[data-testid="ficha-abrir-card"]')].find(e => (e.textContent || '').trim() === ${JSON.stringify(nome)});
      if (!b) return null; b.scrollIntoView({block:'center', inline:'nearest'}); const r = b.getBoundingClientRect();
      return r.width ? {x: r.left + Math.min(r.width/2, 20), y: r.top + r.height/2} : null; })()`;
    let ponto = null;
    for (const fim = Date.now() + PRAZO; !ponto;) {
      const a = await ate("o nome na lista", acha);
      await espera(250);
      const b = await avaliar(acha).catch(() => null);
      if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) ponto = b;
      else if (Date.now() > fim) throw new Error("o nome não ficou parado para o toque");
    }
    await tocar(ponto);
    await ate("o cartão aberto", parado(CARTAO), 30000);
  };
  // ---- F3: cartão completo da pessoa com nome, e-mail, CPF e links compridos. Mede depois da animação.
  await abrirCartao(NOME_LONGO);
  await ate("o cartão parado", parado(CARTAO), 30000);
  const medida = await avaliar(`(() => {
    const c = document.querySelector(${JSON.stringify(CARTAO)});
    const r = c.getBoundingClientRect();
    const dds = [...c.querySelectorAll('dd, [data-testid="ficha-card-faltando"], h2, p')];
    const foraDoCartao = dds.filter((d) => { const q = d.getBoundingClientRect(); return q.left < r.left - 0.5 || q.right > r.right + 0.5; }).length;
    const transbordando = dds.filter((d) => d.scrollWidth > d.clientWidth + 1).length;
    const link = c.querySelector('a[href^="http"]');
    const lr = link ? link.getBoundingClientRect() : null;
    return {
      viewportL: innerWidth, viewportA: innerHeight,
      cartaoEsq: r.left, cartaoDir: r.right, cartaoL: r.width,
      cartaoRolagemHorizontal: c.scrollWidth > c.clientWidth + 1,
      paginaRolagemHorizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      colunas: getComputedStyle(c.querySelector('[data-testid="ficha-card-secao"]').parentElement).gridTemplateColumns.split(' ').length,
      secoes: [...c.querySelectorAll('[data-testid="ficha-card-secao"]')].map((s) => s.getAttribute('aria-label')),
      itensMedidos: dds.length, foraDoCartao, transbordando,
      link: lr ? { esq: lr.left, dir: lr.right, alvo: link.getAttribute('target'), rel: link.getAttribute('rel') } : null,
      temFaltando: !!c.querySelector('[data-testid="ficha-card-faltando"]'),
      transform: getComputedStyle(c).transform,
    };
  })()`);
  saida = { caminho: await avaliar("location.pathname"), medida, errosPagina };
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
console.log("MEDIDA_FICHA " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
