// Captação MANUAL (t_f5d57861 / t_913ffdea): no celular (390 px), passo "Documentos" — sem rolagem
// lateral, alvos >= 44 px, "Próximo: Conferência dos dados" leva ao passo 3, e os atalhos das
// pendências de documento apontam para "Documentos". Dados fictícios; nenhuma chamada externa.
// Uso: MOCK_PORT=54398 node e2e/captacao-manual-sequencia-390/mock-supabase.mjs &
//      SUPABASE_URL=http://127.0.0.1:54398 VITE_SUPABASE_URL=http://127.0.0.1:54398 npx vite dev --port 8097 &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/captacao-manual-sequencia-390/documentos-390.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = (() => {
  try {
    return require("playwright");
  } catch {
    return require("playwright-core");
  }
})();
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const APP = process.env.APP || "http://127.0.0.1:8097";
const MOCK = process.env.MOCK || "http://127.0.0.1:54398";
const CAPTURE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const GESTOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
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
const falhas = [];
const check = (ok, msg) => {
  console.log(ok ? "OK  " : "FAIL", msg);
  if (!ok) falhas.push(msg);
};
const errors = [];
const external = [];
let browser;
let page;
try {
  await fetch(`${MOCK}/__mock/reset`);
  browser = await chromium.launch({
    executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
    headless: true,
  });
  const context = await browser.newContext({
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
    timeout: 90000,
  });
  const nav = page.getByRole("navigation", { name: "Etapas da captação" });
  await nav.waitFor({ timeout: 90000 });
  const rotulos = (await nav.getByRole("button").allInnerTexts()).map((t) =>
    t.replace(/\s+/g, " ").trim(),
  );
  console.log("PASSOS", JSON.stringify(rotulos));
  check(
    /Contrato assinado/.test(rotulos[0] ?? "") &&
      /Documentos/.test(rotulos[1] ?? "") &&
      /Conferência dos dados/.test(rotulos[2] ?? "") &&
      /Plano de Marketing/.test(rotulos[3] ?? "") &&
      rotulos.length === 5,
    "5 passos na ordem Contrato → Documentos → Conferência → Plano → Envio",
  );
  // Contrato anexado e documentos faltando: Documentos SEM ✔; Contrato COM ✔.
  check((await page.getByTestId("passo-ok-documentos").count()) === 0, "Documentos sem ✔");
  check((await page.getByTestId("passo-ok-contrato").count()) === 1, "Contrato assinado com ✔");
  // Atalho da pendência de documento aponta para "Documentos".
  const pend = page.getByTestId("pendencias-lista");
  const pendTxt = (await pend.innerText()).replace(/\s+/g, " ");
  check(/IPTU \(opcional\) Ir para Documentos/.test(pendTxt), "IPTU → Ir para Documentos");
  check(
    !/Ir para Plano de Marketing/.test(pendTxt.split("Plano de Marketing:")[0]),
    "documento não aponta para o Plano",
  );

  // Atalhos "Ir para…" da lista de pendências (manual): todos >= 44x44 px (devolução 1, item 2).
  const medirAtalhos = () =>
    page.evaluate(() => {
      const bs = [...document.querySelectorAll("[data-testid=pendencias-lista] button")];
      return bs.map((b) => {
        const r = b.getBoundingClientRect();
        return {
          t: b.innerText.trim(),
          w: Math.round(r.width * 100) / 100,
          h: Math.round(r.height * 100) / 100,
        };
      });
    });
  const atalhosContrato = await medirAtalhos();
  console.log("ATALHOS(contrato)", JSON.stringify(atalhosContrato));
  check(
    atalhosContrato.length > 0 && atalhosContrato.every((a) => a.h >= 44 && a.w >= 44),
    `atalhos das pendências >= 44x44 no passo Contrato (${atalhosContrato.length})`,
  );
  // Toque real no atalho de IPTU: abre o passo Documentos.
  const atalhoIptu = pend
    .locator("li", { hasText: /^IPTU/ })
    .getByRole("button", { name: "Ir para Documentos" });
  await atalhoIptu.scrollIntoViewIfNeeded();
  await atalhoIptu.tap();
  await page.getByText("Documentos (opcionais)").waitFor({ timeout: 30000 });
  check(
    /Documentos/.test(await nav.locator("[aria-current=step]").innerText()),
    "toque no atalho IPTU abre Documentos",
  );
  const atalhosDocs = await medirAtalhos();
  console.log("ATALHOS(documentos)", JSON.stringify(atalhosDocs));
  check(
    atalhosDocs.some((a) => /Conferência dos dados/.test(a.t)) &&
      atalhosDocs.every((a) => a.h >= 44 && a.w >= 44),
    `atalhos no passo Documentos >= 44x44, incl. "Ir para Conferência dos dados" (${atalhosDocs.length})`,
  );
  // Volta ao Contrato para seguir a jornada pela barra.
  await nav.getByRole("button", { name: /Contrato assinado/ }).tap();
  await page.waitForTimeout(500);

  // 1 toque: passo Documentos pela barra de etapas.
  const passoDocs = nav.getByRole("button", { name: /Documentos/ });
  const bDocs = await passoDocs.boundingBox();
  check(!!bDocs && bDocs.height >= 44, `botão do passo Documentos >= 44 px (${bDocs?.height})`);
  await passoDocs.tap();
  await page.getByText("Documentos (opcionais)").waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
  const largura = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    vw: window.innerWidth,
  }));
  check(largura.doc <= largura.vw, `sem rolagem lateral (${largura.doc} <= ${largura.vw})`);
  check(
    await page.getByText("Anexe o que tiver: o sistema lê cada documento").isVisible(),
    "texto curto no topo do passo",
  );
  // Alvos de toque do conteúdo do passo (botões e campos de arquivo visíveis).
  // Abre todos os proprietários (mais alvos na tela) antes de medir.
  for (const n of [1, 2, 3, 4]) {
    const b = page.locator(
      `[data-testid=passo-documentos-manual] button[aria-label="Proprietário ${n}"]`,
    );
    if ((await b.getAttribute("aria-expanded")) === "false") await b.tap();
  }
  await page.waitForTimeout(500);
  const medida = await page.evaluate(() => {
    const passo = document.querySelector("[data-testid=passo-documentos-manual]");
    if (!passo) return { total: 0, pequenos: ["sem passo"] };
    const pequenos = [];
    let total = 0;
    // Alvos do passo: botões, campos de texto e o rótulo que abre o seletor de arquivo (o input
    // de arquivo é sr-only; o toque é no rótulo).
    const alvos = [
      ...passo.querySelectorAll("button, a[href], input:not([type=file]):not([type=hidden])"),
      ...[...passo.querySelectorAll("input[type=file]")].map((i) => i.closest("label")),
    ].filter(Boolean);
    for (const el of alvos) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      total++;
      if (r.height < 44 || r.width < 44)
        pequenos.push(
          `${el.tagName}:${(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 30)}:${Math.round(r.width)}x${Math.round(r.height)}`,
        );
    }
    return { total, pequenos };
  });
  console.log("ALVOS", JSON.stringify(medida));
  check(
    medida.total > 10 && medida.pequenos.length === 0,
    `alvos do passo >= 44 px (${medida.total} medidos)`,
  );
  const atalhosFim = await medirAtalhos();
  check(
    atalhosFim.every((a) => a.h >= 44 && a.w >= 44),
    `atalhos com proprietários abertos >= 44x44 (${atalhosFim.length})`,
  );
  const largura2 = await page.evaluate(() => document.documentElement.scrollWidth);
  check(largura2 <= 390, `sem rolagem lateral com proprietários abertos (${largura2})`);
  await page.screenshot({ path: `${OUT}/manual-documentos-390-topo.png` });
  await page.screenshot({ path: `${OUT}/manual-documentos-390-pagina.png`, fullPage: true });
  const proximo = page.getByRole("button", { name: "Próximo: Conferência dos dados" });
  await proximo.scrollIntoViewIfNeeded();
  const bProx = await proximo.boundingBox();
  check(
    !!bProx && bProx.height >= 44,
    `"Próximo: Conferência dos dados" >= 44 px (${bProx?.height})`,
  );
  await proximo.tap();
  await page
    .getByRole("button", { name: /Conferência dos dados/, pressed: undefined })
    .first()
    .waitFor();
  const atual = await nav.locator("[aria-current=step]").innerText();
  check(
    /Conferência dos dados/.test(atual),
    `após Próximo, passo atual = Conferência (${atual.replace(/\s+/g, " ")})`,
  );
  check(
    (await page.getByText("Documentos (opcionais)").count()) === 0,
    "Documentos (opcionais) fora da Conferência",
  );
  // Plano: só o Plano (sem documentos).
  await nav.getByRole("button", { name: /Plano de Marketing/ }).tap();
  await page.waitForTimeout(1000);
  check(
    (await page.getByText("Documentos (opcionais)").count()) === 0,
    "Plano sem o card de documentos",
  );
  check(errors.length === 0, `sem erro de página (${errors.join(" | ").slice(0, 200)})`);
  check(external.length === 0, `sem chamada externa (${external.length})`);
} catch (e) {
  falhas.push(String(e?.message || e));
  console.log("ERRO", e?.message || e);
  // Diagnóstico sem dado real (mock fictício): URL, começo do texto e erros da página.
  const txt = await page?.evaluate(() => document.body.innerText.slice(0, 400)).catch(() => "");
  console.log("DIAG", JSON.stringify({ url: page?.url(), txt, errors, external }));
  await page?.screenshot({ path: `${OUT}/diag.png` }).catch(() => {});
} finally {
  await browser?.close();
}
console.log(falhas.length ? `RESULTADO falhas=${falhas.length}` : "RESULTADO ok");
process.exit(falhas.length ? 1 : 0);
