import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chaveTransacao,
  filtrarPorTransacao,
  lerFiltroTransacao,
  passaTransacao,
  TRANSACAO_PADRAO,
} from "@/lib/leads-transacao";
import { resumoPainel, type Lead } from "@/lib/leads";

// t_23cb4475: filtro Todos | Venda | Locação do Painel de leads.
const lead = (id: string, portal_transacao: Lead["portal_transacao"], etapa = "novo") =>
  ({ id, portal_transacao, etapa, responsavel_id: "r" }) as unknown as Lead;

const amostra = [
  lead("v1", "venda"),
  lead("v2", "venda", "ganho"),
  lead("a1", "aluguel"),
  lead("a2", "aluguel", "perdido"),
  lead("a3", "aluguel"),
  lead("n1", null),
  lead("u1", undefined),
];

describe("filtro de transação do Painel de leads", () => {
  it("Venda mostra venda + transação vazia e esconde aluguel", () => {
    expect(filtrarPorTransacao(amostra, "venda").map((l) => l.id)).toEqual([
      "v1",
      "v2",
      "n1",
      "u1",
    ]);
  });

  it("Locação mostra só aluguel", () => {
    expect(filtrarPorTransacao(amostra, "locacao").map((l) => l.id)).toEqual(["a1", "a2", "a3"]);
  });

  it("Todos devolve a lista inteira (igual a antes)", () => {
    expect(filtrarPorTransacao(amostra, "todos")).toBe(amostra);
    expect(passaTransacao(lead("x", "aluguel"), "todos")).toBe(true);
  });

  it("os cartões de contagem seguem o filtro", () => {
    const r = resumoPainel(filtrarPorTransacao(amostra, "venda"));
    expect(r.total).toBe(4);
    expect(r.ganhos).toBe(1);
    expect(resumoPainel(filtrarPorTransacao(amostra, "locacao")).total).toBe(3);
  });

  it("usuário COM escolha salva abre nela; usuário SEM escolha abre em Todos", () => {
    expect(lerFiltroTransacao("venda")).toBe("venda");
    expect(lerFiltroTransacao("locacao")).toBe("locacao");
    expect(lerFiltroTransacao(null)).toBe("todos");
    expect(lerFiltroTransacao("lixo")).toBe("todos");
    expect(TRANSACAO_PADRAO).toBe("todos");
  });

  it("a escolha é guardada por usuário (chave com o id, sem e-mail)", () => {
    expect(chaveTransacao("u-1")).not.toBe(chaveTransacao("u-2"));
    expect(chaveTransacao("u-1")).toContain("u-1");
  });

  it("a tela aplica o filtro só no Painel e não fixa e-mail no código", () => {
    const tela = readFileSync("src/components/leads/LeadsPagina.tsx", "utf8");
    expect(tela).toContain("painel ? filtrarPorTransacao(leads, transacao) : leads");
    // t_2cffae73: os cartões seguem o filtro pela contagem do banco (grupo venda/locação) com reserva na lista.
    expect(tela).toContain('resumoDosCartoes(contagem, base ?? [], painel ? transacao : "todos")');
    expect(tela).toContain("contarPorEtapa(base ?? [])");
    expect(tela).not.toMatch(/@vip7imoveis|denissouza/i);
    const lib = readFileSync("src/lib/leads-transacao.ts", "utf8");
    expect(lib).not.toMatch(/[\w.]+@[\w-]+\.\w+/);
  });
});
