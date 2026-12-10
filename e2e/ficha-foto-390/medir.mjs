// F2 de "Ficha do colaborador completa" (t_edd1cdfe; SPEC t_76608e99 §6/§14 F2): jornada da FOTO AMPLIÁVEL no Google
// Chrome headless a 390 px, na ROTA VIVA /ficha-colaboradores com o layout autenticado real (AppShell) servido pelo
// `vite dev` do repositório. Chamado por src/components/ficha/FichaColaboradorCard.foto.route.test.tsx, que sobe o
// banco falso (que também serve as fotos fictícias) e o vite. Molde: e2e/metas-cxi-390/medir.mjs. Sem dependências:
// DevTools Protocol pelo WebSocket do Node 24. Rede externa bloqueada: só 127.0.0.1. Dados 100% fictícios. Só leitura.
// Uso: APP=http://127.0.0.1:<vite> SESSAO='<json>' COM_FOTO='<nome>' FOTO_QUEBRADA='<nome>' node e2e/ficha-foto-390/medir.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const APP = process.env.APP;
const SESSAO = process.env.SESSAO;
const COM_FOTO = process.env.COM_FOTO;
const FOTO_QUEBRADA = process.env.FOTO_QUEBRADA;
const CHAVE = process.env.CHAVE_SESSAO || "sb-127-auth-token";
const PRAZO = Number(process.env.PRAZO_MS || 180000);
if (!APP || !SESSAO || !COM_FOTO || !FOTO_QUEBRADA) {
  console.error("faltam APP, SESSAO, COM_FOTO ou FOTO_QUEBRADA");
  process.exit(2);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const perfil = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "ficha-foto-chrome-"));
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
  const esc = async () => {
    for (const type of ["keyDown", "keyUp"])
      await em("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
        nativeVirtualKeyCode: 27,
      });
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
  const GRANDE = `[role="dialog"][data-state="open"][data-testid="ficha-foto-grande"]`;
  // Espera as animações (zoom-in-95 do cartão, fade da foto) e o transform voltar a none antes de medir.
  const parado = (sel) => `(async () => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return false;
    await Promise.all(document.getAnimations().map(a => a.finished.catch(() => null)));
    const t = getComputedStyle(el).transform;
    return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)' || /^matrix\\(1, 0, 0, 1, /.test(t);
  })()`;
  const centro = (
    sel,
  ) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
    e.scrollIntoView({block:'center', inline:'nearest'}); const r = e.getBoundingClientRect();
    if (!r.width || !r.height) return null; return {x: r.left + r.width/2, y: r.top + r.height/2}; })()`;
  const medidaAlvo = (
    sel,
  ) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
    const r = e.getBoundingClientRect(); const topo = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
    return { largura: r.width, altura: r.height, esquerda: r.left, direita: r.right, topo: r.top, base: r.bottom,
      livreParaToque: !!topo && (topo === e || e.contains(topo)) }; })()`;
  const ativo = `(() => document.activeElement?.getAttribute('data-testid') ?? null)()`;
  const estado = `(() => ({ cartao: !!document.querySelector(${JSON.stringify(CARTAO)}),
    grande: !!document.querySelector(${JSON.stringify(GRANDE)}) }))()`;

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
  const BOTAO = `${CARTAO} [data-testid="ficha-card-foto-ampliar"]`;
  const abrirFoto = async () => {
    await tocar(await ate("a foto pequena", centro(BOTAO), 30000));
    await ate("a foto grande aberta", parado(GRANDE), 30000);
  };

  // ---- 1) Pessoa com foto: cartão, foto pequena (alvo), foto grande (medidas), X / Esc / toque fora.
  await abrirCartao(COM_FOTO);
  const alvoFotoPequena = await avaliar(medidaAlvo(BOTAO));
  const nomeAcessivel = await avaliar(
    `document.querySelector(${JSON.stringify(BOTAO)})?.getAttribute('aria-label') ?? null`,
  );
  // O layout (tour, logo, lembretes) faz leituras próprias depois de montar; espera a rede ficar 2 s parada para que
  // a janela gravada tenha só o que o abrir/fechar da foto pede.
  for (const fim = Date.now() + 30000; Date.now() - ultimaRede < 2000;) {
    if (Date.now() > fim) throw new Error("a rede da página não parou");
    await espera(200);
  }
  gravando = true; // daqui em diante: toda requisição da página
  await abrirFoto();
  await ate(
    "a imagem carregada",
    `(() => { const i = document.querySelector(${JSON.stringify(GRANDE + " img")}); return !!i && i.complete && i.naturalWidth > 0; })()`,
    30000,
  );
  await ate("a foto grande parada", parado(GRANDE), 30000);
  const grande = await avaliar(`(() => {
    const g = document.querySelector(${JSON.stringify(GRANDE)});
    const i = g.querySelector('img'); const r = i.getBoundingClientRect();
    return { viewportL: innerWidth, viewportA: innerHeight, imgL: r.width, imgA: r.height, imgEsq: r.left, imgDir: r.right,
      imgTopo: r.top, imgBase: r.bottom, natural: [i.naturalWidth, i.naturalHeight], objectFit: getComputedStyle(i).objectFit,
      transform: getComputedStyle(g).transform,
      rolagemHorizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  })()`);
  const alvoX = await avaliar(medidaAlvo(`${GRANDE} [data-testid="ficha-foto-fechar"]`));
  // X
  await tocar(await ate("o X", centro(`${GRANDE} [data-testid="ficha-foto-fechar"]`), 30000));
  await ate("a foto fechada (X)", `!document.querySelector(${JSON.stringify(GRANDE)})`, 30000);
  await espera(400);
  const depoisX = { ...(await avaliar(estado)), foco: await avaliar(ativo) };
  // Esc
  await abrirFoto();
  await esc();
  await ate("a foto fechada (Esc)", `!document.querySelector(${JSON.stringify(GRANDE)})`, 30000);
  await espera(400);
  const depoisEsc = { ...(await avaliar(estado)), foco: await avaliar(ativo) };
  // Toque fora da foto (fundo escuro, longe da imagem, do nome e do X)
  await abrirFoto();
  const fora = await avaliar(`(() => {
    const g = document.querySelector(${JSON.stringify(GRANDE)});
    for (const [x, y] of [[8, innerHeight - 8], [innerWidth - 8, innerHeight - 8], [8, innerHeight / 2], [innerWidth / 2, innerHeight - 4]]) {
      if (document.elementFromPoint(x, y) === g) return { x, y };
    }
    return null;
  })()`);
  if (!fora) throw new Error("não achei ponto fora da foto");
  await tocar(fora);
  await ate(
    "a foto fechada (toque fora)",
    `!document.querySelector(${JSON.stringify(GRANDE)})`,
    30000,
  );
  await espera(400);
  const depoisFora = { ...(await avaliar(estado)), foco: await avaliar(ativo) };
  gravando = false;
  const redeDuranteFoto = [...rede];

  // ---- 2) Pessoa com foto quebrada (URL https válida, arquivo some): iniciais grandes + frase + X de 44 px.
  await esc(); // fecha o cartão (foto já fechada)
  await ate("o cartão fechado", `!document.querySelector(${JSON.stringify(CARTAO)})`, 30000);
  await abrirCartao(FOTO_QUEBRADA);
  await abrirFoto();
  await ate(
    "a frase de erro",
    `!!document.querySelector(${JSON.stringify(GRANDE + ' [data-testid="ficha-foto-erro"]')})`,
    30000,
  );
  await ate("a foto grande parada (erro)", parado(GRANDE), 30000);
  const quebrada = await avaliar(`(() => {
    const g = document.querySelector(${JSON.stringify(GRANDE)});
    return { frase: g.querySelector('[data-testid="ficha-foto-erro"]')?.textContent ?? null,
      iniciais: (g.querySelector('[role="img"]')?.textContent || '').trim(), temImg: !!g.querySelector('img') };
  })()`);
  const alvoXQuebrada = await avaliar(medidaAlvo(`${GRANDE} [data-testid="ficha-foto-fechar"]`));
  await tocar(
    await ate("o X (erro)", centro(`${GRANDE} [data-testid="ficha-foto-fechar"]`), 30000),
  );
  await ate("a foto fechada (erro)", `!document.querySelector(${JSON.stringify(GRANDE)})`, 30000);
  await espera(400);
  const depoisQuebrada = await avaliar(estado);

  saida = {
    caminho: await avaliar("location.pathname"),
    alvoFotoPequena,
    nomeAcessivel,
    grande,
    alvoX,
    depoisX,
    depoisEsc,
    depoisFora,
    redeDuranteFoto,
    quebrada,
    alvoXQuebrada,
    depoisQuebrada,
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
console.log("MEDIDA_FOTO " + JSON.stringify(saida));
process.exit(saida?.erro ? 1 : 0);
