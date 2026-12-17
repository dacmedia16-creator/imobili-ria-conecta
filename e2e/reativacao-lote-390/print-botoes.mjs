// t_ce96f5bf: print de /reativacao com "Importar lote" e "Enviar" visíveis (Supabase falso, dados fictícios).
// Mesmo ambiente de jornada.mjs. Uso: OUT_DIR=<pasta> LARGURA=390 node e2e/reativacao-lote-390/print-botoes.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8098";
const OUT = process.env.OUT_DIR || ".";
const L = Number(process.env.LARGURA || 390);
mkdirSync(OUT, { recursive: true });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const DENIS = "b0000000-0000-4000-8000-000000000001";
const exp = Math.floor(Date.now() / 1000) + 3600;
const session = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: DENIS, exp, role: "authenticated", session_id: "s1" })}.assinatura-ficticia`,
  refresh_token: "refresh-ficticio",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: { id: DENIS, email: "denis@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} },
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
const ctx = await browser.newContext({ viewport: { width: L, height: 844 }, deviceScaleFactor: L < 700 ? 3 : 1, locale: "pt-BR" });
await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), ["sb-127-auth-token", JSON.stringify(session)]);
const page = await ctx.newPage();
await page.goto(`${APP}/reativacao`);
for (let i = 0; i < 60 && !(await page.getByTestId("reativo-importar").isVisible().catch(() => false)); i++) {
  for (const n of ["Agora não", "Preencher depois", "Depois"]) {
    const b = page.getByRole("button", { name: n });
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
  }
  await page.waitForTimeout(1000);
}
await page.getByTestId("reativo-importar").waitFor({ timeout: 20000 });
await page.getByTestId("reativo-pendentes").waitFor({ timeout: 10000 });
await page.screenshot({ path: `${OUT}/reativacao-botoes-${L}.png` });
const semRolagem = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const h = await page.evaluate(() => ["reativo-importar", "reativo-enviar"].map((t) => document.querySelector(`[data-testid=${t}]`).getBoundingClientRect().height));
console.log(JSON.stringify({ largura: L, semRolagemHorizontal: semRolagem, alturaBotoes: h }));
await page.getByTestId("reativo-enviar").click();
await page.getByText("Enviar 50 mensagens agora?").waitFor({ timeout: 5000 });
await page.screenshot({ path: `${OUT}/reativacao-confirmar-${L}.png` });
await browser.close();
