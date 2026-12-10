// F4 de "Ficha do colaborador completa" (t_bcbbcad8; SPEC t_76608e99 §7/§14 F4): no Google Chrome headless a 390 px,
// na ROTA VIVA /ficha-colaboradores (vite dev do repositório, layout autenticado real), toca no nome da pessoa, toca em
// "PDF desta ficha" e confere: alvo do botão, "Gerando…" desabilitado enquanto o registro da exportação não volta e o
// arquivo PDF baixado de verdade (nome sugerido + caminho). Chamado por FichaColaboradorCard.pdf.route.test.tsx, que
// sobe o banco falso (com o registro atrasado) e o vite. Molde: e2e/ficha-completa-390/medir.mjs. Sem dependências:
// DevTools Protocol pelo WebSocket do Node. Rede externa bloqueada: só 127.0.0.1. Dados 100% fictícios. Só leitura.
// Uso: APP=http://127.0.0.1:<vite> SESSAO=<json> NOME=<nome> PASTA=<dir> node e2e/ficha-pdf-390/baixar.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const NOME = process.env.NOME;
const PASTA = process.env.PASTA;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !NOME || !PASTA) {
  console.error("faltam APP, SESSAO, NOME ou PASTA");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "ficha-pdf-chrome-"));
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
const downloads = new Map(); // guid -> { nome, estado }
ws.onmessage = (ev) => {
  const m = JSON.parse(String(ev.data));
  if (m.id && pendentes.has(m.id)) {
    const { ok, falha } = pendentes.get(m.id);
    pendentes.delete(m.id);
    if (m.error) falha(new Error(m.error.message));
    else ok(m.result);
  } else if (m.method === "Runtime.exceptionThrown")
    errosPagina.push(m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? "erro");
  else if (m.method === "Browser.downloadWillBegin")
    downloads.set(m.params.guid, { nome: m.params.suggestedFilename, estado: "inProgress" });
  else if (m.method === "Browser.downloadProgress") {
    const d = downloads.get(m.params.guid) ?? { nome: null, estado: "" };
    d.estado = m.params.state;
    downloads.set(m.params.guid, d);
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
  await cdp("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: PASTA,
    eventsEnabled: true,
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
  const ate = async (nome, expr, prazo = PRAZO) => {
    const fim = Date.now() + prazo;
    for (;;) {
      const v = await avaliar(expr).catch(() => null);
      if (v) return v;
      if (Date.now() > fim) throw new Error(`tempo esgotado esperando ${nome}`);
      await espera(100);
    }
  };
  const tocar = async (p) => {
    await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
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
  await em("Page.navigate", { url: `${APP}/ficha-colaboradores` });

  // Seletores sempre escopados ao diálogo ABERTO (APRENDIZADOS 09/12: o que fecha continua no DOM).
  const CARTAO = `[role="dialog"][data-state="open"][data-testid="ficha-card"]`;
  const parado = (sel) => `(async () => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    const t = getComputedStyle(el).transform;
    return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)' || /^matrix\\(1, 0, 0, 1, /.test(t);
  })()`;
  /** Ponto parado no centro de um elemento (dispensa lembretes do layout, se houver). */
  const pontoParado = async (nome, acha) => {
    for (const fim = Date.now() + PRAZO; ;) {
      const a = await ate(nome, acha);
      await espera(250);
      const b = await avaliar(acha).catch(() => null);
      if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) return b;
      if (Date.now() > fim) throw new Error(`${nome} não ficou parado para o toque`);
    }
  };
  const acharNome = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; }
    const b = [...document.querySelectorAll('[data-testid="ficha-abrir-card"]')].find(e => (e.textContent || '').trim() === ${JSON.stringify(NOME)});
    if (!b) return null; b.scrollIntoView({block:'center', inline:'nearest'}); const r = b.getBoundingClientRect();
    return r.width ? {x: r.left + Math.min(r.width/2, 20), y: r.top + r.height/2} : null; })()`;
  await tocar(await pontoParado("o nome na lista", acharNome));
  await ate("o cartão aberto", parado(CARTAO), 30000);

  const BOTAO = `${CARTAO} [data-testid="ficha-card-pdf"]`;
  const acharBotao = `(() => { const b = document.querySelector(${JSON.stringify(BOTAO)}); if (!b) return null;
    b.scrollIntoView({block:'center', inline:'nearest'}); const r = b.getBoundingClientRect();
    return r.width ? {x: r.left + r.width/2, y: r.top + r.height/2} : null; })()`;
  const ponto = await pontoParado("o botão PDF desta ficha", acharBotao);
  const botaoAntes =
    await avaliar(`(() => { const b = document.querySelector(${JSON.stringify(BOTAO)}); const r = b.getBoundingClientRect();
    return { texto: b.textContent.trim(), desabilitado: b.disabled, altura: r.height, largura: r.width, esq: r.left, dir: r.right }; })()`);
  await tocar(ponto);
  // O banco falso segura o registro da exportação: o botão tem de ficar "Gerando…" e desabilitado nesse meio tempo.
  const durante = await ate(
    "o botão em Gerando…",
    `(() => { const b = document.querySelector(${JSON.stringify(BOTAO)}); return b && b.textContent.trim() === 'Gerando…' ? { texto: b.textContent.trim(), desabilitado: b.disabled } : null; })()`,
    30000,
  );
  const baixado = await (async () => {
    for (const fim = Date.now() + 60000; ;) {
      const pronto = [...downloads.values()].find((d) => d.estado === "completed");
      if (pronto) return pronto;
      if ([...downloads.values()].some((d) => d.estado === "canceled"))
        throw new Error("download cancelado");
      if (Date.now() > fim) throw new Error("o PDF não foi baixado");
      await espera(100);
    }
  })();
  const depois = await ate(
    "o botão voltar",
    `(() => { const b = document.querySelector(${JSON.stringify(BOTAO)}); return b && b.textContent.trim() === 'PDF desta ficha' ? { texto: b.textContent.trim(), desabilitado: b.disabled } : null; })()`,
    30000,
  );
  saida = {
    caminho: await avaliar("location.pathname"),
    viewport: await avaliar("[innerWidth, innerHeight]"),
    paginaRolagemHorizontal: await avaliar(
      "document.documentElement.scrollWidth > document.documentElement.clientWidth",
    ),
    botaoAntes,
    durante,
    depois,
    arquivo: baixado.nome,
    downloads: downloads.size,
    errosPagina,
  };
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
console.log("BAIXOU_FICHA " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
