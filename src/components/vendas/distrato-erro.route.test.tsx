// @vitest-environment jsdom
/** Fatia 5, D1–D8. Molde kit-testes/modelo-rota-real.test.ts: componentes reais,
 * supabase-js real, só fetch fictício. O banco retorna dados sintéticos já filtrados pela RLS. */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const URL = "https://exemplo-teste.supabase.co";
const ID = "50000000-0000-4000-8000-000000000001";
const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "b0000000-0000-4000-8000-000000000002";
const PAPEIS = [
  ["captador", ORG_A],
  ["outro corretor", "a0000000-0000-4000-8000-000000000003"],
  ["TL", "a0000000-0000-4000-8000-000000000004"],
  ["gestor", "a0000000-0000-4000-8000-000000000005"],
  ["admin", "a0000000-0000-4000-8000-000000000006"],
  ["MAX", "a0000000-0000-4000-8000-000000000007"],
  ["Locação autorizada", "a0000000-0000-4000-8000-000000000008"],
] as const;
const USERS_A: readonly string[] = PAPEIS.map(([, id]) => id);
const FRASE =
  "Não consegui conferir quais cancelamentos são distratos. As vendas canceladas aparecem como Cancelada por enquanto.";
const TECNICO = "segredo-tecnico-ficticio";
let usuario: string | null = ORG_A;
let resultado: "erro" | "distrato" | "cancelamento" | "vazio" = "erro";
const chamadas: { path: string; uid: string | null }[] = [];
const jwt = (uid: string) =>
  `ficticio.${Buffer.from(JSON.stringify({ sub: uid })).toString("base64url")}.assinatura`;
const uidDaChamada = (init?: RequestInit, input?: RequestInfo | URL) => {
  const bearer = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  )
    .get("authorization")
    ?.replace(/^Bearer /i, "");
  try {
    return JSON.parse(Buffer.from(bearer?.split(".")[1] ?? "", "base64url").toString())
      .sub as string;
  } catch {
    return null;
  }
};
const rede = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const path = url.replace(URL, "");
  const uid = uidDaChamada(init, input);
  chamadas.push({ path, uid });
  const corpo =
    url.startsWith(URL) && path.includes("venda_tipo_encerramento")
      ? !uid || !USERS_A.includes(uid)
        ? null // RLS: a outra imobiliária não recebe o tipo da venda A
        : resultado === "erro"
          ? { code: "XX000", message: TECNICO }
          : resultado === "vazio"
            ? null
            : resultado
      : null;
  return new Response(JSON.stringify(corpo), {
    status:
      resultado === "erro" &&
      USERS_A.includes(uid ?? "") &&
      path.includes("venda_tipo_encerramento")
        ? 500
        : 200,
    headers: { "content-type": "application/json" },
  });
});
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const clientes = new Map<string, ReturnType<typeof createClient>>();
  return {
    get supabase() {
      const id = usuario ?? "sem-login";
      if (!clientes.has(id))
        clientes.set(
          id,
          createClient(URL, "sb_publishable_teste_ficticio", {
            auth: { persistSession: false, autoRefreshToken: false, storageKey: `teste-${id}` },
            global: {
              fetch: rede as unknown as typeof fetch,
              headers: { Authorization: `Bearer ${jwt(id)}` },
            },
          }),
        );
      return clientes.get(id)!;
    },
  };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
  redirect: ({ to }: { to: string }) => ({ destino: to }),
  Outlet: () => null,
  Link: ({ children }: { children: unknown }) => children,
  useRouter: () => ({ navigate: vi.fn() }),
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/CompletarPerfil", () => ({
  CompletarPerfilGate: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/ficha/FichaColaboradorGate", () => ({
  FichaColaboradorGate: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/ComemoraAniversarioPergunta", () => ({
  ComemoraAniversarioPergunta: () => null,
}));
vi.mock("@/lib/route-access", () => ({ getRouteAccess: async () => null }));
vi.mock("@/lib/auth", () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => ({ user: usuario ? { id: usuario } : null, hasAny: () => false }),
}));
const { supabase } = await import("@/integrations/supabase/client");
const { ListaVendas } = await import("./ListaVendas");
const { LancamentoDetail } = await import("./LancamentoDetail");
const venda = {
  id: ID,
  status: "cancelada",
  valor_negociado: 100,
  imovel_id: null,
  codigo_interno: "VENDA-FICTICIA",
  corretor_id: ORG_A,
  modalidade: "lancamento",
  created_at: "2026-12-01",
  data_assinatura: null,
  data_venda: "2026-12-01",
  corretores_ids: [ORG_A],
};
function lista(vendas: (typeof venda)[] = [venda]) {
  return render(
    createElement(ListaVendas, {
      vendas,
      profileName: {},
      liderIdByCorretor: {},
      mostrarLider: false,
      ehMinhaVez: () => false,
      desdeEtapa: () => "2026-12-01",
      assinadaNoHistorico: () => false,
      onAbrir: vi.fn(),
    }),
  );
}
function rpc() {
  return chamadas.filter((c) => c.path.includes("venda_tipo_encerramento"));
}

/** A mesma lista renderizada pelo React, com o CSS real do projeto, em Chrome 390 px. */
async function medirAviso390(seletor = '[data-testid="distrato-erro"]') {
  const chrome = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ].find((p) => existsSync(p));
  if (!chrome) throw new Error("Chrome obrigatório para a medição 390 px");
  const html = document.body.innerHTML;
  const { compile } = await import("@tailwindcss/node");
  const base = process.cwd();
  const compilador = await compile(readFileSync(path.join(base, "src/styles.css"), "utf8"), {
    base: path.join(base, "src"),
    onDependency: () => {},
  });
  const classes = [
    ...new Set(
      [...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean),
    ),
  ];
  const css = compilador.build(classes);
  const interior = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body><main class="mx-auto max-w-6xl p-4 md:p-8">${html}</main></body></html>`;
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const pasta = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "distrato-390-"));
  try {
    const pagina = path.join(pasta, "prova.html");
    writeFileSync(
      pagina,
      `<!doctype html><meta charset="utf-8"><iframe width="390" height="844" style="border:0" srcdoc="${esc(interior)}"></iframe><output></output><script>
      window.addEventListener('load', () => {
        const f = document.querySelector('iframe'), d = f.contentDocument;
        const a = d.querySelector(${JSON.stringify(seletor)}), b = a.querySelector('button');
        const ar = a.getBoundingClientRect(), br = b?.getBoundingClientRect();
        document.querySelector('output').textContent = JSON.stringify({
          viewport: f.contentWindow.innerWidth, scrollWidth: d.documentElement.scrollWidth,
          clientWidth: d.documentElement.clientWidth, faixa: [ar.left, ar.right, ar.height],
          botaoAltura: br?.height ?? 0, visivel: f.contentWindow.getComputedStyle(a).display !== 'none', texto: a.textContent
        });
      });</script>`,
    );
    const saida = execFileSync(
      chrome,
      [
        "--headless",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--no-first-run",
        `--user-data-dir=${path.join(pasta, "perfil")}`,
        "--virtual-time-budget=5000",
        "--dump-dom",
        pathToFileURL(pagina).href,
      ],
      { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const m = /<output>([\s\S]*?)<\/output>/.exec(saida)?.[1];
    if (!m) throw new Error("Chrome não devolveu medição");
    return JSON.parse(
      m
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&"),
    ) as {
      viewport: number;
      scrollWidth: number;
      clientWidth: number;
      faixa: [number, number, number];
      botaoAltura: number;
      visivel: boolean;
      texto: string;
    };
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}
let total = 0;
afterEach(() => {
  cleanup();
  chamadas.length = 0;
  usuario = ORG_A;
  resultado = "erro";
});
describe("distrato — consulta e mensagem da tela real (D1–D8)", () => {
  it("D1: erro mostra uma única faixa com frase exata e Tentar de novo", async () => {
    total++;
    lista();
    const faixa = await screen.findByTestId("distrato-erro");
    expect(faixa.textContent).toContain(FRASE);
    expect(faixa.querySelectorAll("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    expect(screen.getAllByTestId("distrato-erro")).toHaveLength(1);
    expect(faixa.parentElement?.firstElementChild).toBe(faixa);
    const medida = await medirAviso390();
    expect(medida.viewport).toBe(390);
    expect(medida.visivel).toBe(true);
    expect(medida.texto).toContain(FRASE);
    expect(medida.faixa[0]).toBeGreaterThanOrEqual(0);
    expect(medida.faixa[1]).toBeLessThanOrEqual(medida.clientWidth);
    expect(medida.botaoAltura).toBeGreaterThanOrEqual(44);
    expect(medida.scrollWidth).toBeLessThanOrEqual(medida.clientWidth);
  });
  it("D2: retry repete apenas a RPC de distrato; sucesso remove faixa e mostra Distrato", async () => {
    total++;
    lista();
    await screen.findByTestId("distrato-erro");
    expect(rpc()).toHaveLength(1);
    resultado = "distrato";
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.queryByTestId("distrato-erro")).toBeNull());
    expect(rpc()).toHaveLength(2);
    expect(chamadas.every((c) => c.path.includes("venda_tipo_encerramento"))).toBe(true);
    expect(screen.getAllByText("Distrato")).toHaveLength(2); // card + tabela responsiva
  });
  it("D3: consulta bem-sucedida não cria faixa; matriz 'vê' recebe somente seu JWT", async () => {
    total++;
    resultado = "cancelamento";
    for (const [papel, uid] of PAPEIS) {
      usuario = uid;
      lista();
      await waitFor(() => expect(rpc()).toHaveLength(1));
      expect(rpc()[0].uid, papel).toBe(uid);
      expect(screen.queryByTestId("distrato-erro"), papel).toBeNull();
      expect(screen.getAllByText("Cancelada").length, papel).toBeGreaterThan(0);
      cleanup();
      chamadas.length = 0;
    }
  });
  it("D4: falha nunca atribui Distrato por palpite; chip permanece Cancelada", async () => {
    total++;
    lista();
    await screen.findByTestId("distrato-erro");
    expect(screen.getAllByText("Cancelada")).toHaveLength(2);
    expect(screen.queryByText("Distrato")).toBeNull();
  });
  it("D5: detalhe do lançamento avisa ao lado do chip quando a consulta falha", async () => {
    total++;
    render(
      createElement(LancamentoDetail, {
        saleId: ID,
        sale: venda as never,
        parties: {},
        payment: null,
        commissionExtras: [],
        onChange: vi.fn(),
      }),
    );
    await waitFor(() => expect(screen.getByText(FRASE)).toBeTruthy());
    const chip = screen.getByText("Cancelada");
    expect(chip).toBeTruthy();
    expect(chip.parentElement?.querySelector('[role="alert"]')?.textContent).toBe(FRASE);
    const medida = await medirAviso390('[role="alert"]');
    expect(medida.viewport).toBe(390);
    expect(medida.texto).toBe(FRASE);
    expect(medida.faixa[1]).toBeLessThanOrEqual(medida.clientWidth);
    expect(medida.scrollWidth).toBeLessThanOrEqual(medida.clientWidth);
  });
  it("D6: sem canceladas não consulta nem mostra faixa", async () => {
    total++;
    lista([{ ...venda, status: "rascunho" }]);
    await waitFor(() => expect(screen.getAllByText("Rascunho").length).toBeGreaterThan(0));
    expect(rpc()).toHaveLength(0);
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
  });
  it("D7: resposta vazia da RLS não é erro, inclusive outra imobiliária; sem login não monta tela", async () => {
    total++;
    resultado = "vazio";
    lista();
    await waitFor(() => expect(rpc()).toHaveLength(1));
    expect(screen.queryByTestId("distrato-erro")).toBeNull();
    cleanup();
    chamadas.length = 0;
    usuario = ORG_B;
    const rOutra = await (
      await import("@/integrations/supabase/client")
    ).supabase.rpc("venda_tipo_encerramento", { _sale: ID });
    expect(rOutra.error).toBeNull();
    expect(rOutra.data).toBeNull();
    expect(rpc().at(-1)?.uid).toBe(ORG_B);
    chamadas.length = 0;
    lista([]); // a RLS não devolve a venda da imobiliária A
    expect(rpc()).toHaveLength(0);
    expect(screen.queryByText("VENDA-FICTICIA")).toBeNull();
    cleanup();
    usuario = null;
    chamadas.length = 0;
    const { Route } = await import("@/routes/_authenticated/route");
    const guardaReal = (
      Route as unknown as {
        options: {
          beforeLoad: (arg: { location: { pathname: string } }) => Promise<void>;
        };
      }
    ).options.beforeLoad;
    await expect(guardaReal({ location: { pathname: "/vendas" } })).rejects.toEqual({
      destino: "/auth",
    });
    expect(document.querySelector("[data-testid='distrato-erro']")).toBeNull();
    expect(rpc()).toHaveLength(0);
    // Confirma a semântica do cliente real: null para a RPC não gera exceção.
    usuario = ORG_A;
    const r = await supabase.rpc("venda_tipo_encerramento", { _sale: ID });
    expect(r.error).toBeNull();
    expect(r.data).toBeNull();
  });
  it("D8: a faixa não vaza o erro técnico da RPC", async () => {
    total++;
    lista();
    const faixa = await screen.findByTestId("distrato-erro");
    expect(faixa.textContent).not.toContain(TECNICO);
    expect(document.body.textContent).not.toContain(TECNICO);
  });
  it("conferência: D1–D8 executados (não conta como caso do catálogo)", () => {
    expect(total).toBe(8);
  });
});
