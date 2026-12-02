import { describe, expect, it } from "vitest";
import { mensagemFalhasSalvar, salvarBlocosIndependentes } from "./salvar-ocorrencia-blocos";

// Erro t_99648bc1 (venda 630591114-49): o × de uma linha manual de comissão só some da tela; o
// apagamento real acontece no salvamento da aba. O salvamento gravava primeiro os dados da
// Ocorrência e PARAVA no primeiro erro (ex.: previsão da parcela 1 incompleta) — o delete da linha
// nunca era enviado e, ao recarregar, a linha "apagada" voltava. A mensagem falava só da parcela.

describe("salvarBlocosIndependentes", () => {
  it("erro nos dados da Ocorrência não impede apagar/gravar as comissões", async () => {
    const chamadas: string[] = [];
    const r = await salvarBlocosIndependentes([
      {
        bloco: "ocorrencia",
        executar: async () => {
          chamadas.push("ocorrencia");
          return "A previsão da parcela 1 precisa ter data, valor maior que zero e forma de recebimento.";
        },
      },
      {
        bloco: "comissoes",
        executar: async () => {
          chamadas.push("comissoes");
          return null;
        },
      },
    ]);
    expect(chamadas).toEqual(["ocorrencia", "comissoes"]);
    expect(r.salvos).toEqual(["comissoes"]);
    expect(r.falhas).toEqual([
      {
        bloco: "ocorrencia",
        erro: "A previsão da parcela 1 precisa ter data, valor maior que zero e forma de recebimento.",
      },
    ]);
  });

  it("exceção inesperada num bloco vira falha daquele bloco, sem derrubar os outros", async () => {
    const r = await salvarBlocosIndependentes([
      {
        bloco: "comissoes",
        executar: async () => {
          throw new Error("rede caiu");
        },
      },
      { bloco: "parcerias", executar: async () => null },
    ]);
    expect(r.salvos).toEqual(["parcerias"]);
    expect(r.falhas).toEqual([{ bloco: "comissoes", erro: "rede caiu" }]);
  });

  it("tudo certo: nenhuma falha", async () => {
    const r = await salvarBlocosIndependentes([
      { bloco: "ocorrencia", executar: async () => null },
      { bloco: "comissoes", executar: async () => null },
    ]);
    expect(r.falhas).toEqual([]);
    expect(r.salvos).toEqual(["ocorrencia", "comissoes"]);
  });
});

describe("mensagemFalhasSalvar", () => {
  it("diz qual parte falhou e o que foi salvo mesmo assim", () => {
    const msg = mensagemFalhasSalvar(
      [{ bloco: "ocorrencia", erro: "A previsão da parcela 1 está incompleta." }],
      ["comissoes"],
    );
    expect(msg).toContain("Dados da Ocorrência não foram salvos");
    expect(msg).toContain("A previsão da parcela 1 está incompleta.");
    expect(msg).toContain("Comissões foram salvas");
  });

  it("sem falhas devolve null", () => {
    expect(mensagemFalhasSalvar([], ["comissoes"])).toBeNull();
  });
});
