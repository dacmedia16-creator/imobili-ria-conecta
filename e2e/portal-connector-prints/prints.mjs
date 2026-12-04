// Prints do fluxo "Conecte seus portais" contra o harness local (dados fictícios, nenhum portal real).
// Uso: harness.mjs + vite dev (VITE_SUPABASE_URL=mock, VITE_PORTAL_CONNECTOR_ORIGIN=http://127.0.0.1:8188/) e
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/portal-connector-prints/prints.mjs
import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.APP || "http://127.0.0.1:8133";
const OUT = process.env.OUT_DIR || ".";
let falhas = 0;
const check = (name, ok, extra = "") => {
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessionFor = (id, email, tok) => ({
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s1" })}.${tok}`,
  refresh_token: `r-${tok}`,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: { id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} },
});
const ADMIN = sessionFor("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "admin@example.com", "tok-admin");
const CORRETOR = sessionFor("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "corretor@example.com", "tok-corretor");
const VIEWPORTS = { desktop: { width: 1366, height: 900 }, celular: { width: 390, height: 844 } };

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
const open = async (session, viewport) => {
  const context = await browser.newContext({ viewport, locale: "pt-BR", isMobile: viewport.width < 500 });
  await context.addInitScript(([k, v]) => localStorage.setItem(k, v), ["sb-127-auth-token", JSON.stringify(session)]);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  return page;
};
const shot = async (page, file, fullPage = true) => {
  await page.screenshot({ path: `${OUT}/${file}`, fullPage });
  console.log("print:", `${OUT}/${file}`);
};

try {
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    const pa = await open(ADMIN, viewport);
    await pa.goto(`${APP}/conectar-portal?portal=zap`);
    await pa.waitForTimeout(6000);
    check(`${vp}: admin abre Conectar portal`, (await pa.getByTestId("conectar-portal").count()) === 1);
    check(`${vp}: tela não tem campo de senha`, (await pa.locator('input[type="password"]').count()) === 0);
    await shot(pa, `${vp}-1-admin-conectar.png`);

    await pa.getByRole("checkbox").check();
    const [win] = await Promise.all([
      pa.context().waitForEvent("page"),
      pa.getByRole("button", { name: /Abrir janela segura/ }).click(),
    ]);
    await win.waitForLoadState("domcontentloaded");
    await win.waitForTimeout(4500);
    check(`${vp}: janela segura abriu (/session)`, win.url().endsWith("/session"), win.url());
    check(`${vp}: janela mostra o navegador isolado`, (await win.locator("iframe#vnc").count()) === 1);
    await shot(win, `${vp}-2-janela-login.png`, false);

    await win.getByRole("button", { name: /Já entrei/ }).click();
    await win.waitForTimeout(1500);
    await shot(win, `${vp}-3-lendo-anuncios.png`, false);
    await win.waitForFunction(() => /Pronto, \d+ anúncios/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
    const txt = await win.locator("#result").innerText().catch(() => "");
    check(`${vp}: mostra "Pronto, X anúncios atualizados"`, /Pronto, 794 anúncios atualizados/.test(txt), txt);
    check(`${vp}: tela remota some ao terminar`, (await win.locator("iframe#vnc").count()) === 0);
    await shot(win, `${vp}-4-pronto.png`, false);
    await win.close().catch(() => {});

    await pa.waitForTimeout(5500);
    await pa.reload();
    await pa.waitForTimeout(5000);
    check(`${vp}: lista mostra janela concluída`, (await pa.getByText("Pronto, 794 anúncios atualizados").count()) >= 1);
    await shot(pa, `${vp}-5-admin-janelas-recentes.png`);
    await pa.context().close();

    const pc = await open(CORRETOR, viewport);
    await pc.goto(`${APP}/conectar-portal?portal=zap`);
    await pc.waitForTimeout(6000);
    check(`${vp}: corretor é barrado`, (await pc.getByTestId("conectar-portal").count()) === 0, pc.url());
    await shot(pc, `${vp}-6-corretor-barrado.png`);
    await pc.context().close();
  }
} finally {
  await browser.close();
}
console.log(falhas ? `FALHAS: ${falhas}` : "TODOS PASS");
process.exit(falhas ? 1 : 0);
