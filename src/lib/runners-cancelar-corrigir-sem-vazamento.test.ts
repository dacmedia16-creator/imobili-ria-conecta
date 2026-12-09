// Regressão (t_56fe674e, revisão 3): os 3 runners SQL do "Cancelar envio e corrigir" só podem imprimir códigos
// e contagens. Um erro do PostgreSQL pode trazer dado de cliente em ERROR/DETAIL/CONTEXT/LINE; por isso, em
// qualquer fronteira (preflight, fixture, sessões, consultas pós-teste, limpeza, suíte e sequência), nenhum
// texto vindo do banco pode aparecer em stdout NEM em stderr, e o runner tem de sair != 0 quando algo falha.
// Usa um psql FALSO (supabase/tests/fake-psql-cancelar-corrigir.sh) com marcador sintético; não toca em banco.
import { spawnSync } from "node:child_process";
import fs, { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FAKE = path.join(ROOT, "supabase/tests/fake-psql-cancelar-corrigir.sh");
const MARCADOR = "MARCADOR_SINTETICO_t56_NAO_PODE_VAZAR";
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "runner-t56-"));
chmodSync(FAKE, 0o755);
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
// Log das etapas que o psql falso reconheceu na última execução (zerado a cada rodar()).
const LOG = path.join(TMP, "etapas.log");

type Modo = "falha" | "rc0" | "valor" | "ruido";
function rodar(runner: string, falhar: string, modo: Modo) {
  const psql = `bash ${FAKE}`;
  fs.writeFileSync(LOG, "");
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
      FAKE_LOG: LOG,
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
// Teardown obrigatório (limpeza da fixture e rollback da migration): falha em qualquer um tem de sair != 0,
// sem imprimir OK e sem vazar texto do banco.
const TEARDOWN: Array<[string, string]> = [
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

  for (const [runner, fronteira] of TEARDOWN) {
    for (const modo of ["falha", "rc0"] as const) {
      it(`${runner} @ ${fronteira} (${modo}): teardown falhou -> sai != 0, sem OK e sem vazar`, () => {
        const res = rodar(runner, fronteira, modo);
        semVazamento(res);
        expect(res.status).not.toBe(0);
        expect(res.stdout).not.toMatch(/^OK: /m);
        expect(res.stdout).toContain(
          fronteira === "limpeza"
            ? "ERRO: limpeza_fixture_falhou"
            : "ERRO: rollback_migration_falhou",
        );
      });
    }
    // Limpeza/rollback não leem valor: "valor" e "ruido" só não podem vazar (e o caminho segue verde).
    for (const modo of ["valor", "ruido"] as const) {
      it(`${runner} @ ${fronteira} (${modo}): marcador não aparece`, () => {
        const res = rodar(runner, fronteira, modo);
        semVazamento(res);
        expect(res.status).toBe(0);
      });
    }
  }

  it("concorrência: falha na limpeza NÃO impede o rollback da migration", () => {
    const res = rodar(CONC, "limpeza", "falha");
    expect(res.status).not.toBe(0);
    expect(res.stdout).not.toContain("rollback_migration_falhou");
    expect(fs.readFileSync(LOG, "utf8")).toMatch(/^limpeza$[\s\S]*^rollback_mig$/m);
  });

  it("concorrência: falha anterior (s1) é preservada e o teardown ainda roda", () => {
    const res = rodar(CONC, "s1", "falha");
    semVazamento(res);
    expect(res.status).toBe(1);
    expect(fs.readFileSync(LOG, "utf8")).toMatch(/^limpeza$[\s\S]*^rollback_mig$/m);
  });

  // Revisão 5: o SQL de rollback é preparado e validado ANTES de aplicar a migration. Numa cópia do runner sem
  // rollback utilizável, ele sai != 0 com código fixo, sem OK, sem vazar e SEM enviar nada ao cliente SQL.
  const RB_REL = "supabase/rollback/20270326120000_captacao_cancelar_corrigir.sql";
  const MIG_REL = "supabase/migrations/20270326120000_captacao_cancelar_corrigir.sql";
  const CASOS_RB: Array<[string, (dest: string) => void]> = [
    ["ausente", () => {}],
    ["vazio", (d) => fs.writeFileSync(d, "")],
    ["só BEGIN/COMMIT", (d) => fs.writeFileSync(d, "BEGIN;\n\nCOMMIT;\n")],
    ["inacessível (é um diretório)", (d) => fs.mkdirSync(d)],
  ];
  for (const [nome, preparar] of CASOS_RB) {
    it(`concorrência: rollback ${nome} -> sai != 0, sem OK, sem vazar e sem chamar o psql`, () => {
      const copia = mkdtempSync(path.join(TMP, "copia-"));
      fs.mkdirSync(path.join(copia, "supabase/tests"), { recursive: true });
      fs.mkdirSync(path.join(copia, "supabase/migrations"), { recursive: true });
      fs.mkdirSync(path.join(copia, "supabase/rollback"), { recursive: true });
      fs.copyFileSync(
        path.join(ROOT, "supabase/tests", CONC),
        path.join(copia, "supabase/tests", CONC),
      );
      fs.copyFileSync(path.join(ROOT, MIG_REL), path.join(copia, MIG_REL));
      preparar(path.join(copia, RB_REL));
      const psql = `bash ${FAKE}`;
      fs.writeFileSync(LOG, "");
      const res = spawnSync("bash", [path.join(copia, "supabase/tests", CONC)], {
        env: {
          ...process.env,
          PSQL_CONC: psql,
          MARCADOR,
          FAKE_FALHAR: "",
          FAKE_MODO: "falha",
          FAKE_LOG: LOG,
          TMPDIR: TMP,
        },
        encoding: "utf8",
        timeout: 60000,
      });
      semVazamento(res);
      expect(res.status).toBe(5);
      expect(res.stdout).toContain("ERRO: rollback_sql_indisponivel");
      expect(res.stdout).not.toMatch(/^OK: /m);
      expect(fs.readFileSync(LOG, "utf8").trim()).toBe("");
    });
  }

  it("concorrência: rollback extenso e válido não é recusado pelo preflight", () => {
    const copia = mkdtempSync(path.join(TMP, "copia-grande-"));
    fs.mkdirSync(path.join(copia, "supabase/tests"), { recursive: true });
    fs.mkdirSync(path.join(copia, "supabase/migrations"), { recursive: true });
    fs.mkdirSync(path.join(copia, "supabase/rollback"), { recursive: true });
    fs.copyFileSync(
      path.join(ROOT, "supabase/tests", CONC),
      path.join(copia, "supabase/tests", CONC),
    );
    fs.copyFileSync(path.join(ROOT, MIG_REL), path.join(copia, MIG_REL));
    // grep -q encerrava cedo sob pipefail: printf recebia SIGPIPE em um rollback grande.
    fs.writeFileSync(
      path.join(copia, RB_REL),
      `BEGIN;\nSELECT 1;\n-- ${"x".repeat(1_000_000)}\nCOMMIT;\n`,
    );
    fs.writeFileSync(LOG, "");
    const res = spawnSync("bash", [path.join(copia, "supabase/tests", CONC)], {
      env: {
        ...process.env,
        PSQL_CONC: `bash ${FAKE}`,
        MARCADOR,
        FAKE_FALHAR: "",
        FAKE_MODO: "falha",
        FAKE_LOG: LOG,
        TMPDIR: TMP,
      },
      encoding: "utf8",
      timeout: 60000,
    });
    semVazamento(res);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/^OK: /m);
  });

  it("fake-psql classifica cada chamada do runner de concorrência sem ambiguidade", () => {
    const res = rodar(CONC, "", "falha");
    expect(res.status).toBe(0);
    const etapas = fs.readFileSync(LOG, "utf8").trim().split("\n").sort();
    expect(etapas).toEqual(
      [
        "envelope",
        "fixture",
        "limpeza",
        "pos_envio",
        "pos_hist",
        "pos_status",
        "pre_fixture",
        "pre_funcao",
        "pre_marca",
        "rollback_mig",
        "s1",
        "s2",
      ].sort(),
    );
  });
});
