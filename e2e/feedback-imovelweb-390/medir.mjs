// Prova visual do cartão Imovelweb (F3, t_5b6cc20a) na ROTA VIVA /feedback servida pelo `vite dev` do repositório,
// contra o banco falso local (mock-supabase.mjs, dados fictícios). Entra pela lista: toca no imóvel e mede o cartão
// com os ancestrais reais (AppShell). Sem rede externa.
// Uso: APP=http://127.0.0.1:<vite> MOCK=http://127.0.0.1:<mock> ROTULO=antes|depois OUT_DIR=<pasta>
//      PLAYWRIGHT_FROM=<package.json com playwright> node e2e/feedback-imovelweb-390/medir.mjs
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");

const APP = process.env.APP;
const MOCK = process.env.MOCK;
const OUT = process.env.OUT_DIR || ".";
const ROTULO = process.env.ROTULO || "depois";
const COD = "630601001-12";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessao = (id, tok) => ({
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s1" })}.${tok}`,
  refresh_token: `r-${tok}`,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id,
    email: "x@example.com",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
});
const PAPEIS = {
  corretor: sessao("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "tok-corretor"),
  gestor: sessao("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "tok-gestor"),
  admin: sessao("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "tok-admin"),
};
const VIEWPORTS = {
  celular: { width: 390, height: 844 },
  computador: { width: 1280, height: 900 },
};
const CASOS =
  ROTULO === "antes"
    ? [
        ["so30", "corretor"],
        ["normal", "corretor"],
        ["falha", "corretor"],
        ["variante23", "corretor"],
      ]
    : [
        ["so30", "corretor"],
        ["variante7", "corretor"],
        ["variante9", "corretor"],
        ["variante23", "corretor"],
        ["normal", "corretor"],
        ["falha", "corretor"],
        ["falha", "gestor"],
        ["falha", "admin"],
        ["vencido", "corretor"],
      ];

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
const medidas = [];
let falhas = 0;
for (const [cenario, papel] of CASOS) {
  await fetch(`${MOCK}/__cenario?c=${cenario}`);
  for (const [vp, viewport] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({
      viewport,
      locale: "pt-BR",
      isMobile: viewport.width < 500,
      hasTouch: viewport.width < 500,
    });
    await ctx.addInitScript(
      ([k, v]) => localStorage.setItem(k, v),
      ["sb-127-auth-token", JSON.stringify(PAPEIS[papel])],
    );
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("pageerror:", e.message));
    await page.goto(`${APP}/feedback`);
    // Entra pela LISTA: o botão do imóvel (sem ?codigo=).
    const item = page.locator("button", { hasText: COD }).first();
    await item.waitFor({ state: "visible", timeout: 120000 });
    await item.click();
    await page.getByText(`Imóvel ${COD}`, { exact: false }).first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500); // deixa assentar qualquer leitura tardia antes de medir
    const m = await page.evaluate(() => {
      const titulo = [...document.querySelectorAll("div.font-medium")].find(
        (e) => e.textContent === "Imovelweb",
      );
      const card = titulo?.parentElement;
      if (!card) return { achou: false };
      card.scrollIntoView({ block: "center" });
      const r = card.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      // Ancestrais reais: nenhum corta o cartão (overflow escondendo a borda direita).
      const ancestrais = [];
      for (let e = card.parentElement; e && e !== document.body; e = e.parentElement) {
        const ar = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        if (
          /(hidden|clip|auto|scroll)/.test(cs.overflowX) &&
          (r.right > ar.right + 0.5 || r.left < ar.left - 0.5)
        )
          ancestrais.push(`${e.tagName}.${String(e.className).slice(0, 40)}`);
      }
      const filhos = [...card.querySelectorAll("*")];
      const cortados = filhos.filter(
        (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible",
      ).length;
      const fora = filhos.filter((e) => {
        const b = e.getBoundingClientRect();
        return b.width > 0 && (b.right > vw + 0.5 || b.left < -0.5);
      }).length;
      const clicaveis = [...card.querySelectorAll("button,a,input,select,[role=button]")].map(
        (e) => {
          const b = e.getBoundingClientRect();
          return { w: Math.round(b.width), h: Math.round(b.height) };
        },
      );
      const faixa = card.querySelector("[data-testid=imovelweb-faixa]");
      const cols = [
        ...card.querySelectorAll("[data-testid=imovelweb-janelas] > div:first-child > div"),
      ].map((c) => {
        const b = c.getBoundingClientRect();
        return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width) };
      });
      return {
        achou: true,
        texto: card.innerText.replace(/\n+/g, " | "),
        cartao: { x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
        viewport: vw,
        rolagemHorizontal: document.documentElement.scrollWidth > vw,
        ancestraisCortando: ancestrais,
        cortados,
        foraDaTela: fora,
        clicaveisNoCartao: clicaveis,
        faixa: faixa ? faixa.innerText : null,
        colunas: cols,
        temNumero416: /\b416\b/.test(card.innerText),
        temChromeVnc: /Chrome|VNC/.test(document.body.innerText),
        // Ajuste de Denis 12/12 (t_19d86a81): nenhum texto de falha/conexão/desatualização no cartão.
        temAviso:
          /sem atualiza|desatualiz|falh|erro|conex|sess[aã]o|ocultad|resolvendo|vencid|antig/i.test(
            card.innerText,
          ) || Boolean(card.querySelector("[class*=amber],[role=status]")),
        tracos: (card.innerText.match(/—/g) || []).length,
        temSoma: /\b536\b/.test(card.innerText) && /\b1\.455\b/.test(card.innerText),
        temColetadoEm: /Coletado em \d{2}\/\d{2}\/\d{4}/.test(card.innerText),
      };
    });
    const nome = `${ROTULO}-${vp}-${cenario}-${papel}`;
    await page.screenshot({ path: `${OUT}/${nome}.png`, fullPage: false });
    m.print = `${OUT}/${nome}.png`;
    medidas.push({ rotulo: ROTULO, viewport: vp, cenario, papel, ...m });
    const ok =
      m.achou &&
      !m.rolagemHorizontal &&
      !m.ancestraisCortando.length &&
      !m.cortados &&
      !m.foraDaTela &&
      m.clicaveisNoCartao.every((c) => c.h >= 44 && c.w >= 44);
    if (ROTULO === "depois") {
      // Com número confiável (normal; falha sem snapshot novo = último dado com a data): 416 + "Coletado em".
      // Sem número confiável (variantes com datas diferentes, só leitura antiga): "—" nos dois, sem data.
      // Em todos: sem faixa/aviso e sem motivo técnico, inclusive para o admin.
      const comNumero = cenario === "normal" || cenario === "falha";
      const esperado =
        !m.faixa &&
        !m.temAviso &&
        (cenario === "so30"
          ? // t_bb5100d2: 1 coluna "Últimos 30 dias" 153 · 5 contatos + data, sem 180d/total e sem "—".
            /Últimos 30 dias \| 153 \| visualizações · 5 contatos/.test(m.texto) &&
            m.temColetadoEm &&
            m.tracos === 0 &&
            !/180 dias|Total no Imovelweb/.test(m.texto) &&
            m.colunas.length === 1
          : cenario === "variante7"
            ? m.temSoma && m.temColetadoEm && m.tracos === 0
            : comNumero
              ? m.temNumero416 && m.temColetadoEm
              : !m.temNumero416 && m.tracos === 2 && !m.temColetadoEm);
      const vnc = !m.temChromeVnc;
      if (!(ok && esperado && vnc)) falhas++;
      console.log(`${ok && esperado && vnc ? "PASS" : "FAIL"} ${nome} — ${m.texto}`);
    } else console.log(`${ok ? "MEDIDO" : "PROBLEMA"} ${nome} — ${m.texto}`);
    await ctx.close();
  }
}
await browser.close();
writeFileSync(`${OUT}/medida-${ROTULO}.json`, JSON.stringify(medidas, null, 2));
console.log(`RESUMO ${ROTULO}: casos=${medidas.length} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
