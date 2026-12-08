// Regressão (t_e0053841, comentário 3210): o runner sequencial só pode imprimir APROVADO quando a saída do
// psql tem exatamente um resultado por chave (seq:, rollback:, TOTAL) e o "seq:" tem o valor exato esperado.
// Injeções ISOLADAS na resposta aprovada: uma cópia de "seq:" com sufixo sintético e um "rollback:
// diferentes=1" contraditório. Cada uma tem de sair != 0, sem APROVADO e sem o marcador em stdout/stderr.
// Usa psql FALSO (supabase/tests/fake-psql-chamada-n.sh); não toca em banco.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FAKE = path.join(ROOT, "supabase/tests/fake-psql-chamada-n.sh");
const RUNNER = path.join(ROOT, "supabase/tests/run-captacao-testemunhas-extras-sequencia.sh");
const MARCADOR = "MARCADOR_SINTETICO_9d2e51_NAO_PODE_VAZAR";
const TMP = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "runner-seq-chave-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
let seq = 0;

// Chamada 1 = consulta preliminar (#543); chamada 2 = transação da sequência.
function rodar(falharEm: number, modo: string) {
  const dir = path.join(TMP, `r${++seq}`);
  mkdirSync(dir);
  return spawnSync("bash", [RUNNER], {
    env: {
      ...process.env,
      PSQL: `bash ${FAKE}`,
      MARCADOR,
      FAKE_DIR: dir,
      FAKE_FALHAR_EM: String(falharEm),
      FAKE_MODO: modo,
      TMPDIR: dir,
    },
    encoding: "utf8",
    timeout: 60000,
  });
}

describe("runner sequencial: um resultado por chave e seq: exato", () => {
  it("controle: resposta aprovada sai 0 com APROVADO", () => {
    const r = rodar(0, "falha");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("RESULTADO: APROVADO");
  });

  for (const modo of ["seq_isolada", "rb_contraditorio", "total_contraditorio"]) {
    it(`${modo}: sai != 0, sem APROVADO e sem marcador`, () => {
      const r = rodar(2, modo);
      expect(r.error).toBeUndefined();
      expect(r.status).not.toBe(0);
      expect(r.stdout).not.toContain("APROVADO");
      const tudo = `${r.stdout}\n${r.stderr}`.toLowerCase();
      expect(tudo).not.toContain(MARCADOR.toLowerCase());
    });
  }
});
