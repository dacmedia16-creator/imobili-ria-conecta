import { describe, expect, it, vi } from "vitest";

// t_e2f9a8f3: tarefas do lead no CRM (1ª entrega). Lógica do cartão + regra de desempenho
// (até 500 IDs por lote, nunca uma chamada por cartão).
const leadId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const chamadas: { rpc: string; args: unknown; opcoes: unknown }[] = [];
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (rpc: string, args: unknown, opcoes: unknown) => {
      chamadas.push({ rpc, args, opcoes });
      return {
        data: [{ lead_id: leadId(1), total: 3, concluidas: 1, proximo_prazo: "2026-11-27" }],
        count: 1,
        error: null,
      };
    },
    from: () => ({}),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

import {
  estadoPrazoTarefa,
  iniciais,
  mapaResumo,
  ordenarTarefas,
  podeMexerTarefa,
  progressoCartao,
  temTarefaVencida,
  textoPrazoTarefa,
  type LeadTarefa,
} from "./crm-tarefas";
import { resumoTarefas } from "./crm-db";

const HOJE = "2026-11-29";

describe("barra do cartão (x de y)", () => {
  it("com tarefas mostra 'x de y' e a porcentagem, sem aviso", () => {
    const p = progressoCartao(
      { etapa: "em_atendimento", funil: "venda" },
      { total: 5, concluidas: 3 },
    );
    expect(p).toMatchObject({ tipo: "tarefas", texto: "3 de 5 tarefas", pct: 60, aviso: null });
  });

  it("todas concluídas fica verde e 100%", () => {
    const p = progressoCartao({ etapa: "proposta", funil: "venda" }, { total: 1, concluidas: 1 });
    expect(p).toMatchObject({ texto: "1 de 1 tarefa", pct: 100, cor: "bg-green-600" });
  });

  it("sem tarefas volta para a etapa do funil com o aviso 'sem tarefas'", () => {
    const p = progressoCartao({ etapa: "em_atendimento", funil: "venda" }, undefined);
    expect(p).toMatchObject({
      tipo: "etapa",
      texto: "Etapa 2 de 5 · Em contato",
      pct: 40,
      aviso: "sem tarefas",
    });
    const zero = progressoCartao(
      { etapa: "em_atendimento", funil: "venda" },
      { total: 0, concluidas: 0 },
    );
    expect(zero.tipo).toBe("etapa");
  });

  it("captação usa as etapas do próprio funil; perdido fica cinza e cheio", () => {
    expect(progressoCartao({ etapa: "acompanhamento", funil: "captacao" }, undefined).texto).toBe(
      "Etapa 5 de 6 · Acompanhamento pós-dossiê",
    );
    expect(progressoCartao({ etapa: "perdido", funil: "venda" }, undefined)).toMatchObject({
      texto: "Encerrado — perdido",
      pct: 100,
      cor: "bg-gray-400",
    });
  });
});

describe("prazo das tarefas", () => {
  it("classifica vencida, hoje, amanhã e depois", () => {
    expect(estadoPrazoTarefa("2026-11-28", HOJE)).toBe("vencida");
    expect(estadoPrazoTarefa(HOJE, HOJE)).toBe("hoje");
    expect(estadoPrazoTarefa("2026-11-30", HOJE)).toBe("amanha");
    expect(estadoPrazoTarefa("2026-12-05", HOJE)).toBe("ok");
    expect(estadoPrazoTarefa("2027-01-01", "2026-12-31")).toBe("amanha");
  });

  it("texto curto do cartão", () => {
    expect(textoPrazoTarefa("2026-11-26", HOJE)).toBe("Tarefa vencida há 3d");
    expect(textoPrazoTarefa(HOJE, HOJE)).toBe("Tarefa para hoje");
    expect(textoPrazoTarefa("2026-12-05", HOJE)).toBe("Tarefa até 05/12");
  });

  it("card vermelho só com tarefa pendente vencida", () => {
    expect(
      temTarefaVencida(
        { lead_id: "l", total: 2, concluidas: 1, proximo_prazo: "2026-11-28" },
        HOJE,
      ),
    ).toBe(true);
    expect(
      temTarefaVencida({ lead_id: "l", total: 2, concluidas: 1, proximo_prazo: HOJE }, HOJE),
    ).toBe(false);
    expect(
      temTarefaVencida({ lead_id: "l", total: 2, concluidas: 2, proximo_prazo: null }, HOJE),
    ).toBe(false);
    expect(temTarefaVencida(undefined, HOJE)).toBe(false);
  });
});

describe("lista do detalhe", () => {
  const t = (id: string, o: Partial<LeadTarefa>): LeadTarefa => ({
    id,
    lead_id: "l",
    titulo: id,
    prazo: null,
    responsavel_id: null,
    concluida: false,
    concluida_em: null,
    criado_por: null,
    created_at: "2026-11-01T00:00:00Z",
    ...o,
  });

  it("pendentes por prazo (sem prazo no fim) e concluídas por último", () => {
    const ord = ordenarTarefas([
      t("feita", { concluida: true, prazo: "2026-11-01" }),
      t("sem-prazo", {}),
      t("dia-30", { prazo: "2026-11-30" }),
      t("dia-28", { prazo: "2026-11-28" }),
    ]);
    expect(ord.map((x) => x.id)).toEqual(["dia-28", "dia-30", "sem-prazo", "feita"]);
  });

  it("só quem criou ou o responsável mexe na tarefa", () => {
    expect(podeMexerTarefa({ criado_por: "u1", responsavel_id: "u2" }, "u1")).toBe(true);
    expect(podeMexerTarefa({ criado_por: "u1", responsavel_id: "u2" }, "u2")).toBe(true);
    expect(podeMexerTarefa({ criado_por: "u1", responsavel_id: "u2" }, "u3")).toBe(false);
    expect(podeMexerTarefa({ criado_por: "u1", responsavel_id: "u2" }, undefined)).toBe(false);
  });
});

describe("foto do responsável", () => {
  it("iniciais quando não há foto", () => {
    expect(iniciais("Ana Ribeiro Souza")).toBe("AR");
    expect(iniciais("  bruno ")).toBe("B");
    expect(iniciais("")).toBe("?");
    expect(iniciais(null)).toBe("?");
  });
});

describe("desempenho: quadro inteiro numa consulta só", () => {
  it("resumoTarefas faz UMA chamada lead_tarefas_resumo com todos os ids do quadro", async () => {
    chamadas.length = 0;
    const ids = Array.from({ length: 300 }, (_, i) => leadId(i + 1));
    const r = mapaResumo(await resumoTarefas(ids));
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]).toEqual({
      rpc: "lead_tarefas_resumo",
      args: { _ids: ids },
      opcoes: { count: "exact" },
    });
    expect(r.size).toBe(1);
    expect(r.get(leadId(1))?.total).toBe(3);
  });

  it("não aceita um resumo de fora do lote mesmo com contagem exata", async () => {
    await expect(resumoTarefas([leadId(2)])).rejects.toMatchObject({ codigo: "inconsistente" });
  });

  it("quadro vazio não consulta o banco", async () => {
    chamadas.length = 0;
    expect(await resumoTarefas([])).toEqual([]);
    expect(chamadas).toHaveLength(0);
  });
});
