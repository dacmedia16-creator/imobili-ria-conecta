import { describe, expect, it } from "vitest";
import { linkPasse } from "./porta-sistemas";

// t_2dcee9f9 (decisão 8): só o clique em "Meus sistemas" pede o passe com via=adm;
// a Conta MAX assina esse sinal e Estudo/Visita aplicam a trava SÓ com ele.
describe("linkPasse (porta do ADM)", () => {
  it("pede o passe da Conta MAX marcado com via=adm", () => {
    const u = new URL(linkPasse("estudo-mercado-max"));
    expect(u.pathname).toBe("/bridge/estudo-mercado-max");
    expect(u.searchParams.get("via")).toBe("adm");
  });
});
