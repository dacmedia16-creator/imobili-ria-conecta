// Prints de "Conexões dos portais" e do aviso no Feedback contra o mock local (dados fictícios).
// Uso: node e2e/portal-conexoes-prints/mock-supabase.mjs & vite dev (VITE_SUPABASE_URL=mock) &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/portal-conexoes-prints/prints.mjs
import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.APP || "http://127.0.0.1:8132";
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
  user: {
    id,
    email,
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
});
const ADMIN = sessionFor("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "admin@example.com", "tok-admin");
const CORRETOR = sessionFor(
  "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  "corretor@example.com",
  "tok-corretor",
);
const VIEWPORTS = { desktop: { width: 1366, height: 900 }, celular: { width: 390, height: 844 } };

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
const open = async (session, viewport) => {
  const context = await browser.newContext({
    viewport,
    locale: "pt-BR",
    isMobile: viewport.width < 500,
  });
  await context.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(session)],
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message));
  return page;
};
const shot = async (page, file) => {
  await page.screenshot({ path: `${OUT}/${file}`, fullPage: true });
  console.log("print:", `${OUT}/${file}`);
};

try {
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    const pa = await open(ADMIN, viewport);
    await pa.goto(`${APP}/feedback`);
    await pa.waitForTimeout(7000);
    check(
      `${vp}: admin vê aviso no Feedback`,
      (await pa.getByTestId("portal-admin-banner").count()) === 1,
    );
    await shot(pa, `${vp}-1-admin-feedback-aviso.png`);
    await pa.goto(`${APP}/conexoes-portais`);
    await pa.waitForTimeout(5000);
    check(
      `${vp}: admin abre Conexões dos portais`,
      (await pa.getByTestId("portal-connections").count()) === 1,
    );
    check(
      `${vp}: 4 portais listados`,
      (await pa
        .locator(
          '[data-testid^="portal-"][data-testid$="zap"],[data-testid="portal-imovelweb"],[data-testid="portal-cliqueimudei"],[data-testid="portal-chavesnamao"]',
        )
        .count()) === 4,
    );
    await shot(pa, `${vp}-2-admin-conexoes.png`);
    await pa.getByTestId("portal-zap").getByRole("button", { name: "Reconectar" }).click();
    await pa.waitForTimeout(800);
    check(
      `${vp}: Reconectar só explica`,
      (await pa.getByRole("dialog").count()) === 1 &&
        (await pa.locator('input[type="password"]').count()) === 0,
    );
    await shot(pa, `${vp}-3-admin-reconectar-explica.png`);
    await pa.context().close();

    const pc = await open(CORRETOR, viewport);
    await pc.goto(`${APP}/feedback`);
    await pc.waitForTimeout(7000);
    check(
      `${vp}: corretor NÃO vê aviso`,
      (await pc.getByTestId("portal-admin-banner").count()) === 0,
    );
    check(
      `${vp}: corretor NÃO vê item no menu`,
      (await pc.getByRole("link", { name: "Conexões dos portais" }).count()) === 0,
    );
    await shot(pc, `${vp}-4-corretor-feedback-sem-aviso.png`);
    await pc.goto(`${APP}/conexoes-portais`);
    await pc.waitForTimeout(5000);
    check(
      `${vp}: corretor é barrado na rota`,
      (await pc.getByTestId("portal-connections").count()) === 0,
      pc.url(),
    );
    await pc.context().close();
  }
} finally {
  await browser.close();
}
console.log(falhas ? `FALHAS: ${falhas}` : "TODOS PASS");
process.exit(falhas ? 1 : 0);
