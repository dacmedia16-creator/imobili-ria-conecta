import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atalhosSistemasMenu, SISTEMAS_PORTA, sistemaDisponivel } from "./porta-sistemas";

// t_84e7b953 (Denis 30/11): Estudo de Mercado, Visita MAX e Academia logo abaixo de "Meus sistemas"
// no menu lateral, com a MESMA regra e o MESMO link (passe via=adm, mesma aba) dos cartões.
describe("atalhos de sistemas no menu lateral", () => {
  it("ordem Estudo de Mercado, Visita MAX, Academia, com os ícones dos cartões", () => {
    const a = atalhosSistemasMenu(new Set(["estudo", "visita", "academia"]));
    expect(a.map((x) => x.label)).toEqual(["Estudo de Mercado", "Visita MAX", "Academia"]);
    expect(a.map((x) => x.icon)).toEqual([
      "/hub/app/estudo.svg",
      "/hub/app/visita.svg",
      "/hub/app/academia.svg",
    ]);
  });

  it("sistema ligado abre pelo passe da Conta MAX com via=adm", () => {
    const [estudo, visita] = atalhosSistemasMenu(new Set(["estudo", "visita"]));
    expect(new URL(estudo.href!).pathname).toBe("/bridge/estudo-mercado-max");
    expect(new URL(estudo.href!).searchParams.get("via")).toBe("adm");
    expect(new URL(visita.href!).pathname).toBe("/bridge/visita-max");
  });

  it("Academia desligada (hoje) fica sem link = 'em breve'", () => {
    const a = atalhosSistemasMenu(new Set(["estudo", "visita"]));
    expect(a[2]).toMatchObject({ id: "academia", href: null });
  });

  it("segue exatamente a regra dos cartões (inclusive carregando/erro = sem link)", () => {
    for (const ligados of [null, new Set<string>(), new Set(["estudo"]), new Set(["academia"])]) {
      for (const at of atalhosSistemasMenu(ligados)) {
        const cartao = SISTEMAS_PORTA.find((s) => s.id === at.id)!;
        expect(at.href !== null).toBe(sistemaDisponivel(cartao, ligados, false));
      }
    }
  });

  it("menu do computador e gaveta do celular recebem os atalhos; link na mesma aba", () => {
    const shell = readFileSync(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
    expect(shell.match(/atalhosSistemas=\{atalhosSistemas\}/g)).toHaveLength(2);
    const comp = readFileSync(
      new URL("../components/AtalhosSistemasMenu.tsx", import.meta.url),
      "utf8",
    );
    expect(comp).not.toMatch(/target=/);
    expect(comp).toMatch(/em breve/);
  });
});
