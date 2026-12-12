// Nota do imóvel F1 — paridade com a maquete aprovada (LEIAME, casos B e C).
// Testes extras, FORA do N = 79 de nota-imovel.test.ts. Só contagens, sem dado pessoal.
import { describe, expect, it } from "vitest";

import { calcularNota, type NotaImovelDados } from "./nota-imovel";

function dados(p: Partial<NotaImovelDados>): NotaImovelDados {
  return {
    capture_id: "00000000-0000-4000-8000-0000000000bc",
    status: "aprovada",
    imovel: null,
    signed_on: "2026-08-24",
    dias_gestao: 0,
    prazo_contrato_dias: 180,
    leads30: 0,
    contatos_portal30: 0,
    contatos_portal_confirmado: false,
    visitas30: 0,
    propostas30: 0,
    plano_pontos_feitos_vencidos: 0,
    plano_pontos_vencidos: 0,
    plano_acoes_vencidas: 0,
    plano_acoes_feitas_vencidas: 0,
    plano_essenciais_atrasadas: 0,
    t3_posicao_preco: null,
    t3_em: null,
    t5_posicionamento: null,
    t5_em: null,
    ...p,
  };
}

describe("Paridade com a maquete (extras, fora do N)", () => {
  it("caso B: 0 visitas, 2 contatos, 110 dias, plano 64/70 (91,4%), T3=2, T5=4 → 16 Boa", () => {
    const r = calcularNota(
      dados({
        dias_gestao: 110,
        contatos_portal30: 2,
        plano_pontos_feitos_vencidos: 64,
        plano_pontos_vencidos: 70,
        plano_acoes_vencidas: 25,
        plano_acoes_feitas_vencidas: 23,
        plano_essenciais_atrasadas: 2,
        t3_posicao_preco: 2,
        t5_posicionamento: 4,
      }),
    );
    expect([r.t1.n, r.t2.n, r.t3.n, r.t4.n, r.t5.n]).toEqual([2, 3, 2, 5, 4]);
    expect(r.t4.pctTexto).toBe("91,4%");
    expect(r).toMatchObject({ total: 16, max: 16, provisoria: false });
    expect(r.faixa?.nome).toBe("Boa");
    expect(r.passos).toEqual([
      "Plano em dia e sem visitas: rever o preço com o proprietário.",
      "Preço acima do mercado: apresentar o Estudo de Mercado MAX ao proprietário.",
    ]);
  });

  it("caso C: 1 visita, 156 dias, plano 0/66, T3=3, T5=3 → 12 Média", () => {
    const r = calcularNota(
      dados({
        signed_on: "2026-07-09",
        dias_gestao: 156,
        contatos_portal30: 5,
        visitas30: 1,
        plano_pontos_vencidos: 66,
        plano_acoes_vencidas: 22,
        plano_essenciais_atrasadas: 22,
        t3_posicao_preco: 3,
        t5_posicionamento: 3,
      }),
    );
    expect([r.t1.n, r.t2.n, r.t3.n, r.t4.n, r.t5.n]).toEqual([3, 2, 3, 1, 3]);
    expect(r).toMatchObject({ total: 12, max: 12, provisoria: false });
    expect(r.faixa?.nome).toBe("Média");
    expect(r.passos).toEqual([
      "A exclusividade vence em 24 dias: preparar a renovação com o proprietário.",
      "Colocar o plano em dia: 22 ações essenciais atrasadas.",
      "Teve visita e nenhuma proposta: levar ao proprietário o retorno das visitas sobre o preço.",
    ]);
  });
});
