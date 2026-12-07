import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buscarTiposEncerramento,
  colunaTipoEncerramento,
  contarDistratosPeriodo,
  detalheEncerradas,
  rotuloStatusVenda,
  separarEncerradas,
  tipoEncerramentoDoHistorico,
  type EventoStatusVenda,
} from "@/lib/venda-distrato";

// PR4a (SPEC t_9394be96 item 7 / seção 5, cartão t_abacb0b6): "Distrato" como rótulo derivado.
const V = "20270226140000";
const MIG = readFileSync(`supabase/migrations/${V}_venda_tipo_encerramento.sql`, "utf8");
const RB = readFileSync(`docs/sql/rollback/${V}_venda_tipo_encerramento.rollback.sql`, "utf8");

const ev = (para: string, dia: number): EventoStatusVenda => ({
  para,
  created_at: new Date(Date.UTC(2026, 9, dia, 15)).toISOString(),
});

describe("venda-distrato", () => {
  it("cancelada depois de assinada é distrato", () => {
    const hist = [ev("aguardando_assinatura", 1), ev("contrato_assinado", 2), ev("cancelada", 9)];
    expect(tipoEncerramentoDoHistorico("cancelada", "padrao", hist)).toBe("distrato");
    // Lançamento: ir ao financeiro vale como assinatura.
    const lanc = [ev("ocorrencia_analise_financeiro", 3), ev("cancelada", 5)];
    expect(tipoEncerramentoDoHistorico("cancelada", "lancamento", lanc)).toBe("distrato");
    expect(rotuloStatusVenda("cancelada", "distrato")).toBe("Distrato");
  });

  it("cancelada antes de assinar é cancelamento", () => {
    const hist = [ev("enviada_revisao", 1), ev("aguardando_assinatura", 2), ev("cancelada", 3)];
    expect(tipoEncerramentoDoHistorico("cancelada", "padrao", hist)).toBe("cancelamento");
    // A ordem dos eventos conta: assinatura registrada DEPOIS do cancelamento não faz distrato.
    const foraDeOrdem = [ev("cancelada", 3), ev("contrato_assinado", 4)];
    expect(tipoEncerramentoDoHistorico("cancelada", "padrao", foraDeOrdem)).toBe("cancelamento");
    // Venda padrão em análise do financeiro sem contrato assinado não é distrato (só Lançamento).
    expect(
      tipoEncerramentoDoHistorico("cancelada", "padrao", [
        ev("ocorrencia_analise_financeiro", 2),
        ev("cancelada", 3),
      ]),
    ).toBe("cancelamento");
    expect(rotuloStatusVenda("cancelada", "cancelamento")).toBe("Cancelada");
  });

  it("arquivada não é distrato", () => {
    const hist = [ev("contrato_assinado", 2), ev("arquivada", 9)];
    expect(tipoEncerramentoDoHistorico("arquivada", "padrao", hist)).toBeNull();
    expect(tipoEncerramentoDoHistorico("contrato_assinado", "padrao", hist)).toBeNull();
    expect(rotuloStatusVenda("arquivada", "distrato")).toBe("Arquivada");
    expect(colunaTipoEncerramento("arquivada", "distrato")).toBe("");
    expect(colunaTipoEncerramento("cancelada", "distrato")).toBe("distrato");
    expect(colunaTipoEncerramento("cancelada", "cancelamento")).toBe("cancelamento");
    expect(colunaTipoEncerramento("cancelada", undefined)).toBe("");
  });

  it("movimentação soma canceladas + distratos = encerradas", () => {
    for (const [enc, dis] of [
      [4, 1],
      [0, 0],
      [7, 7],
      [3, 0],
    ]) {
      const e = separarEncerradas(enc, dis);
      expect(e.canceladas + e.distratos).toBe(enc);
      expect(e.encerradas).toBe(enc);
    }
    expect(detalheEncerradas(separarEncerradas(4, 1))).toBe("3 canceladas · 1 distrato");
    expect(detalheEncerradas(separarEncerradas(0, 0))).toBeNull();
    // Leitura inválida (mais distratos que encerradas, NaN): fail-closed, total intacto e 0 distrato.
    expect(separarEncerradas(2, 5)).toEqual({ encerradas: 2, distratos: 0, canceladas: 2 });
    expect(separarEncerradas(2, Number.NaN)).toEqual({
      encerradas: 2,
      distratos: 0,
      canceladas: 2,
    });
  });

  it("snapshot de VGV/comissão/vendas por mês idêntico antes e depois", () => {
    // O PR não toca as fontes dos números: nenhuma migration do PR menciona as funções canônicas e nenhum status
    // novo entra no enum. A prova no banco (EXCEPT = 0 nos dois sentidos) está em run-venda-distrato.sh.
    const semComentario = MIG.replace(/--.*$/gm, "");
    expect(semComentario).not.toMatch(/vendas_comerciais_(canonicas|validas)/);
    expect(MIG).not.toMatch(/ALTER\s+TYPE|ALTER\s+TABLE|UPDATE\s|INSERT\s|DELETE\s/i);
    // Só a versão do PR4a (as migrations de PRs posteriores, como a do PR4b, não fazem parte deste PR).
    const doPr = readdirSync("supabase/migrations").filter((f) => f.startsWith(V));
    expect(doPr).toEqual([`${V}_venda_tipo_encerramento.sql`]);
    // Função de leitura (STABLE, INVOKER) sem anon, com filtro de org explícito; rollback = DROP.
    expect(MIG).toMatch(/STABLE\s+SECURITY INVOKER\s+SET search_path TO ''/);
    expect(MIG).toMatch(/organization_id = public\.current_org_id\(\)/);
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.venda_tipo_encerramento\(uuid\) FROM PUBLIC, anon;/,
    );
    expect(RB).toMatch(/DROP FUNCTION IF EXISTS public\.venda_tipo_encerramento\(uuid\);/);
  });

  it("lê só as canceladas e é fail-closed (erro ou função ausente = 'Cancelada')", async () => {
    const chamadas: string[] = [];
    const rpc = async (_fn: "venda_tipo_encerramento", a: { _sale: string }) => {
      chamadas.push(a._sale);
      if (a._sale === "erro") return { data: null, error: { message: "function does not exist" } };
      if (a._sale === "lixo") return { data: "outra_coisa", error: null };
      if (a._sale === "estoura") throw new Error("rede");
      return { data: a._sale === "d" ? "distrato" : "cancelamento", error: null };
    };
    const mapa = await buscarTiposEncerramento(rpc, [
      { id: "d", status: "cancelada" },
      { id: "c", status: "cancelada" },
      { id: "erro", status: "cancelada" },
      { id: "lixo", status: "cancelada" },
      { id: "estoura", status: "cancelada" },
      { id: "a", status: "arquivada" },
      { id: "x", status: "contrato_assinado" },
    ]);
    expect(mapa).toEqual({ d: "distrato", c: "cancelamento" });
    expect(chamadas.sort()).toEqual(["c", "d", "erro", "estoura", "lixo"]);
    expect(rotuloStatusVenda("cancelada", mapa["erro"])).toBe("Cancelada");
    // Rollback: a função não existe -> todas voltam a "Cancelada" e o cartão mostra 0 distratos.
    const semFuncao = async () => ({ data: null, error: { code: "PGRST202" } });
    expect(await buscarTiposEncerramento(semFuncao, [{ id: "d", status: "cancelada" }])).toEqual(
      {},
    );
    expect(await contarDistratosPeriodo(async () => ["d", "c"], semFuncao)).toBe(0);
    expect(await contarDistratosPeriodo(async () => ["d", "c", "d"], rpc)).toBe(1);
  });
});
