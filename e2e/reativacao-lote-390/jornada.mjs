// Jornada do lote da Reativação (t_fee4419c, F3b) na ROTA real /reativacao (vite dev), no Chrome, em 390 px
// (toque) e 1280 px, contra o Supabase falso local (dados fictícios). Cobre as 5 jornadas da SPEC §Pronto 3.
// Uso: MOCK_PORT=54399 node e2e/reativacao-lote-390/mock-supabase.mjs &
//      VITE_SUPABASE_URL=http://127.0.0.1:54399 SUPABASE_URL=http://127.0.0.1:54399 \
//      VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio SUPABASE_PUBLISHABLE_KEY=sb_publishable_ficticio \
//      SUPABASE_SERVICE_ROLE_KEY=sb_secret_ficticio npx vite dev --port 8098 --strictPort --host 127.0.0.1 &
//      LARGURA=390 APP=http://127.0.0.1:8098 MOCK=http://127.0.0.1:54399 OUT_DIR=<pasta> node e2e/reativacao-lote-390/jornada.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require("playwright");
const APP = process.env.APP || "http://127.0.0.1:8098";
const MOCK = process.env.MOCK || "http://127.0.0.1:54399";
const OUT = process.env.OUT_DIR || ".";
const LARGURA = Number(process.env.LARGURA || 390);
const MOBILE = LARGURA < 700;
const ESPERADO = Number(process.env.ESPERADO || 44);
mkdirSync(OUT, { recursive: true });
const DENIS = "b0000000-0000-4000-8000-000000000001";
let falhas = 0;
let total = 0;
const check = (nome, ok, extra = "") => {
  total++;
  if (!ok) falhas++;
  console.log(`${ok ? "PASS" : "FAIL"} ${nome}${extra ? ` (${extra})` : ""}`);
};
const mock = (p, corpo) =>
  fetch(`${MOCK}${p}`, {
    method: corpo ? "POST" : "GET",
    body: corpo ? JSON.stringify(corpo) : undefined,
  }).then((r) => r.json());
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 3600;
const session = {
  access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: DENIS, exp, role: "authenticated", session_id: "s1" })}.assinatura-ficticia`,
  refresh_token: "refresh-ficticio",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: exp,
  user: {
    id: DENIS,
    email: "denis@example.test",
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
const tocar = (loc) => (MOBILE ? loc.tap() : loc.click());

async function novaPagina() {
  const ctx = await browser.newContext({
    viewport: { width: LARGURA, height: MOBILE ? 844 : 800 },
    deviceScaleFactor: MOBILE ? 3 : 1,
    isMobile: MOBILE,
    hasTouch: MOBILE,
    locale: "pt-BR",
  });
  await ctx.addInitScript(
    ([k, v]) => localStorage.setItem(k, v),
    ["sb-127-auth-token", JSON.stringify(session)],
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto(`${APP}/reativacao`);
  for (
    let i = 0;
    i < 60 &&
    !(await page
      .getByTestId("reativacao")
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
  await page.getByTestId("lote-acoes").waitFor({ timeout: 20000 });
  return page;
}
const semRolagem = (page) =>
  page.evaluate(() => {
    const el = document.documentElement;
    return !(el.scrollWidth > el.clientWidth || document.body.scrollWidth > el.clientWidth);
  });
const alvosOk = (page, seletor) =>
  page.evaluate((s) => {
    const itens = [...document.querySelectorAll(s)].filter(
      (e) => e.getBoundingClientRect().width > 0,
    );
    return {
      n: itens.length,
      minH: Math.min(...itens.map((e) => e.getBoundingClientRect().height)),
      minW: Math.min(...itens.map((e) => e.getBoundingClientRect().width)),
    };
  }, seletor);
const painel = (page) => page.getByTestId("lote-painel");
const caixa = (page, n) => page.getByRole("checkbox", { name: `Selecionar ${n}`, exact: true });
const abrirPainel = async (page) => {
  await tocar(page.getByTestId("lote-selecionar"));
  await page.getByTestId("lote-opcoes").waitFor({ timeout: 15000 });
};
const iniciarHabilitado = (page) => page.getByTestId("lote-iniciar").isEnabled();
const esperarHabilitado = async (page) => {
  for (let i = 0; i < 40 && !(await iniciarHabilitado(page)); i++) await page.waitForTimeout(250);
  return iniciarHabilitado(page);
};

try {
  // ------------------------------------------------------------------ J1: marcar A e B, desmarcar B, iniciar 1 vez
  await mock("/__mock/reset");
  let page = await novaPagina();
  check(
    "J1 botões do cabeçalho visíveis",
    (await page.getByTestId("lote-selecionar").isVisible()) &&
      (await page.getByTestId("lote-iniciar-header").isVisible()),
  );
  check(
    "J1 ▶ Iniciar envios do cabeçalho desabilitado com motivo",
    (await page.getByTestId("lote-iniciar-header").isDisabled()) &&
      (await page.getByTestId("lote-motivo-header").isVisible()),
  );
  check("J1 sem rolagem lateral na página", await semRolagem(page));
  await page.screenshot({ path: `${OUT}/${LARGURA}-j1-pagina.png` });
  await abrirPainel(page);
  const marcadosIni = await page
    .locator('[data-testid="lote-opcoes"] [role=checkbox][aria-checked="true"]')
    .count();
  check("J1 nada vem marcado", marcadosIni === 0);
  check("J1 Iniciar desabilitado sem seleção", await page.getByTestId("lote-iniciar").isDisabled());
  await tocar(caixa(page, "Cliente A"));
  await page.getByText(/1 cliente selecionado/).waitFor();
  await tocar(caixa(page, "Cliente B"));
  await page.getByText(/2 clientes selecionados/).waitFor();
  await tocar(caixa(page, "Cliente B"));
  await page.getByText(/1 cliente selecionado/).waitFor();
  check("J1 habilita só com a prévia atual", await esperarHabilitado(page));
  const dest = page.getByTestId("lote-destinatario");
  check(
    "J1 1 destinatário com texto efetivo de A",
    (await dest.count()) === 1 &&
      (await dest.first().textContent()).includes("Cliente A") &&
      (await page.getByTestId("lote-texto-primeira").first().textContent()).includes(
        "Você ainda procura um imóvel",
      ),
  );
  check(
    "J1 mostra 'Nada foi enviado', saldo e lembrete",
    (await painel(page).textContent()).includes("Nada foi enviado") &&
      (await page.getByTestId("lote-saldo").textContent()).includes("saldo 50") &&
      (await painel(page).textContent()).includes("Lembrete após 2h"),
  );
  check(
    "J1 exclusões por motivo",
    (await page.getByTestId("lote-exclusoes").textContent()).includes("3 excluídos"),
  );
  await page.screenshot({ path: `${OUT}/${LARGURA}-j1-previa.png` });
  const a1 = await alvosOk(
    page,
    '[data-testid="lote-opcoes"] label, [data-testid="lote-iniciar"], [data-testid="lote-fechar"]',
  );
  check("J1 alvos ≥ 44 px", a1.minH >= 44, `minH=${a1.minH.toFixed(0)}`);
  check("J1 painel sem corte horizontal", await semRolagem(page));
  await tocar(page.getByTestId("lote-iniciar"));
  await page.getByTestId("lote-confirmar").waitFor();
  check(
    "J1 confirmação 'Iniciar envios para 1 cliente, aos poucos'",
    (await page.getByTestId("lote-confirmar").textContent()).includes(
      "Iniciar envios para 1 cliente, aos poucos",
    ),
  );
  const ok = page.getByTestId("lote-confirmar-ok");
  await ok.dispatchEvent("click");
  await ok.dispatchEvent("click").catch(() => {});
  await page.getByTestId("lote-contagens").waitFor({ timeout: 15000 });
  let log = await mock("/__mock/log");
  check("J1 iniciar chamado UMA vez", log.filter((l) => l.fn === "iniciar").length === 1);
  check(
    "J1 Lote atual: Aguardando horário · segunda às 9h",
    (await page.getByTestId("lote-situacao").textContent()) ===
      "Aguardando horário · segunda às 9h",
  );
  check(
    "J1 Selecionar fica bloqueado após iniciar",
    await page.getByTestId("lote-selecionar").isDisabled(),
  );
  await page.screenshot({ path: `${OUT}/${LARGURA}-j1-lote-atual.png` });

  // ------------------------------------------------------------------ J4: recarga recupera o mesmo lote, sem novo início
  await page.reload();
  await page.getByTestId("lote-contagens").waitFor({ timeout: 20000 });
  log = await mock("/__mock/log");
  check(
    "J4 recarga mostra o mesmo lote e não inicia de novo",
    log.filter((l) => l.fn === "iniciar").length === 1 &&
      (await page.getByTestId("lote-contagens").textContent()).includes("Comprometidos1/50"),
  );
  await page.context().close();

  // ------------------------------------------------------------------ J2: vazio, cancelar, erro de leitura com nova tentativa
  await mock("/__mock/reset");
  await mock("/__mock/set", { erroPrevia: 1 });
  page = await novaPagina();
  await tocar(page.getByTestId("lote-selecionar"));
  await page.getByText(/Não foi possível conferir os arquivados/).waitFor({ timeout: 15000 });
  check(
    "J2 erro de leitura NÃO vira lista vazia",
    (await page.getByTestId("lote-sem-opcoes").count()) === 0,
  );
  await tocar(page.getByRole("button", { name: "Tentar de novo" }));
  await page.getByTestId("lote-opcoes").waitFor({ timeout: 15000 });
  check(
    "J2 nova tentativa carrega as opções",
    (await page.locator('[data-testid="lote-opcoes"] li').count()) === 3,
  );
  await tocar(caixa(page, "Cliente A"));
  await page.getByText(/1 cliente selecionado/).waitFor();
  await tocar(page.getByTestId("lote-fechar"));
  await painel(page).waitFor({ state: "detached" });
  await abrirPainel(page);
  check(
    "J2 fechar descarta a seleção",
    (await page
      .locator('[data-testid="lote-opcoes"] [role=checkbox][aria-checked="true"]')
      .count()) === 0,
  );
  log = await mock("/__mock/log");
  check("J2 cancelar não iniciou nada", log.filter((l) => l.fn === "iniciar").length === 0);
  await page.context().close();

  // ------------------------------------------------------------------ J2b: cliente marcado e excluído depois
  await mock("/__mock/reset");
  page = await novaPagina();
  await abrirPainel(page);
  await tocar(caixa(page, "Cliente A"));
  await page.getByText(/1 cliente selecionado/).waitFor();
  await mock("/__mock/set", { excluidos: ["a1000000-0000-4000-8000-00000000000b"] }); // B passa a ser excluído antes do toque
  await tocar(caixa(page, "Cliente B"));
  await page.getByTestId("lote-saiu").waitFor({ timeout: 15000 });
  check(
    "J2b exclusão explicada com o nome de quem saiu",
    (await page.getByTestId("lote-saiu").textContent()).includes("Cliente B") &&
      !(await page.getByTestId("lote-saiu").textContent()).includes("Cliente A"),
  );
  check(
    "J2b Iniciar desabilitado enquanto há excluído",
    await page.getByTestId("lote-iniciar").isDisabled(),
  );
  const aSaida = await alvosOk(page, '[data-testid="lote-saida"]');
  check(
    "J2b botão 'Tirar da seleção' com alvo ≥ 44 px",
    aSaida.minH >= 44,
    `minH=${aSaida.minH.toFixed(0)}`,
  );
  await tocar(page.getByTestId("lote-saida"));
  await page.getByText(/1 cliente selecionado/).waitFor({ timeout: 15000 });
  check(
    "J2b o toque tira B de verdade: sobra só A e Iniciar habilita",
    (await page.getByTestId("lote-destinatario").count()) === 1 && (await esperarHabilitado(page)),
  );
  check("J2b aviso de exclusão some", (await page.getByTestId("lote-saiu").count()) === 0);
  check("J2b sem rolagem lateral", await semRolagem(page));
  await page.screenshot({ path: `${OUT}/${LARGURA}-j2b-excluido.png` });
  await page.context().close();

  // ------------------------------------------------------------------ J2c: 51 opções, teto de 50 marcações
  await mock("/__mock/reset");
  await mock("/__mock/set", { muitas: true });
  page = await novaPagina();
  await abrirPainel(page);
  for (let i = 1; i <= 50; i++) {
    await caixa(page, `Cliente M${i}`).evaluate((e) => e.click());
    if (i % 10 === 0) await page.waitForTimeout(300);
  }
  await page.getByTestId("lote-limite").waitFor({ timeout: 15000 });
  check(
    "J2c motivo visível: cabem só 50",
    (await page.getByTestId("lote-limite").textContent()).includes("Cabem só 50"),
  );
  await caixa(page, "Cliente M51").evaluate((e) => e.click());
  await page.waitForTimeout(800);
  log = await mock("/__mock/log");
  check(
    "J2c nenhuma chamada com mais de 50 ids",
    Math.max(...log.filter((l) => l.fn === "previa").map((l) => l.n)) <= 50 &&
      log.some((l) => l.fn === "previa" && l.n === 50),
  );
  check(
    "J2c painel e ações continuam (sem 'sem acesso')",
    (await painel(page).isVisible()) && (await page.getByTestId("lote-sem-acesso").count()) === 0,
  );
  await page.screenshot({ path: `${OUT}/${LARGURA}-j2c-limite.png` });
  await page.context().close();

  // ------------------------------------------------------------------ J3: prévia antiga por último; troca de titular
  await mock("/__mock/reset");
  await mock("/__mock/set", { atrasoA: 2500 });
  page = await novaPagina();
  await abrirPainel(page);
  await tocar(caixa(page, "Cliente A")); // resposta lenta
  await tocar(caixa(page, "Cliente B")); // resposta rápida (A+B)
  await page.getByText(/2 clientes selecionados/).waitFor({ timeout: 10000 });
  await page.waitForTimeout(3200); // a resposta antiga (só A) chega por último
  check(
    "J3 prévia antiga não sobrepõe a atual (continua 2 clientes)",
    (await page.getByTestId("lote-previa-titulo").textContent()).includes("2 clientes"),
  );
  check(
    "J3 destinatários da seleção atual",
    (await page.getByTestId("lote-destinatario").count()) === 2,
  );
  await mock("/__mock/set", { atrasoA: 0, titular: false });
  await tocar(caixa(page, "Cliente B"));
  await painel(page).waitFor({ state: "detached", timeout: 15000 });
  check(
    "J3 troca de titular: painel fecha e ações somem",
    (await page.getByTestId("lote-selecionar").count()) === 0,
  );
  check("J3 mostra aviso de indisponível", await page.getByTestId("lote-sem-acesso").isVisible());
  await page.screenshot({ path: `${OUT}/${LARGURA}-j3-sem-acesso.png` });
  await page.context().close();

  // ------------------------------------------------------------------ J4b: resposta perdida recupera o mesmo lote
  await mock("/__mock/reset");
  await mock("/__mock/set", { perderResposta: true });
  page = await novaPagina();
  await abrirPainel(page);
  await tocar(caixa(page, "Cliente A"));
  await esperarHabilitado(page);
  await tocar(page.getByTestId("lote-iniciar"));
  await page.getByTestId("lote-confirmar-ok").dispatchEvent("click");
  await page
    .getByTestId("lote-situacao")
    .getByText(/^Aguardando horário/)
    .waitFor({ timeout: 15000 });
  log = await mock("/__mock/log");
  check(
    "J4 resposta perdida: lê o servidor e mostra o MESMO lote, sem reenviar",
    log.filter((l) => l.fn === "iniciar").length === 1 &&
      (await page.getByTestId("lote-situacao").textContent()).startsWith("Aguardando horário"),
  );
  await page.context().close();

  // ------------------------------------------------------------------ J5: espera × falha × encerrado
  for (const [estado, texto] of [
    ["intervalo", "Aguardando intervalo"],
    ["cota", "Cota de hoje atingida"],
    ["pausa", "Chip pausado"],
    ["andamento", "Em andamento"],
    ["encerrado", "Encerrado"],
  ]) {
    await mock("/__mock/reset");
    await mock("/__mock/set", {
      estadoForcado: {
        lote: "30000000-0000-4000-8000-000000000001",
        total: 2,
        restantes: 1,
        aceitos: 1,
        falhas: 1,
        inconclusivos: 0,
        bloqueados: 0,
        comprometidos: 2,
        estado,
      },
    });
    page = await novaPagina();
    await page.getByTestId("lote-contagens").waitFor({ timeout: 20000 });
    check(
      `J5 estado ${estado} = "${texto}"`,
      (await page.getByTestId("lote-situacao").textContent()) === texto,
    );
    if (estado === "encerrado") {
      check(
        "J5 placar geral preservado ao lado do lote",
        (await page.getByTestId("reativacao-placar").textContent()).includes("Mensagens enviadas"),
      );
      check(
        "J5 falha aparece separada da espera",
        (await page.getByTestId("lote-contagens").textContent()).includes("Falhas1"),
      );
      check("J5 sem rolagem lateral", await semRolagem(page));
      await page.screenshot({ path: `${OUT}/${LARGURA}-j5-encerrado.png` });
    }
    await page.context().close();
  }
  await mock("/__mock/reset");
  await mock("/__mock/set", { desligado: true });
  page = await novaPagina();
  await page.getByTestId("lote-impedimento").waitFor({ timeout: 15000 });
  check(
    "J5 chave desligada: motivo e nenhum botão ativo",
    (await page.getByTestId("lote-selecionar").isDisabled()) &&
      (await page.getByTestId("lote-iniciar-header").isDisabled()) &&
      (await page.getByTestId("lote-impedimento").textContent()).includes("desligados"),
  );
  await page.context().close();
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
