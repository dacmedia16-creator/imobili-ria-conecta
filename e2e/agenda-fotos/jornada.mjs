// Rodar via pesado.sh em namespace isolado, loopback ativo; Playwright local, sem instalar nada.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { BancoFotos } from "../../src/lib/agenda-fotos.fixture.ts";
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
  const uid = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sessao = {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, exp, role: "authenticated", session_id: "s1" })}.tok-foto2AAA`,
    refresh_token: "r-local",
    expires_at: exp,
    expires_in: 3600,
    token_type: "bearer",
    user: {
      id: uid,
      email: "foto2@example.com",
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
      await fetch(app + "/fotografo").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await fetch(mock + "/__mock/fotografo?id=foto2");
  for (const width of [390, 1280]) {
    const banco = new BancoFotos();
    banco.uid = uid;
    banco.designado = uid;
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
      await p.goto(app + "/fotografo?aba=faixas", {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
      const area = p.getByTestId("agenda-automatica");
      const botao = (name) => p.getByRole("button", { name, exact: true });
      const medir = async () => {
        const m = await p.evaluate(() => {
          const elementos = [
            ...document.querySelectorAll(
              ":is([data-testid=agenda-automatica],[role=dialog]) :is(button,a,textarea,input)",
            ),
          ].filter((e) => e.offsetWidth);
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            alvos: elementos.length,
            menores: elementos
              .filter((e) => e.offsetHeight < 44 || e.offsetWidth < 44)
              .map((e) => e.textContent),
            campos: elementos
              .filter((e) => e.matches("input,textarea"))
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
      await area.getByText("Fora da grade").waitFor({ timeout: 90000 });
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
      await area.getByText(/Continuação/).waitFor();
      assert(await sabado.evaluate((e) => document.activeElement === e));
      if (width === 1280) {
        // Zoom de página de 200% reduz a largura CSS e muda os breakpoints, ao contrário de style.zoom.
        await p.setViewportSize({ width: width / 2, height: 422 });
        await p.waitForFunction(() => innerWidth === 640);
        await medir();
        await p.setViewportSize({ width, height: 844 });
      }
      await botao("Bloquear horário").tap();
      await p.getByLabel("Início", { exact: true }).fill("18:17");
      await p.getByLabel("Término", { exact: true }).fill("20:17");
      await medir();
      await botao("Confirmar bloqueio").tap();
      await botao("Desbloquear").waitFor();
      assert.equal(banco.faixas[0].inicio, "2026-12-19T18:17:00-03:00");
      await area.getByRole("tab", { name: "Sessões" }).tap();
      const alvo = area.locator("li").filter({ hasText: "Exemplo 2" });
      await alvo.getByRole("button", { name: "Aceitar" }).waitFor();
      await print("sessoes");
      await medir();
      await alvo.getByRole("button", { name: "Aceitar" }).tap();
      await alvo.getByText("Reservado", { exact: true }).waitFor();
      assert.equal(banco.sessoes[1].status, "confirmada");
      await area.locator("li").filter({ hasText: "Exemplo 4" }).getByText("Recusar").tap();
      await p.getByRole("textbox").fill("Teste");
      await print("recusa");
      await medir();
      await p.getByRole("dialog").getByRole("button", { name: "Recusar" }).tap();
      await area.getByText("Pendentes (2)").waitFor();
      await area.getByRole("tab", { name: "Histórico" }).tap();
      await area.getByText("Motivo: Teste").waitFor();
      assert.equal(banco.escritas.length, 3);
      assert.deepEqual(erros, []);
      console.info(width, "OK: teclado, bloqueio, aceite, recusa e histórico");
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
