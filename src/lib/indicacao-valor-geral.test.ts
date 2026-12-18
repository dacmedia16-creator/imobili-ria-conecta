// Cartão t_a2289484 — indicação sai do valor geral (só vendas novas). Paridade com calcular_distribuicao_venda
// (suíte SQL supabase/tests/indicador-valor-geral): caso-modelo bruto 15.000, captador 2.936,25, indicador 978,75.
import { describe, expect, it } from "vitest";
import { quebrarComissao, visaoCorretor } from "./metas-2027/comissao";
import { commissionOverview } from "./sale-commission-overview";
import type { SaleRow } from "./database.types";

const sale = {
  valor_total_comissao: 15000,
  corretor_captador: "Captadora",
  corretor_vendedor: "Vendedor",
  indicador_captador: "Indicador",
} as SaleRow;

describe("indicação sai do valor geral — venda nova (regra_indicador = imobiliaria)", () => {
  it("(a) corretor recebe a comissão cheia e o saldo da imobiliária cai o indicador", () => {
    // SQL: liquido_captador 2936,25 (sem indicador); saldo 9127,50 − 978,75 = 8148,75; soma = bruto.
    const dist = {
      comissao_bruta: 15000,
      regra_indicador: "imobiliaria" as const,
      liquido_captador: 2936.25,
      liquido_vendedor: 2936.25,
      indicador_captador: 978.75,
      saldo_liquido_imobiliaria: 8148.75,
    };
    const r = commissionOverview(sale, dist, []);
    expect(r.difference).toBe(0);
    const captador = r.lines.find((l) => l.label.startsWith("Captador"));
    expect(captador?.value).toBe(2936.25);
    expect(r.lines.find((l) => l.label.startsWith("Imobiliária"))?.value).toBe(8148.75);
  });

  it("(a) quebra do corretor não desconta o indicador de novo", () => {
    const q = quebrarComissao({
      bruta: 5872.5,
      imobiliaria: 0,
      indicador: 978.75,
      extras: 0,
      regraIndicador: "imobiliaria",
    });
    expect(q.corretor).toBe(5872.5);
    expect(visaoCorretor(q).descontadoDeVoce).toEqual({ indicador: 0, extras: 0, total: 0 });
  });

  it("(a) extras do lado continuam descontados do corretor", () => {
    const q = quebrarComissao({
      bruta: 2936.25,
      imobiliaria: 0,
      indicador: 978.75,
      extras: 100,
      regraIndicador: "imobiliaria",
    });
    expect(q.corretor).toBe(2836.25);
    expect(visaoCorretor(q).descontadoDeVoce).toEqual({ indicador: 0, extras: 100, total: 100 });
  });
});

describe("venda antiga (regra_indicador = corretor) — idêntica ao atual", () => {
  it("(b) indicador continua descontado do corretor", () => {
    const q = quebrarComissao({
      bruta: 2936.25,
      imobiliaria: 0,
      indicador: 978.75,
      extras: 0,
      regraIndicador: "corretor",
    });
    expect(q.corretor).toBe(1957.5);
    expect(visaoCorretor(q).descontadoDeVoce).toEqual({
      indicador: 978.75,
      extras: 0,
      total: 978.75,
    });
  });

  it("(b) sem a marca da regra (dado antigo) assume 'corretor'", () => {
    const q = quebrarComissao({ bruta: 2936.25, imobiliaria: 0, indicador: 978.75, extras: 0 });
    expect(q.corretor).toBe(1957.5);
    expect(q.regraIndicador).toBeUndefined();
  });

  it("(b) divisão completa da venda antiga fecha com o bruto", () => {
    const r = commissionOverview(
      sale,
      {
        comissao_bruta: 15000,
        regra_indicador: "corretor",
        liquido_captador: 1957.5,
        liquido_vendedor: 2936.25,
        indicador_captador: 978.75,
        saldo_liquido_imobiliaria: 9127.5,
      },
      [],
    );
    expect(r.difference).toBe(0);
  });
});
