// Jornada do botão "Falar com o corretor" (F2 de Oportunidades, t_f58842a6) na ROTA real
// /oportunidades (layout autenticado real + server functions reais no `vite dev`), no Chrome a
// 390 px com toque, contra o Supabase falso local (dados fictícios). Rede externa bloqueada: o
// wa.me é interceptado e respondido localmente (nenhum WhatsApp real é aberto).
// Prova: alvo ≥ 44 px e sem rolagem lateral nas duas abas; um toque abre a NOVA aba já no toque,
// com a resposta do telefone atrasada; a aba recebe o wa.me e o mural continua na mesma página;
// erro do servidor fecha a aba (sem aba órfã) e mostra o aviso; autor sem cadastro = "chame pelo
// grupo".
// Uso: MOCK_PORT=54399 ATRASO_MS=1500 node e2e/oportunidades-contato-390/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54399 SUPABASE_URL=http://127.0.0.1:54399 \
//      VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio \
//      SUPABASE_SERVICE_ROLE_KEY=sb_secret_ficticio npx vite dev --port 8098 --strictPort --host 127.0.0.1 &
//      APP=http://127.0.0.1:8098 MOCK=http://127.0.0.1:54399 OUT_DIR=<pasta> node e2e/oportunidades-contato-390/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8098";
const MOCK = process.env.MOCK || "http://127.0.0.1:54399";
const OUT = process.env.OUT_DIR || ".";
const ESPERADO = 18;
mkdirSync(OUT, { recursive: true });
const ANA = "a0000000-0000-4000-8000-000000000001";
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${extra ? ` (${extra})` : ""}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const session = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ANA, exp, role: "authenticated", session_id: "s1" })}.assinatura-ficticia`,
  refresh_token: "refresh-ficticio",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id: ANA,
    email: "ana@example.test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: {},
    user_metadata: {},
  },
};
const modo = (m) =>
  fetch(`${MOCK}/__mock/modo`, { method: "POST", body: JSON.stringify(m) }).then((r) => r.json());

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
const erros = [];
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: "pt-BR",
  });
  // Nenhum WhatsApp real: o wa.me é respondido aqui mesmo.
  const waAbertos = [];
  await ctx.route(/^https:\/\/wa\.me\//, (r) => {
    waAbertos.push(r.request().url());
    return r.fulfill({ contentType: "text/html", body: "<title>wa falso</title>ok" });
  });
  await ctx.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(session)],
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto(`${APP}/oportunidades`);
  // Lembretes do layout (perfil/ficha/aniversário), se aparecerem, são adiados.
  const selo = page.getByRole("button", { name: /possível encaixe \(2\)/ });
  for (let i = 0; i < 60 && !(await selo.isVisible().catch(() => false)); i++) {
    for (const n of ["Agora não", "Preencher depois", "Depois"]) {
      const b = page.getByRole("button", { name: n });
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    }
    await page.waitForTimeout(1000);
  }
  await selo.tap();
  const lista = page.getByTestId("lista-encaixes");
  await lista.waitFor({ timeout: 20000 });
  const linhaBruno = lista.getByRole("listitem").filter({ hasText: "Bruno" });
  const botao = linhaBruno.getByRole("button", { name: "💬 Falar com Bruno" });
  await botao.waitFor({ timeout: 20000 });
  const medir = async () =>
    page.evaluate(() => {
      const el = document.documentElement;
      const alvos = [...document.querySelectorAll('[data-testid="lista-encaixes"] button')].map(
        (b) => {
          b.scrollIntoView({ block: "center" });
          const r = b.getBoundingClientRect();
          return {
            texto: (b.textContent || "").trim().slice(0, 40),
            altura: r.height,
            esquerda: r.left,
            direita: r.right,
          };
        },
      );
      return {
        viewport: innerWidth,
        rolagem: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
        alvos,
      };
    });
  const m1 = await medir();
  const falar = m1.alvos.find((a) => a.texto.includes("Falar com Bruno"));
  check("390px aba Procurando: viewport 390", m1.viewport === 390);
  check(
    "390px aba Procurando: botão Falar ≥ 44 px",
    !!falar && falar.altura >= 44,
    `altura=${falar?.altura}`,
  );
  check(
    "390px aba Procurando: todos os alvos da lista ≥ 44 px e dentro da tela",
    m1.alvos.length > 0 &&
      m1.alvos.every((a) => a.altura >= 44 && a.esquerda >= 0 && a.direita <= 390),
    JSON.stringify(m1.alvos.map((a) => Math.round(a.altura))),
  );
  check("390px aba Procurando: sem rolagem lateral", !m1.rolagem);
  check(
    "autor do grupo sem cadastro: 'chame pelo grupo' e sem botão",
    (
      await lista.getByRole("listitem").filter({ hasText: "Davi" }).getByRole("status").innerText()
    ).includes("chame pelo grupo") &&
      (await lista
        .getByRole("listitem")
        .filter({ hasText: "Davi" })
        .getByRole("button", { name: /Falar com/ })
        .count()) === 0,
  );
  await page.screenshot({ path: `${OUT}/390-1-lista.png` });

  // ---- 1 toque, resposta do telefone ATRASADA (ATRASO_MS no mock).
  const muralUrl = page.url();
  await fetch(`${MOCK}/__mock/log`);
  const t0 = Date.now();
  const [aba] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), botao.tap()]);
  const msAteAba = Date.now() - t0;
  const logAteAgora = await (await fetch(`${MOCK}/__mock/log`)).json();
  check(
    "nova aba abre já no toque, antes da resposta lenta do telefone",
    msAteAba < 1200 && (await linhaBruno.getByRole("button", { name: "Abrindo…" }).count()) === 1,
    `aba em ${msAteAba} ms; leituras=${logAteAgora.filter((x) => x === "telefone").length}`,
  );
  await aba.waitForURL(/^https:\/\/wa\.me\//, { timeout: 20000 });
  const urlWa = aba.url();
  check(
    "a aba nova recebe o wa.me do colega",
    urlWa.startsWith("https://wa.me/5515999990002?text="),
  );
  check(
    "a mensagem não traz o texto da procura",
    !decodeURIComponent(urlWa).includes("Procuro casa 3 quartos"),
  );
  check("o mural fica na mesma página (não foi substituído)", page.url() === muralUrl);
  check(
    "o mural continua com a lista e o botão volta",
    await linhaBruno.getByRole("button", { name: "💬 Falar com Bruno" }).isVisible(),
  );
  check(
    "a aba do WhatsApp não tem ligação com o mural (opener nulo)",
    (await aba.evaluate(() => window.opener === null).catch(() => true)) === true,
  );
  await aba.close();

  // ---- erro do servidor (também lento): a aba aberta no toque é fechada; aviso na tela.
  await modo({ falhaTelefone: true });
  const [abaErro] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), botao.tap()]);
  await abaErro.waitForEvent("close", { timeout: 20000 }).catch(() => {});
  check("erro: a aba aberta no toque é fechada (sem aba órfã)", abaErro.isClosed());
  check(
    "erro: mostra 'Não foi possível abrir o WhatsApp. Tente de novo.'",
    await page.getByText("Não foi possível abrir o WhatsApp. Tente de novo.").first().isVisible(),
  );
  check("erro: o mural continua na mesma página", page.url() === muralUrl);
  await modo({ falhaTelefone: false });
  await page.screenshot({ path: `${OUT}/390-2-erro.png` });

  // ---- aba Oferecendo: o mesmo par no cartão da oferta do Bruno; o botão fala com o COLEGA.
  await page.getByRole("button", { name: /Oferecendo/ }).tap();
  const seloOferta = page.getByRole("button", { name: /possível encaixe \(1\)/ }).first();
  await seloOferta.waitFor({ timeout: 20000 });
  // Cartão do Bruno (o de Davi também tem 1 par).
  const cartaoBruno = page.locator("[data-tom]").filter({ hasText: "👤 Bruno Fictício" });
  await cartaoBruno.getByRole("button", { name: /possível encaixe/ }).tap();
  const listaOferta = cartaoBruno.getByTestId("lista-encaixes");
  await listaOferta.waitFor({ timeout: 20000 });
  const m2 = await medir();
  const falar2 = m2.alvos.find((a) => a.texto.includes("Falar com Bruno"));
  check(
    "390px aba Oferecendo: botão 'Falar com Bruno' na linha da procura, ≥ 44 px, nunca 'Falar com Ana'",
    !!falar2 && falar2.altura >= 44 && !m2.alvos.some((a) => a.texto.includes("Falar com Ana")),
    `altura=${falar2?.altura}`,
  );
  check("390px aba Oferecendo: sem rolagem lateral", !m2.rolagem);
  await page.screenshot({ path: `${OUT}/390-3-oferecendo.png` });
  check("nenhum WhatsApp real: só o wa.me interceptado localmente", waAbertos.length === 1);
  await ctx.close();
} catch (e) {
  falhas++;
  console.log("ERRO", String(e.message).split("\n")[0]);
} finally {
  await browser.close();
}
check("sem erro de página", erros.length === 0, erros.slice(0, 2).join(" | "));
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas || total !== ESPERADO ? 1 : 0);
