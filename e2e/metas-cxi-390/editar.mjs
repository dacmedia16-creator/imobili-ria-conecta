// F3 de "Metas 2027 — Corretor × Imobiliária" (t_eb423a31): jornada EDITAR E SALVAR no Google Chrome headless a 390 px,
// na ROTA VIVA /painel-metas com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/lib/metas-2027/corretor-x-imobiliaria.ajuste.route.test.ts (jornada_390px_editar_e_salvar), que
// sobe o banco falso (com estado) e o vite. Molde: e2e/metas-cxi-390/medir.mjs (F2). Rede externa bloqueada.
// Dados 100% fictícios. Uso: APP=... SESSAO='<json>' ALVO=<user_id> CAMPO=vgc VALOR='200.000' node editar.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const ALVO = process.env.ALVO;
const CAMPO = process.env.CAMPO || "vgc";
const VALOR = process.env.VALOR || "200.000";
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !ALVO) {
  console.error("faltam APP, SESSAO ou ALVO");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "cxi-chrome-ed-"));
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
  const toques = [];
  const tocar = async (nome, p) => {
    toques.push(nome);
    await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
    await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  /** Centro de um elemento só quando ele fica parado em duas leituras seguidas (layout assentado). */
  const pontoParado = async (nome, expr) => {
    for (const fim = Date.now() + PRAZO; ;) {
      const a = await ate(nome, expr);
      await espera(300);
      const b = await avaliar(expr).catch(() => null);
      if (b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1) return b;
      if (Date.now() > fim) throw new Error(`${nome} não ficou parado para o toque`);
    }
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
  // 1) Entra pelo item que já existe (Metas 2027 · Equipes) e TOCA na aba.
  await em("Page.navigate", { url: `${APP}/painel-metas` });
  const achaAba = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } const a = document.querySelector('[data-testid="aba-cxi"]'); if (!a || a.getBoundingClientRect().height === 0) return null; a.scrollIntoView({block:'center'}); const r = a.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
  await tocar("aba", await pontoParado("a aba", achaAba));
  const CARTAO = `document.querySelector('[data-testid="cxi-corretor-${ALVO}"]')`;
  await ate(
    "o cartão do corretor",
    `!!${CARTAO} && ${CARTAO}.getBoundingClientRect().height > 0`,
    60000,
  );

  // 2) TOCA no valor da imobiliária (campo) do cartão.
  const achaEditar = `(() => { const b = ${CARTAO}.querySelector('[data-testid="cxi-${CAMPO}"] [data-testid="editar-${CAMPO}"]'); if (!b) return null; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2, altura: r.height}; })()`;
  const pEditar = await pontoParado("o valor tocável", achaEditar);
  await tocar("valor", pEditar);
  const CAMPO_EL = `${CARTAO}.querySelector('[data-testid="campo-${CAMPO}"]')`;
  await ate("o campo aberto", `!!${CAMPO_EL}`, 20000);
  await espera(300);
  const editando = await avaliar(`(() => {
    const c = ${CAMPO_EL};
    const f = c.closest('form');
    const el = document.documentElement;
    const botoes = [...f.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return { texto: (b.textContent||'').trim(), altura: r.height, esquerda: r.left, direita: r.right }; });
    const rc = c.getBoundingClientRect();
    return {
      focado: document.activeElement === c,
      inputMode: c.getAttribute('inputmode'),
      valorInicial: c.value,
      campo: { altura: rc.height, esquerda: rc.left, direita: rc.right },
      botoes,
      larguraUtil: el.clientWidth,
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
    };
  })()`);
  // 3) DIGITA (teclado) e toca em OK.
  await avaliar(`(() => { const c = ${CAMPO_EL}; c.focus(); c.select(); return true; })()`);
  await em("Input.insertText", { text: VALOR });
  const digitado = await avaliar(`${CAMPO_EL}.value`);
  const achaOk = `(() => { const b = ${CARTAO}.querySelector('[data-testid="cxi-${CAMPO}"] [data-testid="ok"]'); if (!b) return null; b.scrollIntoView({block:'center'}); const r = b.getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
  await tocar("ok", await pontoParado("o botão OK", achaOk));
  await ate(
    "o valor salvo",
    `!${CAMPO_EL} && !!${CARTAO}.querySelector('[data-testid="cxi-${CAMPO}"] [data-testid="imob"][data-ajustado="sim"]')`,
    30000,
  );
  await espera(500);
  const depois = await avaliar(`(() => {
    const el = document.documentElement;
    const imob = ${CARTAO}.querySelector('[data-testid="cxi-${CAMPO}"] [data-testid="imob"]');
    const so = (x) => (x || '').split(String.fromCharCode(160)).join(' ').trim();
    return {
      imob: so(imob.textContent),
      ultimoAjuste: so(${CARTAO}.querySelector('[data-testid="cxi-ultimo-ajuste"]').textContent),
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      erros: ${CARTAO}.querySelectorAll('[role="alert"]').length,
    };
  })()`);
  saida = { editarAltura: pEditar.altura, editando, digitado, depois, toques, errosPagina };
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
console.log("MEDIDA_CXI_ED " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
