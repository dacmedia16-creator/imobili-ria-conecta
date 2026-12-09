// Regressão (t_7729fdfd, revisão 3): o ensaio de concorrência do contrato do corretor v2
// (supabase/tests/corretor_contratos_percentual_concorrencia.py) só pode escrever no banco descartável que ELE
// criou, comprovado por marcador próprio e isolamento (sem rede, sem volume, sem porta). Alvo recusado = ZERO
// chamadas de escrita/limpeza (nenhum psql além do SELECT de pré-condição; nenhum DDL/DML/rollback).
// Usa um docker FALSO (supabase/tests/fake-docker-concorrencia.py); não toca em Docker nem em banco.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(ROOT, "supabase/tests/corretor_contratos_percentual_concorrencia.py");
const FAKE = path.join(ROOT, "supabase/tests/fake-docker-concorrencia.py");
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "conc-guarda-"));
const BIN = path.join(TMP, "bin");
spawnSync("mkdir", ["-p", BIN]);
writeFileSync(path.join(BIN, "docker"), `#!/bin/sh\nexec python3 -I "${FAKE}" "$@"\n`);
chmodSync(path.join(BIN, "docker"), 0o755);
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

type Chamada = { argv: string[]; stdin: string };

function rodar(modo: string, extra: Record<string, string> = {}) {
  const log = path.join(TMP, `${modo}-${Math.random().toString(36).slice(2)}.log`);
  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${BIN}:${process.env.PATH}`,
    FAKE_MODO: modo,
    FAKE_LOG: log,
    ...extra,
  };
  if (!("PSQL_DOCKER" in extra)) delete env.PSQL_DOCKER;
  const r = spawnSync("python3", ["-I", SCRIPT], { env, encoding: "utf8", timeout: 60000 });
  const chamadas: Chamada[] = existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Chamada)
    : [];
  return { r, chamadas };
}

const PRECONDICAO =
  /^SELECT \(SELECT count\(\*\) FROM public\.profiles\) \|\| '\|' \|\| \(to_regclass\('public\.corretor_contratos'\) IS NULL\)::text;$/;
const ESCRITA = /\b(BEGIN|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|GRANT|REVOKE|COMMIT)\b/i;

function escritas(chamadas: Chamada[]) {
  return chamadas.filter((c) => c.argv[0] === "exec" && !PRECONDICAO.test(c.stdin.trim()));
}

describe("ensaio de concorrência: alvo recusado não recebe escrita nem limpeza", () => {
  for (const modo of ["rede", "volume", "porta", "marcador"]) {
    it(`contêiner com ${modo} fora do padrão: recusa antes de qualquer psql`, () => {
      const { r, chamadas } = rodar(modo);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain("FALHA alvo_recusado: isolamento");
      expect(chamadas.filter((c) => c.argv[0] === "exec")).toHaveLength(0);
      expect(chamadas.some((c) => ESCRITA.test(c.stdin))).toBe(false);
      // Só remove o contêiner se o marcador for o desta execução (no modo marcador, não remove nada).
      const rms = chamadas.filter((c) => c.argv[0] === "rm");
      expect(rms).toHaveLength(modo === "marcador" ? 0 : 1);
    });
  }

  it("banco já povoado: só o SELECT de pré-condição, zero DDL/DML/rollback", () => {
    const { r, chamadas } = rodar("ok_povoado");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("FALHA alvo_recusado: banco_nao_vazio");
    const execs = chamadas.filter((c) => c.argv[0] === "exec");
    expect(execs).toHaveLength(1);
    expect(escritas(chamadas)).toHaveLength(0);
    expect(chamadas.some((c) => /DROP TABLE/i.test(c.stdin))).toBe(false);
  });

  it("docker run falha: nenhuma outra chamada", () => {
    const { r, chamadas } = rodar("run_falha");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("FALHA alvo_recusado: criar");
    expect(chamadas.map((c) => c.argv[0])).toEqual(["run"]);
  });

  it("alvo externo via PSQL_DOCKER: recusado sem chamar o docker", () => {
    const { r, chamadas } = rodar("ok_povoado", { PSQL_DOCKER: "qualquer-banco" });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("FALHA alvo_recusado");
    expect(chamadas).toHaveLength(0);
  });

  it("controle: contêiner próprio, isolado e vazio passa da guarda; setup começou, então limpa", () => {
    const { r, chamadas } = rodar("ok_vazio");
    expect(r.status).toBe(1); // o docker falso derruba o setup de propósito
    expect(r.stdout).toContain("FALHA execucao");
    const run = chamadas[0];
    expect(run.argv).toEqual(expect.arrayContaining(["run", "--network", "none"]));
    expect(run.argv.join(" ")).not.toMatch(/(^| )(-v|--volume|--mount|-p|--publish|-P)( |$)/);
    const w = escritas(chamadas);
    expect(w.length).toBe(2); // setup (falhou) + desfazer
    expect(w[0].stdin).toMatch(/CREATE TABLE/i);
    expect(w[1].stdin).toMatch(/DROP TABLE IF EXISTS public\.corretor_contratos;/);
    expect(chamadas.filter((c) => c.argv[0] === "rm")).toHaveLength(1);
  });
});
