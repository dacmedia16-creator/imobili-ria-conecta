// P22 (t_e0053841): jornada no celular (390 px) para adicionar uma testemunha extra em até 3 toques,
// alvos >= 44 px, sem e-mail na tela, sem rede externa (mock local, dados fictícios @example.com).
// Uso: MOCK_PORT=54398 node e2e/captacao-testemunhas-extras/mock-supabase.mjs &
//      SUPABASE_URL=http://127.0.0.1:54398 VITE_SUPABASE_URL=http://127.0.0.1:54398 npx vite dev --port 8097 &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/captacao-testemunhas-extras/p22-celular.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const APP = process.env.APP || "http://127.0.0.1:8097";
const MOCK = process.env.MOCK || "http://127.0.0.1:54398";
const CAPTURE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const GESTOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ELISA = "a1212121-2121-4212-8212-121212121212";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessao = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: GESTOR, exp, role: "authenticated", session_id: "s-g" })}.tok-gestor`,
  refresh_token: "r-tok-gestor",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id: GESTOR,
    email: "gestor@example.com",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
};
let browser,
  context,
  page,
  taps = 0;
const errors = [],
  external = [];
try {
  await fetch(`${MOCK}/__mock/reset?scenario=lider`);
  browser = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    headless: true,
  });
  context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: "pt-BR",
  });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (
      /^https?:\/\/127\.0\.0\.1:(8097|54398)\//.test(url) ||
      url.startsWith("data:") ||
      url.startsWith("blob:")
    )
      return route.continue();
    external.push(url.replace(/\?.*/, ""));
    return route.abort();
  });
  await context.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(sessao)],
  );
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${APP}/exclusividades/${CAPTURE}`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  const etapa = page.getByRole("button", { name: /Dados do contrato/ }).first();
  await etapa.waitFor({ timeout: 60000 });
  await etapa.click(); // Navigation to the tab is setup; not part of the P22 three-tap add flow.
  const card = page.getByTestId("card-contrato-sem-creci");
  await card.waitFor({ timeout: 45000 });
  const bloco = card.getByTestId("testemunhas-extras");
  const add = bloco.getByRole("button", { name: "+ Adicionar testemunha" });
  await add.waitFor({ timeout: 15000 });
  console.log(
    "READY",
    JSON.stringify({
      url: page.url(),
      viewport: page.viewportSize(),
      initial: (await bloco.innerText()).slice(0, 700),
    }),
  );
  const tap = async (target, name) => {
    if (!(await target.isVisible()) || !(await target.isEnabled()))
      throw new Error(`${name} not available`);
    const b = await target.boundingBox();
    if (!b || b.height < 44) throw new Error(`${name}: tap target below 44px (${b?.height})`);
    await target.tap();
    taps++;
    console.log("TAP", taps, name, JSON.stringify({ height: b.height, width: b.width }));
  };
  await tap(add, "+ Adicionar testemunha");
  await tap(bloco.getByRole("button", { name: "Pessoa do sistema" }), "Pessoa do sistema");
  const candidate = bloco.getByRole("button", { name: "Elisa Exemplo" });
  await candidate.waitFor({ timeout: 15000 });
  await tap(candidate, "Elisa Exemplo");
  await bloco.getByText("Testemunha 3: Elisa Exemplo").waitFor({ timeout: 15000 });
  const state = await (await fetch(`${MOCK}/__mock/extras`)).json();
  const txt = await bloco.innerText();
  const bounds = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  const shot = `${OUT}/p22-mobile-390-extras-added.png`;
  // Give temporary toasts time to leave before capturing the settled UI.
  await page.waitForTimeout(6000);
  await card.scrollIntoViewIfNeeded();
  await card.screenshot({ path: shot, timeout: 30000 });
  const detail = `${OUT}/p22-mobile-390-extras-detail.png`;
  await bloco.screenshot({ path: detail, timeout: 30000 });
  const full = `${OUT}/p22-mobile-390-full-page.png`;
  await page.screenshot({ path: full, fullPage: true, timeout: 30000 });
  const assertions = {
    route: page.url().includes(`/exclusividades/${CAPTURE}`),
    tapsAtMost3: taps <= 3,
    storedOnce:
      state.adds === 1 && state.extras.length === 1 && state.extras[0].nome === "Elisa Exemplo",
    noEmailExposed: !txt.includes("@"),
    noOverflow: bounds.doc <= bounds.viewport,
    successText: txt.includes("Testemunha 3: Elisa Exemplo") && txt.includes("Cadastrada"),
  };
  console.log(
    "RESULT",
    JSON.stringify({
      assertions,
      taps,
      stored: state,
      view: bounds,
      shot,
      detail,
      full,
      errors,
      externalBlocked: [...new Set(external)],
      text: txt,
    }),
  );
  if (Object.values(assertions).some((v) => !v)) process.exitCode = 1;
} catch (e) {
  console.log("FAIL", e.stack?.split("\n").slice(0, 5).join("\n") || e.message);
  console.log(
    "DIAGNOSTIC",
    JSON.stringify({
      taps,
      errors,
      externalBlocked: [...new Set(external)],
      url: page?.url(),
      body: await page
        ?.locator("body")
        .innerText()
        .catch(() => "?")
        .then((s) => s.slice(0, 1800)),
    }),
  );
  if (page) await page.screenshot({ path: `${OUT}/p22-error.png`, fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
