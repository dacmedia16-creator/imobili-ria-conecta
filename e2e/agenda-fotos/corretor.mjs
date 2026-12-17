// Rodar via pesado.sh em namespace isolado, loopback ativo; Playwright local, sem instalar nada.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Pedidos } from "../../src/lib/pedidos-fotos.fixture.ts";
import { id, exemplo, iso } from "../../src/lib/agenda-fotos.fixture.ts";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)("playwright");
const app = "http://127.0.0.1:8151",
  mock = "http://127.0.0.1:54461";
const env = {
  ...process.env,
  VITE_SUPABASE_URL: mock,
  SUPABASE_URL: mock,
  MOCK_PORT: "54461",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ficticio",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ficticio",
};
const processos = [
  "e2e/vouchers-fotos-prints/mock-supabase.mjs",
  "node_modules/vite/bin/vite.js",
].map((file, i) =>
  spawn(
    process.execPath,
    [file, ...(i ? ["dev", "--host", "127.0.0.1", "--port", "8151", "--strictPort"] : [])],
    { env, stdio: "ignore" },
  ),
);
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
try {
  const uid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessao = {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, exp, role: "authenticated", session_id: "s1" })}.tok-anaAAA`,
    refresh_token: "r-local",
    expires_at: exp,
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: uid,
      email: "ana@example.com",
      aud: "authenticated",
      role: "authenticated",
      created_at: "2026-01-01T00:00:00Z",
      app_metadata: {},
      user_metadata: {},
    },
  };
  for (let i = 0; i < 90; i++) {
    if (processos.some((p) => p.exitCode !== null)) throw Error("Servidor saiu");
    if (
      await fetch(app + "/agendar-fotos").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 500));
  }

  for (const width of [390, 1280]) {
    const banco = new Pedidos();
    banco.uid = uid;
    banco.sessoes.push({ ...exemplo(8, iso("09:00")), corretor_id: id(999) });
    const erros = [];
    const p = await browser.newPage({
      viewport: { width, height: 844 },
      isMobile: width === 390,
      hasTouch: true,
      locale: "pt-BR",
      timezoneId: "Asia/Tokyo",
      serviceWorkers: "block",
    });
    p.setDefaultTimeout(12000);
    p.on("pageerror", (e) => erros.push(e.name));
    await p.addInitScript(
      (s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)),
      sessao,
    );
    await p.route("**/*", async (r) => {
      const req = r.request(),
        u = new URL(req.url());
      if (![app, mock].includes(u.origin) || u.pathname.includes("_serverFn")) return r.abort();
      if (
        u.origin === mock &&
        u.pathname.startsWith("/rest/v1/rpc/photo_") &&
        req.method() === "POST"
      )
        return r.fulfill({
          json: banco.responder(u.pathname.split("/").pop(), req.postDataJSON() ?? {}),
          headers: { "access-control-allow-origin": "*" },
        });
      return r.continue();
    });
    try {
      await p.goto(app + "/agendar-fotos?captacao=" + id(1), {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
      const area = p.getByTestId("pedidos-fotos");
      const botao = (name) => p.getByRole("button", { name, exact: true });
      const medir = async () => {
        const m = await p.evaluate(() => {
          const elementos = [
            ...document.querySelectorAll(
              ":is([data-testid=pedidos-fotos],[role=dialog]) :is(button,a,textarea,input,select)",
            ),
          ].filter((e) => e.offsetWidth);
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            alvos: elementos.length,
            menores: elementos
              .filter((e) => e.offsetHeight < 44 || e.offsetWidth < 44)
              .map((e) => e.textContent),
            campos: elementos
              .filter((e) => e.matches("input,textarea,select"))
              .map((e) => parseFloat(getComputedStyle(e).fontSize)),
          };
        });
        console.info(width, m);
        assert.equal(m.overflow, 0);
        assert.deepEqual(m.menores, []);
        assert(m.campos.every((n) => n >= 16));
      };
      const print = async (nome) => {
        if (process.env.OUT_DIR)
          await p.screenshot({
            path: `${process.env.OUT_DIR}/${width}-${nome}.png`,
            fullPage: true,
          });
      };
      await botao("Solicitar horário personalizado").waitFor({ timeout: 90000 });
      await print("dia");
      await medir();
      const contraste = await area.locator("span").evaluateAll((spans) => {
        const ctx = document.createElement("canvas").getContext("2d");
        function luz(c) {
          ctx.fillStyle = c;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (x) => x / 255).map(
            (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4),
          );
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        return Object.fromEntries(
          spans
            .filter((e) =>
              ["Livre", "Pendente", "Reservado", "Indisponível"].includes(e.textContent),
            )
            .map((e) => {
              const s = getComputedStyle(e);
              return [e.textContent, (luz(s.backgroundColor) + 0.05) / (luz(s.color) + 0.05)];
            }),
        );
      });
      console.info(width, "Contraste", contraste);
      assert.equal(Object.keys(contraste).length, 4);
      assert(Object.values(contraste).every((n) => n >= 4.5));
      const hoje = p.getByRole("button", { name: /18\/12\/2026 ·/ });
      const sabado = p.getByRole("button", { name: /19\/12\/2026 ·/ });
      const fundo = (b) => b.evaluate((e) => getComputedStyle(e).backgroundColor);
      assert.equal(await fundo(hoje), await fundo(sabado));
      await hoje.focus();
      await p.keyboard.press("ArrowRight");
      assert(await sabado.evaluate((e) => document.activeElement === e));
      await p.keyboard.press("Enter");
      await area.getByText(/2 fixos livres/).waitFor();
      await p.waitForSelector('[aria-busy=false] [aria-label="Pedir sessão às 08:00"]');
      assert(await sabado.evaluate((e) => document.activeElement === e));
      const toques = () => p.evaluate(() => window.toques);
      await p.evaluate(() => {
        window.toques = 0;
        document.addEventListener("pointerdown", () => window.toques++);
      });
      const personalizado = botao("Solicitar horário personalizado");
      await personalizado.tap();
      const campo = area.getByLabel("Início", { exact: true });
      await campo.waitFor();
      await p.waitForFunction(() => document.activeElement.type === "time");
      await campo.tap();
      await p.keyboard.press("Escape");
      await campo.fill("23:30");
      await area.getByText("19/12/2026 às 23:30 → 20/12/2026 às 01:30").waitFor();
      await medir();
      const previa = area.getByText("19/12/2026 às 23:30 → 20/12/2026 às 01:30");
      await previa.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
      assert(
        await previa.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }),
      );
      if (process.env.OUT_DIR)
        await p.screenshot({ path: `${process.env.OUT_DIR}/${width}-virada.png` });
      if (width === 1280) {
        await p.setViewportSize({ width: 640, height: 422 });
        await medir();
        await p.setViewportSize({ width, height: 844 });
      }
      await botao("Pedir sessão").tap();
      await area.getByText("Pedido enviado. Aguarde o aceite do fotógrafo.").waitFor();
      assert.equal(banco.sessoes.at(-1).inicio, "2026-12-19T23:30:00-03:00");
      assert.equal(banco.sessoes.at(-1).status, "aguardando");
      assert.equal(banco.sessoes.at(-1).voucher_id, id(801));
      console.info(
        "Personalizado, incluindo toque no campo; entrada HH:MM automatizada:",
        await toques(),
      );
      assert.equal(await toques(), 3);
      await medir();
      await print("minha-agenda");
      await area.getByRole("tab", { name: "Agendar", exact: true }).tap();
      await area.getByText(/2 fixos livres/).waitFor();
      const antes = await toques();
      await botao("Pedir sessão às 08:00").tap();
      await botao("Pedir sessão").tap();
      await area.getByText("19/12/2026 · 08:00–10:00").waitFor();
      assert.equal((await toques()) - antes, 2);
      assert.equal(banco.chamadas.filter((c) => c.fn === "photo_agendar").length, 2);
      assert.equal(banco.sessoes.at(-1).capture_id, id(2));
      assert.deepEqual(erros, []);
      console.info(
        width,
        "OK: fixo 2 toques; teclado, mudança de data, personalizado e Minha agenda",
      );
    } catch (e) {
      console.error(
        "Etapa",
        new URL(p.url()).pathname,
        (await p.locator("body").innerText()).slice(-450),
        erros,
      );
      throw e;
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
  for (const proc of processos) proc.kill();
}
