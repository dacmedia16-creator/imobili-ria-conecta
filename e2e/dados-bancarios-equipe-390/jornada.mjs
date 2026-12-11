// Dados bancários da equipe — F2 (t_c5e5da08, spec t_e86e5e32 §8.3): Google Chrome headless na ROTA VIVA
// /dados-bancarios-equipe com o layout autenticado real (AppShell) servido pelo `vite dev` do repositório.
// Chamado por src/routes/_authenticated/dados-bancarios-equipe.route.test.tsx, que sobe o banco fictício e o
// vite. Molde: e2e/contratos-percentual-390/jornada.mjs. Rede externa bloqueada (só 127.0.0.1).
// Dados 100% fictícios. Saída: só medidas e contagens (sem nomes nem contas).
// 390 px: abre o menu (1 toque) → toca "Dados bancários da equipe" (1 toque) → lista em cartões empilhados,
//   sem rolagem lateral, alvos ≥ 44 px depois das animações; toque na busca + digitação filtra a lista.
// 1280 px: a mesma rota mostra a tabela (cartões escondidos).
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' node e2e/dados-bancarios-equipe-390/jornada.mjs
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
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "dbe-chrome-"));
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
const metodos = new Set();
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
    // OPTIONS = pré-verificação CORS do próprio navegador (o servidor local é outra origem), não do app.
    if (/\/rest\/v1\/corretor_dados_pagamento/.test(u) && m.params.request.method !== "OPTIONS")
      metodos.add(m.params.request.method);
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
  // Mede só depois de transform: none e de todas as animações (gaveta do menu e diálogos animam).
  const assentar = `(async () => { for (let i = 0; i < 40; i++) { await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))); const d = document.querySelector('[role=dialog][data-state=open]'); if (!d || getComputedStyle(d).transform === 'none') return true; await new Promise(r => setTimeout(r, 100)); } return true; })()`;
  const medirPagina = () =>
    avaliar(`(() => {
      const el = document.documentElement;
      const raiz = document.querySelector('[data-dados-bancarios-page]');
      if (!raiz) return null;
      const visivel = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none'; };
      const alvos = [...raiz.querySelectorAll('a, button, input, select, [role=button]')].filter(visivel).map(e => {
        const r = e.getBoundingClientRect();
        return { texto: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\\d+/g, '#').slice(0, 30), altura: Math.round(r.height * 100) / 100, largura: Math.round(r.width * 100) / 100 };
      });
      const cartoes = [...raiz.querySelectorAll('[data-dbe-cartoes] article')].filter(visivel);
      const tabela = raiz.querySelector('[data-dbe-tabela] table');
      // Cartões empilhados: cada um começa abaixo do anterior e cabe na largura da tela.
      const rs = cartoes.map(c => c.getBoundingClientRect());
      const empilhados = rs.every((r, i) => i === 0 || r.top >= rs[i - 1].bottom - 0.5) && rs.every(r => r.left >= 0 && r.right <= el.clientWidth + 0.5);
      // Texto longo (PIX de e-mail) não estoura o cartão.
      const transborda = cartoes.some(c => [...c.querySelectorAll('dd, strong')].some(d => d.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5));
      const botoes = [...raiz.querySelectorAll('button')].filter(visivel).map(b => (b.textContent || '').trim());
      return {
        viewport: innerWidth,
        rolagemHorizontal: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
        dentroDoAppShell: !!document.getElementById('conteudo-principal')?.contains(raiz),
        cartoesVisiveis: cartoes.length,
        empilhados,
        transborda,
        tabelaVisivel: !!tabela && visivel(tabela),
        linhasTabela: tabela ? [...tabela.querySelectorAll('tbody tr')].filter(visivel).length : 0,
        botoes,
        alvos,
      };
    })()`);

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
  // Começa no Meu acesso (/perfil): a pessoa chega à tela pelo menu, como no dia a dia.
  await em("Page.navigate", { url: `${APP}/perfil` });
  const dispensar = `(() => { const d = [...document.querySelectorAll('button')].find(e => /^(Agora não|Preencher depois|Pular|Fechar tour)$/.test((e.textContent || '').trim())); if (d) { d.click(); return null; } return true; })()`;
  await ate(
    "o botão Abrir menu",
    `${dispensar} && !!document.querySelector('[aria-label="Abrir menu"]')`,
  );
  toques = 0;
  await tocarEm("Abrir menu", '[aria-label="Abrir menu"]');
  await ate(
    "o item do menu",
    `!!document.querySelector('[role=dialog][data-state=open] a[href="/dados-bancarios-equipe"]')`,
    30000,
  );
  await avaliar(assentar);
  const itemMenu = await avaliar(
    `(() => { const a = document.querySelector('[role=dialog][data-state=open] a[href="/dados-bancarios-equipe"]'); const r = a.getBoundingClientRect(); return { texto: a.textContent.trim(), altura: Math.round(r.height * 100) / 100, largura: Math.round(r.width * 100) / 100 }; })()`,
  );
  await tocarEm(
    "Dados bancários da equipe",
    '[role=dialog][data-state=open] a[href="/dados-bancarios-equipe"]',
  );
  await ate(
    "a lista em cartões",
    `location.pathname === '/dados-bancarios-equipe' && document.querySelectorAll('[data-dbe-cartoes] article').length > 0 && !document.querySelector('[role=dialog][data-state=open]')`,
    60000,
  );
  const toquesAteLista = toques;
  await avaliar(assentar);
  const lista390 = await medirPagina();
  if (!lista390) throw new Error("sem a página para medir");

  // Busca: toque no campo (teclado) + digitação sem acento.
  toques = 0;
  await tocarEm("busca", '[data-testid="busca-nome"]');
  const focado = await avaliar(`document.activeElement?.getAttribute('data-testid')`);
  if (focado !== "busca-nome") throw new Error("o toque não pôs o foco na busca");
  await em("Input.insertText", { text: "alvaro" });
  await ate(
    "a lista filtrada",
    `document.querySelectorAll('[data-dbe-cartoes] article').length === 1`,
    10000,
  );
  await avaliar(assentar);
  const busca390 = await medirPagina();
  if (!busca390) throw new Error("sem a página para medir (busca)");
  const toquesBusca = toques;

  // Computador: mesma rota a 1280 px → tabela.
  await em("Emulation.setTouchEmulationEnabled", { enabled: false });
  await em("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await em("Page.reload");
  await ate(
    "a tabela",
    `(() => { const t = document.querySelector('[data-dbe-tabela] table'); return !!t && t.getBoundingClientRect().height > 0 && t.querySelectorAll('tbody tr').length > 0; })()`,
    60000,
  );
  // A recarga pode remontar a tela (hidratação/sessão): só mede quando a tabela ficar parada 1 s.
  let tabela1280 = null;
  for (const fim = Date.now() + 60000; !tabela1280 && Date.now() < fim;) {
    await espera(1000);
    await avaliar(assentar);
    const m = await medirPagina();
    if (m?.tabelaVisivel && m.linhasTabela > 0) {
      await espera(1000);
      const m2 = await medirPagina();
      if (m2?.tabelaVisivel && m2.linhasTabela === m.linhasTabela) tabela1280 = m2;
    }
  }
  if (!tabela1280)
    throw new Error(
      "sem a página para medir (1280): " +
        (await avaliar(
          `location.pathname + ' ' + document.querySelectorAll('[data-dados-bancarios-page]').length + ' ' + document.querySelectorAll('[data-dbe-tabela] table').length`,
        )),
    );

  saida = {
    itemMenu: {
      altura: itemMenu.altura,
      largura: itemMenu.largura,
      rotuloOk: itemMenu.texto.includes("Dados bancários da equipe"),
    },
    toquesAteLista,
    toquesBusca,
    lista390: {
      ...lista390,
      menores: lista390.alvos.filter((a) => a.altura < 44 || a.largura < 44),
      alvos: lista390.alvos.length,
    },
    busca390: {
      ...busca390,
      menores: busca390.alvos.filter((a) => a.altura < 44 || a.largura < 44),
      alvos: busca390.alvos.length,
    },
    tabela1280: { ...tabela1280, alvos: tabela1280.alvos.length },
    metodosCadastro: [...metodos].sort(),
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
console.log("MEDIDA_DBE " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
