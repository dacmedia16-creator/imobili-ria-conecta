// Medição no Chrome real (F3 v2, t_64a1823a): rota viva /admin/usuarios a 390 px com o mock local.
// Uso: node e2e/contrato-aviso-prazo/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54451 VITE_SUPABASE_PUBLISHABLE_KEY=mock-anon-key \
//      SUPABASE_URL=http://127.0.0.1:54451 SUPABASE_PUBLISHABLE_KEY=mock-anon-key \
//      SUPABASE_SERVICE_ROLE_KEY=mock-service-key npx vite dev --port 8151 &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/contrato-aviso-prazo/medir.mjs
// Saída: só PASS/FAIL, contagens e medidas (sem dados pessoais).
import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.APP || "http://127.0.0.1:8151";
const MOCK = process.env.MOCK || "http://127.0.0.1:54451";
const OUT = process.env.OUT_DIR || ".";
let falhas = 0;
let total = 0;
const check = (name, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessao = (id, email, tok) => ({
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s1" })}.${tok.padEnd(Math.ceil(tok.length / 4) * 4, "A")}`,
  refresh_token: `r-${tok}`,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id,
    email,
    aud: "authenticated",
    role: "authenticated",
    created_at: "2026-01-01T00:00:00Z",
    app_metadata: {},
    user_metadata: {},
  },
});
const ADMIN = sessao("c0000000-0000-4000-8000-000000000090", "admin@example.com", "tok-admin");
const GESTOR = sessao("c0000000-0000-4000-8000-000000000091", "gestor@example.com", "tok-gestor");

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
const abrir = async (s) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "pt-BR",
    deviceScaleFactor: 2,
  });
  await ctx.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(s)],
  );
  const page = await ctx.newPage();
  page.on("pageerror", () => falhas++);
  return page;
};
try {
  await fetch(`${MOCK}/__mock/reset`);
  const pg = await abrir(ADMIN);
  await pg.goto(`${APP}/admin/usuarios`);
  await pg.getByTestId("faixa-aviso-prazo").waitFor({ timeout: 60000 });
  await pg.waitForTimeout(800);
  const faixa = pg.getByTestId("faixa-aviso-prazo");
  check("admin: faixa aparece", (await faixa.count()) === 1);
  check(
    "admin: 1 vencido",
    /1 contrato vencido/.test(await pg.getByTestId("faixa-aviso-vencido").innerText()),
  );
  check(
    "admin: 1 em até 30 dias",
    /1 contrato vence em até 30 dias/.test(await pg.getByTestId("faixa-aviso-30").innerText()),
  );
  check(
    "admin: 1 em 31 a 60 dias",
    /1 contrato vence em 31 a 60 dias/.test(await pg.getByTestId("faixa-aviso-60").innerText()),
  );
  const selos = await pg
    .getByTestId("selo-aviso-prazo")
    .evaluateAll((els) => els.map((e) => e.dataset.aviso).sort());
  check(
    "admin: 3 selos (vencido, 30, 60); 40% e 60% sem prazo sem selo",
    JSON.stringify(selos) === JSON.stringify(["aviso_30", "aviso_60", "vencido"]),
    selos.join(","),
  );
  const cor = await pg
    .locator("[data-aviso=vencido]")
    .evaluate((e) => getComputedStyle(e).backgroundColor);
  check(
    "admin: selo vencido vermelho",
    /rgb\((2[0-2]\d|19\d), (3\d|[0-4]\d), (3\d|[0-4]\d)\)|oklch\(0\.5/.test(cor),
    cor,
  );
  const rol = await pg.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  check("390 px: sem rolagem horizontal", rol.sw <= rol.cw, `${rol.sw}/${rol.cw}`);
  const caixa = await faixa.boundingBox();
  check(
    "390 px: faixa cabe na largura",
    caixa && caixa.x >= 0 && caixa.x + caixa.width <= 390,
    caixa ? `${Math.round(caixa.width)}px` : "",
  );
  const selosFora = await pg.getByTestId("selo-aviso-prazo").evaluateAll(
    (els) =>
      els.filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < 0 || r.right > 390;
      }).length,
  );
  check("390 px: selos dentro da tela", selosFora === 0, String(selosFora));
  await faixa.scrollIntoViewIfNeeded();
  await pg.screenshot({ path: `${OUT}/f3-admin-390-faixa.png` });
  await pg.locator("[data-aviso=vencido]").scrollIntoViewIfNeeded();
  await pg.screenshot({ path: `${OUT}/f3-admin-390-selos.png` });
  const leiturasAdmin = (await (await fetch(`${MOCK}/__mock/calls`)).json()).filter(
    (c) => c.fn === "contratos_corretores_listar",
  ).length;
  check("admin: leitura chamada", leiturasAdmin >= 1, String(leiturasAdmin));
  await pg.context().close();

  await fetch(`${MOCK}/__mock/reset`);
  const pgg = await abrir(GESTOR);
  await pgg.goto(`${APP}/admin/usuarios`);
  await pgg.getByText("Carla Vencida Fictícia").first().waitFor({ timeout: 60000 });
  await pgg.waitForTimeout(2000);
  check(
    "gestor: vê a lista mas sem faixa",
    (await pgg.getByTestId("faixa-aviso-prazo").count()) === 0,
  );
  check("gestor: sem selo", (await pgg.getByTestId("selo-aviso-prazo").count()) === 0);
  const leiturasGestor = (await (await fetch(`${MOCK}/__mock/calls`)).json()).filter(
    (c) => c.fn === "contratos_corretores_listar",
  ).length;
  check("gestor: leitura nem chamada", leiturasGestor === 0, String(leiturasGestor));
  await pgg.screenshot({ path: `${OUT}/f3-gestor-390.png` });
  await pgg.context().close();
} catch (e) {
  falhas++;
  console.log("FAIL execução —", String(e?.name || "erro"));
} finally {
  await browser.close();
}
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
