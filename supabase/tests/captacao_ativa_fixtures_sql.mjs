#!/usr/bin/env node
// Converte src/lib/captacao-ativa.fixtures.json (as MESMAS fixtures do vitest) em SQL: tabela temporária _fx.
// Usado por run-captacao-ativa.sh. Não acessa banco.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fx = JSON.parse(readFileSync(path.join(raiz, "src/lib/captacao-ativa.fixtures.json"), "utf8"));
const q = (v) => (v === null || v === undefined ? "NULL" : `'${String(v).replace(/'/g, "''")}'`);
const arr = (a) => `ARRAY[${a.map(q).join(",")}]::text[]`;
const linhas = fx.casos.map(
  (c, i) =>
    `(${i + 1}, ${q(c.nome)}, ${q(c.status)}, ${c.signed === null ? "NULL" : c.signed}, ${q(c.prazo)}, ${arr(c.vendas)}, ` +
    `${!!c.arquivada}, ${!!c.descartada}, ${!!c.finalizada}, ${c.ativa})`,
);
console.log(
  "CREATE TEMP TABLE _fx (n int, nome text, status text, signed int, prazo text, vendas text[], arquivada boolean,\n" +
    "  descartada boolean, finalizada boolean, ativa boolean);",
);
console.log(`INSERT INTO _fx VALUES\n  ${linhas.join(",\n  ")};`);
