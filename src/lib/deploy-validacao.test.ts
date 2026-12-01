// Testa a validação pós-publicação do deploy:safe (scripts/lib/deploy-validacao.sh) sem publicar nada.
// O `curl` é trocado por um falso que devolve, leitura a leitura, o HTML da versão nova ou da antiga,
// simulando a Cloudflare alternando entre as duas logo depois do deploy (causa dos rollbacks falsos, t_a5fbac60).
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const LIB = path.resolve(__dirname, "../../scripts/lib/deploy-validacao.sh");

type Cenario = {
  /** Sequência de respostas da página inicial: "nova", "antiga" ou "erro". A última se repete. */
  leituras: string[];
  /** Resultado de cada rodada do smoke (0 = passa, 1 = reprova). */
  smoke: number[];
  limite?: number;
};

function rodar({ leituras, smoke, limite = 3 }: Cenario) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-validacao-"));
  const bin = path.join(dir, "bin");
  const build = path.join(dir, "build");
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(build, "assets"), { recursive: true });
  fs.writeFileSync(path.join(build, "assets", "index-NOVA111.js"), "");
  fs.writeFileSync(path.join(build, "assets", "client-x.js"), "");
  fs.writeFileSync(path.join(dir, "leituras"), leituras.join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "smoke"), smoke.join("\n") + "\n");
  // curl falso: consome a próxima leitura da fila (mantém a última quando acaba).
  fs.writeFileSync(
    path.join(bin, "curl"),
    `#!/usr/bin/env bash
f="${dir}/leituras"
r="$(head -n1 "$f")"
[[ "$(wc -l < "$f")" -gt 1 ]] && sed -i 1d "$f"
echo "$r" >> "${dir}/curl.log"
case "$r" in
  nova) echo '<script src="/assets/index-NOVA111.js"></script><link href="/assets/index-NOVA111.js">';;
  antiga) echo '<script src="/assets/index-VELHA00.js"></script>';;
  *) exit 22;;
esac
`,
    { mode: 0o755 },
  );
  const script = `
set -Eeuo pipefail
source "${LIB}"
smoke_test() {
  local f="${dir}/smoke" r
  r="$(head -n1 "$f")"; sed -i 1d "$f"; echo smoke >> "${dir}/eventos"
  return "$r"
}
smoke_logado() { return 0; }
ENTRADA_NOVA="$(entrada_do_build "${build}")"
if validar_producao "https://exemplo.invalid" "$ENTRADA_NOVA"; then echo RESULTADO=APROVADO; else echo RESULTADO=ROLLBACK; fi
`;
  const res = spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PROPAGACAO_LIMITE_S: String(limite),
      PROPAGACAO_LEITURAS: "5",
      PROPAGACAO_INTERVALO_S: "0",
      SMOKE_REPETIR_APOS_S: "0",
    },
  });
  const ler = (n: string) =>
    fs.existsSync(path.join(dir, n)) ? fs.readFileSync(path.join(dir, n), "utf8") : "";
  const out = {
    saida: res.stdout + res.stderr,
    aprovado: res.stdout.includes("RESULTADO=APROVADO"),
    rollback: res.stdout.includes("RESULTADO=ROLLBACK"),
    rodadasSmoke: ler("eventos").split("\n").filter(Boolean).length,
    leiturasFeitas: ler("curl.log").split("\n").filter(Boolean),
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

describe("deploy-safe: espera a versão nova se espalhar antes do smoke", () => {
  it("lê o index-*.js do build", () => {
    const r = rodar({ leituras: ["nova"], smoke: [0] });
    expect(r.saida).toContain("index-NOVA111.js");
  });

  it("com a Cloudflare alternando nova/antiga, só roda o smoke depois de 5 leituras seguidas da nova", () => {
    const r = rodar({
      leituras: [
        "antiga",
        "nova",
        "antiga",
        "nova",
        "nova",
        "antiga",
        "nova",
        "nova",
        "nova",
        "nova",
        "nova",
      ],
      smoke: [0],
    });
    expect(r.aprovado).toBe(true);
    expect(r.rodadasSmoke).toBe(1);
    // A fila inteira foi lida: o smoke só começou após as 5 leituras seguidas finais.
    expect(r.leiturasFeitas.slice(-5)).toEqual(["nova", "nova", "nova", "nova", "nova"]);
    expect(r.saida).toMatch(/5 leituras seguidas/);
  });

  it("se a versão nova não se espalha no limite, segue para o rollback sem rodar o smoke", () => {
    const r = rodar({ leituras: ["antiga"], smoke: [0], limite: 1 });
    expect(r.rollback).toBe(true);
    expect(r.rodadasSmoke).toBe(0);
    expect(r.saida).toMatch(/não se espalhou/);
  });

  it("erro na leitura da página conta como leitura não-nova (não aprova)", () => {
    const r = rodar({ leituras: ["erro"], smoke: [0], limite: 1 });
    expect(r.rollback).toBe(true);
    expect(r.rodadasSmoke).toBe(0);
  });

  it("smoke reprova uma vez e passa na repetição: aprova sem rollback", () => {
    const r = rodar({ leituras: ["nova"], smoke: [1, 0] });
    expect(r.aprovado).toBe(true);
    expect(r.rodadasSmoke).toBe(2);
    expect(r.saida).toMatch(/repetindo/i);
  });

  it("smoke reprova duas vezes: rollback (não repete uma 3ª)", () => {
    const r = rodar({ leituras: ["nova"], smoke: [1, 1, 0] });
    expect(r.rollback).toBe(true);
    expect(r.rodadasSmoke).toBe(2);
  });

  it("smoke passa de primeira: uma rodada só", () => {
    const r = rodar({ leituras: ["nova"], smoke: [0] });
    expect(r.aprovado).toBe(true);
    expect(r.rodadasSmoke).toBe(1);
  });
});
