// Regressão (t_e0053841, revisão focada, comentários 3178/3179): injeta um erro com marcador sintético em
// CADA invocação de psql de CADA um dos 4 runners SQL do #545 (consulta preliminar, migrations, transação
// principal, sessões concorrentes, contagens, limpeza e rollback). Em toda execução: saída != 0, marcador
// ausente de stdout e stderr e nenhuma linha crua do psql. Usa psql FALSO
// (supabase/tests/fake-psql-chamada-n.sh); não toca em banco.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FAKE = path.join(ROOT, "supabase/tests/fake-psql-chamada-n.sh");
const MARCADOR = "MARCADOR_SINTETICO_c41b7e_NAO_PODE_VAZAR";
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "runner-cada-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
// prefixo/misto (comentário 3191): linha que começa como contagem/código válido e termina com o marcador.
const MODOS = ["falha", "rc0", "lixo", "prefixo", "misto"] as const;
const MARCADOR_MIN = MARCADOR.toLowerCase();
type Modo = (typeof MODOS)[number];
let seq = 0;

function rodar(runner: string, falharEm: number, modo: Modo) {
  const dir = path.join(TMP, `r${++seq}`);
  mkdirSync(dir);
  return new Promise<{ status: number | null; stdout: string; stderr: string; log: string[] }>(
    (res) => {
      const p = spawn("bash", [path.join(ROOT, "supabase/tests", runner)], {
        env: {
          ...process.env,
          PSQL: `bash ${FAKE}`,
          MARCADOR,
          FAKE_DIR: dir,
          FAKE_FALHAR_EM: String(falharEm),
          FAKE_MODO: modo,
          TMPDIR: dir,
        },
      });
      let stdout = "";
      let stderr = "";
      p.stdout.on("data", (d) => (stdout += d));
      p.stderr.on("data", (d) => (stderr += d));
      p.on("close", (status) => {
        let log: string[] = [];
        try {
          log = readFileSync(path.join(dir, "chamadas.log"), "utf8").trim().split("\n");
        } catch {
          log = [];
        }
        res({ status, stdout, stderr, log });
      });
    },
  );
}

async function emLotes<T>(tarefas: (() => Promise<T>)[], n = 12): Promise<T[]> {
  const out: T[] = new Array(tarefas.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < tarefas.length) {
        const k = i++;
        out[k] = await tarefas[k]();
      }
    }),
  );
  return out;
}

const rotuloDe = (log: string[], n: number) =>
  (log.find((l) => l.startsWith(`${n} `)) ?? "").split(" ")[1] ?? "";

// Chamadas esperadas por runner (contadas sem falha) e os pontos que precisam ser cobertos.
const CASOS = [
  {
    runner: "run-captacao-testemunhas-extras.sh",
    chamadas: 1,
    saiZeroSemFalha: true,
    pontos: ["suite_principal_transacao"],
  },
  {
    runner: "run-captacao-testemunhas-extras-sequencia.sh",
    chamadas: 2,
    saiZeroSemFalha: true,
    pontos: ["preliminar_543_no_banco", "sequencia_transacao"],
  },
  {
    runner: "run-captacao-testemunhas-extras-dados.sh",
    chamadas: 1,
    saiZeroSemFalha: true,
    pontos: ["ensaio_dados_transacao"],
  },
  // Sem banco de verdade as conferências da concorrência não fecham, então sem falha ela já sai 1;
  // o que se prova aqui é que nenhuma chamada vaza texto do banco, em nenhum ponto.
  {
    runner: "run-captacao-testemunhas-extras-concorrencia.sh",
    chamadas: 56,
    saiZeroSemFalha: false,
    pontos: [
      "preliminar_banco_descartavel",
      "preliminar_tabela_extras",
      "aplicar_migrations",
      "leitura_signatarios",
      "sessao_edicao",
      "sessao_reserva",
      "espera_da_trava",
      "contagem",
      "leitura_id_extra",
      "conferencia_envelope",
      "ajuste_fixture",
      "preliminar_b1_no_banco",
      "grant_b1",
      "sessao_papel",
      "limpeza_fixture",
      "rollback_migrations",
    ],
  },
];

describe("runners das testemunhas extras: marcador injetado em cada chamada psql", () => {
  for (const c of CASOS) {
    it(`${c.runner}: ${c.chamadas} chamadas, cada uma com erro (falha/rc0/lixo) não vaza e sai != 0`, async () => {
      const base = await rodar(c.runner, 0, "falha");
      expect(base.log.length).toBe(c.chamadas);
      expect((base.stdout + base.stderr).toLowerCase()).not.toContain(MARCADOR_MIN);
      if (c.saiZeroSemFalha) expect(base.status).toBe(0);
      const rotulos = new Set(base.log.map((l) => l.split(" ")[1]));
      expect([...rotulos].sort()).toEqual([...c.pontos].sort());

      const tarefas = [];
      for (let n = 1; n <= c.chamadas; n++) {
        for (const modo of MODOS)
          tarefas.push(() => rodar(c.runner, n, modo).then((r) => ({ n, modo, r })));
      }
      const res = await emLotes(tarefas);
      const cobertos = new Set<string>();
      const problemas: string[] = [];
      for (const { n, modo, r } of res) {
        const rot = rotuloDe(r.log, n);
        if (!rot) problemas.push(`chamada ${n} (${modo}) não alcançada`);
        cobertos.add(rot);
        if (r.status === 0) problemas.push(`chamada ${n} ${rot} (${modo}): saiu 0`);
        if (r.stdout.toLowerCase().includes(MARCADOR_MIN))
          problemas.push(`chamada ${n} ${rot} (${modo}): marcador em stdout`);
        if (r.stderr.toLowerCase().includes(MARCADOR_MIN))
          problemas.push(`chamada ${n} ${rot} (${modo}): marcador em stderr`);
        if (/(^|\n)(psql:|ERROR|DETAIL|CONTEXT|LINE \d|HINT)/.test(`${r.stdout}\n${r.stderr}`)) {
          problemas.push(`chamada ${n} ${rot} (${modo}): linha crua do psql`);
        }
      }
      expect(problemas).toEqual([]);
      for (const p of c.pontos) expect(cobertos.has(p), `ponto ${p} coberto`).toBe(true);
    }, 600000);
  }
});
