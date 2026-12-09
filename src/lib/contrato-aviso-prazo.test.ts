/** F3 v2 (t_64a1823a): regra do aviso de vencimento — mesmos marcos da suíte SQL da F1
 * (contrato_aviso_prazo) e dia de São Paulo. 14 casos; o total é conferido no fim. */
import { afterAll, describe, expect, it } from "vitest";
import { avisoDoPrazo, hojeSaoPaulo, resumirAvisos, textoSelo } from "@/lib/contrato-aviso-prazo";

const HOJE = "2026-12-09";
let executados = 0;
const caso = (nome: string, f: () => void) =>
  it(nome, () => {
    executados++;
    f();
  });
afterAll(() => expect(executados).toBe(14));

describe("aviso do prazo final (60/30 dias e vencido)", () => {
  caso("61 dias antes = sem aviso", () => expect(avisoDoPrazo(60, "2027-02-08", HOJE)).toBeNull());
  caso("60 dias antes = 1º aviso", () =>
    expect(avisoDoPrazo(60, "2027-02-07", HOJE)).toBe("aviso_60"),
  );
  caso("31 dias antes = 1º aviso", () =>
    expect(avisoDoPrazo(70, "2027-01-09", HOJE)).toBe("aviso_60"),
  );
  caso("30 dias antes = 2º aviso", () =>
    expect(avisoDoPrazo(70, "2027-01-08", HOJE)).toBe("aviso_30"),
  );
  caso("vence hoje = 2º aviso (ainda não vencido)", () =>
    expect(avisoDoPrazo(60, HOJE, HOJE)).toBe("aviso_30"),
  );
  caso("venceu ontem = vencido (vermelho)", () =>
    expect(avisoDoPrazo(70, "2026-12-08", HOJE)).toBe("vencido"),
  );
  caso("40% e 45% nunca, mesmo com data", () => {
    expect(avisoDoPrazo(40, "2026-12-20", HOJE)).toBeNull();
    expect(avisoDoPrazo(45, "2026-12-01", HOJE)).toBeNull();
  });
  caso("sem percentual nunca", () => expect(avisoDoPrazo(null, "2026-12-20", HOJE)).toBeNull());
  caso("60/70 sem prazo final nunca", () => {
    expect(avisoDoPrazo(60, null, HOJE)).toBeNull();
    expect(avisoDoPrazo(70, undefined, HOJE)).toBeNull();
  });
  caso("data inválida nunca vira aviso", () => {
    expect(avisoDoPrazo(60, "2027-02-30", HOJE)).toBeNull();
    expect(avisoDoPrazo(60, "08/01/2027", HOJE)).toBeNull();
  });
  caso("virada de mês e ano conta dias de calendário", () => {
    expect(avisoDoPrazo(60, "2027-01-30", "2026-12-31")).toBe("aviso_30");
    expect(avisoDoPrazo(60, "2027-01-31", "2026-12-31")).toBe("aviso_60");
    expect(avisoDoPrazo(60, "2027-03-01", "2026-12-31")).toBe("aviso_60");
    expect(avisoDoPrazo(60, "2027-03-02", "2026-12-31")).toBeNull();
  });
  caso("hoje = dia de São Paulo, não de UTC", () => {
    // 02:30 UTC de 10/12 ainda é 23:30 de 09/12 em SP; 03:00 UTC já é 10/12 em SP.
    expect(hojeSaoPaulo(new Date("2026-12-10T02:30:00Z"))).toBe("2026-12-09");
    expect(hojeSaoPaulo(new Date("2026-12-10T03:00:00Z"))).toBe("2026-12-10");
    // Prazo 09/12: às 23:30 de SP ainda vence hoje; à meia-noite de SP já está vencido.
    expect(avisoDoPrazo(70, "2026-12-09", hojeSaoPaulo(new Date("2026-12-10T02:30:00Z")))).toBe(
      "aviso_30",
    );
    expect(avisoDoPrazo(70, "2026-12-09", hojeSaoPaulo(new Date("2026-12-10T03:00:00Z")))).toBe(
      "vencido",
    );
  });
  caso("texto do selo em português simples", () => {
    expect(textoSelo("vencido", "2026-12-08", HOJE)).toBe("Contrato vencido em 08/12/2026");
    expect(textoSelo("aviso_30", HOJE, HOJE)).toBe("Contrato vence hoje");
    expect(textoSelo("aviso_30", "2026-12-10", HOJE)).toBe("Contrato vence amanhã (10/12)");
    expect(textoSelo("aviso_60", "2027-02-07", HOJE)).toBe("Contrato vence em 60 dias (07/02)");
  });
  caso("resumo conta por faixa e ignora quem não é elegível", () => {
    const r = resumirAvisos(
      [
        { user_id: "a", percentual: 70, prazo_final: "2026-12-29" },
        { user_id: "b", percentual: 60, prazo_final: "2027-01-23" },
        { user_id: "c", percentual: 70, prazo_final: "2026-12-08" },
        { user_id: "d", percentual: 60, prazo_final: "2027-06-01" },
        { user_id: "e", percentual: 70, prazo_final: "2026-12-01" },
      ],
      HOJE,
      (id) => id !== "e",
    );
    expect(r).toEqual({ aviso_60: 1, aviso_30: 1, vencido: 1, total: 3 });
  });
});
