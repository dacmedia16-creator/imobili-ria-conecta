import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codigoDaLocacao, codigoInternoLocacao } from "./locacao-codigo";
import { lerLocacao } from "./locacao";
import { nomeArquivoPacote } from "./locacao-pacote-pdf";

// t_161120ca — Decisão de Denis (03/12, tópico 6238): igual à venda, o nome da locação é o ID do imóvel que o
// corretor digita; LOC-0000 é o código interno e só aparece quando o ID está vazio.
const V = "20270206120000";
const migration = readFileSync(
  new URL(`../../supabase/migrations/${V}_locacao_codigo_imovel.sql`, import.meta.url),
  "utf8",
);
const rollback = readFileSync(
  new URL(`../../supabase/rollback/${V}_locacao_codigo_imovel.rollback.sql`, import.meta.url),
  "utf8",
);
const FUNCOES = [
  "locacao_avisos_reservar",
  "locacao_fin_ct_json",
  "locacao_fin_painel",
  "locacao_final_reservar",
  "locacao_final_ver",
  "locacao_json",
  "locacao_pacote_preparar",
  "locacao_parceiros_pagar",
];

describe("codigoDaLocacao (nome mostrado da locação)", () => {
  it("com ID do imóvel → mostra o ID", () => {
    expect(codigoDaLocacao("630590123-45", 27)).toBe("630590123-45");
    expect(codigoDaLocacao("  AP0042  ", 27)).toBe("AP0042");
  });

  it("sem ID do imóvel → mostra LOC-0027", () => {
    expect(codigoDaLocacao("", 27)).toBe("LOC-0027");
    expect(codigoDaLocacao("   ", 27)).toBe("LOC-0027");
    expect(codigoDaLocacao(null, 27)).toBe("LOC-0027");
    expect(codigoDaLocacao(undefined, "27")).toBe("LOC-0027");
  });

  it("código interno não corta número grande e cai em 'LOC' sem número", () => {
    expect(codigoInternoLocacao(1)).toBe("LOC-0001");
    expect(codigoInternoLocacao(12345)).toBe("LOC-12345");
    expect(codigoInternoLocacao(null)).toBe("LOC");
    expect(codigoDaLocacao("", null)).toBe("LOC");
  });
});

describe("lerLocacao usa a mesma regra (lista e detalhe)", () => {
  it("com ID: codigo = ID e o interno continua LOC-0027", () => {
    const l = lerLocacao({ numero: 27, codigo: "LOC-0027", ficha: { imovel_id: "AP-103" } });
    expect(l.codigo).toBe("AP-103");
    expect(l.codigoInterno).toBe("LOC-0027");
  });

  it("sem ID: codigo = LOC-0027", () => {
    const l = lerLocacao({ numero: 27, codigo: "LOC-0027", ficha: {} });
    expect(l.codigo).toBe("LOC-0027");
    expect(l.codigoInterno).toBe("LOC-0027");
  });

  it("lista (sem ficha, locacao_lista tira): usa o codigo que o banco montou", () => {
    expect(lerLocacao({ numero: 27, codigo: "AP-103" }).codigo).toBe("AP-103");
    expect(lerLocacao({ numero: 27, codigo: "LOC-0027" }).codigo).toBe("LOC-0027");
    expect(lerLocacao({ numero: 27 }).codigo).toBe("LOC-0027");
  });

  it("sem numero (RPC antiga): mantém o codigo que o banco mandou", () => {
    expect(lerLocacao({ codigo: "X9" }).codigo).toBe("X9");
    expect(lerLocacao({}).codigo).toBe("LOC");
  });
});

describe("nome do arquivo do pacote com ID do imóvel", () => {
  it("ID só com caracteres removidos não gera nome vazio", () => {
    expect(nomeArquivoPacote("AP 42/B")).toBe("pacote-administradora-AP42B.pdf");
    expect(nomeArquivoPacote("ÁÉ")).toBe("pacote-administradora-LOC.pdf");
  });
});

describe(`migration ${V}: função SQL única locacao_codigo`, () => {
  it("define public.locacao_codigo(numero, ficha) com a mesma regra do TS", () => {
    const f = migration.slice(migration.indexOf("FUNCTION public.locacao_codigo("));
    expect(f).toMatch(/nullif\(btrim\(_ficha->>'imovel_id'\), ''\)/);
    expect(f).toContain("'LOC-' || lpad(_numero::text, greatest(4, length(_numero::text)), '0')");
  });

  it("as 8 funções que mostram o código passam a usar locacao_codigo e não montam mais 'LOC-' sozinhas", () => {
    for (const fn of FUNCOES) {
      const ini = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
      expect(ini, fn).toBeGreaterThan(-1);
      const fim = migration.indexOf("$function$;", migration.indexOf("$function$", ini) + 10);
      const corpo = migration.slice(ini, fim);
      expect(corpo, fn).toContain("public.locacao_codigo(");
      expect(corpo, fn).not.toContain("'LOC-'");
    }
    // Só a função nova monta o prefixo.
    expect(migration.match(/'LOC-'/g)?.length).toBe(1);
  });

  it("não muda numero, chave nem arquivos: fora dos corpos de função, nenhum UPDATE/DELETE/ALTER/INSERT", () => {
    const fora = migration.replace(/\$function\$[\s\S]*?\$function\$/g, "");
    expect(fora).not.toMatch(/\b(UPDATE|DELETE\s+FROM|ALTER\s+TABLE|INSERT\s+INTO|DROP)\b/i);
  });

  it("corpo de cada função = produção com UMA troca (rollback sem locacao_codigo, migration sem 'LOC-')", () => {
    const corpos = (sql: string) =>
      [...sql.matchAll(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$;/g)].map((m) => m[0]);
    const novos = corpos(migration);
    const antigos = corpos(rollback);
    expect(novos).toHaveLength(8);
    expect(antigos).toHaveLength(8);
    novos.forEach((novo, i) => {
      const volta = novo.replace(
        /public\.locacao_codigo\((_?l)\.numero, \1\.ficha\)/,
        (_m, a) => `'LOC-' || lpad(${a}.numero::text, 4, '0')`,
      );
      expect(volta).toBe(antigos[i]);
    });
  });

  it("rollback recria as 8 funções com 'LOC-' e apaga locacao_codigo", () => {
    for (const fn of FUNCOES) {
      expect(rollback, fn).toContain(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    }
    expect(rollback.match(/'LOC-' \|\| lpad\(/g)?.length).toBe(8);
    expect(rollback).toMatch(/DROP FUNCTION public\.locacao_codigo\(bigint, jsonb\)/);
    expect(rollback).not.toContain("public.locacao_codigo(_");
  });
});
