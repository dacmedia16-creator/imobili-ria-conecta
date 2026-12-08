// B1 rodada 4 (t_2f8dfddf): os runners SQL da B1 rodam com dados reais numa cópia da produção. Nenhum diagnóstico do
// cliente psql pode vazar (pode conter nome/telefone). Aqui um psql SIMULADO injeta um marcador sintético em CADA
// fronteira (inclusive a seleção de alvos), em 3 modos (rc=1 com stdout+stderr; stderr com rc=0; texto livre no
// stdout). Para cada caso: o ponto tem de ser atingido, o runner tem de sair != 0 e o marcador não pode aparecer
// nem no stdout nem no stderr do runner.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const T = path.join(RAIZ, "supabase/tests");
const STUB = path.join(T, "psql-stub-marcador.sh");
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

function roda(c: Caso, modo: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "b1-priv-"));
  const hit = path.join(dir, "hit");
  try {
    const r = spawnSync("bash", [path.join(T, c.runner)], {
      cwd: RAIZ,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        PSQL: `bash ${STUB}`,
        ESPERA: "0",
        STUB_PONTO: c.texto,
        STUB_MODO: modo,
        STUB_MARCA: MARCA,
        STUB_HIT: hit,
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
