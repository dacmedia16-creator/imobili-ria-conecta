// Jornada "+ Novo lead" com "Imóvel de interesse" em texto livre (t_4ee24958, SPEC t_b1ce3e9a) na ROTA real /crm
// (layout autenticado real no `vite dev`), no Chrome a 390 px com toque, contra o Supabase falso local (dados
// fictícios). Roda UMA vez por papel (MOCK_PAPEL do mock = PAPEL daqui: gestor ou corretor). Prova, no DOM vivo e
// depois da animação do diálogo:
//   - nos 3 funis: campo de texto "Imóvel de interesse (opcional)" com o placeholder, SEM select de captação (mesmo com
//     captação disponível no lead_opcoes); fonte ≥ 16 px; campo dentro da tela; sem rolagem horizontal; print;
//   - o rpc lead_criar recebeu _imovel_interesse aparado, _capture_id null e o funil certo;
//   - o detalhe do lead (gaveta) mostra o texto na linha "Imóvel" (link quando começa com https://), sem rolagem.
// Uso: MOCK_PORT=54398 MOCK_PAPEL=<papel> node e2e/crm-novo-lead-imovel-390/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54398 SUPABASE_URL=http://127.0.0.1:54398 \
//      VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio \
//      SUPABASE_SERVICE_ROLE_KEY=sb_secret_ficticio npx vite dev --port 8097 --strictPort --host 127.0.0.1 &
//      PAPEL=<papel> APP=http://127.0.0.1:8097 MOCK=http://127.0.0.1:54398 OUT_DIR=<pasta> node e2e/crm-novo-lead-imovel-390/jornada.mjs
// TOTAL por papel = 12 = 3 funis × 3 (campo/sem select; fonte/tela/sem rolagem; payload) + 2 detalhe + 1 sem erro.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8097";
const MOCK = process.env.MOCK || "http://127.0.0.1:54398";
const OUT = process.env.OUT_DIR || ".";
const PAPEL = process.env.PAPEL === "gestor" ? "gestor" : "corretor";
const ESPERADO = 12;
const PLACEHOLDER = "Ex.: código, endereço ou link do anúncio";
mkdirSync(OUT, { recursive: true });
const ANA = "b0000000-0000-4000-8000-000000000001";
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} [${PAPEL}] ${nome}${extra ? ` (${extra})` : ""}`);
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
// Texto fictício por funil (com espaços nas pontas para provar o aparo). Locação usa um link.
const FUNIS = [
  ["venda", "Funil de Venda", "  Casa Ficticia cod 123, Rua Exemplo 10  "],
  ["captacao", "Funil de Captação", " Apto Ficticio Centro, 2 quartos "],
  ["locacao", "Funil de Locação", " https://exemplo.test/anuncio/ficticio-456 "],
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
const erros = [];
const semRolagem = (page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return !(el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth);
  });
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
  const aba = (rotulo) => page.getByRole("tab", { name: new RegExp(rotulo) });
  for (
    let i = 0;
    i < 60 &&
    !(await aba("Funil de Locação")
      .isVisible()
      .catch(() => false));
    i++
  ) {
    for (const n of ["Agora não", "Preencher depois", "Depois"]) {
      const b = page.getByRole("button", { name: n });
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    }
    await page.waitForTimeout(1000);
  }
  let n = 0;
  for (const [funil, rotuloAba, texto] of FUNIS) {
    n++;
    await aba(rotuloAba).tap();
    await page
      .getByRole("button", { name: /Novo lead/ })
      .first()
      .tap();
    const dlg = page.locator("[role=dialog][data-state=open]");
    await dlg.waitFor({ timeout: 20000 });
    await page.waitForFunction(() => {
      const d = document.querySelector("[role=dialog][data-state=open]");
      return d && getComputedStyle(d).transform === "none" && getComputedStyle(d).opacity === "1";
    });
    const campo = dlg.locator("#lead-imovel");
    const info = await page.evaluate(() => {
      const d = document.querySelector("[role=dialog][data-state=open]");
      const c = d?.querySelector("#lead-imovel");
      const lbl = d?.querySelector('label[for="lead-imovel"]')?.textContent?.trim();
      return {
        tag: c?.tagName ?? null,
        placeholder: c?.getAttribute("placeholder") ?? null,
        maxLength: c?.maxLength ?? null,
        rotulo: lbl ?? null,
        selectsCaptacao: [...(d?.querySelectorAll("select") ?? [])].filter(
          (s) =>
            (s.textContent || "").includes("Sem imóvel") ||
            (s.textContent || "").includes("Captador Fictício"),
        ).length,
      };
    });
    check(
      `${funil}: campo de texto 'Imóvel de interesse (opcional)' com placeholder e maxLength 300; sem select de captação`,
      info.tag === "INPUT" &&
        info.rotulo === "Imóvel de interesse (opcional)" &&
        info.placeholder === "Ex.: código, endereço ou link do anúncio" &&
        info.maxLength === 300 &&
        info.selectsCaptacao === 0,
      JSON.stringify(info),
    );
    await dlg.locator("#lead-nome").fill(`Cliente Ficticio ${funil}`);
    await dlg.locator("#lead-tel").fill(`1590000010${n}`);
    await campo.tap();
    await campo.fill(texto);
    const med = await campo.evaluate((c) => {
      const r = c.getBoundingClientRect();
      return {
        fonte: parseFloat(getComputedStyle(c).fontSize),
        esq: r.left,
        dir: r.right,
        vw: innerWidth,
      };
    });
    check(
      `${funil}: fonte do campo ≥ 16 px, campo dentro da tela e sem rolagem horizontal`,
      med.fonte >= 16 && med.esq >= 0 && med.dir <= med.vw && (await semRolagem(page)),
      JSON.stringify(med),
    );
    await campo.evaluate((c) => c.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: `${OUT}/novo-lead-390-${PAPEL}-${funil}.png` });
    await dlg.getByRole("button", { name: "Cadastrar" }).tap();
    await dlg.waitFor({ state: "detached", timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(800);
    const log = await fetch(`${MOCK}/__mock/log`).then((r) => r.json());
    const ult = log[log.length - 1] || {};
    check(
      `${funil}: lead_criar recebeu _imovel_interesse aparado, _capture_id null e _funil=${funil}`,
      log.length === n &&
        ult.imovel === texto.trim() &&
        ult.captura === null &&
        ult.funil === funil &&
        ult.chaves.includes("_imovel_interesse") &&
        ult.chaves.includes("_responsavel_id") === (PAPEL === "gestor"),
      JSON.stringify({ chaves: ult.chaves, funil: ult.funil }),
    );
  }
  // Detalhe do último (Locação, com link): toque no cartão → gaveta.
  const cartao = page.locator('[aria-label^="Lead Cliente Ficticio locacao"]').first();
  await cartao.waitFor({ timeout: 20000 }).catch(() => {});
  await cartao.tap();
  const gaveta = page.locator("[role=dialog][data-state=open]");
  await gaveta.waitFor({ timeout: 20000 });
  await page.waitForTimeout(600);
  const det = await page.evaluate(() => {
    const d = document.querySelector("[role=dialog][data-state=open]");
    const dt = [...(d?.querySelectorAll("dt") ?? [])].find((x) => x.textContent === "Imóvel");
    const dd = dt?.nextElementSibling;
    const a = dd?.querySelector("a");
    dd?.scrollIntoView({ block: "center" });
    const r = dd?.getBoundingClientRect();
    return {
      texto: dd?.textContent ?? null,
      href: a?.getAttribute("href") ?? null,
      target: a?.getAttribute("target") ?? null,
      rel: a?.getAttribute("rel") ?? null,
      dentro: r ? r.right <= innerWidth + 0.5 : false,
    };
  });
  const url = FUNIS[2][2].trim();
  check(
    "detalhe: linha Imóvel mostra o link digitado (nova aba, noopener noreferrer)",
    det.texto === url &&
      det.href === url &&
      det.target === "_blank" &&
      det.rel === "noopener noreferrer",
    JSON.stringify({ target: det.target, rel: det.rel }),
  );
  check(
    "detalhe: linha Imóvel dentro da tela e sem rolagem horizontal",
    det.dentro && (await semRolagem(page)),
  );
  await page.screenshot({ path: `${OUT}/detalhe-lead-390-${PAPEL}-imovel.png` });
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
