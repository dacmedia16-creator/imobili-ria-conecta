import { describe, expect, it } from "vitest";
import { consultarTodasLinhas, consultarTodasPorChave } from "@/lib/consulta-paginada";
import { montarListaBancaria } from "@/lib/dados-pagamento";

// t_c5e5da08 (devolução 1): com offset, se um cadastro ANTES do corte sai e outro DEPOIS entra entre
// as páginas, o total e as chaves únicas batem, mas uma pessoa intocada some e vira "Sem cadastro".
// A leitura por chave (`> última chave`) não desloca o corte. Dados 100% sintéticos.
const ids = Array.from({ length: 1051 }, (_, i) => String(i).padStart(4, "0"));
const perfis = ids.map((id) => ({ id, nome: `Pessoa ${id}` }));
const cad = (user_id: string) => ({ user_id, recebe_pela_imobiliaria: false, conta: "123-4" });
const antes = ids.slice(0, -1).map(cad);
const depois = ids.slice(1).map(cad);
const ALVO = ids[500];
type Cad = ReturnType<typeof cad>;

/** "Banco" por chave: devolve as linhas com user_id > depoisDe, em ordem, até `n`. */
const porChave = (fonte: (pagina: number) => Cad[]) => {
  let pagina = 0;
  return async (depoisDe: string | null, n: number) => {
    const linhas = fonte(pagina++).filter((c) => depoisDe === null || c.user_id > depoisDe);
    return { data: linhas.slice(0, n), error: null };
  };
};
const cenarios: [string, (pagina: number) => Cad[]][] = [
  ["controle inicial", () => antes],
  ["controle final", () => depois],
  ["troca entre páginas", (p) => (p === 0 ? antes : depois)],
];

describe("consultarTodasPorChave — troca ao redor do corte não perde o alvo", () => {
  for (const [nome, fonte] of cenarios)
    it(`${nome}: alvo intocado continua com conta`, async () => {
      const lidos = await consultarTodasPorChave(
        "dados bancários",
        (c: Cad) => c.user_id,
        porChave(fonte),
      );
      expect(new Set(lidos.map((c) => c.user_id)).size).toBe(lidos.length);
      const alvo = montarListaBancaria(perfis, lidos).find((p) => p.user_id === ALVO);
      expect(alvo?.situacao).toBe("conta");
    });

  it("controle negativo: o paginador por offset perde o alvo na mesma troca (prova a reprodução)", async () => {
    let pagina = 0;
    const lidos = await consultarTodasLinhas("dados bancários", async (a, b) => {
      const fonte = pagina++ === 0 ? antes : depois;
      return { data: fonte.slice(a, b + 1), count: fonte.length, error: null };
    });
    const alvo = montarListaBancaria(perfis, lidos).find((p) => p.user_id === ALVO);
    expect(alvo?.situacao).toBe("sem_cadastro");
  });

  it("termina só na página vazia (não confia no teto do servidor)", async () => {
    const chamadas: (string | null)[] = [];
    const lidos = await consultarTodasPorChave(
      "x",
      (c: Cad) => c.user_id,
      async (d, n) => {
        chamadas.push(d);
        // servidor com teto menor que o pedido (3 por página)
        return {
          data: antes.filter((c) => d === null || c.user_id > d).slice(0, Math.min(n, 3)),
          error: null,
        };
      },
      5,
    );
    expect(lidos).toHaveLength(1050);
    expect(chamadas.at(-1)).toBe("1049");
  });

  it("erro em qualquer página, timeout repetido, chave fora de ordem ou ausente = exceção", async () => {
    const erro = { message: "falha" };
    let n = 0;
    await expect(
      consultarTodasPorChave(
        "x",
        (c: Cad) => c.user_id,
        async (d) =>
          ++n === 2
            ? { data: null, error: erro }
            : { data: antes.filter((c) => !d || c.user_id > d).slice(0, 500), error: null },
      ),
    ).rejects.toThrow(/Dados incompletos \(x\): falha/);
    const T = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(
      consultarTodasPorChave(
        "x",
        (c: Cad) => c.user_id,
        async () => ({ data: null, error: T }),
      ),
    ).rejects.toThrow(/statement timeout/);
    await expect(
      consultarTodasPorChave(
        "x",
        (c: Cad) => c.user_id,
        async (d) => ({
          data: d ? [] : [cad("0002"), cad("0001")],
          error: null,
        }),
      ),
    ).rejects.toThrow(/fora de ordem/);
    await expect(
      consultarTodasPorChave(
        "x",
        (c: { user_id?: string }) => c.user_id,
        async (d) => ({
          data: d ? [] : [{}],
          error: null,
        }),
      ),
    ).rejects.toThrow(/chave ausente/);
  });

  it("um timeout isolado repete a MESMA página uma vez", async () => {
    const pedidos: (string | null)[] = [];
    let n = 0;
    const T = { code: "57014", message: "canceling statement due to statement timeout" };
    const lidos = await consultarTodasPorChave(
      "x",
      (c: Cad) => c.user_id,
      async (d) => {
        pedidos.push(d);
        if (++n === 2) return { data: null, error: T };
        return {
          data: antes
            .slice(0, 4)
            .filter((c) => !d || c.user_id > d)
            .slice(0, 2),
          error: null,
        };
      },
      2,
    );
    expect(lidos.map((c) => c.user_id)).toEqual(["0000", "0001", "0002", "0003"]);
    expect(pedidos).toEqual([null, "0001", "0001", "0003"]);
  });
});
