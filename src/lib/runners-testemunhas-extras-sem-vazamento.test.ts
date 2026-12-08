// Regressão (t_e0053841, revisão 3): os runners SQL do #545 só podem imprimir códigos e contagens.
// Um erro do PostgreSQL pode trazer dado pessoal em ERROR/DETAIL/CONTEXT/LINE; por isso, na falha, nenhum
// texto vindo do banco pode aparecer em stdout NEM em stderr, e o runner tem de sair != 0.
// Usa um psql FALSO (supabase/tests/fake-psql-marcador.sh) com marcador sintético; não toca em banco.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FAKE = path.join(ROOT, "supabase/tests/fake-psql-marcador.sh");
const RUNNERS = [
  "run-captacao-testemunhas-extras.sh",
  "run-captacao-testemunhas-extras-sequencia.sh",
  "run-captacao-testemunhas-extras-dados.sh",
  "run-captacao-testemunhas-extras-concorrencia.sh",
];
const MARCADOR = "MARCADOR_SINTETICO_7f3a9c_NAO_PODE_VAZAR";
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "runner-vaz-"));
chmodSync(FAKE, 0o755);
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

function rodar(runner: string, modo: "falha" | "rc0") {
  return spawnSync("bash", [path.join(ROOT, "supabase/tests", runner)], {
    env: {
      ...process.env,
      PSQL: `bash ${FAKE}`,
      MARCADOR,
      FAKE_MODO: modo,
      TMPDIR: TMP,
      DEPURAR: "1",
    },
    encoding: "utf8",
    timeout: 120000,
  });
}

describe("runners das testemunhas extras não vazam texto do banco", () => {
  for (const runner of RUNNERS) {
    for (const modo of ["falha", "rc0"] as const) {
      it(`${runner} (${modo}): sai != 0 e o marcador não aparece em stdout/stderr`, () => {
        const r = rodar(runner, modo);
        expect(r.error).toBeUndefined();
        expect(r.status).not.toBe(0);
        expect(r.stdout).not.toContain(MARCADOR);
        expect(r.stderr).not.toContain(MARCADOR);
        // Nenhuma linha crua do psql, mesmo sem o marcador.
        expect(`${r.stdout}\n${r.stderr}`).not.toMatch(
          /(^|\n)(psql:|ERROR|DETAIL|CONTEXT|LINE \d|HINT)/,
        );
      }, 150000);
    }
  }
});
