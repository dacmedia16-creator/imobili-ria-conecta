// Contrato do corretor v2 — F2 (t_070d6985): jornada no Google Chrome headless a 390 px, na ROTA VIVA
// /contratos-corretores com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/routes/_authenticated/contratos-corretores-percentual.route.test.tsx, que sobe o banco fictício
// (com estado) e o vite. Molde: e2e/metas-cxi-390/medir.mjs. Rede externa bloqueada (só 127.0.0.1).
// Dados 100% fictícios. Saída: só medidas e contagens (sem nomes).
// Quatro caminhos medidos com toques reais (touchStart/touchEnd; o foco no campo conta como toque):
//   comum (sem percentual: Completar → 45% → Salvar), prazo digitado, prazo pelo calendário e 70→40 com
//   a confirmação. Mede rolagem lateral e alvos ≥ 44 px em 6 estados, depois das animações.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' node e2e/contratos-percentual-390/jornada.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO) {
  console.error("faltam APP ou SESSAO");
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
    `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e || e.disabled) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); if (!r.width || !r.height) return null; const x = r.left + r.width/2, y = r.top + r.height/2; const t = document.elementFromPoint(x, y); return t && (t === e || e.contains(t)) ? {x, y} : null; })()`;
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
  // Seletor de botão pelo texto visível (o mesmo rótulo que a pessoa lê).
  const porTexto = (escopo, texto) =>
    `(() => { const e = [...document.querySelectorAll(${JSON.stringify(escopo + " button")})].find(b => (b.textContent || '').trim() === ${JSON.stringify(texto)}); if (!e) return null; e.setAttribute('data-alvo-jornada', ${JSON.stringify(texto)}); return true; })()`;
  const tocarTexto = async (nome, escopo, texto) => {
    await ate(nome, porTexto(escopo, texto));
    await tocarEm(nome, `[data-alvo-jornada=${JSON.stringify(texto)}]`);
    await avaliar(
      `document.querySelectorAll('[data-alvo-jornada]').forEach(e => e.removeAttribute('data-alvo-jornada'))`,
    );
  };
  // Diálogos do Radix animam (zoom-in-95): mede só depois de transform: none e de todas as animações.
  const assentar = `(async () => { for (let i = 0; i < 40; i++) { await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))); const d = document.querySelector('[role=dialog][data-state=open], [role=alertdialog][data-state=open]'); if (!d || getComputedStyle(d).transform === 'none') return true; await new Promise(r => setTimeout(r, 100)); } return true; })()`;
  const estados = {};
  const alvos = [];
  let dentroDoAppShell = false;
  const medir = async (estado, raizSel) => {
    await avaliar(assentar);
    const m = await avaliar(`(() => {
      const el = document.documentElement;
      const raiz = document.querySelector(${JSON.stringify(raizSel)});
      if (!raiz) return null;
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
    })()`);
    if (!m) throw new Error(`sem raiz para medir ${estado}`);
    estados[estado] = { rolagemHorizontal: m.rolagemHorizontal };
    for (const a of m.alvos) alvos.push({ estado, ...a });
    if (estado === "lista") dentroDoAppShell = m.dentroDoAppShell;
  };
  const DLG = "[role=dialog][data-state=open]";
  const abrirPessoa = async (id) => {
    toques = 0;
    await tocarEm(`Completar ${id}`, `[data-testid="editar-${id}"]`);
    await ate("o diálogo", `!!document.querySelector('${DLG} [data-testid="pct-70"]')`, 30000);
  };
  const esperarSalvo = async () => {
    await ate(
      "a confirmação de salvo",
      `!!document.querySelector('[data-testid="salvo"]') && !document.querySelector('${DLG}')`,
      30000,
    );
    // a lista relida volta a mostrar os botões de edição
    await ate(
      "a lista relida",
      `document.querySelectorAll('[data-testid^="editar-"]').length > 0`,
      30000,
    );
    await avaliar(assentar);
  };
  const contagemToques = {};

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
  // Lembretes do layout (se houver) são dispensados antes de começar a jornada.
  await ate(
    "a lista",
    `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } return !!document.querySelector('[data-testid="editar-a2"]'); })()`,
  );
  await medir("lista", "[data-contratos-page]");

  // 1) Caminho comum: sem percentual e sem início → Completar → 45% → Salvar (o início fica para depois).
  await abrirPessoa("a2");
  await medir("dialogoInicio", DLG);
  await tocarEm("45%", `${DLG} [data-testid="pct-45"]`);
  await tocarTexto("Salvar", DLG, "Salvar");
  await esperarSalvo();
  contagemToques.comum = toques;

  // 2) 60% sem prazo → Completar → toque no campo (abre o teclado) → digita → Salvar.
  await abrirPessoa("a3");
  await tocarEm("campo Prazo final", `${DLG} [data-testid="campo-prazo-final"]`);
  const focado = await avaliar(`document.activeElement?.getAttribute('data-testid')`);
  if (focado !== "campo-prazo-final") throw new Error("o toque não pôs o foco no prazo");
  await em("Input.insertText", { text: "31122027" });
  await ate(
    "o prazo mascarado",
    `document.querySelector('[data-testid="campo-prazo-final"]').value === '31/12/2027'`,
    10000,
  );
  await medir("dialogoPrazo", DLG);
  await tocarTexto("Salvar", DLG, "Salvar");
  await esperarSalvo();
  contagemToques.prazoDigitado = toques;

  // 3) Prazo pelo calendário: Completar → 70% → calendário → dia 28 → Salvar.
  await abrirPessoa("a7");
  await medir("dialogoComum", DLG);
  await tocarEm("70%", `${DLG} [data-testid="pct-70"]`);
  await tocarEm("calendário", `${DLG} [data-testid="abrir-calendario-prazo-final"]`);
  await ate(
    "o calendário",
    `!!document.querySelector('${DLG} [data-testid="calendario-prazo-final"]')`,
    10000,
  );
  await medir("calendario", DLG);
  await avaliar(
    `(() => { const b = [...document.querySelectorAll('${DLG} [data-testid="calendario-prazo-final"] button')].find(e => /^Prazo 28\\//.test(e.getAttribute('aria-label') || '')); b.setAttribute('data-dia-28', '1'); return true; })()`,
  );
  await tocarEm("dia 28", `${DLG} [data-dia-28]`);
  const prazoTela = await ate(
    "o prazo pelo calendário",
    `(() => { const v = document.querySelector('[data-testid="campo-prazo-final"]').value; return /^28\\/\\d{2}\\/\\d{4}$/.test(v) ? v : null; })()`,
    10000,
  );
  const [dd, mm, aaaa] = prazoTela.split("/");
  await tocarTexto("Salvar", DLG, "Salvar");
  await esperarSalvo();
  contagemToques.prazoCalendario = toques;

  // 3b) Só o início (sem prazo em meses), quem já tem 70% e prazo: Completar → toque no campo → digita → Salvar.
  await abrirPessoa("a6");
  const temMeses = await avaliar(
    `[...document.querySelectorAll('${DLG} button')].some(e => /meses/.test(e.textContent || ''))`,
  );
  if (temMeses) throw new Error("o diálogo ainda oferece prazo em meses");
  await tocarEm("campo Data de início", `${DLG} [data-testid="campo-data-inicio"]`);
  const focadoInicio = await avaliar(`document.activeElement?.getAttribute('data-testid')`);
  if (focadoInicio !== "campo-data-inicio") throw new Error("o toque não pôs o foco no início");
  await em("Input.insertText", { text: "01032026" });
  await ate(
    "o início mascarado",
    `document.querySelector('[data-testid="campo-data-inicio"]').value === '01/03/2026'`,
    10000,
  );
  await medir("dialogoSoInicio", DLG);
  await tocarTexto("Salvar", DLG, "Salvar");
  await esperarSalvo();
  contagemToques.soInicio = toques;

  // 4) 70% com prazo → 40%: Editar contrato → 40% → Salvar → Apagar e salvar (confirmação medida).
  await abrirPessoa("a1");
  await tocarEm("40%", `${DLG} [data-testid="pct-40"]`);
  await tocarTexto("Salvar", DLG, "Salvar");
  await ate(
    "a confirmação",
    `!!document.querySelector('[role=alertdialog][data-state=open]')`,
    10000,
  );
  await medir("confirmacao", "[role=alertdialog][data-state=open]");
  await tocarTexto("Apagar e salvar", "[role=alertdialog][data-state=open]", "Apagar e salvar");
  await esperarSalvo();
  contagemToques.confirmacao = toques;

  const contagemDepois = await ate(
    "as contagens relidas",
    `(() => { const t = [...document.querySelectorAll('[data-testid="filtros-completar"] button, [data-contratos-controls] button')].map(e => (e.textContent || '').trim()); const a = t.find(x => x.startsWith('Sem percentual')), b = t.find(x => x.startsWith('60/70 sem prazo')); return a === 'Sem percentual (0)' && b === '60/70 sem prazo (0)' ? [a, b] : null; })()`,
    30000,
  );
  saida = {
    viewport: await avaliar("innerWidth"),
    dentroDoAppShell,
    estados,
    alvos,
    menores: alvos.filter((a) => a.altura < 44 || a.largura < 44),
    toques: contagemToques,
    prazoCalendario: `${aaaa}-${mm}-${dd}`,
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
