// Teste de tela da B1 rodada 3 (t_2f8dfddf) no CELULAR (390x844), contra o mock local (sem rede):
// captação em_assinatura no papel SEM o PDF para assinatura -> o cartão "Anexar contrato assinado" mostra a saída que
// a pessoa consegue usar NESTA etapa. Gestor: "Devolver" (o cartão está na tela e funciona). Captador: pedir ao gestor.
// Uso: MOCK_PORT=54401 node e2e/captacao-papel/mock-supabase.mjs &
//      SUPABASE_URL=http://127.0.0.1:54401 VITE_SUPABASE_URL=http://127.0.0.1:54401 vite dev --port 8097 &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> APP=http://127.0.0.1:8097 \
//        MOCK=http://127.0.0.1:54401 node e2e/captacao-papel/prints.mjs
import { createRequire } from "node:module";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.APP || "http://127.0.0.1:8097";
const MOCK = process.env.MOCK || "http://127.0.0.1:54401";
const CAPTURE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const IDS = {
  gestor: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  corretor: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const OUT = process.env.OUT_DIR || ".";
let falhas = 0;
const check = (name, ok, extra = "") => {
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sessao = (quem) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const id = IDS[quem];
  return {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s-" + quem })}.tok-${quem}`,
    refresh_token: `r-tok-${quem}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: exp,
    user: {
      id,
      email: `${quem}@example.com`,
      aud: "authenticated",
      role: "authenticated",
      app_metadata: {},
      user_metadata: {},
    },
  };
};
const estado = async () => (await (await fetch(`${MOCK}/__mock/state`)).json()).status;

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
async function tentar(quem) {
  await fetch(`${MOCK}/__mock/reset`);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "pt-BR",
  });
  await context.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(sessao(quem))],
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log("pageerror:", e.message.split("\n")[0]));
  await page.goto(`${APP}/exclusividades/${CAPTURE}`);
  const agoraNao = page.getByRole("button", { name: "Agora não" });
  const revisao = page.getByRole("button", { name: /Revisão e envio/ });
  // O corretor fictício cai antes no "Complete seu cadastro" (onboarding): pula com "Agora não".
  await revisao.or(agoraNao).first().waitFor({ timeout: 120000 });
  if (await agoraNao.isVisible().catch(() => false)) await agoraNao.click();
  await revisao.waitFor({ timeout: 120000 });
  await page.getByRole("button", { name: /Revisão e envio/ }).click();
  const cartao = page.getByTestId("cartao-anexar-papel");
  await cartao.waitFor({ timeout: 60000 });
  await cartao.getByLabel(/Data em que o contrato foi assinado/).fill("2026-12-05");
  await cartao.getByLabel("Escolher o PDF do contrato assinado").setInputFiles({
    name: "contrato-assinado.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% ficticio\n%%EOF\n"),
  });
  const botao = cartao.getByTestId("enviar-assinado-papel");
  const caixa = await botao.boundingBox();
  check(
    `${quem}: botão Enviar grande e na largura do celular`,
    !!caixa && caixa.height >= 44 && caixa.width >= 300,
    caixa ? `${Math.round(caixa.width)}x${Math.round(caixa.height)}` : "sem caixa",
  );
  await botao.click();
  const alerta = cartao.getByRole("alert");
  await alerta.waitFor({ timeout: 30000 });
  const texto = (await alerta.innerText()).replace(/\s+/g, " ");
  const largura = await page.evaluate(() => document.documentElement.scrollWidth);
  check(`${quem}: sem rolagem lateral no celular`, largura <= 390, `scrollWidth=${largura}`);
  return { context, page, texto, alerta };
}
try {
  {
    const { context, page, texto, alerta } = await tentar("gestor");
    console.log("gestor alerta:", texto);
    check(
      "gestor: explica que falta o PDF para assinatura",
      /ainda não tem o PDF para assinatura/.test(texto),
    );
    check("gestor: saída = Devolver", /"Devolver"/.test(texto));
    check("gestor: não aponta o cartão de 'enviada'", !/Gerar PDF para assinatura/.test(texto));
    await alerta.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/b1-r3-gestor-erro-saida.png`, fullPage: false });
    const conf = page.getByTestId("cartao-gestor-conferencia");
    check("gestor: o cartão com 'Devolver' está na tela", await conf.isVisible());
    await conf.getByLabel("Motivo da devolução").fill("Refazer o PDF para assinatura");
    await conf.getByRole("button", { name: "Devolver" }).click();
    await page
      .waitForFunction(
        async (m) => (await (await fetch(`${m}/__mock/state`)).json()).status === "devolvida",
        MOCK,
        { timeout: 30000 },
      )
      .catch(() => undefined);
    check(
      "gestor: Devolver funciona (captação devolvida)",
      (await estado()) === "devolvida",
      `status=${await estado()}`,
    );
    await context.close();
  }
  {
    const { context, page, texto, alerta } = await tentar("corretor");
    console.log("captador alerta:", texto);
    check("captador: saída = pedir ao gestor", /Peça ao gestor da equipe/.test(texto));
    check(
      "captador: não manda usar botão que ele não tem",
      !/"Devolver"|Trocar para Clicksign|Gerar PDF para assinatura/.test(texto),
    );
    check(
      "captador: não vê 'Devolver'",
      (await page.getByRole("button", { name: "Devolver" }).count()) === 0,
    );
    await alerta.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/b1-r3-captador-erro-saida.png`, fullPage: false });
    await context.close();
  }
} catch (e) {
  falhas++;
  console.log("ERRO", e.message.split("\n")[0]);
  const pages = browser.contexts().flatMap((c) => c.pages());
  if (pages[0]) await pages[0].screenshot({ path: `${OUT}/b1-r3-erro.png`, fullPage: true });
} finally {
  await browser.close();
}
console.log(falhas ? `FALHOU (${falhas})` : "TUDO OK");
process.exit(falhas ? 1 : 0);
