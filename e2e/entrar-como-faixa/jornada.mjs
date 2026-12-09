// Faixa "Você está como…" do líder (F5, t_23df8555) no Chrome REAL, rotas vivas do app (vite dev) contra o mock
// local (dados fictícios, sem rede externa): texto a 1280 e 390 px, 3 rotas, gaveta do celular, alvo de toque
// medido por getBoundingClientRect, controle sem faixa e prints. A troca de conta e a volta real (cookie HttpOnly)
// estão provadas na suíte Vitest da rota real; aqui o estado da entrada é montado direto no armazenamento
// (metadados do app + sessão do corretor), só para medir a tela.
// Uso: MOCK_PORT=54396 node e2e/entrar-como-faixa/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54396 SUPABASE_URL=http://127.0.0.1:54396 npx vite dev --port 8096 &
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
const NOME = "Pessoa Sintética Faixa";
const TEXTO = `Você está como ${NOME}`;
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${extra ? ` — ${extra}` : ""}`);
};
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
const meta = {
  auditId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  actorUserId: LIDER,
  actorEmail: "",
  targetUserId: CORRETOR,
  targetName: NOME,
  targetEmail: "",
  startedAt: new Date(Date.now() - 3 * 60_000).toISOString(), // entrou há 3 min → "restam 27 min"
  modo: "lider",
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
async function pagina(largura, comEntrada) {
  const ctx = await browser.newContext({
    viewport: { width: largura, height: largura < 500 ? 844 : 860 },
    deviceScaleFactor: largura < 500 ? 2 : 1,
    isMobile: largura < 500,
    hasTouch: largura < 500,
    locale: "pt-BR",
  });
  const s = comEntrada
    ? sessao(CORRETOR, "tok-corretor", "corretor@example.test")
    : sessao(LIDER, "tok-lider", "lider@example.test");
  await ctx.addInitScript(
    ([s, m]) => {
      localStorage.setItem("sb-127-auth-token", s);
      if (m) {
        localStorage.setItem("adm-max:operational-impersonation:v1", m);
        // Entrada VIVA nesta aba (trava Web Locks da F3c), como depois de uma entrada real: sem ela, a
        // recuperação da inicialização fecharia a entrada (comportamento correto da F3c após recarga).
        navigator.locks.request(
          "adm-max:entrar-como-viva:" + JSON.parse(m).auditId,
          () => new Promise(() => undefined),
        );
      } else localStorage.removeItem("adm-max:operational-impersonation:v1");
    },
    [JSON.stringify(s), comEntrada ? JSON.stringify(meta) : null],
  );
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror:", e.message.slice(0, 120)));
  return p;
}
const faixa = (p) => p.locator('[data-testid="faixa-entrar-como"]');
const caixa = (loc) =>
  loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, top: r.top };
  });

try {
  // 1) Computador 1280 px
  const d = await pagina(1280, true);
  await d.goto(`${APP}/dashboard`);
  await faixa(d).waitFor({ timeout: 60000 });
  const td = (await faixa(d).innerText()).replace(/\s+/g, " ").trim();
  check(
    "1280 px: texto exato da faixa",
    td === `${TEXTO} — restam 27 min Voltar para minha conta`,
    td.replace(NOME, "[nome]"),
  );
  const fd = await caixa(faixa(d));
  check(
    "1280 px: faixa fixa no topo, uma linha (48 px)",
    fd.top === 0 && fd.h === 48,
    JSON.stringify(fd),
  );
  const bd = await caixa(d.getByTestId("faixa-entrar-como-voltar"));
  check("1280 px: botão Voltar ≥ 44 px de altura", bd.h >= 44, JSON.stringify(bd));
  await d.screenshot({ path: `${OUT}/1-computador-1280.png` });

  // 2) Celular 390 px, 3 rotas
  const m = await pagina(390, true);
  for (const [i, rota] of ["/dashboard", "/vendas", "/perfil"].entries()) {
    await m.goto(`${APP}${rota}`);
    await faixa(m).waitFor({ timeout: 60000 });
    const t = (await m.getByTestId("faixa-entrar-como-texto").innerText()).trim();
    const b = await caixa(m.getByTestId("faixa-entrar-como-voltar"));
    const larg = await m.evaluate(() => document.documentElement.scrollWidth);
    check(
      `390 px ${rota}: "${TEXTO.replace(NOME, "[nome]")}" + Voltar ≥ 44×44 sem rolagem lateral`,
      t === TEXTO && b.h >= 44 && b.w >= 44 && larg <= 390,
      `botão ${b.w}×${b.h}, scrollWidth ${larg}`,
    );
    if (i === 0) {
      const f = await caixa(faixa(m));
      const cab = await caixa(m.getByTestId("cabecalho-celular"));
      check(
        "390 px: faixa de 2 linhas não cobre o cabeçalho",
        f.top === 0 && cab.top >= f.h,
        `faixa ${f.h}px, cabeçalho em ${cab.top}px`,
      );
      await m.screenshot({ path: `${OUT}/2-celular-390-inicio.png` });
    }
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
  const bg = await caixa(m.getByTestId("faixa-entrar-como-gaveta-voltar"));
  check(
    "390 px gaveta: mesma frase, contagem e Voltar ≥ 44 px",
    tg === `${TEXTO} restam 27 min Voltar para minha conta` && bg.h >= 44,
    `${tg.replace(NOME, "[nome]")} · botão ${bg.w}×${bg.h}`,
  );
  await m.screenshot({ path: `${OUT}/3-celular-390-gaveta.png` });
  await m.keyboard.press("Escape");

  // 4) Controle: sem entrada → sem faixa
  const c = await pagina(390, false);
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
  console.log("FAIL execução:", String(e?.message || e).slice(0, 200));
} finally {
  await browser.close();
}
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
