// Faixa "Você está como…" do líder (F5, t_23df8555) no Chrome REAL, rotas vivas do app (vite dev) contra o mock
// local (dados fictícios, sem rede externa): texto a 1280 e 390 px, nome INTEIRO visível (letra por letra, na
// tela, sem reticências nem corte), 3 rotas sem recarregar, gaveta do celular, alvo de toque medido por
// getBoundingClientRect, cabeçalho não coberto, sem rolagem lateral, controle sem faixa e prints.
// A entrada é montada com os MÓDULOS REAIS do app na própria página (os mesmos passos que a entrada de verdade
// faz depois da resposta do servidor: trava da aba, sessão do corretor só em memória, entrada viva da aba,
// metadados e avisos). A troca e a volta reais (cookie HttpOnly) estão provadas na suíte Vitest da rota real.
// Uso: MOCK_PORT=54396 node e2e/entrar-como-faixa/mock-supabase.mjs &
//      (servidor de desenvolvimento do app com VITE_SUPABASE_URL/SUPABASE_URL apontando para o mock) &
//      PLAYWRIGHT_FROM=<package.json com playwright-core> OUT_DIR=<pasta> node e2e/entrar-como-faixa/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
let pw;
try {
  pw = require("playwright");
} catch {
  pw = require("playwright-core");
}
const { chromium } = pw;
const APP = process.env.APP || "http://127.0.0.1:8096";
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LIDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
// Dois nomes fictícios LONGOS com o mesmo começo e sobrenomes diferentes: só o nome inteiro os distingue.
const NOME_1 = "Pessoa Sintética Faixa Albuquerque Monteiro Vasconcelos";
const NOME_2 = "Pessoa Sintética Faixa Albuquerque Monteiro Bittencourt";
const texto = (nome) => `Você está como ${nome}`;
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${extra ? ` — ${extra}` : ""}`);
};
const semNome = (s) => s.replaceAll(NOME_1, "[nome 1]").replaceAll(NOME_2, "[nome 2]");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessao = (id, tok, email) => ({
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s-" + tok })}.${tok}`,
  refresh_token: "r-" + tok,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id,
    email,
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
});
const entradaDe = (nome) => ({
  auditId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  actorUserId: LIDER,
  actorEmail: "",
  targetUserId: CORRETOR,
  targetName: nome,
  targetEmail: "",
  startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
  modo: "lider",
  // Prazo do SERVIDOR (reserva): 26,5 min daqui → "restam 27 min".
  expiresAt: new Date(Date.now() + 26.5 * 60_000).toISOString(),
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
async function pagina(largura) {
  const ctx = await browser.newContext({
    viewport: { width: largura, height: largura < 500 ? 844 : 860 },
    deviceScaleFactor: largura < 500 ? 2 : 1,
    isMobile: largura < 500,
    hasTouch: largura < 500,
    locale: "pt-BR",
  });
  // Começa logado como o LÍDER (sessão dele no armazenamento de sempre), sem entrada.
  await ctx.addInitScript(
    (s) => {
      localStorage.setItem("sb-127-auth-token", s);
      localStorage.removeItem("adm-max:operational-impersonation:v1");
    },
    JSON.stringify(sessao(LIDER, "tok-lider", "lider@example.test")),
  );
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror:", semNome(e.message).slice(0, 120)));
  return p;
}
/** Abre a entrada na própria página com os módulos reais do app (sem recarga). */
async function entrar(p, nome) {
  await p.locator("#conteudo-principal").waitFor({ timeout: 60000 });
  await p.waitForTimeout(500);
  await p.evaluate(
    async ([s, entrada]) => {
      const { supabase } = await import("/src/integrations/supabase/client.ts");
      const mem = await import("/src/lib/sessao-lider-memoria.ts");
      const ui = await import("/src/lib/user-impersonation.ts");
      mem.marcarEntradaViva(entrada.auditId);
      await mem.ligarSessaoEmMemoria(supabase.auth);
      const { error } = await supabase.auth.setSession({
        access_token: s.access_token,
        refresh_token: s.refresh_token,
      });
      if (error) throw new Error("setSession");
      mem.definirEntradaDaAba(entrada);
      ui.writeOperationalImpersonation(entrada);
      await mem.liberarAvisos();
    },
    [sessao(CORRETOR, "tok-corretor", "corretor@example.test"), entradaDe(nome)],
  );
  await faixa(p).waitFor({ timeout: 20000 });
  await p.waitForTimeout(300);
}
const faixa = (p) => p.locator('[data-testid="faixa-entrar-como"]');
const caixa = (loc) =>
  loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, top: r.top };
  });
/**
 * Texto EFETIVAMENTE visível do elemento: letra por letra, só conta a letra cuja caixa está dentro da tela, da
 * faixa e de todo ancestral que recorta (overflow), e que está por cima no ponto central (elementFromPoint).
 * Também acusa reticências/recorte (text-overflow ou scrollWidth maior que a largura visível).
 */
const visivel = (loc) =>
  loc.evaluate((el) => {
    const moldura = el.closest('[data-testid^="faixa-entrar-como"]') || document.body;
    const recortes = [];
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible" || a === moldura)
        recortes.push(a.getBoundingClientRect());
    }
    let txt = "";
    let ocultas = 0;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const n = w.currentNode;
      for (let i = 0; i < n.data.length; i++) {
        const ch = n.data[i];
        if (/\s/.test(ch)) {
          txt += " ";
          continue;
        }
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const b = r.getBoundingClientRect();
        const dentro =
          b.width > 0 &&
          b.height > 0 &&
          b.left >= -0.5 &&
          b.right <= innerWidth + 0.5 &&
          recortes.every(
            (c) =>
              b.left >= c.left - 0.5 &&
              b.right <= c.right + 0.5 &&
              b.top >= c.top - 0.5 &&
              b.bottom <= c.bottom + 0.5,
          );
        const topo = dentro
          ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
          : null;
        if (dentro && topo && (el === topo || el.contains(topo))) txt += ch;
        else ocultas++;
      }
    }
    let corte = false;
    for (let a = el; a && a !== moldura.parentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.textOverflow === "ellipsis" && a.scrollWidth > a.clientWidth) corte = true;
      if (cs.overflowX !== "visible" && a.scrollWidth > a.clientWidth + 1) corte = true;
    }
    return { txt: txt.replace(/\s+/g, " ").trim(), ocultas, corte };
  });
const nomeVisivelOk = (v, nome) => v.txt === texto(nome) && v.ocultas === 0 && !v.corte;
const vDesc = (v) => `${semNome(v.txt)} · ocultas ${v.ocultas} · corte ${v.corte}`;

try {
  // 1) Computador 1280 px
  const d = await pagina(1280);
  await d.goto(`${APP}/dashboard`);
  await entrar(d, NOME_1);
  const td = (await faixa(d).innerText()).replace(/\s+/g, " ").trim();
  check(
    "1280 px: texto exato da faixa",
    td === `${texto(NOME_1)} — restam 27 min Voltar para minha conta`,
    semNome(td),
  );
  const vd = await visivel(d.getByTestId("faixa-entrar-como-texto"));
  check("1280 px: nome inteiro visível na tela", nomeVisivelOk(vd, NOME_1), vDesc(vd));
  const fd = await caixa(faixa(d));
  check(
    "1280 px: faixa fixa no topo, uma linha (48 px)",
    fd.top === 0 && fd.h === 48,
    JSON.stringify(fd),
  );
  const bd = await caixa(d.getByTestId("faixa-entrar-como-voltar"));
  check("1280 px: botão Voltar ≥ 44 px de altura", bd.h >= 44, JSON.stringify(bd));
  await d.screenshot({ path: `${OUT}/1-computador-1280.png` });

  // 2) Celular 390 px: entra no Início e troca de rota pelo menu (sem recarregar: a entrada é da memória da aba)
  const m = await pagina(390);
  await m.goto(`${APP}/dashboard`);
  await entrar(m, NOME_1);
  const rotas = [
    ["/dashboard", null],
    ["/vendas", "Vendas"],
    ["/perfil", "Meu acesso"],
  ];
  for (const [i, [rota, link]] of rotas.entries()) {
    if (link) {
      await m.getByRole("button", { name: "Abrir menu" }).click();
      const menu = m.locator('[role="dialog"][data-state="open"]');
      await menu.getByRole("link", { name: link, exact: true }).first().click();
      await m.waitForURL(`**${rota}`, { timeout: 30000 });
      await menu.waitFor({ state: "detached", timeout: 10000 }).catch(() => undefined);
      await m.waitForTimeout(600);
    }
    await faixa(m).waitFor({ timeout: 20000 });
    // Avisos temporários do sistema (toast, ex.: erro de carga do mock) ficam por cima de tudo por ~4 s e
    // somem sozinhos; a medida é da faixa parada, depois deles.
    await m
      .waitForFunction(() => document.querySelectorAll("[data-sonner-toast]").length === 0, null, {
        timeout: 15000,
      })
      .catch(() => undefined);
    const v = await visivel(m.getByTestId("faixa-entrar-como-texto"));
    if (v.ocultas)
      console.log(
        "diagnóstico: por cima da faixa →",
        await m.evaluate(() => {
          const t = document
            .querySelector('[data-testid="faixa-entrar-como-texto"]')
            .getBoundingClientRect();
          const e = document.elementFromPoint(t.left + 5, t.top + t.height / 2);
          return e
            ? `${e.tagName} ${String(e.className).slice(0, 80)} ${e.getAttribute("data-testid") || ""} ${e.getAttribute("role") || ""}`
            : "nada";
        }),
      );
    const b = await caixa(m.getByTestId("faixa-entrar-como-voltar"));
    const larg = await m.evaluate(() => document.documentElement.scrollWidth);
    const f = await caixa(faixa(m));
    const cab = await caixa(m.getByTestId("cabecalho-celular"));
    check(
      `390 px ${rota}: nome inteiro visível + Voltar ≥ 44×44, cabeçalho livre, sem rolagem lateral`,
      new URL(m.url()).pathname === rota &&
        nomeVisivelOk(v, NOME_1) &&
        b.h >= 44 &&
        b.w >= 44 &&
        larg <= 390 &&
        f.top === 0 &&
        cab.top >= f.h - 0.5,
      `${vDesc(v)} · botão ${b.w}×${b.h} · faixa ${f.h}px · cabeçalho em ${cab.top}px · scrollWidth ${larg}`,
    );
    if (i === 0) await m.screenshot({ path: `${OUT}/2-celular-390-inicio.png` });
  }
  // 3) Gaveta do celular
  await m.getByRole("button", { name: "Abrir menu" }).click();
  const g = m.getByTestId("faixa-entrar-como-gaveta");
  await g.waitFor({ timeout: 10000 });
  await m
    .waitForFunction(
      () => {
        const el = document.querySelector('[role="dialog"][data-state="open"]');
        return el && getComputedStyle(el).transform === "none";
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => undefined);
  await m.waitForTimeout(400);
  const tg = (await g.innerText()).replace(/\s+/g, " ").trim();
  const vg = await visivel(g.locator("span span").first());
  const bg = await caixa(m.getByTestId("faixa-entrar-como-gaveta-voltar"));
  check(
    "390 px gaveta: mesma frase, nome inteiro visível, contagem e Voltar ≥ 44×44",
    tg === `${texto(NOME_1)} restam 27 min Voltar para minha conta` &&
      // Nome e contagem ficam em linhas (blocos) separadas: compara letra por letra, sem os espaços.
      vg.txt.replace(/\s/g, "") === `${texto(NOME_1)}restam27min`.replace(/\s/g, "") &&
      vg.ocultas === 0 &&
      !vg.corte &&
      bg.h >= 44 &&
      bg.w >= 44,
    `${semNome(tg)} · ${vDesc(vg)} · botão ${bg.w}×${bg.h}`,
  );
  await m.screenshot({ path: `${OUT}/3-celular-390-gaveta.png` });
  await m.keyboard.press("Escape");

  // 4) Mesmo começo, sobrenome diferente: o nome 2 aparece inteiro e diferente do nome 1
  const m2 = await pagina(390);
  await m2.goto(`${APP}/dashboard`);
  await entrar(m2, NOME_2);
  const v2 = await visivel(m2.getByTestId("faixa-entrar-como-texto"));
  check(
    "390 px: nome com mesmo começo e sobrenome diferente aparece inteiro (distinguível)",
    nomeVisivelOk(v2, NOME_2) && v2.txt !== texto(NOME_1),
    vDesc(v2),
  );
  await m2.screenshot({ path: `${OUT}/5-celular-390-nome-2.png` });

  // 5) Controle: sem entrada → sem faixa
  const c = await pagina(390);
  await c.goto(`${APP}/dashboard`);
  await c.getByTestId("cabecalho-celular").waitFor({ timeout: 60000 });
  await c.waitForTimeout(800);
  check(
    "sem entrada: nenhuma faixa",
    (await faixa(c).count()) === 0 && (await c.getByText(/Você está como/).count()) === 0,
  );
  await c.screenshot({ path: `${OUT}/4-sem-entrada-390.png` });
} catch (e) {
  falhas++;
  console.log("FAIL execução:", semNome(String(e?.message || e)).slice(0, 200));
} finally {
  await browser.close();
}
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
