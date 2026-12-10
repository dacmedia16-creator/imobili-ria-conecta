// F4 de "Metas 2027 · Acompanhar" (t_6bad9a1f): jornada "Todos os corretores" no Google Chrome headless a 390 px, na
// ROTA VIVA /painel-metas com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/lib/metas-2027/acompanhar-todos.route.test.ts (L12), que sobe o banco falso e o vite.
// Molde: e2e/metas-acompanhar-390/medir.mjs (F3). Sem dependências: DevTools Protocol pelo WebSocket do Node 24.
// Rede externa bloqueada (host-resolver-rules): só 127.0.0.1. Dados 100% fictícios. Só leitura.
// O relógio da página é deslocado para AGORA (ms) — só o Date; os temporizadores seguem reais.
// Jornada (toques reais): Visão geral → TOQUE na aba Acompanhar → TOQUE em "Todos os corretores" → mede → TOQUE na
// busca e DIGITA "dora" → mede → TOQUE no corretor → TOQUE em Voltar → barra clássica → mede (busca mantida).
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' AGORA=<ms> node e2e/metas-acompanhar-todos-390/medir.mjs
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
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "acomp-chrome-"));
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
  // 1) Entra pelo item que já existe (Metas 2027 · Equipes = /painel-metas), na visão geral.
  await em("Page.navigate", { url: `${APP}/painel-metas` });
  // 2) TOCA na aba Acompanhar (diretoria: abre na imobiliária inteira).
  await tocarEm("a aba Acompanhar", '[data-testid="aba-acompanhar"]');
  await ate(
    "a imobiliária",
    `location.search.includes('v=acompanhar') && document.querySelector('[data-testid="acomp-nivel"]')?.dataset.nivel === 'imobiliaria'`,
    60000,
  );
  // 3) TOCA em "Todos os corretores".
  await tocarEm("Todos os corretores", '[data-testid="acomp-ver-todos"]');
  await ate("a lista", `!!document.querySelector('[data-testid="acomp-todos-busca"]')`, 30000);

  const medir = `(async () => {
    let antes = '';
    for (let i = 0; i < 40; i++) {
      await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
      const r = document.querySelector('[data-testid="acomp"]').getBoundingClientRect();
      const agora = JSON.stringify([r.top, r.height, r.width]);
      if (agora === antes) break;
      antes = agora;
      await new Promise(r => setTimeout(r, 150));
    }
    const el = document.documentElement;
    const caixa = document.querySelector('[data-testid="acomp"]');
    const lista = caixa.querySelector('[data-testid="acomp-todos"]');
    const principal = document.getElementById('conteudo-principal');
    const naTela = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const alvos = [...document.querySelectorAll('[data-testid^="aba-"]'), ...caixa.querySelectorAll('a, button, input, select')].filter(naTela);
    const toques = alvos.map(e => {
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { texto: (e.textContent || e.getAttribute('placeholder') || '').trim().slice(0, 60), altura: r.height, largura: r.width,
        esquerda: r.left, direita: r.right, livreParaToque: !!topo && (topo === e || e.contains(topo)) };
    });
    const itens = lista ? [...lista.querySelectorAll('[data-testid^="acomp-todos-item-"]')].filter(naTela) : [];
    const colunas = new Set(itens.map(c => Math.round(c.getBoundingClientRect().left))).size;
    // Nenhum texto cortado: nada dentro do item passa da borda dele, e o nome aparece inteiro (sem reticências).
    const vazando = itens.flatMap(c => { const rc = c.getBoundingClientRect(); return [...c.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > rc.right + 0.5 || r.left < rc.left - 0.5); }); }).length;
    const busca = caixa.querySelector('[data-testid="acomp-todos-busca"]');
    return {
      nivel: caixa.querySelector('[data-testid="acomp-nivel"]').dataset.nivel,
      caminho: location.pathname + location.search,
      viewport: innerWidth,
      larguraUtil: el.clientWidth,
      rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
      dentroDoAppShell: !!principal && principal.contains(caixa),
      itens: itens.length, colunas, vazando,
      nomes: itens.map(i => (i.querySelector('.font-semibold')?.textContent || '').trim()),
      busca: busca ? busca.value : null,
      fonteBusca: busca ? parseFloat(getComputedStyle(busca).fontSize) : null,
      toques,
    };
  })()`;
  const medidas = [];
  medidas.push(await avaliar(medir)); // lista inteira
  // 4) TOCA no campo e DIGITA "dora" (sem acento, minúscula) pelo teclado do navegador.
  await tocarEm("a busca", '[data-testid="acomp-todos-busca"]');
  await em("Input.insertText", { text: "dora" });
  await ate(
    "o filtro",
    `document.querySelectorAll('[data-testid^="acomp-todos-item-"]').length === 1`,
    30000,
  );
  medidas.push(await avaliar(medir)); // filtrada
  // 5) TOCA no corretor achado → abre o corretor.
  await tocarEm("o corretor achado", '[data-testid^="acomp-todos-item-"]');
  await ate(
    "o corretor",
    `document.querySelector('[data-testid="acomp-nivel"]')?.dataset.nivel === 'corretor' && document.querySelectorAll('[data-testid^="cartao-"]').length === 4`,
    30000,
  );
  const corretor = await avaliar(
    `({ nome: document.querySelector('[data-testid="acomp-nivel"]').textContent, voltar: document.querySelector('[data-testid="acomp-voltar"]').textContent.trim() })`,
  );
  // 6) TOCA em Voltar → volta à lista com a busca mantida. Barra de rolagem clássica e mede de novo.
  await tocarEm("o Voltar", '[data-testid="acomp-voltar"]');
  await ate(
    "a lista de novo",
    `!!document.querySelector('[data-testid="acomp-todos-busca"]')`,
    30000,
  );
  await celular(false);
  await em("Emulation.setScrollbarsHidden", { hidden: false }).catch(() => null);
  await avaliar(
    `(() => { const s = document.createElement('style'); s.textContent = '::-webkit-scrollbar{width:15px;height:15px;background:#ddd}'; document.head.appendChild(s); document.documentElement.style.overflowY = 'scroll'; return true; })()`,
  );
  await espera(400);
  medidas.push(await avaliar(medir)); // depois de voltar
  saida = { medidas, corretor, errosPagina };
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
console.log("MEDIDA_TODOS " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
