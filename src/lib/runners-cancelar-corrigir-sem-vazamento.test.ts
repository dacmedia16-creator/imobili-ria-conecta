// Regressão (t_56fe674e, revisão 3): os 3 runners SQL do "Cancelar envio e corrigir" só podem imprimir códigos
// e contagens. Um erro do PostgreSQL pode trazer dado de cliente em ERROR/DETAIL/CONTEXT/LINE; por isso, em
// qualquer fronteira (preflight, fixture, sessões, consultas pós-teste, limpeza, suíte e sequência), nenhum
// texto vindo do banco pode aparecer em stdout NEM em stderr, e o runner tem de sair != 0 quando algo falha.
// Usa um psql FALSO (supabase/tests/fake-psql-cancelar-corrigir.sh) com marcador sintético; não toca em banco.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FAKE = path.join(ROOT, "supabase/tests/fake-psql-cancelar-corrigir.sh");
const MARCADOR = "MARCADOR_SINTETICO_t56_NAO_PODE_VAZAR";
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "runner-t56-"));
chmodSync(FAKE, 0o755);
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

type Modo = "falha" | "rc0" | "valor" | "ruido";
function rodar(runner: string, falhar: string, modo: Modo) {
  const psql = `bash ${FAKE}`;
  return spawnSync("bash", [path.join(ROOT, "supabase/tests", runner)], {
    env: {
      ...process.env,
      PSQL: psql,
      PSQL_CONC: psql,
      F1_MIG: "/dev/null",
      F1_RB: "/dev/null",
      MARCADOR,
      FAKE_FALHAR: falhar,
      FAKE_MODO: modo,
      TMPDIR: TMP,
      DEPURAR: "1",
    },
    encoding: "utf8",
    timeout: 60000,
  });
}
function semVazamento(r: ReturnType<typeof rodar>) {
  expect(r.error).toBeUndefined();
  expect(r.stdout).not.toContain(MARCADOR);
  expect(r.stderr).not.toContain(MARCADOR);
  expect(r.stderr).toBe("");
  // Nenhuma linha crua do psql, mesmo sem o marcador.
  expect(`${r.stdout}\n${r.stderr}`).not.toMatch(
    /(^|\n)\s*(psql:|ERROR|DETAIL|CONTEXT|LINE \d|HINT|NOTICE|WARNING)/,
  );
}

const PRINCIPAL = "run-clicksign-cancelar-corrigir.sh";
const SEQUENCIA = "run-clicksign-cancelar-corrigir-sequencia.sh";
const CONC = "run-clicksign-cancelar-corrigir-concorrencia.sh";
// Fronteiras cobertas: cada chamada ao psql de cada runner.
const FRONTEIRAS: Array<[string, string]> = [
  [PRINCIPAL, "suite"],
  [SEQUENCIA, "sequencia"],
  [CONC, "pre_marca"],
  [CONC, "pre_funcao"],
  [CONC, "pre_fixture"],
  [CONC, "fixture"],
  [CONC, "envelope"],
  [CONC, "s1"],
  [CONC, "s2"],
  [CONC, "pos_hist"],
  [CONC, "pos_status"],
  [CONC, "pos_envio"],
];
// Limpeza e rollback da migration rodam no trap: o runner já passou, mas a saída deles também não pode vazar.
const SO_NO_FIM: Array<[string, string]> = [
  [CONC, "limpeza"],
  [CONC, "rollback_mig"],
];

describe("runners do Cancelar envio e corrigir não vazam texto do banco", () => {
  for (const r of [PRINCIPAL, SEQUENCIA, CONC]) {
    it(`${r}: controle — caminho feliz sai 0 e só imprime códigos/contagens`, () => {
      const res = rodar(r, "", "falha");
      semVazamento(res);
      expect(res.status).toBe(0);
      expect(res.stdout).toMatch(/^OK: /m);
    });
  }

  for (const [runner, fronteira] of FRONTEIRAS) {
    for (const modo of ["falha", "rc0", "valor"] as const) {
      it(`${runner} @ ${fronteira} (${modo}): sai != 0 e o marcador não aparece`, () => {
        const res = rodar(runner, fronteira, modo);
        semVazamento(res);
        // "valor" troca o valor lido pelo marcador; a fixture não lê valor nenhum (só grava), então ali
        // basta não vazar. Nas demais fronteiras, valor fora da lista branca reprova o runner.
        if (!(modo === "valor" && fronteira === "fixture")) expect(res.status).not.toBe(0);
      });
    }
    it(`${runner} @ ${fronteira} (ruido): linhas extras com o marcador ficam fora da tela`, () => {
      const res = rodar(runner, fronteira, "ruido");
      semVazamento(res);
    });
  }

  for (const [runner, fronteira] of SO_NO_FIM) {
    for (const modo of ["falha", "rc0", "valor", "ruido"] as const) {
      it(`${runner} @ ${fronteira} (${modo}): marcador não aparece`, () => {
        const res = rodar(runner, fronteira, modo);
        semVazamento(res);
      });
    }
  }
});
