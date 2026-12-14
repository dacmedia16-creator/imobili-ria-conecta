import { expect, it } from "vitest";
import { FUNIL } from "./crm";

it("etapa 6 da Venda é destino Arquivado sem renomear a perda nos outros funis", () => {
  expect(FUNIL.venda.etapas[5]).toBe("perdido");
  expect(FUNIL.venda.label.perdido).toBe("Arquivado");
  expect(FUNIL.captacao.label.perdido).toBe("Perdido");
  expect(FUNIL.locacao.label.perdido).toBe("Perdido");
});
