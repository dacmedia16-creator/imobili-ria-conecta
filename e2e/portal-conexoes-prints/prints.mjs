// Prints de "Conexões dos portais" (menu + Reconectar, t_b76e1142) contra o mock local (dados fictícios).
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
const OUTRA = sessionFor(
  "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  "admin-outra@example.com",
  "tok-outra",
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
    // 1) Admin da imobiliária do piloto: item no menu -> tela -> Reconectar.
    const pa = await open(ADMIN, viewport);
    await pa.goto(`${APP}/dashboard`);
    await pa.waitForTimeout(7000);
    if (vp === "celular") {
      const menu = pa.getByRole("button", { name: /menu/i }).first();
      if (await menu.count()) await menu.click();
      await pa.waitForTimeout(1200);
    }
    const item = pa.getByRole("link", { name: "Conexões dos portais" });
    // A trava do piloto consulta o banco: espera o item (sem pausa fixa; primeira carga do vite é lenta).
    await item
      .first()
      .waitFor({ state: "visible", timeout: 30000 })
      .catch(() => {});
    check(`${vp}: admin do piloto vê "Conexões dos portais" no menu`, (await item.count()) >= 1);
    await shot(pa, `${vp}-1-admin-menu.png`);
    await item.first().click();
    await pa.waitForTimeout(5000);
    check(
      `${vp}: clique no menu abre /conexoes-portais`,
      pa.url().endsWith("/conexoes-portais"),
      pa.url(),
    );
    check(`${vp}: tela aberta`, (await pa.getByTestId("portal-connections").count()) === 1);
    const zapTxt = await pa.getByTestId("portal-zap").innerText();
    check(
      `${vp}: Zap com status e última leitura com sucesso`,
      /Lido com sucesso/.test(zapTxt) && /787/.test(zapTxt),
      zapTxt.replace(/\n/g, " | "),
    );
    const cqTxt = await pa.getByTestId("portal-cliqueimudei").innerText();
    check(
      `${vp}: Cliquei Mudei mostra a falha e mantém o último sucesso`,
      /Última leitura falhou/.test(cqTxt) && /687/.test(cqTxt),
    );
    for (const p of ["zap", "imovelweb", "cliqueimudei"]) {
      const href = await pa.getByTestId(`reconectar-${p}`).getAttribute("href");
      check(
        `${vp}: Reconectar ${p} -> /conectar-portal?portal=${p}`,
        href === `/conectar-portal?portal=${p}`,
        String(href),
      );
    }
    await shot(pa, `${vp}-2-admin-conexoes.png`);
    await pa.getByTestId("reconectar-chavesnamao").click();
    await pa.waitForTimeout(800);
    check(
      `${vp}: Chaves na Mão mostra aviso de indisponível e fica na tela`,
      (await pa.getByTestId("portal-chavesnamao").getByRole("status").count()) === 1 &&
        pa.url().endsWith("/conexoes-portais"),
    );
    await pa.getByTestId("portal-chavesnamao").scrollIntoViewIfNeeded();
    await shot(pa, `${vp}-3-admin-chavesnamao-indisponivel.png`);
    await pa.getByTestId("reconectar-zap").click();
    await pa.waitForTimeout(5000);
    check(
      `${vp}: clique em Reconectar Zap abre /conectar-portal?portal=zap`,
      pa.url().endsWith("/conectar-portal?portal=zap") &&
        (await pa.getByTestId("conectar-portal").count()) === 1,
      pa.url(),
    );
    check(
      `${vp}: nenhuma caixa de senha no ADM`,
      (await pa.locator('input[type="password"]').count()) === 0,
    );
    await shot(pa, `${vp}-4-admin-conectar-portal-zap.png`);
    await pa.context().close();

    // 2) Corretor e 3) admin de OUTRA imobiliária: sem item no menu e barrados nas duas rotas.
    for (const [quem, sess] of [
      ["corretor", CORRETOR],
      ["outra-org", OUTRA],
    ]) {
      const pc = await open(sess, viewport);
      await pc.goto(`${APP}/dashboard`);
      await pc.waitForTimeout(7000);
      if (vp === "celular") {
        const menu = pc.getByRole("button", { name: /menu/i }).first();
        if (await menu.count()) await menu.click();
        await pc.waitForTimeout(1200);
      }
      check(
        `${vp}: ${quem} NÃO vê item no menu`,
        (await pc.getByRole("link", { name: "Conexões dos portais" }).count()) === 0,
      );
      await shot(pc, `${vp}-5-${quem}-menu-sem-item.png`);
      for (const rota of ["/conexoes-portais", "/conectar-portal?portal=zap"]) {
        await pc.goto(`${APP}${rota}`);
        await pc.waitForTimeout(5000);
        check(
          `${vp}: ${quem} é barrado em ${rota}`,
          (await pc.getByTestId("portal-connections").count()) === 0 &&
            (await pc.getByTestId("conectar-portal").count()) === 0 &&
            !pc.url().includes(rota.split("?")[0]),
          pc.url(),
        );
      }
      await pc.context().close();
    }
  }
} finally {
  await browser.close();
}
console.log(falhas ? `FALHAS: ${falhas}` : "TODOS PASS");
process.exit(falhas ? 1 : 0);
