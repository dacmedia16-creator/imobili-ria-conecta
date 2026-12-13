// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

// A suíte SQL prova os efeitos; aqui travamos a ordem antes até da medição do envio.
it("confere documentos da manual antes do Plano, do envio e da aprovação automática", () => {
  const dir = "supabase/migrations";
  const sql = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .reverse()
    .map((name) => readFileSync(`${dir}/${name}`, "utf8"))
    .find((text) => text.includes("CREATE OR REPLACE FUNCTION public.exclusive_transition("))!;
  const manual = sql.split("IF _action = 'enviar' AND _c.manual THEN")[1].split("ELSIF")[0];
  expect(manual).toMatch(
    /kind='assinado'[\s\S]+exclusive_documentos_faltantes\(_id\)[\s\S]+RAISE EXCEPTION 'Anexe os documentos que faltam antes de enviar:[\s\S]+exclusive_plano_ok[\s\S]+UPDATE public.exclusive_captures[\s\S]+exclusive_auto_registrar[\s\S]+exclusive_aprovar_auto\(_id, 'manual'\)/,
  );
});

it("o ensaio usa o corpo exato da F2 sem efetivar a transação", () => {
  const migration = readFileSync(
    "supabase/migrations/20270426120000_captacao_manual_documentos.sql",
    "utf8",
  );
  const ensaio = readFileSync("supabase/tests/captacao-manual-documentos-roteiro.sql", "utf8");
  const limites = /^(?:BEGIN|COMMIT|ROLLBACK);$/gm;
  expect(migration.match(limites)).toEqual(["BEGIN;", "COMMIT;"]);
  expect(ensaio.match(limites)).toEqual(["BEGIN;", "ROLLBACK;"]);
  expect(
    ensaio.split("-- início do corpo conferido")[1].split("-- fim do corpo conferido")[0].trim(),
  ).toBe(migration.split("BEGIN;\n")[1].split("\nCOMMIT;")[0].trim());
});
