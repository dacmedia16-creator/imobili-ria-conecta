import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Ensaio do modo REAL da véspera sem tocar em nada da VPS: o script roda numa pasta temporária,
// com pkill/node/python3 falsos no PATH e garantir-chavesnamao.sh que falha (proxy/Chrome fora do ar).
const SCRIPT = resolve(__dirname, "../../scripts/portal-monitor/vespera-portais.sh");
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function ensaio(env: Record<string, string>, teto: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "vespera-"));
  dirs.push(dir);
  const bin = join(dir, "bin");
  execFileSync("mkdir", ["-p", bin]);
  for (const cmd of ["pkill", "node", "python3"]) {
    writeFileSync(join(bin, cmd), `#!/bin/sh\necho "$0 $*" >> "${dir}/chamadas.log"\nexit 0\n`);
    chmodSync(join(bin, cmd), 0o755);
  }
  copyFileSync(SCRIPT, join(dir, "vespera-portais.sh"));
  writeFileSync(join(dir, "garantir-chavesnamao.sh"), "exit 1\n");
  if (teto)
    writeFileSync(
      join(dir, "proxy-chavesnamao.estado.json"),
      '{"teto_atingido":true,"motivo":"teto diario"}',
    );
  return execFileSync("bash", [join(dir, "vespera-portais.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, ...env },
    encoding: "utf8",
  });
}

describe("véspera dos portais: produção continua avisando a equipe MAX", () => {
  it("modo real com proxy fora do ar e teto do proxy pago imprime o aviso (cron 40c134504722)", () => {
    const out = ensaio({}, true);
    expect(out).toContain("Proxy BR ou Chrome dos portais (9224) não subiu");
    expect(out).toContain("bateu no teto de consumo (teto diario)");
    expect(out).not.toContain("TESTE");
  });

  it("simulação expirado continua marcada como TESTE e não grava status", () => {
    const out = ensaio({ VESPERA_SIMULAR: "expirado" }, false);
    expect(out).toContain("🧪 TESTE");
    expect(out).toContain("Imovelweb");
  });

  it("simulação ok não imprime nada", () => {
    expect(ensaio({ VESPERA_SIMULAR: "ok" }, false)).toBe("");
  });
});
