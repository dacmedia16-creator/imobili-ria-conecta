// F4 "Entrar como" líderes (t_49e02a31): JORNADA REAL no Chrome a 390 px, do Início até o efeito do "Entrar",
// contando cada toque (menu → Usuários → "Entrar como" → "Entrar") e medindo os alvos na ROTA VIVA /admin/usuarios,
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
  // JORNADA REAL (§5 "lista → Entrar como → Entrar = 3 toques"), contada no navegador. Ponto inicial
  // explícito: o Início (/dashboard) já logado como o gestor. Todo toque é Input.dispatchTouchEvent no centro
  // medido do alvo (nenhum clique por script, nenhuma navegação por URL depois do Início).
  // TODOS os toques entram em `toques` (nada é descontado aqui). Desde o Início são 4:
  //   "Abrir menu" (navegação geral do celular, comum a qualquer tela) → "Usuários" no menu (abre a lista)
  //   → "Entrar como" na linha → "Entrar". Critério oficial (MAX Principal, 2ª devolução): até 3 toques a
  //   partir de "Usuários" no menu aberto — a asserção do teste conta os dois números às claras.
  await em("Page.navigate", { url: `${APP}/dashboard` });
  const toques = [];
  // Mede um alvo (expressão JS que devolve o elemento) depois de as animações pararem. Lembretes do layout
  // ("Agora não"/"Preencher depois") são fechados antes — não fazem parte da jornada e não contam como toque.
  const medirAlvo = (exprElemento) => `(async () => {
    const lembrete = [...document.querySelectorAll('button')].find(b => /^(Agora não|Preencher depois)$/.test((b.textContent || '').trim()));
    if (lembrete) { lembrete.click(); return null; }
    const e = ${exprElemento};
    if (!e) return null;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    e.scrollIntoView({ block: 'center' });
    await new Promise(r => setTimeout(r, 200));
    let p = e; while (p) { if (getComputedStyle(p).transform !== 'none' && p !== document.documentElement) {
      const m = new DOMMatrix(getComputedStyle(p).transform); if (m.a !== 1 || m.d !== 1) return null; } p = p.parentElement; }
    const r = e.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, altura: r.height, largura: r.width,
      esquerda: r.left, direita: r.right, caminho: location.pathname,
      livreParaToque: !!topo && (topo === e || e.contains(topo)), texto: (e.textContent || e.getAttribute('aria-label') || '').trim() };
  })()`;
  const tocarEm = async (nome, exprElemento, prazo = PRAZO) => {
    const alvo = await ate(nome, medirAlvo(exprElemento), prazo);
    await tocar(alvo);
    toques.push({
      nome,
      altura: alvo.altura,
      largura: alvo.largura,
      livreParaToque: alvo.livreParaToque,
      caminho: alvo.caminho,
    });
    return alvo;
  };
  // 1ª carga do `vite dev` pode otimizar dependências e recarregar no meio: espera o Início assentar e
  // recarrega com o servidor aquecido (continua no MESMO ponto inicial) antes de contar os toques.
  const abrirMenu = `document.querySelector('button[aria-label="Abrir menu"]')`;
  await ate(
    "o Início com o botão do menu",
    `(() => location.pathname === '/dashboard' && !!${abrirMenu})()`,
  );
  errosPagina.length = 0;
  await em("Page.reload", { ignoreCache: false });
  await espera(500);
  await ate(
    "o Início (2ª carga)",
    `(() => location.pathname === '/dashboard' && !!${abrirMenu})()`,
  );
  await espera(400);
  const inicio = await avaliar("location.pathname");

  // toque 1 desde o Início: abrir o menu do celular.
  await tocarEm("Abrir menu", abrirMenu);
  // toque 2 desde o Início (1º do recurso): "Usuários" no menu lateral aberto.
  const itemUsuarios = `[...document.querySelectorAll('[role="dialog"][data-state="open"] a[href="/admin/usuarios"]')][0]`;
  await tocarEm("Usuários (menu)", itemUsuarios, 30000);
  const sel = `[data-usuario-card="${ALVO}"] [data-testid="entrar-como-lider"]`;
  await ate(
    "a lista /admin/usuarios com o botão (resposta do servidor)",
    `(() => location.pathname === '/admin/usuarios' && !document.querySelector('[role="dialog"][data-state="open"]') && !!document.querySelector('${sel}'))()`,
  );
  await espera(300);
  const botao = await ate(
    "o botão Entrar como medido",
    medirAlvo(`document.querySelector('${sel}')`),
  );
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
  // toque 3 desde o Início (2º do recurso): "Entrar como" na linha do corretor.
  await tocarEm("Entrar como (linha)", `document.querySelector('${sel}')`);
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
  const errosAntesDeEntrar = [...errosPagina];
  // toque 4 desde o Início (3º do recurso): "Entrar" na confirmação → efeito: rota real do líder e o app vai para o Início como o corretor.
  await tocarEm(
    "Entrar (confirmação)",
    `document.querySelector('[role="alertdialog"][data-state="open"] [data-testid="confirmar-entrar-como-entrar"]')`,
    30000,
  );
  const efeito = await ate(
    "o efeito do Entrar (Início, sem diálogo nem erro)",
    `(() => location.pathname === '/dashboard' && !document.querySelector('[role="alertdialog"][data-state="open"]')
      ? { caminho: location.pathname, erroNaTela: document.body.innerText.includes('Não foi possível entrar agora') } : null)()`,
    60000,
  );
  saida = { inicio, toques, lista, botao, confirmacao, efeito, errosPagina: errosAntesDeEntrar };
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
