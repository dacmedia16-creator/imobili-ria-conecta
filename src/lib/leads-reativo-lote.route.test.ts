// F1: a rota disponível é a RPC PostgREST, não há server function intermediária.
// Cliente real como leads-reativo-db; somente o transporte é fictício. A mesma
// matriz é executada sob SET ROLE no PostgreSQL, incluindo o efeito de cada RPC.
import { createClient } from "@supabase/supabase-js";
import { afterAll, expect, it, vi } from "vitest";

const atores = [
  "titular",
  "admin",
  "super_admin",
  "gestor",
  "team_leader",
  "staff",
  "juridico",
  "financeiro",
  "lancamento",
  "fotografo",
  "locacao",
  "contratos",
  "corretor_locacao",
  "gestora",
  "vistoria",
  "corretor",
  "outro_titular",
  "plataforma",
  "outra_org",
  "anon",
];
const origem = "https://teste.invalid";
const id = "10000000-0000-4000-8000-000000000001";
const revisao = "20000000-0000-4000-8000-000000000001";
const casos = [
  [
    "A",
    "previa",
    { _ids: [] },
    {
      opcoes: [{ id, nome: "Ana", data_arquivo: "2026-12-14" }],
      saldo: 50,
      exclusoes: {},
      revisao: null,
    },
  ],
  [
    "B",
    "previa",
    { _ids: [id] },
    { selecionados: [{ id, primeira: "Olá", lembrete: "Oi" }], revisao },
  ],
  ["C", "iniciar", { _revisao: revisao }, { lote: revisao, total: 1 }],
  [
    "D",
    "estado",
    {},
    { comprometidos: 1, restantes: 0, aceitos: 1, chips: [], estado: "encerrado" },
  ],
  ["E", "interno", {}, null],
] as const;
let total = 0;
const externo = vi.fn(() => {
  throw Error("fora do laboratório");
});
vi.stubGlobal("fetch", externo);
afterAll(() => {
  vi.unstubAllGlobals();
  expect(externo).not.toHaveBeenCalled();
  expect(total).toBe(100);
});
for (const ator of atores)
  for (const [campo, rota, corpo, retorno] of casos) {
    it(`${ator} ${campo}`, async () => {
      const auth = `Bearer ${ator === "anon" ? "publica" : `jwt.${ator}.teste`}`;
      const autorizado = ator === "titular" && campo !== "E";
      const rede = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(new Headers(init?.headers).get("authorization")).toBe(auth);
        expect(String(input)).toBe(
          origem +
            (campo === "E" ? "/rest/v1/membro?select=*" : `/rest/v1/rpc/lead_reativo_lote_${rota}`),
        );
        expect(init?.method).toBe(campo === "E" ? "GET" : "POST");
        if (campo === "E")
          expect(new Headers(init?.headers).get("accept-profile")).toBe("reativo_lote");
        else expect(JSON.parse(String(init?.body))).toEqual(corpo);
        return new Response(
          JSON.stringify(autorizado ? retorno : { code: "42501", message: "acesso negado" }),
          { status: autorizado ? 200 : 403, headers: { "content-type": "application/json" } },
        );
      });
      const db = createClient(origem, "publica", {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: ator === "anon" ? {} : { Authorization: auth }, fetch: rede },
      });
      const r =
        campo === "E"
          ? await db.schema("reativo_lote").from("membro").select("*")
          : await db.rpc(`lead_reativo_lote_${rota}`, corpo);
      expect(rede).toHaveBeenCalledTimes(1);
      if (autorizado) {
        expect(r.error).toBeNull();
        expect(r.data).toEqual(retorno);
      } else {
        expect(r.error?.code).toBe("42501");
        expect(r.data).toBeNull();
      }
      total++;
    });
  }
