// @vitest-environment jsdom
/**
 * Multiunidade — correção t_6bde449f: caminho PADRÃO do seletor, sem injetar `rpc`.
 *
 * Os testes de unidade-ativa.test.ts trocam o cliente por `{ rpc: vi.fn() }`, então não pegavam o
 * erro de produção: `supabase.rpc` guardado solto perdia o `this` e o supabase-js quebrava com
 * "Cannot read properties of undefined (reading 'rest')" (smoke 0/6 em t_5e029223).
 * Aqui o cliente é o de verdade (`@/integrations/supabase/client` + supabase-js); só a rede é falsa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.SUPABASE_URL = "https://exemplo-teste.supabase.co";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_teste_ficticio";
});

import { carregarMinhasUnidades, limparCacheUnidades, trocarUnidade } from "@/lib/unidade-ativa";

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";

type Chamada = { url: string; body: unknown };
let chamadas: Chamada[] = [];

function respostaPara(url: string): unknown {
  if (url.endsWith("/rest/v1/rpc/minhas_unidades")) {
    return [
      { organization_id: ORG_A, nome: "Unidade Teste A", atual: true, origem: true },
      { organization_id: ORG_B, nome: "Unidade Teste B", atual: false, origem: false },
    ];
  }
  if (url.endsWith("/rest/v1/rpc/trocar_unidade")) return { organization_id: ORG_B };
  return {};
}

beforeEach(() => {
  chamadas = [];
  limparCacheUnidades();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      chamadas.push({ url, body });
      return new Response(JSON.stringify(respostaPara(url)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("unidade-ativa com o cliente supabase-js real (sem rpc injetado)", () => {
  it("carregarMinhasUnidades() chama a RPC minhas_unidades e devolve as unidades", async () => {
    const unidades = await carregarMinhasUnidades();
    expect(unidades.map((u) => u.id)).toEqual([ORG_A, ORG_B]);
    expect(chamadas.map((c) => new URL(c.url).pathname)).toContain("/rest/v1/rpc/minhas_unidades");
  });

  it("trocarUnidade() chama trocar_unidade com a unidade pedida e recarrega", async () => {
    const recarregar = vi.fn();
    await trocarUnidade("u-teste", ORG_B, { sessao: null, local: null, recarregar });
    const troca = chamadas.find((c) => c.url.endsWith("/rest/v1/rpc/trocar_unidade"));
    expect(troca?.body).toEqual({ _org: ORG_B });
    expect(recarregar).toHaveBeenCalledWith("/dashboard");
  });
});
