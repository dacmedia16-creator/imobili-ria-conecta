// F4 "Entrar como" líderes (t_49e02a31): mede o botão "Entrar como" e a confirmação na ROTA VIVA /admin/usuarios,
// no Google Chrome headless a 390 px, com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/routes/_authenticated/admin.usuarios.entrar-como.route.test.tsx (caso 14), que sobe o Supabase
// falso e o vite. Molde: e2e/captacao-envio-auto-390/medir.mjs (DevTools Protocol pelo WebSocket nativo do Node 24).
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' ALVO=<uuid> [PRINT=<arquivo.png>] node e2e/entrar-como-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const ALVO = process.env.ALVO;
const PRINT = process.env.PRINT || "";
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !ALVO) {
  console.error("faltam APP, SESSAO ou ALVO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "f4-chrome-"));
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
          "document.body ? document.body.innerText.slice(0, 400) : ''",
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
  await em("Page.navigate", { url: `${APP}/admin/usuarios` });

  const sel = `[data-usuario-card="${ALVO}"] [data-testid="entrar-como-lider"]`;
  // Dispensa lembretes do layout autenticado, espera o botão (a tela pergunta ao servidor) e a tela parar.
  const estavel = `(async () => {
    const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim()));
    if (d) { d.click(); return null; }
    const e = document.querySelector('${sel}');
    if (!e) return null;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    e.scrollIntoView({ block: 'center' });
    await new Promise(r => setTimeout(r, 200));
    const r = e.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, altura: r.height, largura: r.width,
      esquerda: r.left, direita: r.right,
      livreParaToque: !!topo && (topo === e || e.contains(topo)), texto: e.textContent.trim() };
  })()`;
  await ate("o botão Entrar como", estavel);
  // 1ª carga do `vite dev` pode otimizar dependências e recarregar no meio (erro de import dinâmico efêmero).
  // Mede numa carga LIMPA: recarrega com o servidor já aquecido e só conta os erros desta carga.
  errosPagina.length = 0;
  await em("Page.reload", { ignoreCache: false });
  await espera(500);
  await ate("o botão Entrar como (2ª carga)", estavel);
  await espera(400);
  const botao = await avaliar(estavel);
  const lista = await avaliar(`(() => {
    const p = document.getElementById('conteudo-principal');
    return {
      caminho: location.pathname,
      viewport: innerWidth,
      rolagemHorizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      dentroDoAppShell: !!p && p.contains(document.querySelector('${sel}')),
      botoesEntrarComo: document.querySelectorAll('[data-testid="entrar-como-lider"]').length,
    };
  })()`);
  if (PRINT) {
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    writeFileSync(PRINT.replace(/\.png$/, "-lista.png"), Buffer.from(data, "base64"));
  }
  // Toque de verdade no centro medido do botão da linha.
  await tocar(botao);
  const dialogo = `(async () => {
    const d = document.querySelector('[role="alertdialog"][data-state="open"]');
    if (!d) return null;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    if (getComputedStyle(d).transform !== 'none') return null;
    const med = (e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      return { altura: r.height, largura: r.width, esquerda: r.left, direita: r.right,
        livreParaToque: !!t && (t === e || e.contains(t)), texto: e.textContent.trim() }; };
    const entrar = d.querySelector('[data-testid="confirmar-entrar-como-entrar"]');
    const cancelar = [...d.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancelar');
    const r = d.getBoundingClientRect();
    return { texto: d.innerText, entrar: med(entrar), cancelar: med(cancelar),
      dentroDaTela: r.left >= 0 && r.right <= innerWidth };
  })()`;
  const confirmacao = await ate("a confirmação aberta e parada", dialogo, 30000);
  if (PRINT) {
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    writeFileSync(PRINT, Buffer.from(data, "base64"));
  }
  saida = { lista, botao, confirmacao, errosPagina };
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
console.log("MEDIDA_F4 " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
