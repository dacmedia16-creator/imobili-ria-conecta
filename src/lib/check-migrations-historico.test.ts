// Trava do histórico de migrations (Lote B1, A1-07): scripts/check-migrations-historico.mjs.
// O CI não acessa produção; estes casos usam fixtures (diretório temporário + lista sintética).
import { mkdtempSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sem tipos
import * as trava from "../../scripts/check-migrations-historico.mjs";

const SCRIPT = path.resolve(__dirname, "../../scripts/check-migrations-historico.mjs");

function repoFixture(arquivos: string[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "mig-hist-"));
  for (const a of arquivos) writeFileSync(path.join(dir, a), "select 1;\n");
  return dir;
}

function rodar(dir: string, entrada: string, viaArquivo = false) {
  const args = [SCRIPT, "--dir", dir];
  if (viaArquivo) {
    const arq = path.join(mkdtempSync(path.join(tmpdir(), "mig-lista-")), "lista.txt");
    writeFileSync(arq, entrada);
    args.push(arq);
  }
  return spawnSync(process.execPath, args, {
    input: viaArquivo ? undefined : entrada,
    encoding: "utf8",
  });
}

const BASE = ["20260101000000_a.sql", "20260102000000_b.sql", "20260103000000_c.sql"];
const PROD_OK = "20260101000000|a\n20260102000000|b\n20260103000000|c\n";

describe("check-migrations-historico: CLI (código de saída)", () => {
  it("listas iguais → sai 0 (stdin, formato psql -tA)", () => {
    const r = rodar(repoFixture(BASE), PROD_OK);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("OK");
  });

  it("listas iguais → sai 0 (arquivo JSON da Management API)", () => {
    const json = JSON.stringify([
      { version: "20260101000000", name: "a" },
      { version: "20260102000000", name: "b" },
      { version: "20260103000000", name: "c" },
    ]);
    expect(rodar(repoFixture(BASE), json, true).status).toBe(0);
  });

  it("versão só no repo → sai ≠ 0 e cita a versão", () => {
    const r = rodar(repoFixture([...BASE, "20260104000000_d.sql"]), PROD_OK);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("só no repo");
    expect(r.stderr).toContain("20260104000000");
  });

  it("versão só em produção → sai ≠ 0 e cita a versão", () => {
    const r = rodar(repoFixture(BASE), PROD_OK + "20260105000000|e\n");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("só em produção");
    expect(r.stderr).toContain("20260105000000 e");
  });

  it("name vazio em produção (psql -tA e NULL do JSON) → sai ≠ 0", () => {
    const vazio = "20260101000000|a\n20260102000000|\n20260103000000|c\n";
    const r1 = rodar(repoFixture(BASE), vazio);
    expect(r1.status).not.toBe(0);
    expect(r1.stderr).toContain("name vazio");
    expect(r1.stderr).toContain("20260102000000");
    const json = JSON.stringify([
      { version: "20260101000000", name: "a" },
      { version: "20260102000000", name: null },
      { version: "20260103000000", name: "c" },
    ]);
    expect(rodar(repoFixture(BASE), json, true).status).not.toBe(0);
  });

  it("timestamp duplicado no repo → sai ≠ 0 e lista os dois arquivos", () => {
    const r = rodar(repoFixture([...BASE, "20260102000000_b_outra.sql"]), PROD_OK);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("timestamp duplicado no repo");
    expect(r.stderr).toContain("20260102000000_b_outra.sql");
  });

  it("lista de produção vazia → sai 2 (não passa por engano)", () => {
    expect(rodar(repoFixture(BASE), "").status).toBe(2);
  });
});

describe("check-migrations-historico: funções puras", () => {
  it("lerListaProducao aceita psql alinhado com cabeçalho, tab e CSV", () => {
    const alinhado =
      " version        | name\n----------------+------\n 20260101000000 | a\n 20260102000000 |\n(2 rows)\n";
    expect(trava.lerListaProducao(alinhado)).toEqual([
      { versao: "20260101000000", nome: "a" },
      { versao: "20260102000000", nome: "" },
    ]);
    expect(trava.lerListaProducao("20260101000000\ta\n20260102000000,b\n")).toEqual([
      { versao: "20260101000000", nome: "a" },
      { versao: "20260102000000", nome: "b" },
    ]);
  });

  it("compararHistorico separa cada tipo de problema", () => {
    const repo = [
      { versao: "1".padEnd(14, "0"), nome: "x", arquivo: "10000000000000_x.sql" },
      { versao: "2".padEnd(14, "0"), nome: "y", arquivo: "20000000000000_y.sql" },
      { versao: "2".padEnd(14, "0"), nome: "y2", arquivo: "20000000000000_y2.sql" },
    ];
    const prod = [
      { versao: "10000000000000", nome: "" },
      { versao: "30000000000000", nome: "z" },
    ];
    const r = trava.compararHistorico(repo, prod);
    expect(r.ok).toBe(false);
    expect(r.problemas.nomeVazio).toEqual(["10000000000000"]);
    expect(r.problemas.soRepo.map((i: { versao: string }) => i.versao)).toEqual(["20000000000000"]);
    expect(r.problemas.soProducao).toEqual([{ versao: "30000000000000", nome: "z" }]);
    expect(r.problemas.duplicadaRepo[0].arquivos).toHaveLength(2);
  });

  it("o diretório real supabase/migrations não tem timestamp duplicado", () => {
    const dir = path.resolve(__dirname, "../../supabase/migrations");
    const { itens } = trava.lerMigrationsRepo(dir);
    expect(itens.length).toBe(readdirSync(dir).filter((f) => f.endsWith(".sql")).length);
    const prod = itens.map((i: { versao: string; nome: string }) => ({
      versao: i.versao,
      nome: i.nome,
    }));
    expect(trava.compararHistorico(itens, prod).problemas.duplicadaRepo).toEqual([]);
  });
});
