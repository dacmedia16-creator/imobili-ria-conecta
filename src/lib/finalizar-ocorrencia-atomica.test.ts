import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { mensagemErro } from "./errors";
import { mensagemErroFinalizar } from "./previsao-ocorrencia";

// t_1223bf29 (venda 630601005-118): "Confirmar e finalizar ocorrência" gravava a ocorrência como concluída e
// SÓ DEPOIS tentava mudar a venda. Se a venda fosse barrada (ex.: trava de participante sem cadastro ativo),
// a ocorrência ficava concluída, a venda não, e a tela escondia o botão.
// Este teste executa o handler REAL extraído do TSX (doFinalizar), com um banco em memória que imita o
// PostgreSQL: cada chamada à API é uma transação; uma RPC é UMA transação (tudo ou nada).
const source = readFileSync(
  new URL("../routes/_authenticated/vendas.$id.tsx", import.meta.url),
  "utf8",
);
const ast = ts.createSourceFile(
  "route.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
let handler = "";
function visit(n: ts.Node) {
  if (ts.isVariableDeclaration(n) && n.name.getText(ast) === "doFinalizar" && n.initializer)
    handler = n.initializer.getText(ast);
  ts.forEachChild(n, visit);
}
visit(ast);
const js = ts.transpileModule(`(${handler})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

const TRAVA = {
  code: "23514",
  message:
    'Não é possível avançar a venda: Líder do captador "gestor" está sem cadastro ativo no sistema.',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Bag = Record<string, any>;
function banco(opts: { travaVenda: boolean }) {
  const db: Bag = {
    occurrences: { id: "occ-1", sale_id: "sale-1", status: "pendente" },
    sales: { id: "sale-1", status: "ocorrencia_analise_financeiro" },
    sale_status_history: [] as Bag[],
    activity_logs: [] as Bag[],
  };
  // Gatilho da venda (trg_bloquear_participante_sem_cadastro): barra a mudança de status.
  const updateSales = (d: Bag, alvo: Bag) => {
    if (opts.travaVenda && d.status) throw TRAVA;
    Object.assign(alvo.sales, d);
  };
  // Cada chamada = 1 transação: em erro, nada daquela chamada fica gravado.
  const transacao = (fn: (alvo: Bag) => void) => {
    const copia = structuredClone(db);
    try {
      fn(copia);
      Object.assign(db, copia);
      return { data: null, error: null };
    } catch (e) {
      return { data: null, error: e };
    }
  };
  const supabase = {
    from: (table: string) => {
      const q: Bag = {};
      const api: Bag = {
        update: (d: Bag) => ((q.op = "update"), (q.d = d), api),
        insert: (d: Bag) => ((q.op = "insert"), (q.d = d), api),
        eq: () => api,
        then: (ok: (v: unknown) => void, ko: (e: unknown) => void) =>
          Promise.resolve(
            transacao((alvo) => {
              if (q.op === "insert") alvo[table].push(q.d);
              else if (table === "sales") updateSales(q.d, alvo);
              else Object.assign(alvo[table], q.d);
            }),
          ).then(ok, ko),
      };
      return api;
    },
    rpc: async (name: string, args: Bag) => {
      if (name !== "finalizar_ocorrencia") throw new Error(`RPC inesperada: ${name}`);
      return transacao((alvo) => {
        alvo.occurrences.status = "concluida";
        const de = alvo.sales.status;
        updateSales({ status: "ocorrencia_concluida" }, alvo);
        alvo.sale_status_history.push({
          de,
          para: "ocorrencia_concluida",
          motivo: args.p_justificativa,
        });
        alvo.activity_logs.push({ acao: "occurrence_concluded" });
      });
    },
  };
  return { db, supabase };
}

async function rodar(opts: { travaVenda: boolean }) {
  const { db, supabase } = banco(opts);
  const toasts: { erro: string[]; ok: string[] } = { erro: [], ok: [] };
  let mudou = 0;
  const ctx: Bag = {
    occ: { id: "occ-1", status: "pendente" },
    sale: { status: "ocorrencia_analise_financeiro" },
    saleId: "sale-1",
    user: { id: "fin-1" },
    total: 1000,
    somaComissoes: 900,
    supabase,
    mensagemErro,
    mensagemErroFinalizar,
    toast: { error: (m: string) => toasts.erro.push(m), success: (m: string) => toasts.ok.push(m) },
    setFinalizing: () => {},
    onChange: () => (mudou += 1),
    load: async () => {},
  };
  vm.createContext(ctx);
  await vm.runInContext(js, ctx)();
  return { db, toasts, mudou };
}

describe("finalizar ocorrência é tudo ou nada (t_1223bf29)", () => {
  it("se a venda for barrada, a ocorrência NÃO fica concluída e o erro aparece (botão continua)", async () => {
    const { db, toasts, mudou } = await rodar({ travaVenda: true });
    expect(db.occurrences.status).toBe("pendente");
    expect(db.sales.status).toBe("ocorrencia_analise_financeiro");
    expect(db.sale_status_history).toHaveLength(0);
    expect(db.activity_logs).toHaveLength(0);
    expect(toasts.erro).toEqual([TRAVA.message]);
    expect(toasts.ok).toEqual([]);
    expect(mudou).toBe(0);
  });

  it("caminho feliz: ocorrência, venda, histórico e log gravados juntos", async () => {
    const { db, toasts, mudou } = await rodar({ travaVenda: false });
    expect(db.occurrences.status).toBe("concluida");
    expect(db.sales.status).toBe("ocorrencia_concluida");
    expect(db.sale_status_history).toHaveLength(1);
    expect(db.activity_logs).toHaveLength(1);
    expect(toasts.erro).toEqual([]);
    expect(toasts.ok).toEqual(["Ocorrência finalizada"]);
    expect(mudou).toBe(1);
  });
});
