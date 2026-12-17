// Kit modelo-rota-real: aqui não há createServerFn. A guarda e o chamador da rota
// usam diretamente o cliente do projeto. Validação e autorização são as RPCs (suíte SQL).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const URL_SB = "https://locacao.invalid";
vi.stubEnv("VITE_SUPABASE_URL", URL_SB);
vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_ficticia");
const id = "10000000-0000-4000-8000-000000000001";
const outro = "20000000-0000-4000-8000-000000000002";
const matriz = [
  ["Administrador", "V"],
  ["Administrador principal", "V"],
  ["Corretor responsável", "P"],
  ["Outro corretor", "N"],
  ["Gestora", "V"],
  ["Contratos", "V"],
  ["Vistoria", "V"],
  ["Quem pediu", "P"],
  ["Staff", "V"],
  ["Financeiro global", "V"],
  ["Financeiro só Locação", "N"],
  ["Gestor líder", "E"],
  ["Team Leader líder", "E"],
  ["Gestor não líder", "N"],
  ["TL não líder", "N"],
  ["Jurídico", "N"],
  ["Administrador de B", "N"],
  ["Sem login", "N"],
  ["Inativo", "N"],
  ["Módulo desligado", "N"],
] as const;
const chamadas: { rpc: string; dados: unknown; ator: number }[] = [];
let externas = 0,
  executados = 0;
function uid(n: number) {
  return `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
function jwt(n: number) {
  return [
    btoa('{"alg":"HS256"}'),
    btoa(JSON.stringify({ sub: uid(n), exp: 4102444800 })),
    btoa("teste"),
  ]
    .map((x) => x.replaceAll("=", ""))
    .join(".");
}
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const auth = new Headers(init?.headers).get("authorization");
  const n = matriz.findIndex((_, i) => auth === `Bearer ${jwt(i + 1)}`) + 1;
  if (n && url === `${URL_SB}/auth/v1/user`) return Response.json({ id: uid(n) });
  if (!n || !url.startsWith(URL_SB + "/rest/v1/rpc/") || init?.method !== "POST") {
    externas++;
    return Response.json({}, { status: 403 });
  }
  const rpc = url.split("/").pop()!;
  const dados = JSON.parse(String(init.body ?? "{}"));
  chamadas.push({ rpc, dados, ator: n });
  const negar = () => Response.json({ code: "42501", message: "Sem acesso." }, { status: 403 });
  if (rpc === "locacao_enabled") return Response.json(n !== 20);
  if (rpc === "locacao_detalhe") {
    const visivel =
      [1, 2, 5, 6, 7, 9, 10].includes(n) || ([3, 8, 12, 13].includes(n) && dados._id === id);
    return visivel
      ? Response.json({ id: dados._id, etapa: "pre_analise", ciclo: { envio: "nunca" } })
      : negar();
  }
  if (rpc === "locacao_lista" && n === 3) return Response.json([{ id }]);
  if (rpc === "locacao_criar" && n === 3) return Response.json({ id });
  if (rpc === "locacao_salvar_pre" && n === 3) return Response.json({ ok: true });
  if (rpc === "locacao_enviar_pre" && n === 3)
    return Response.json({ ok: true, etapa: "aprovacao" });
  if (rpc === "locacao_gestora_decidir" && n === 5)
    return Response.json({ ok: true, etapa: dados._aprovar ? "documentacao" : "pre_analise" });
  return negar();
});
vi.stubGlobal("fetch", fetchFalso);
const db = await import("@/lib/locacao-db");
const { supabase } = await import("@/integrations/supabase/client");
async function login(n: number) {
  if (n !== 18) {
    const { error } = await supabase.auth.setSession({
      access_token: jwt(n),
      refresh_token: "teste",
    });
    expect(error).toBeNull();
  }
}
beforeEach(() => {
  chamadas.length = 0;
  externas = 0;
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(executados).toBe(26);
});
describe("Locação: guarda + cliente reais, somente fetch fictício", () => {
  // Sem sessão primeiro, antes de criar qualquer sessão em memória.
  for (const n of [18, ...matriz.map((_, i) => i + 1).filter((i) => i !== 18)]) {
    const [papel, leitura] = matriz[n - 1];
    it(papel, async () => {
      await login(n);
      if (n === 18 || n === 20) {
        await expect(db.guardLocacaoRoute()).rejects.toMatchObject({
          options: { to: "/dashboard" },
        });
        expect(chamadas.map((c) => c.rpc)).toEqual(n === 18 ? [] : ["locacao_enabled"]);
      } else {
        await db.guardLocacaoRoute();
        for (const ficha of ["P", "E"].includes(leitura) ? [id, outro] : [id]) {
          const p = db.detalheLocacao(ficha);
          if (leitura === "N" || ficha === outro) await expect(p).rejects.toThrow("Sem acesso.");
          else expect(await p).toEqual({ id, etapa: "pre_analise", ciclo: { envio: "nunca" } });
          expect(chamadas.at(-1)).toEqual({
            rpc: "locacao_detalhe",
            dados: { _id: ficha },
            ator: n,
          });
        }
        expect(chamadas.map((c) => c.rpc)).toEqual([
          "locacao_enabled",
          "locacao_detalhe",
          ...(["P", "E"].includes(leitura) ? ["locacao_detalhe"] : []),
        ]);
      }
      expect(externas).toBe(0);
      executados++;
    });
  }
  for (const [acao, ator, rpc, dados, chamar, esperado] of [
    ["criar", 3, "locacao_criar", { _imovel_tipo: "casa" }, () => db.criarLocacao("casa"), { id }],
    [
      "editar",
      3,
      "locacao_salvar_pre",
      { _id: id, _dados: { aluguel: 1200 } },
      () => db.salvarPreAnalise(id, { aluguel: 1200 }),
      { ok: true },
    ],
    [
      "enviar",
      3,
      "locacao_enviar_pre",
      { _id: id },
      () => db.enviarPreAnalise(id),
      { ok: true, etapa: "aprovacao" },
    ],
    [
      "devolver",
      5,
      "locacao_gestora_decidir",
      { _id: id, _aprovar: false, _motivo: "ajuste" },
      () => db.gestoraDecidir(id, false, "ajuste"),
      { ok: true, etapa: "pre_analise" },
    ],
    [
      "aprovar",
      5,
      "locacao_gestora_decidir",
      { _id: id, _aprovar: true, _motivo: null },
      () => db.gestoraDecidir(id, true, null),
      { ok: true, etapa: "documentacao" },
    ],
    ["listar", 3, "locacao_lista", {}, () => db.listarLocacoes(), [{ id }]],
  ] as const) {
    it(acao, async () => {
      await login(ator);
      await db.guardLocacaoRoute();
      expect(await chamar()).toEqual(esperado);
      expect(chamadas).toEqual([
        { ator, rpc: "locacao_enabled", dados: {} },
        { ator, rpc, dados },
      ]);
      expect(externas).toBe(0);
      executados++;
    });
  }
});
