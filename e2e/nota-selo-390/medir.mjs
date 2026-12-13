// Nota do imóvel F4 (t_57f2fbb5): selo em "Minhas captações" no Google Chrome headless a 390 px, na ROTA VIVA
// /minha-carreira com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/routes/_authenticated/minha-carreira-nota-selo.route.test.tsx, que sobe o banco fictício e o
// vite. Molde: e2e/contratos-percentual-390/jornada.mjs. Rede externa bloqueada (só 127.0.0.1). Dados fictícios.
// Mede 3 estados (carregando, selos, erro): rolagem lateral, alvos ≥ 44 px, salto de layout e 1 toque até o
// Feedback. Saída: só medidas, textos dos selos e contagens (sem nomes).
// Uso: APP=http://127.0.0.1:<vite> MOCK=http://127.0.0.1:<banco> SESSAO='<json>' [OUT_DIR=<prints>] node medir.mjs
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const MOCK = process.env.MOCK;
const SESSAO = process.env.SESSAO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !MOCK || !SESSAO) {
  console.error("faltam APP, MOCK ou SESSAO");
  process.exit(2);
}
const OUT =
  process.env.OUT_DIR ||
  mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "nota-selo-prints-"));
mkdirSync(OUT, { recursive: true });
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
let diagnostico = null;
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
      await espera(100);
    }
  };
  diagnostico = () =>
    avaliar(
      `({ rota: location.pathname + location.search, testids: [...new Set([...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid.replace(/[0-9a-f-]{36}/, 'ID')))].slice(0, 40), aba: document.querySelector('[role=tab][data-state=active]')?.textContent || null, dialogo: !!document.querySelector('[role=dialog],[role=alertdialog]'), botoes: [...document.querySelectorAll('[role=dialog] button,[role=alertdialog] button')].map(b => b.textContent.trim()).slice(0, 8) })`,
    );
  const cenario = (c) => fetch(`${MOCK}/__cenario?c=${c}`).then((r) => r.json());
  const print = async (nome) => {
    const { data } = await em("Page.captureScreenshot", { format: "png" });
    const arq = path.join(OUT, `nota-selo-390-${nome}.png`);
    writeFileSync(arq, Buffer.from(data, "base64"));
    prints.push(arq);
  };
  // Fecha avisos de outras áreas ("Complete seu cadastro" etc.) que não são desta fatia.
  const fecharAvisos = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) d.click(); return true; })()`;
  const UL = "[data-testid=minhas-captacoes]";
  const LINHA_1 = "000000000001"; // 1ª aprovada
  const LINHA_VENDIDA = "000000000005"; // aprovada assinada com venda ligada (minhas_captacoes: "vendida")
  const estados = {};
  const alvos = [];
  const prints = [];
  let dentroDoAppShell = false;
  const medir = async (estado) => {
    await avaliar(
      `Promise.all(document.getAnimations().filter(a => !/pulse/.test(a.animationName || '')).map(a => a.finished.catch(() => null))).then(() => true)`,
    );
    const m = await avaliar(`(() => {
      const el = document.documentElement;
      const ul = document.querySelector(${JSON.stringify(UL)});
      if (!ul) return null;
      const card = ul.closest('.rounded-xl, [class*=card]') || ul.parentElement.parentElement;
      // Print com o título do quadro visível (o cabeçalho fixo do app cobre ~64 px do topo).
      card.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -72);
      const naTela = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const alvos = [...card.querySelectorAll('a, button, input, select')].filter(naTela).map(e => {
        const r = e.getBoundingClientRect();
        return { texto: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\\d+/g, '#').slice(0, 40), altura: Math.round(r.height * 100) / 100, largura: Math.round(r.width * 100) / 100 };
      });
      return {
        rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
        dentroDoAppShell: !!document.getElementById('conteudo-principal')?.contains(ul),
        alvos,
      };
    })()`);
    if (!m) throw new Error(`sem lista para medir ${estado}`);
    estados[estado] = { rolagemHorizontal: m.rolagemHorizontal };
    for (const a of m.alvos) alvos.push({ estado, ...a });
    if (estado === "selos") dentroDoAppShell = m.dentroDoAppShell;
    await print(estado);
  };
  // Posição da caixa do selo (ou da reserva) e do texto do imóvel, relativas à linha da lista. `fim` = final do
  // capture_id da linha (1ª aprovada e a vendida, devolução 1).
  const posicao = (fim) => `(() => {
    const li = [...document.querySelectorAll(${JSON.stringify(UL)} + ' > li')].find(l => l.querySelector('[data-testid$="${fim}"]'));
    if (!li) return null;
    const caixa = li.querySelector('[data-testid^=nota-selo]');
    const texto = li.querySelector('div.min-w-0');
    if (!caixa || !texto) return null;
    const L = li.getBoundingClientRect(), c = caixa.getBoundingClientRect(), t = texto.getBoundingClientRect();
    return { reserva: caixa.dataset.testid.startsWith('nota-selo-reserva'), c: [c.left - L.left, c.top - L.top, c.width, c.height], t: [t.left - L.left, t.top - L.top, t.width], li: L.height };
  })()`;
  const dif = (a, b) => Math.round(a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) * 100) / 100;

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

  // 1) Carregando (a nota demora 2,5 s): a reserva ocupa o lugar do selo.
  await cenario("lento");
  await em("Page.navigate", { url: `${APP}/minha-carreira?aba=pendencias` });
  const antes = await ate(
    "a reserva do selo",
    `(() => { ${fecharAvisos}; const p = ${posicao(LINHA_1)}; const v = ${posicao(LINHA_VENDIDA)}; return p && p.reserva && v && v.reserva ? { p, v } : null; })()`,
  );
  await medir("carregando");

  // 2) Selos prontos: mesmo lugar, mesmo tamanho; o texto do imóvel não se mexe.
  const depois = await ate(
    "o selo",
    `(() => { const p = ${posicao(LINHA_1)}; const v = ${posicao(LINHA_VENDIDA)}; return p && !p.reserva && v && !v.reserva ? { p, v } : null; })()`,
  );
  await ate(
    "todos os selos",
    `document.querySelectorAll('${UL} a[data-testid^=nota-selo], ${UL} [role=img][data-testid^=nota-selo]').length === 4`,
  );
  const selos = await avaliar(
    `[...document.querySelectorAll('${UL} [data-testid^=nota-selo]')].map(e => e.textContent.trim())`,
  );
  await medir("selos");
  // Print também da linha da vendida (fica abaixo da dobra no print do quadro).
  await avaliar(
    `(() => { const e = document.querySelector('${UL} [data-testid$="${LINHA_VENDIDA}"]'); e.scrollIntoView({ block: 'center' }); return true; })()`,
  );
  await print("selos-vendida");
  const contagem = await fetch(`${MOCK}/__chamadas`).then((r) => r.json());
  const chamadasNota = contagem.nota;
  const chamadasCaps = contagem.caps;

  // 3) 1 toque no 1º selo abre o Feedback do imóvel.
  let toques = 0;
  const p = await avaliar(
    `(() => { const e = document.querySelector('${UL} a[data-testid^=nota-selo]'); e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); const x = r.left + r.width/2, y = r.top + r.height/2; const t = document.elementFromPoint(x, y); return t && (t === e || e.contains(t)) ? {x, y} : null; })()`,
  );
  if (!p) throw new Error("selo coberto por outro elemento");
  toques++;
  await em("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
  await em("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const destino = await ate(
    "o Feedback",
    `location.pathname === '/feedback' ? location.pathname + location.search : null`,
    60000,
  );
  // Devolução 1: não basta a URL. A guarda real (owner_feedback_enabled) tem de deixar entrar e o detalhe do
  // imóvel tocado tem de abrir sozinho (título "Imóvel <código>"), sem mais nenhum toque.
  const detalhe = await ate(
    "o detalhe do imóvel no Feedback",
    `(() => { const h = document.querySelector('h1'); return location.pathname === '/feedback' && h && /^Imóvel /.test(h.textContent.trim()) ? h.textContent.trim().split(' · ')[0] : null; })()`,
    60000,
  );
  await print("detalhe");

  // 4) RPC falha (função ainda não publicada): lista intacta + linha discreta com "Tentar de novo".
  await cenario("falha");
  await em("Page.navigate", { url: `${APP}/minha-carreira?aba=pendencias` });
  await ate(
    "a linha de erro",
    `(() => { ${fecharAvisos}; return !!document.querySelector('[data-testid=nota-erro]') && document.querySelectorAll('${UL} > li').length === 5; })()`,
  );
  await medir("erro");

  saida = {
    viewport: await avaliar("innerWidth"),
    dentroDoAppShell,
    estados,
    alvos,
    menores: alvos.filter((a) => a.altura < 44 || a.largura < 44),
    selos,
    salto: { caixa: dif(antes.p.c, depois.p.c), texto: dif(antes.p.t, depois.p.t) },
    saltoVendida: { caixa: dif(antes.v.c, depois.v.c), texto: dif(antes.v.t, depois.v.t) },
    toquesAteFeedback: toques,
    destino,
    detalhe,
    prints,
    chamadasNota,
    chamadasCaps,
    errosPagina,
    externas,
  };
} catch (e) {
  // Diagnóstico sem dado pessoal: só a rota, os testids presentes e o tamanho do texto da página.
  let onde = null;
  try {
    onde = await diagnostico?.();
  } catch {
    /* página fechada */
  }
  saida = { erro: e.message, onde, errosPagina, externas };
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
