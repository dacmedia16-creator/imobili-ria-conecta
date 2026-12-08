// B1 rodada 4 (t_2f8dfddf): os runners SQL da B1 rodam com dados reais numa cópia da produção. Nenhum diagnóstico do
// cliente psql pode vazar (pode conter nome/telefone). Aqui um psql SIMULADO injeta um marcador sintético em CADA
// fronteira (inclusive a seleção de alvos), em 3 modos (rc=1 com stdout+stderr; stderr com rc=0; texto livre no
// stdout). Para cada caso: o ponto tem de ser atingido, o runner tem de sair != 0 e o marcador não pode aparecer
// nem no stdout nem no stderr do runner.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const T = path.join(RAIZ, "supabase/tests");
const STUB = path.join(T, "psql-stub-marcador.sh");
const STUB_DOCKER = path.join(T, "docker-stub-marcador.sh");
const MARCA = "MARCADOR_SINTETICO_B1_7f3a";
const MODOS = ["rc1", "stderr", "stdout"] as const;

type Caso = { runner: string; ponto: string; texto: string };
// texto = trecho literal que só aparece na chamada daquela fronteira.
const CASOS: Caso[] = [
  {
    runner: "run-captacao-assinado-papel-simulacao.sh",
    ponto: "marca",
    texto: "max.banco_descartavel",
  },
  {
    runner: "run-captacao-assinado-papel-simulacao.sh",
    ponto: "ensaio",
    texto: "pg_temp.roda('depois')",
  },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "marca",
    texto: "max.banco_descartavel",
  },
  { runner: "run-captacao-assinado-papel-concorrencia.sh", ponto: "migration", texto: "-f -" },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "selecao de alvos",
    texto: "c.captor_id || ' '",
  },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "sessao papel",
    texto: "SELECT 'PAPEL '",
  },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "sessao reserva",
    texto: "SELECT 'RESERVA '",
  },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "estado",
    texto: "SELECT status || ' ' ||",
  },
  {
    runner: "run-captacao-assinado-papel-concorrencia.sh",
    ponto: "controle sem trava",
    texto: "RETURN NEW; END",
  },
  { runner: "run-captacao-papel-sequencia.sh", ponto: "marca", texto: "max.banco_descartavel" },
  { runner: "run-captacao-papel-sequencia.sh", ponto: "ensaio", texto: "set passo" },
  { runner: "run-captacao-assinado-papel.sh", ponto: "suite", texto: "suite.fase" },
];

// Rodada 5: copia-descartavel-captacao-papel.sh — cada chamada reportável ao cliente (docker/pg_restore/psql), inclusive
// a marca final, com um docker SIMULADO. "restore X" = stderr/stdout do pg_restore; "psql X" = o psql que aplica.
const COPIA = "copia-descartavel-captacao-papel.sh";
const CASOS_COPIA: Caso[] = [
  { runner: COPIA, ponto: "container", texto: "run -d -q" },
  { runner: COPIA, ponto: "preparo", texto: "CREATE ROLE mt_1b_definer NOLOGIN" },
  { runner: COPIA, ponto: "toc", texto: "pg_restore -l" },
  { runner: COPIA, ponto: "cp toc_noacl", texto: ":/tmp/toc_noacl.lst" },
  { runner: COPIA, ponto: "cp toc_acl", texto: ":/tmp/toc_acl.lst" },
  { runner: COPIA, ponto: "restore schema", texto: "pg_restore --section=pre-data" },
  { runner: COPIA, ponto: "psql schema", texto: "RESTORE_SQL --section=pre-data" },
  { runner: COPIA, ponto: "acl_reset", texto: "DELETE FROM pg_catalog.pg_default_acl" },
  { runner: COPIA, ponto: "restore acl", texto: "pg_restore -L /tmp/toc_acl.lst" },
  { runner: COPIA, ponto: "psql acl", texto: "RESTORE_SQL -L /tmp/toc_acl.lst" },
  { runner: COPIA, ponto: "restore dados", texto: "pg_restore --data-only" },
  { runner: COPIA, ponto: "psql dados", texto: "RESTORE_SQL --data-only" },
  { runner: COPIA, ponto: "restore post", texto: "pg_restore --section=post-data" },
  { runner: COPIA, ponto: "psql post", texto: "RESTORE_SQL --section=post-data" },
  { runner: COPIA, ponto: "papeis", texto: "GRANT authenticated TO mt_1b_definer" },
  { runner: COPIA, ponto: "publicacao", texto: "CREATE PUBLICATION" },
  { runner: COPIA, ponto: "conferencia", texto: "SELECT 'CHK '" },
  {
    runner: COPIA,
    ponto: "marca final",
    texto: "ALTER DATABASE postgres SET max.banco_descartavel",
  },
];

function roda(c: Caso, modo: string, extra: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "b1-priv-"));
  const hit = path.join(dir, "hit");
  const dump = path.join(dir, "falso.dump");
  writeFileSync(dump, "dump sintetico\n");
  try {
    const r = spawnSync("bash", [path.join(T, c.runner)], {
      cwd: RAIZ,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        PSQL: `bash ${STUB}`,
        DOCKER: `bash ${STUB_DOCKER}`,
        DUMP: dump,
        LOGDIR: path.join(dir, "logs"),
        ESPERA_PRONTO: "0",
        ESPERA: "0",
        STUB_PONTO: c.texto,
        STUB_MODO: modo,
        STUB_MARCA: MARCA,
        STUB_HIT: hit,
        ...extra,
      },
    });
    const acertos = existsSync(hit)
      ? readFileSync(hit, "utf8").split("\n").filter(Boolean).length
      : 0;
    return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", acertos };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("runners da B1 — nenhum diagnóstico do psql vaza", () => {
  for (const c of CASOS) {
    for (const modo of MODOS) {
      it(`${c.runner} / ${c.ponto} / ${modo}: falha fechado e o marcador não aparece`, () => {
        const r = roda(c, modo);
        expect(r.acertos, "a fronteira não foi atingida").toBeGreaterThan(0);
        expect(r.status).not.toBe(0);
        expect(r.stdout).not.toContain(MARCA);
        expect(r.stderr).not.toContain(MARCA);
      }, 60_000);
    }
  }

  for (const c of CASOS_COPIA) {
    for (const modo of MODOS) {
      it(`${c.runner} / ${c.ponto} / ${modo}: falha fechado e o marcador não aparece`, () => {
        const r = roda(c, modo);
        expect(r.acertos, "a fronteira não foi atingida").toBeGreaterThan(0);
        expect(r.status).not.toBe(0);
        expect(r.stdout).not.toContain(MARCA);
        expect(r.stderr).not.toContain(MARCA);
        // Texto livre no stdout do pg_restore vira SQL do psql seguinte: quem acusa é o "psql X" (stderr dele).
        const esperado =
          modo === "stdout" && c.ponto.startsWith("restore ")
            ? c.ponto.replace("restore ", "psql ")
            : c.ponto;
        expect(r.stdout + r.stderr).toContain(`cliente falhou no ponto '${esperado}'`);
      }, 60_000);
    }
  }

  // Controles limpos: sem injeção, os runners passam (o teste não "passa" só porque tudo falha).
  const SEM: Caso = { runner: "", ponto: "", texto: "" };
  it.each([
    ["run-captacao-assinado-papel.sh", "SUITE: OK"],
    ["run-captacao-papel-sequencia.sh", "SEQUENCIA OK"],
    [COPIA, "COPIA OK"],
  ])(
    "controle limpo: %s passa sem injeção",
    (runner, ok) => {
      const r = roda({ ...SEM, runner }, "");
      expect(r.status).toBe(0);
      expect(r.stdout).toContain(ok);
    },
    60_000,
  );

  // Rodada 5 — controles do revisor (comentário #3192): têm de FALHAR.
  it("suíte: NOTICE sintético no stderr junto de resultado válido (rc=0) => falha fechado", () => {
    const r = roda({ ...SEM, runner: "run-captacao-assinado-papel.sh" }, "", {
      STUB_RUIDO_STDERR: `NOTICE:  ${MARCA}`,
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toContain("SUITE: OK");
    expect(r.stdout + r.stderr).not.toContain(MARCA);
  }, 60_000);

  it("suíte: NOTICE sintético no stdout junto de resultado válido => falha fechado", () => {
    const r = roda({ ...SEM, runner: "run-captacao-assinado-papel.sh" }, "", {
      STUB_RUIDO_STDOUT: `NOTICE:  ${MARCA}`,
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).not.toContain(MARCA);
  }, 60_000);

  it.each([
    ["CK de passo desconhecido", "CK passo_extra enviado"],
    ["checkpoint repetido", "CK b1_23 enviado,finalizado"],
    ["M15 repetido", "M15 true"],
    ["linha M22 antiga (formato fora do contrato)", "M22 true"],
  ])(
    "sequência: %s junto dos 5 válidos => falha",
    (_nome, linha) => {
      const r = roda({ ...SEM, runner: "run-captacao-papel-sequencia.sh" }, "", {
        STUB_RUIDO_STDOUT: linha,
      });
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toContain("SEQUENCIA OK");
      expect(r.stdout).not.toContain("passo_extra");
    },
    60_000,
  );

  it("cópia: aviso do restore fora da lista CONHECIDOS (rc=0) => falha sem ecoar", () => {
    const r = roda(
      { runner: COPIA, ponto: "psql dados", texto: "RESTORE_SQL --data-only" },
      "stderr",
    );
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toContain("COPIA OK");
  }, 60_000);

  // Rodada 6 — controles do revisor (comentário #3207): têm de FALHAR.
  it.each(["schema", "acl", "dados", "post"])(
    "cópia: fragmento de stderr SEM newline no EOF (rc=0) no psql %s => falha, sem marca final nem COPIA OK",
    (fase) => {
      const flag = {
        schema: "--section=pre-data",
        acl: "-L /tmp/toc_acl.lst",
        dados: "--data-only",
        post: "--section=post-data",
      }[fase]!;
      const r = roda(
        { runner: COPIA, ponto: `psql ${fase}`, texto: `RESTORE_SQL ${flag}` },
        "stderr_semnl",
      );
      expect(r.acertos, "a fronteira não foi atingida").toBeGreaterThan(0);
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toContain("COPIA OK");
      expect(r.stdout + r.stderr).toContain(`cliente falhou no ponto 'psql ${fase}'`);
      expect(r.stdout + r.stderr).not.toContain(MARCA);
    },
    60_000,
  );

  it("cópia: a marca final não é aplicada quando o restore tem fragmento sem newline", () => {
    const r = roda(
      { runner: COPIA, ponto: "psql dados", texto: "RESTORE_SQL --data-only" },
      "stderr_semnl",
      { STUB_PONTO_2: "ALTER DATABASE postgres SET max.banco_descartavel" },
    );
    expect(r.status).not.toBe(0);
    expect(r.acertos).toBe(1); // só o ponto injetado; a marca final nunca chegou ao cliente
  }, 60_000);

  it.each([
    ["linha vazia extra no fim", { STUB_LINHA_VAZIA: "1" }],
    ["linha vazia interna", { STUB_LINHA_VAZIA_MEIO: "1" }],
  ])(
    "sequência: 5 linhas válidas + %s => falha",
    (_nome, env) => {
      const r = roda({ ...SEM, runner: "run-captacao-papel-sequencia.sh" }, "", env);
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toContain("SEQUENCIA OK");
    },
    60_000,
  );

  // t_06f1f22a (revisão 3236): a #548 (22, só índice em leads) é opcional; a #543 (15) continua obrigatória.
  it("sequência: cópia SEM a #543 (M15 false) => falha, sem SEQUENCIA OK", () => {
    const r = roda({ ...SEM, runner: "run-captacao-papel-sequencia.sh" }, "", {
      STUB_M15: "false",
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain("cópia sem a migration 20270315120000 (#543) aplicada");
    expect(r.stdout).not.toContain("SEQUENCIA OK");
  }, 60_000);

  it("sequência: o guarda não exige mais o índice da #548", () => {
    const txt = readFileSync(path.join(T, "run-captacao-papel-sequencia.sh"), "utf8");
    expect(txt).not.toMatch(/to_regclass\('public\.leads_contatos_abertos_gin'\)/);
    expect(txt).toMatch(/to_regclass\('public\.exclusive_auto_config'\) IS NOT NULL/);
  });

  it("o stub sem injeção não emite o marcador (controle)", () => {
    const r = spawnSync("bash", [STUB], {
      input: "SELECT 1;",
      encoding: "utf8",
      env: { ...process.env, STUB_PONTO: "" },
    });
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).not.toContain(MARCA);
  });
});
