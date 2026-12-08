// Jornada "Cancelar envio e corrigir" (t_56fe674e) na ROTA real, no celular (390 px), contra o mock local
// (sem rede externa, sem Clicksign/WhatsApp reais, dados fictícios @example.com):
//   corretor: cancelar envio (diálogo, motivo) -> recarrega -> faixa "Cancelado por … em …: motivo"
//   -> corrige e "Enviar ao gestor"; gestor: Gerar PDF -> Enviar pela Clicksign -> envio NOVO running.
//   Mais: aba antiga (envio já trocado) não cancela o novo; assinatura parcial remota e sending: orientação.
// Uso: TEMPLATE=<repo>/assets/exclusividade/remax-padrao.pdf MOCK_PORT=54397 node e2e/captacao-cancelar-corrigir/mock-supabase.mjs &
//      SUPABASE_URL=http://127.0.0.1:54397 VITE_SUPABASE_URL=http://127.0.0.1:54397 npx vite dev --port 8098 &
//      PLAYWRIGHT_FROM=<package.json com playwright> OUT_DIR=<pasta> node e2e/captacao-cancelar-corrigir/jornada.mjs
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const APP = process.env.APP || "http://127.0.0.1:8098";
const MOCK = process.env.MOCK || "http://127.0.0.1:54397";
const CAPTURE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const IDS = {
  gestor: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  corretor: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const MOTIVO = "Valor do imóvel errado";
// Dado reportado no motivo: o valor do imóvel (fictício). Digitado como centavos, igual à máscara da tela.
const VALOR_ANTIGO = "500.000,00";
const VALOR_NOVO = "612.345,00";
const VALOR_NOVO_DIGITOS = "61234500";
const mesmoValor = (a, b) => String(a ?? "").includes(b);
// Texto do PDF via pdftotext (poppler-utils), sem rede.
const textoDoPdf = (buf) => {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "t56-pdf-"));
  try {
    const f = path.join(dir, "envio.pdf");
    writeFileSync(f, buf);
    const r = spawnSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.replace(/\u00a0/g, " ") : "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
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
const estado = async () => (await fetch(`${MOCK}/__mock/clicksign`)).json();
const external = [];
const errors = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
  headless: true,
});

async function abrir(quem) {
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
      /^https?:\/\/127\.0\.0\.1:(8098|54397)\//.test(url) ||
      url.startsWith("data:") ||
      url.startsWith("blob:")
    )
      return route.continue();
    external.push(url.replace(/\?.*/, ""));
    return route.abort();
  });
  await context.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(sessao(quem))],
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  // "Você conferiu…?" do Enviar (window.confirm): a pessoa confirma.
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${APP}/exclusividades/${CAPTURE}`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  return { context, page };
}
const irRevisao = (page) => irEtapa(page, /Revisão e envio/);
async function irEtapa(page, nome) {
  // Usuário fictício sem foto: o app pede "Complete seu cadastro"; dispensa e segue.
  const agoraNao = page.getByRole("button", { name: "Agora não" });
  const etapa = page.getByRole("button", { name: nome }).first();
  await Promise.race([
    agoraNao.waitFor({ timeout: 90000 }).catch(() => undefined),
    etapa.waitFor({ timeout: 90000 }).catch(() => undefined),
  ]);
  if (await agoraNao.isVisible().catch(() => false)) await agoraNao.click();
  await etapa.waitFor({ timeout: 90000 });
  await etapa.click();
}
const semRolagemHorizontal = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const altura = async (loc) => (await loc.boundingBox())?.height ?? 0;

try {
  // ===== 1) Corretor captador cancela o envio =====
  await fetch(`${MOCK}/__mock/reset?scenario=running`);
  let { context, page } = await abrir("corretor");
  await irRevisao(page);
  const botao = page.getByTestId("cancelar-envio-corrigir");
  await botao.waitFor({ timeout: 45000 });
  const hBotao = await altura(botao);
  check("botão 'Cancelar envio e corrigir' >= 44 px a 390 px", hBotao >= 44, `${hBotao}px`);
  await botao.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/01-botao-390.png` });
  await botao.tap();
  const dialogo = page.getByRole("dialog");
  await dialogo.waitFor({ timeout: 15000 });
  // O diálogo abre com animação de zoom (95% -> 100%): mede depois que ela termina.
  await page.waitForTimeout(800);
  const aviso = await page.getByTestId("corrigir-aviso").innerText();
  check(
    "texto neutro da confirmação",
    aviso ===
      "O envio atual será cancelado na Clicksign. Depois de corrigir, gere o PDF e envie de novo: todos recebem um link novo.",
  );
  const caixa = await dialogo.boundingBox();
  const dims = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    return {
      vw: window.innerWidth,
      scrollW: d ? d.scrollWidth : -1,
      clientW: d ? d.clientWidth : -1,
      doc: document.documentElement.scrollWidth,
    };
  });
  check(
    "diálogo sem rolagem horizontal a 390 px",
    !!caixa &&
      caixa.x >= 0 &&
      caixa.x + caixa.width <= dims.vw + 0.5 &&
      dims.scrollW <= dims.clientW &&
      dims.doc <= dims.vw,
    JSON.stringify({ box: caixa, ...dims }),
  );
  await page.getByLabel("Por que está corrigindo?").fill(MOTIVO);
  const confirmar = page.getByTestId("corrigir-confirmar");
  const hConf = await altura(confirmar);
  check("botão confirmar >= 44 px", hConf >= 44, `${hConf}px`);
  await page.screenshot({ path: `${OUT}/02-dialogo-390.png` });
  await confirmar.tap();
  await page.getByTestId("faixa-cancelado-corrigir").waitFor({ timeout: 30000 });
  let st = await estado();
  check(
    "cancelou 1x, gravou 1x, captação devolvida, dados preservados",
    st.cancels === 1 && st.marks === 1 && st.status === "devolvida" && st.form_ok,
    JSON.stringify(st),
  );
  check("aviso ao gestor na fila do servidor (1 linha)", st.fila === 1);

  // ===== 2) Recarrega a rota: faixa com autor/data/motivo =====
  await page.reload({ waitUntil: "domcontentloaded" });
  const faixa = page.getByTestId("faixa-cancelado-corrigir");
  await faixa.waitFor({ timeout: 90000 });
  const txtFaixa = await faixa.innerText();
  const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  check(
    "faixa após recarga: autor, data e motivo",
    txtFaixa.includes("Corretor Fictício") && txtFaixa.includes(hoje) && txtFaixa.includes(MOTIVO),
    txtFaixa.replace(/\s+/g, " ").slice(0, 200),
  );
  check("página sem rolagem horizontal (faixa)", await semRolagemHorizontal(page));
  await faixa.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/03-faixa-recarregada-390.png` });

  // ===== 3) Corretor CORRIGE o dado reportado (valor do imóvel), confere gravado + recarregado, e envia =====
  const antes = (await estado()).valor;
  await irEtapa(page, /Dados do contrato/);
  const campoValor = page.getByLabel("Valor do imóvel", { exact: true });
  await campoValor.waitFor({ timeout: 30000 });
  check("campo 'Valor do imóvel' editável na captação devolvida", await campoValor.isEnabled());
  await campoValor.fill(VALOR_NOVO_DIGITOS);
  const salvar = page.getByRole("button", { name: "Salvar alterações" }).first();
  if (await salvar.isEnabled().catch(() => false)) await salvar.click();
  for (let i = 0; i < 40 && !mesmoValor((await estado()).valor, VALOR_NOVO); i++)
    await page.waitForTimeout(250);
  st = await estado();
  check(
    "valor corrigido gravado no servidor (mock)",
    mesmoValor(st.valor, VALOR_NOVO) && !mesmoValor(antes, VALOR_NOVO),
    `antes=${antes} depois=${st.valor}`,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await irEtapa(page, /Dados do contrato/);
  const recarregado = await page.getByLabel("Valor do imóvel", { exact: true }).inputValue();
  check(
    "valor corrigido continua após recarregar",
    mesmoValor(recarregado, VALOR_NOVO),
    recarregado,
  );
  await page.screenshot({ path: `${OUT}/03b-dado-corrigido-390.png` });
  await irRevisao(page);
  const enviar = page.getByRole("button", { name: /^Enviar/ }).first();
  await enviar.waitFor({ timeout: 30000 });
  await enviar.tap();
  for (let i = 0; i < 40 && (await estado()).status !== "enviada"; i++)
    await page.waitForTimeout(250);
  st = await estado();
  check("corretor reenviou ao gestor (enviada)", st.status === "enviada", st.status);
  await context.close();

  // ===== 4) Gestor gera o PDF e envia pela Clicksign: envio NOVO =====
  ({ context, page } = await abrir("gestor"));
  await irRevisao(page);
  const envioAntigo = (await estado()).envio;
  const gerar = page.getByRole("button", { name: "Gerar PDF para assinatura" }).first();
  if (await gerar.isVisible().catch(() => false)) {
    await gerar.click();
  }
  for (let i = 0; i < 120 && (await estado()).gerado === 0; i++) await page.waitForTimeout(500);
  st = await estado();
  check("PDF para assinatura gerado de novo", st.gerado === 1, JSON.stringify(st));
  await page.reload({ waitUntil: "domcontentloaded" });
  await irRevisao(page);
  // Gestor com escolha "Como vai ser assinado?": "Continuar com a Clicksign"; sem escolha: "Enviar pela Clicksign".
  const enviarCs = page
    .getByRole("button", { name: /^(Continuar com a Clicksign|Enviar pela Clicksign)$/ })
    .first();
  await enviarCs.waitFor({ timeout: 45000 });
  await enviarCs.click();
  const enviarFinal = page.getByRole("button", { name: "Enviar para assinatura" }).first();
  await enviarFinal.waitFor({ timeout: 15000 });
  if (!(await enviarFinal.isEnabled())) {
    // Imobiliária: marca a 1ª opção, se a tela pedir.
    const opc = page.getByRole("dialog").getByRole("checkbox").first();
    if (await opc.isVisible().catch(() => false)) await opc.check();
  }
  await enviarFinal.click();
  for (let i = 0; i < 40 && (await estado()).sends === 0; i++) await page.waitForTimeout(250);
  st = await estado();
  check(
    "novo envio running com identidade nova",
    st.sends === 1 &&
      st.envelope === "running" &&
      st.status === "em_assinatura" &&
      st.envio !== envioAntigo,
    JSON.stringify(st),
  );
  check(
    "envio simulado leva o valor corrigido",
    mesmoValor(st.envio_valor, VALOR_NOVO),
    String(st.envio_valor),
  );
  // O PDF regenerado pelo gestor (o que foi para a Clicksign simulada) tem o valor novo, não o antigo.
  const pdfTxt = textoDoPdf(
    Buffer.from(await (await fetch(`${MOCK}/__mock/envio-pdf`)).arrayBuffer()),
  );
  check(
    "PDF enviado contém o valor corrigido e não o antigo",
    pdfTxt.includes(VALOR_NOVO) && !pdfTxt.includes(VALOR_ANTIGO),
    `bytes=${st.envio_pdf_bytes} novo=${pdfTxt.includes(VALOR_NOVO)} antigo=${pdfTxt.includes(VALOR_ANTIGO)}`,
  );
  await page.screenshot({ path: `${OUT}/04-novo-envio-390.png`, fullPage: false });
  await context.close();

  // ===== 5) Aba antiga: aberta no envio anterior, tenta cancelar o envio novo =====
  await fetch(`${MOCK}/__mock/reset?scenario=running`);
  ({ context, page } = await abrir("corretor"));
  await irRevisao(page);
  await page.getByTestId("cancelar-envio-corrigir").waitFor({ timeout: 45000 });
  // Em outra aba: gestor cancela, corretor reenvia, gestor manda de novo (envio novo).
  await fetch(`${MOCK}/__mock/trocar-envio`);
  await page.getByTestId("cancelar-envio-corrigir").tap();
  await page.getByLabel("Por que está corrigindo?").fill(MOTIVO);
  await page.getByTestId("corrigir-confirmar").tap();
  await page.waitForTimeout(1500);
  st = await estado();
  check(
    "aba antiga: 409, envio novo intacto (nenhum cancelamento)",
    st.cancels === 0 && st.staleTried === 1 && st.envelope === "running",
    JSON.stringify(st),
  );
  await context.close();

  // ===== 6) Assinatura parcial remota (sem PDF assinado anexado): sem botão, orientação certa =====
  await fetch(`${MOCK}/__mock/reset?scenario=assinado-parcial`);
  ({ context, page } = await abrir("gestor"));
  await irRevisao(page);
  await page.getByTestId("corrigir-ja-assinou").waitFor({ timeout: 45000 });
  const trava = page.getByTestId("devolver-bloqueado-clicksign");
  await trava.waitFor({ timeout: 15000 });
  const tTrava = await trava.innerText();
  check(
    "assinatura parcial: Devolver orienta sem mandar cancelar",
    tTrava.includes("Já há assinatura") && !tTrava.includes("use “Cancelar envio e corrigir”"),
    tTrava,
  );
  check(
    "assinatura parcial: botão de cancelar ausente",
    (await page.getByTestId("cancelar-envio-corrigir").count()) === 0,
  );
  await trava.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/05-assinatura-parcial-390.png` });
  await context.close();

  // ===== 7) sending: Devolver aponta "Conferir na Clicksign" só se o botão existir =====
  await fetch(`${MOCK}/__mock/reset?scenario=sending`);
  ({ context, page } = await abrir("gestor"));
  await irRevisao(page);
  const travaS = page.getByTestId("devolver-bloqueado-clicksign");
  await travaS.waitFor({ timeout: 45000 });
  const tS = await travaS.innerText();
  const conferir = await page.getByTestId("clicksign-conferir").count();
  check(
    "sending: texto coerente com o botão 'Conferir na Clicksign'",
    conferir > 0 ? tS.includes("Conferir na Clicksign") : !tS.includes("Conferir na Clicksign"),
    `conferir=${conferir} texto=${tS}`,
  );
  await travaS.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/06-sending-390.png` });
  await context.close();
} catch (e) {
  falhas++;
  console.log("FAIL exceção:", e instanceof Error ? e.message : String(e));
} finally {
  check(
    "nenhuma chamada externa (Clicksign/WhatsApp/rede)",
    external.length === 0,
    external.join(","),
  );
  check("sem erro de página", errors.length === 0, errors.slice(0, 3).join(" | "));
  await browser.close();
  console.log(falhas === 0 ? "TOTAL OK" : `TOTAL FALHAS=${falhas}`);
  process.exit(falhas === 0 ? 0 : 1);
}
