// Bloqueios da F6 (t_76fcf7ef) no Chrome REAL, rota viva /perfil do app (vite dev) contra o mock local da F5
// (e2e/entrar-como-faixa/mock-supabase.mjs: dados fictícios, sem rede externa), a 390 px (celular) e 1280 px.
// A entrada do líder é montada com os MÓDULOS REAIS do app na própria página, como na jornada da F5. A troca, a
// volta real e o updateUser recusado pelo banco estão provados nas suítes Vitest (rota real e GoTrue real).
// Mede no DOM vivo: aviso "Disponível só na sua conta." visível, botão "Voltar para minha conta" ≥ 44 px, campo
// de telefone travado, item "Usuários" fora do menu, sem rolagem lateral; controle sem entrada (o próprio líder):
// sem aviso, telefone livre e "Usuários" no menu. Prints sem nomes reais.
// Uso: MOCK_PORT=… node e2e/entrar-como-faixa/mock-supabase.mjs & (vite dev com VITE_SUPABASE_URL do mock) &
//      PLAYWRIGHT_FROM=<package.json com playwright-core> OUT_DIR=<pasta> node e2e/entrar-como-bloqueios/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
let pw;
try {
  pw = require("playwright");
} catch {
  pw = require("playwright-core");
}
const { chromium } = pw;
const APP = process.env.APP || "http://127.0.0.1:8096";
const OUT = process.env.OUT_DIR || ".";
mkdirSync(OUT, { recursive: true });
const CORRETOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LIDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TITULO = "Disponível só na sua conta.";
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${extra ? ` — ${extra}` : ""}`);
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const sessao = (id, tok, email) => ({
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: id, exp, role: "authenticated", session_id: "s-" + tok })}.${tok}`,
  refresh_token: "r-" + tok,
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
const entrada = {
  auditId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  actorUserId: LIDER,
  actorEmail: "",
  targetUserId: CORRETOR,
  targetName: "Pessoa Sintética Faixa",
  targetEmail: "",
  startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
  modo: "lider",
  expiresAt: new Date(Date.now() + 26.5 * 60_000).toISOString(),
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
async function pagina(largura) {
  const ctx = await browser.newContext({
    viewport: { width: largura, height: largura < 500 ? 844 : 860 },
    deviceScaleFactor: largura < 500 ? 2 : 1,
    isMobile: largura < 500,
    hasTouch: largura < 500,
    locale: "pt-BR",
  });
  await ctx.addInitScript(
    (s) => {
      localStorage.setItem("sb-127-auth-token", s);
      localStorage.removeItem("adm-max:operational-impersonation:v1");
    },
    JSON.stringify(sessao(LIDER, "tok-lider", "lider@example.test")),
  );
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror:", e.message.slice(0, 120)));
  return p;
}
/** Abre a entrada na própria página com os módulos reais do app (os mesmos passos da entrada de verdade). */
async function entrar(p) {
  await p.locator("#conteudo-principal").waitFor({ timeout: 60000 });
  await p.waitForTimeout(500);
  await p.evaluate(
    async ([s, e]) => {
      const { supabase } = await import("/src/integrations/supabase/client.ts");
      const mem = await import("/src/lib/sessao-lider-memoria.ts");
      const ui = await import("/src/lib/user-impersonation.ts");
      mem.marcarEntradaViva(e.auditId);
      await mem.ligarSessaoEmMemoria(supabase.auth);
      const { error } = await supabase.auth.setSession({
        access_token: s.access_token,
        refresh_token: s.refresh_token,
      });
      if (error) throw new Error("setSession");
      mem.definirEntradaDaAba(e);
      ui.writeOperationalImpersonation(e);
      await mem.liberarAvisos();
    },
    [sessao(CORRETOR, "tok-corretor", "corretor@example.test"), entrada],
  );
  await p.locator('[data-testid="faixa-entrar-como"]').waitFor({ timeout: 20000 });
  await p.waitForTimeout(300);
}
const caixa = (loc) =>
  loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100, top: r.top };
  });
/** O elemento está mesmo visível no ponto central (não coberto pela faixa/cabeçalho)? */
const porCima = (loc) =>
  loc.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!t && (t === el || el.contains(t));
  });
const usuariosNoMenu = (p) => p.locator('a[href="/admin/usuarios"]').count();
const telefone = (p) => p.locator("#perfil-telefone");

try {
  // 1) Celular 390 px, entrada de líder, rota viva /perfil (navegação do app, sem recarregar a página).
  const m = await pagina(390);
  await m.goto(`${APP}/dashboard`);
  await entrar(m);
  // Navega pelo menu do app (gaveta) até "Meu acesso".
  await m.getByRole("button", { name: "Abrir menu" }).click();
  await m.waitForTimeout(400);
  check('390 px: menu sem "Usuários" com a entrada', (await usuariosNoMenu(m)) === 0);
  // Só o link da gaveta aberta (o menu lateral do computador está no DOM, oculto no celular).
  await m.locator('[role="dialog"][data-state="open"] a[href="/perfil"]').first().click();
  await m.locator("#perfil-telefone").waitFor({ timeout: 30000 });
  await m.waitForTimeout(600);
  const bloq = m.getByTestId("bloqueio-como-outro").first();
  const txt = (await bloq.innerText()).replace(/\s+/g, " ").trim();
  check(
    "390 px: aviso com o texto da SPEC e o botão",
    txt.startsWith(TITULO) && txt.endsWith("Voltar para minha conta") && txt.includes("e-mail"),
    txt,
  );
  check("390 px: aviso visível (não coberto pela faixa)", await porCima(bloq));
  const botao = m.getByTestId("bloqueio-como-outro-voltar").first();
  const b = await caixa(botao);
  check(
    "390 px: botão Voltar ≥ 44 px de altura e largura útil",
    b.h >= 44 && b.w >= 44,
    `${b.w}×${b.h}`,
  );
  check("390 px: telefone travado", await telefone(m).isDisabled());
  const larg = await m.evaluate(() => document.documentElement.scrollWidth);
  check("390 px: sem rolagem lateral", larg <= 390, `scrollWidth ${larg}`);
  await bloq.scrollIntoViewIfNeeded();
  await m.screenshot({ path: `${OUT}/1-celular-390-perfil-bloqueado.png` });

  // 2) Computador 1280 px: mesma rota, aviso e menu lateral sem "Usuários".
  const d = await pagina(1280);
  await d.goto(`${APP}/dashboard`);
  await entrar(d);
  check('1280 px: menu lateral sem "Usuários" com a entrada', (await usuariosNoMenu(d)) === 0);
  await d.locator('aside a[href="/perfil"]').first().click();
  await d.locator("#perfil-telefone").waitFor({ timeout: 30000 });
  await d.waitForTimeout(600);
  check(
    "1280 px: aviso presente e telefone travado",
    (await d.getByTestId("bloqueio-como-outro").count()) === 1 && (await telefone(d).isDisabled()),
  );
  await d.screenshot({ path: `${OUT}/2-computador-1280-perfil-bloqueado.png` });

  // 3) Controle sem entrada (o próprio líder, gestor): sem aviso, telefone livre e "Usuários" no menu.
  const c = await pagina(390);
  await c.goto(`${APP}/perfil`);
  await c.locator("#perfil-telefone").waitFor({ timeout: 60000 });
  await c.waitForTimeout(800);
  check(
    "controle 390 px sem entrada: sem aviso e telefone livre",
    (await c.getByTestId("bloqueio-como-outro").count()) === 0 && !(await telefone(c).isDisabled()),
  );
  await c.getByRole("button", { name: "Abrir menu" }).click();
  await c.waitForTimeout(400);
  check('controle 390 px sem entrada: "Usuários" no menu', (await usuariosNoMenu(c)) > 0);
  await c.screenshot({ path: `${OUT}/3-sem-entrada-390-menu.png` });
} catch (e) {
  falhas++;
  total++;
  console.log("FAIL exceção:", String(e?.message ?? e).slice(0, 160));
} finally {
  await browser.close();
}
console.log(`TOTAL=${total} ok=${total - falhas} falhas=${falhas}`);
process.exit(falhas ? 1 : 0);
