// Jornada "+ Novo lead" com escolha do funil (t_d0b4389b, SPEC t_6845499e §9.3) na ROTA real /crm (layout
// autenticado real no `vite dev`), no Chrome a 390 px com toque, contra o Supabase falso local (dados fictícios).
// Prova (medida no DOM vivo, depois da animação do diálogo):
//   - os 3 botões Venda/Captação/Locação, cada um ≥ 44×44 px (alvo pedido ≥ 56 px de altura), 3 colunas iguais;
//   - sem rolagem horizontal; ✓ visível só no marcado; print de cada um marcado;
//   - aba Locação → "+ Novo lead" → Locação pré-marcada → salvar → o CRM fica na aba Locação com o lead em "Novo";
//   - o rpc lead_criar recebeu _funil = 'locacao' e NÃO recebeu _responsavel_id (corretor).
// Uso: MOCK_PORT=54398 node e2e/crm-novo-lead-funil-390/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54398 SUPABASE_URL=http://127.0.0.1:54398 \
//      VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio \
//      SUPABASE_SERVICE_ROLE_KEY=sb_secret_ficticio npx vite dev --port 8097 --strictPort --host 127.0.0.1 &
//      APP=http://127.0.0.1:8097 MOCK=http://127.0.0.1:54398 OUT_DIR=<pasta> node e2e/crm-novo-lead-funil-390/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8097";
const MOCK = process.env.MOCK || "http://127.0.0.1:54398";
const OUT = process.env.OUT_DIR || ".";
const ESPERADO = 17;
mkdirSync(OUT, { recursive: true });
const ANA = "b0000000-0000-4000-8000-000000000001";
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
  await ctx.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(session)],
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto(`${APP}/crm`);
  const abaLocacao = page.getByRole("tab", { name: /Funil de Locação/ });
  for (let i = 0; i < 60 && !(await abaLocacao.isVisible().catch(() => false)); i++) {
    for (const n of ["Agora não", "Preencher depois", "Depois"]) {
      const b = page.getByRole("button", { name: n });
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    }
    await page.waitForTimeout(1000);
  }
  // 1) Aba Locação → "+ Novo lead".
  await abaLocacao.tap();
  check("aba Locação selecionada", (await abaLocacao.getAttribute("aria-selected")) === "true");
  await page
    .getByRole("button", { name: /Novo lead/ })
    .first()
    .tap();
  const dlg = page.locator("[role=dialog][data-state=open]");
  await dlg.waitFor({ timeout: 20000 });
  // Espera a animação de abertura (zoom-in-95) terminar antes de medir.
  await page.waitForFunction(() => {
    const d = document.querySelector("[role=dialog][data-state=open]");
    return d && getComputedStyle(d).transform === "none" && getComputedStyle(d).opacity === "1";
  });
  const grupo = dlg.getByRole("radiogroup", { name: "Tipo de lead" });
  const marcado = async () =>
    grupo.evaluate((g) =>
      [...g.querySelectorAll('[role=radio][aria-checked="true"]')].map((b) =>
        b.getAttribute("data-funil"),
      ),
    );
  check(
    "Locação pré-marcada ao abrir na aba Locação",
    JSON.stringify(await marcado()) === '["locacao"]',
  );
  const medir = () =>
    page.evaluate(() => {
      const el = document.documentElement;
      const botoes = [
        ...document.querySelectorAll(
          "[role=dialog][data-state=open] [role=radiogroup] [role=radio]",
        ),
      ].map((b) => {
        const r = b.getBoundingClientRect();
        const chk = b.querySelector('[data-testid="lead-tipo-check"]');
        const cr = chk?.getBoundingClientRect();
        return {
          funil: b.getAttribute("data-funil"),
          w: r.width,
          h: r.height,
          esquerda: r.left,
          direita: r.right,
          check: Boolean(
            chk &&
            cr &&
            cr.width > 0 &&
            cr.height > 0 &&
            getComputedStyle(chk).visibility !== "hidden",
          ),
        };
      });
      const nome = document.getElementById("lead-nome")?.getBoundingClientRect().top ?? -1;
      const grupo = document
        .querySelector("[role=dialog][data-state=open] [role=radiogroup]")
        ?.getBoundingClientRect();
      return {
        viewport: innerWidth,
        rolagem: el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth,
        botoes,
        grupoAntesDoNome: grupo ? grupo.bottom <= nome : false,
      };
    });
  const m = await medir();
  console.log(
    "medidas: " +
      m.botoes.map((b) => `${b.funil}=${b.w.toFixed(1)}x${b.h.toFixed(1)}`).join(" ") +
      ` viewport=${m.viewport}`,
  );
  check("3 botões no grupo", m.botoes.length === 3);
  check(
    "cada botão ≥ 44×44 px",
    m.botoes.every((b) => b.w >= 44 && b.h >= 44),
  );
  check(
    "altura ≥ 56 px (maquete)",
    m.botoes.every((b) => b.h >= 56),
  );
  const larguras = m.botoes.map((b) => b.w);
  check("3 colunas iguais (diferença < 1 px)", Math.max(...larguras) - Math.min(...larguras) < 1);
  check(
    "botões dentro da tela",
    m.botoes.every((b) => b.esquerda >= 0 && b.direita <= m.viewport),
  );
  check("sem rolagem horizontal", !m.rolagem);
  check("bloco Tipo de lead acima do Nome", m.grupoAntesDoNome);
  check(
    "✓ visível só no marcado (Locação)",
    m.botoes.every((b) => b.check === (b.funil === "locacao")),
  );
  await page.screenshot({ path: `${OUT}/novo-lead-390-locacao.png` });
  // 2) Cada opção marcada: toque + print + ✓.
  for (const [rotulo, f] of [
    ["Venda", "venda"],
    ["Captação", "captacao"],
  ]) {
    await grupo.getByRole("radio", { name: new RegExp(rotulo) }).tap();
    const mm = await medir();
    check(
      `${rotulo}: marcada com ✓ e sem rolagem`,
      JSON.stringify(await marcado()) === JSON.stringify([f]) &&
        mm.botoes.every((b) => b.check === (b.funil === f)) &&
        !mm.rolagem,
    );
    await page.screenshot({ path: `${OUT}/novo-lead-390-${f}.png` });
  }
  // 3) Volta para Locação, preenche e salva.
  await grupo.getByRole("radio", { name: /Locação/ }).tap();
  await dlg.locator("#lead-nome").fill("Cliente Ficticio Jornada");
  await dlg.locator("#lead-tel").fill("15900000099");
  await dlg.getByRole("button", { name: "Cadastrar" }).tap();
  await dlg.waitFor({ state: "detached", timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  check(
    "depois de salvar, o CRM está na aba Locação",
    (await abaLocacao.getAttribute("aria-selected")) === "true",
  );
  const log = await fetch(`${MOCK}/__mock/log`).then((r) => r.json());
  const ult = log[log.length - 1] || {};
  check(
    "rpc lead_criar recebeu _funil=locacao e sem _responsavel_id (corretor)",
    log.length === 1 && ult.funil === "locacao" && !ult.chaves.includes("_responsavel_id"),
    JSON.stringify(ult.chaves),
  );
  const painel = page.locator("[role=tabpanel][data-state=active]");
  const card = painel.getByText("Cliente Ficticio Jornada");
  await card
    .first()
    .waitFor({ timeout: 20000 })
    .catch(() => {});
  check(
    "lead aparece na aba Locação",
    await card
      .first()
      .isVisible()
      .catch(() => false),
  );
  // Celular: uma etapa por vez. A etapa escolhida no seletor é "novo" e o lead está na coluna visível dela.
  const naColunaNovo = await page.evaluate(() => {
    const p = document.querySelector("[role=tabpanel][data-state=active]");
    const sel = p?.querySelector('[data-testid="crm-etapa-select"]');
    const col = p?.querySelector('[data-testid="crm-coluna-celular"]');
    return Boolean(
      sel &&
      col &&
      sel.value === "novo" &&
      (col.textContent || "").includes("Cliente Ficticio Jornada"),
    );
  });
  check(
    "lead está na etapa Novo (seletor do celular = novo, lead na coluna visível)",
    naColunaNovo,
  );
  await page.screenshot({ path: `${OUT}/novo-lead-390-depois-locacao.png` });
} finally {
  await browser.close();
}
check("sem erro de página", erros.length === 0, erros.slice(0, 2).join(" | "));
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
if (total !== ESPERADO || falhas !== 0) {
  console.log(`RESULTADO: FALHOU (esperado ${ESPERADO})`);
  process.exit(1);
}
console.log("RESULTADO: OK");
