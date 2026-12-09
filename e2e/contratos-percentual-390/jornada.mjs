// Contrato do corretor v2 — F2 (t_070d6985): jornada no Google Chrome headless a 390 px, na ROTA VIVA
// /contratos-corretores com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/routes/_authenticated/contratos-corretores-percentual.route.test.tsx, que sobe o banco fictício
// (com estado) e o vite. Molde: e2e/metas-cxi-390/medir.mjs. Rede externa bloqueada (só 127.0.0.1).
// Dados 100% fictícios. Saída: só medidas e contagens (sem nomes).
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' ALVO=<user_id> node e2e/contratos-percentual-390/jornada.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const ALVO = process.env.ALVO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !ALVO) {
  console.error("faltam APP, SESSAO ou ALVO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "pct-chrome-"));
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
const externas = [];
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
    const u = m.params.request?.url ?? "";
    if (!/^(https?:\/\/127\.0\.0\.1[:/]|data:|blob:|chrome)/.test(u))
      externas.push(u.replace(/\?.*/, ""));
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
      await espera(250);
    }
  };
  let toques = 0;
  const tocar = async (p) => {
    toques++;
    await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  // Centro do elemento (rolado para o meio da tela) só quando nada o cobre; senão null.
  const ponto = (sel) =>
    `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; const x = r.left + r.width/2, y = r.top + r.height/2; const t = document.elementFromPoint(x, y); return t && (t === e || e.contains(t)) ? {x, y} : null; })()`;
  const tocarEm = async (nome, sel) => {
    let p = null;
    for (const fim = Date.now() + 60000; !p;) {
      const a = await ate(nome, ponto(sel));
      await espera(250);
      const b = await avaliar(ponto(sel)).catch(() => null);
      if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) p = b;
      else if (Date.now() > fim) throw new Error(`${nome} não ficou parado para o toque`);
    }
    await tocar(p);
  };
  // Diálogo do Radix anima (zoom-in-95): mede só depois de transform: none e de todas as animações.
  const assentar = `(async () => { for (let i = 0; i < 40; i++) { await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))); const d = document.querySelector('[role=dialog][data-state=open]'); if (!d || getComputedStyle(d).transform === 'none') return true; await new Promise(r => setTimeout(r, 100)); } return true; })()`;
  const medir = (escopo) => `(() => {
    const el = document.documentElement;
    const raiz = ${escopo === "dialogo" ? `document.querySelector('[role=dialog][data-state=open]')` : `document.querySelector('[data-contratos-page]')`};
    const naTela = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const alvos = [...raiz.querySelectorAll('a, button, input, select')].filter(naTela).filter(e => !e.closest('[data-contratos-print-sheet]')).map(e => {
      const r = e.getBoundingClientRect();
      return { texto: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\\d+/g, '#').slice(0, 40), altura: Math.round(r.height * 100) / 100, largura: Math.round(r.width * 100) / 100 };
    });
    return {
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      dentroDoAppShell: !!document.getElementById('conteudo-principal')?.contains(document.querySelector('[data-contratos-page]')),
      alvos,
    };
  })()`;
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
  await em("Page.navigate", { url: `${APP}/contratos-corretores` });
  const botao = `[data-testid="editar-${ALVO}"]`;
  // Lembretes do layout (se houver) são dispensados antes de começar a jornada.
  await ate(
    "o cartão da pessoa",
    `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } return !!document.querySelector(${JSON.stringify(botao)}); })()`,
  );
  await avaliar(assentar);
  const lista = await avaliar(medir("lista"));
  await tocarEm("Completar", botao);
  await ate(
    "o diálogo",
    `!!document.querySelector('[role=dialog][data-state=open] [data-testid="pct-70"]')`,
    30000,
  );
  await avaliar(assentar);
  const dialogoAberto = await avaliar(medir("dialogo"));
  await tocarEm("70%", `[role=dialog][data-state=open] [data-testid="pct-70"]`);
  await ate(
    "o campo de prazo",
    `!!document.querySelector('[role=dialog][data-state=open] [data-testid="campo-prazo-final"]')`,
    30000,
  );
  // Toque no campo para abrir o teclado numérico não conta como passo da escolha (é digitação).
  await avaliar(
    `(() => { document.querySelector('[data-testid="campo-prazo-final"]').focus(); return true; })()`,
  );
  await em("Input.insertText", { text: "31122027" });
  await ate(
    "o prazo mascarado",
    `document.querySelector('[data-testid="campo-prazo-final"]').value === '31/12/2027'`,
    10000,
  );
  await avaliar(assentar);
  const dialogoPrazo = await avaliar(medir("dialogo"));
  await tocarEm("Salvar", `[role=dialog][data-state=open] [data-testid="salvar-percentual"]`);
  await ate("a confirmação de salvo", `!!document.querySelector('[data-testid="salvo"]')`, 30000);
  const contagemDepois = await ate(
    "a contagem relida",
    `(() => { const b = [...document.querySelectorAll('[data-testid="filtros-completar"] button')].find(e => /^Sem percentual/.test(e.textContent || '')); return b && /\\(0\\)/.test(b.textContent) ? b.textContent.trim() : null; })()`,
    30000,
  );
  const alvos = [...lista.alvos, ...dialogoAberto.alvos, ...dialogoPrazo.alvos];
  saida = {
    viewport: await avaliar("innerWidth"),
    dentroDoAppShell: lista.dentroDoAppShell,
    lista: { rolagemHorizontal: lista.rolagemHorizontal },
    dialogoAberto: { rolagemHorizontal: dialogoAberto.rolagemHorizontal },
    dialogoPrazo: { rolagemHorizontal: dialogoPrazo.rolagemHorizontal },
    alvos,
    menores: alvos.filter((a) => a.altura < 44 || a.largura < 44),
    toques,
    salvoVisivel: true,
    contagemDepois,
    errosPagina,
    externas,
  };
} catch (e) {
  saida = { erro: e.message, errosPagina, externas };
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
console.log("MEDIDA_PCT " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
