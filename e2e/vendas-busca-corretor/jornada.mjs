// Jornada da busca de Vendas pelo nome do corretor (t_aef944a2) na ROTA real /vendas, a 390 px e 1280 px,
// contra o mock local (dados fictícios, sem rede externa):
//   placeholder D4 inteiro (sem corte) e sem rolagem lateral -> busca pelo nome sintético da colega acha só a
//   venda compartilhada -> nome sem correspondência mostra "Nenhuma venda encontrada para …" + "Limpar busca"
//   (sem "Registrar venda"/"vincular equipe") -> Limpar busca volta a lista.
// Uso: MOCK_PORT=54398 node e2e/vendas-busca-corretor/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54398 SUPABASE_URL=http://127.0.0.1:54398 npx vite dev --port 8097 &
//      OUT_DIR=<pasta> node e2e/vendas-busca-corretor/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8097";
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ROTULO = "Buscar por código, imóvel, endereço, bairro, cliente ou corretor";
const PH = { 390: "Código, imóvel, cliente ou corretor…", 1280: ROTULO };
let falhas = 0;
let total = 0;
const check = (nome, ok) => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const session = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: CORRETOR, exp, role: "authenticated", session_id: "s1" })}.tok-corretor`,
  refresh_token: "r-tok-corretor",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id: CORRETOR,
    email: "corretor@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
};
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
const erros = [];
try {
  for (const largura of [390, 1280]) {
    const ctx = await browser.newContext({
      viewport: { width: largura, height: largura === 390 ? 844 : 900 },
      deviceScaleFactor: largura === 390 ? 3 : 1,
      isMobile: largura === 390,
      hasTouch: largura === 390,
      locale: "pt-BR",
    });
    await ctx.addInitScript(
      ([k, v]) => localStorage.setItem(k, v),
      ["sb-127-auth-token", JSON.stringify(session)],
    );
    const page = await ctx.newPage();
    page.on("pageerror", (e) => erros.push(e.message));
    await page.goto(`${APP}/vendas`);
    // A ficha de cadastro (porteiro) aparece para perfil incompleto: o corretor adia com "Agora não".
    const adiar = page.getByRole("button", { name: "Agora não" });
    await Promise.race([
      adiar.waitFor({ timeout: 60000 }).then(() => adiar.click()),
      page.getByLabel(ROTULO).waitFor({ timeout: 60000 }),
    ]).catch(() => {});
    const busca = page.getByLabel(ROTULO);
    await busca.waitFor({ timeout: 90000 });
    await page.locator("text=FICT-SO-MINHA >> visible=true").first().waitFor({ timeout: 60000 });
    // Placeholder D4 inteiro: largura do texto medida no canvas com a fonte real <= área útil do campo.
    const m = await busca.evaluate((el) => {
      const cs = getComputedStyle(el);
      const c = document.createElement("canvas").getContext("2d");
      c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const util = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return {
        ph: el.placeholder,
        cabe: Math.ceil(c.measureText(el.placeholder).width) <= util,
        rolagem: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    check(`${largura}px placeholder D4 correto`, m.ph === PH[largura]);
    check(`${largura}px placeholder inteiro, sem corte (mostra "corretor")`, m.cabe);
    check(`${largura}px sem rolagem lateral`, !m.rolagem);
    await page.screenshot({ path: `${OUT}/${largura}-1-campo.png` });

    await busca.fill("Colega Sint");
    await page.getByText("1 venda encontrada").waitFor({ timeout: 15000 });
    check(
      `${largura}px nome da colega acha a venda compartilhada`,
      (await page.locator("text=FICT-COMPARTILHADA >> visible=true").count()) > 0,
    );
    check(
      `${largura}px nome da colega não traz a venda só minha`,
      (await page.locator("text=FICT-SO-MINHA >> visible=true").count()) === 0,
    );
    await page.screenshot({ path: `${OUT}/${largura}-2-achou.png` });

    await busca.fill("Zzqx Inexistente");
    const vazio = page.getByTestId("vendas-busca-vazia");
    await vazio.waitFor({ timeout: 15000 });
    const txt = await vazio.innerText();
    check(
      `${largura}px zero resultado: mensagem da busca`,
      txt.includes("Nenhuma venda encontrada para"),
    );
    check(
      `${largura}px zero resultado: sem mandar registrar venda`,
      !(await page.getByText("Você ainda não criou nenhuma venda").count()),
    );
    await page.screenshot({ path: `${OUT}/${largura}-3-nada.png` });
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await page.getByText("2 vendas encontradas").waitFor({ timeout: 15000 });
    check(
      `${largura}px Limpar busca esvazia o campo e a lista volta`,
      (await busca.inputValue()) === "",
    );
    await ctx.close();
  }
} catch (e) {
  falhas++;
  console.log("ERRO", String(e.message).split("\n")[0]);
} finally {
  await browser.close();
}
check("sem erro de página", erros.length === 0);
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas || total !== 17 ? 1 : 0);
