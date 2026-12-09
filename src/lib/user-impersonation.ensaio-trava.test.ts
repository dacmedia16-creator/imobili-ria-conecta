// Negativos da trava do ensaio GoTrue (revisão 2 do PR #557, item 4). Docker FALSO só de leitura: cada caso
// muda um único fato do trio descartável e exige recusa com motivo fixo, sem nenhum comando além de
// inspect/ps (nada de exec/psql = nenhuma escrita). Controle positivo com o trio íntegro.
import { describe, expect, it } from "vitest";
import { IMAGEM_GOTRUE, provarIsolamento, type Docker } from "./user-impersonation.ensaio-trava";

const SEGREDO = "segredo-do-ensaio-sintetico";
type Mundo = {
  ps: string[];
  redes: Record<string, Record<string, string>>;
  internas: Record<string, boolean>;
  imagem: Record<string, string>;
  env: Record<string, string[]>;
};
function mundo(): Mundo {
  return {
    ps: ["f3e-pg", "f3e-auth", "f3e-rest", "outro-container"],
    redes: {
      "f3e-pg": { "f3e-net": "172.30.0.2" },
      "f3e-auth": { "f3e-net": "172.30.0.3" },
      "f3e-rest": { "f3e-net": "172.30.0.4" },
      "outro-container": { bridge: "172.17.0.9" },
    },
    internas: { "f3e-net": true, bridge: false },
    imagem: { "f3e-auth": IMAGEM_GOTRUE, "f3e-rest": "postgrest/postgrest:v12.2.3" },
    env: {
      "f3e-auth": [
        "GOTRUE_DB_DATABASE_URL=postgres://u:p@f3e-pg:5432/postgres",
        `GOTRUE_JWT_SECRET=${SEGREDO}`,
      ],
      "f3e-rest": [
        "PGRST_DB_URI=postgres://u:p@f3e-pg:5432/postgres",
        `PGRST_JWT_SECRET=${SEGREDO}`,
      ],
    },
  };
}
function dockerDe(m: Mundo, cmds: string[][]): Docker {
  return (args) => {
    cmds.push(args);
    const ok = (out: string) => ({ ok: true, out });
    if (args[0] === "ps") return ok(m.ps.join("\n"));
    const alvo = args.at(-1)!;
    const fmt = args[3];
    if (args[0] === "network")
      return alvo in m.internas ? ok(String(m.internas[alvo])) : { ok: false, out: "" };
    if (!(alvo in m.redes)) return { ok: false, out: "" };
    if (fmt.includes("Networks"))
      return ok(
        JSON.stringify(
          Object.fromEntries(
            Object.entries(m.redes[alvo]).map(([n, ip]) => [n, { IPAddress: ip }]),
          ),
        ),
      );
    if (fmt.includes("Image")) return ok(m.imagem[alvo] ?? "");
    if (fmt.includes("Env")) return ok(JSON.stringify(m.env[alvo] ?? []));
    return { ok: false, out: "" };
  };
}
const ENV = {
  gotrue: "http://172.30.0.3:9999",
  rest: "http://172.30.0.4:3000",
  secret: SEGREDO,
  pg: "f3e-pg",
};
const SO_LEITURA = (cmds: string[][]) =>
  cmds.every(
    (c) => c[0] === "ps" || (c[1] === "inspect" && ["container", "network"].includes(c[0])),
  );

const casos: {
  nome: string;
  env?: Partial<typeof ENV>;
  muda?: (m: Mundo) => void;
  motivo: string;
}[] = [
  { nome: "variável ausente", env: { secret: "" }, motivo: "variaveis_ausentes" },
  {
    nome: "GoTrue em endereço público",
    env: { gotrue: "http://8.8.8.8:9999" },
    motivo: "url_fora_do_ensaio",
  },
  {
    nome: "PostgREST com caminho",
    env: { rest: "http://172.30.0.4:3000/x" },
    motivo: "url_fora_do_ensaio",
  },
  {
    nome: "Postgres de outro nome",
    env: { pg: "homolog-pg" },
    motivo: "container_pg_fora_do_ensaio",
  },
  {
    nome: "Postgres com rede não interna",
    muda: (m) => (m.redes["f3e-pg"]["bridge"] = "172.17.0.2"),
    motivo: "pg_fora_de_rede_interna",
  },
  {
    nome: "GoTrue com IP de container fora do ensaio",
    env: { gotrue: "http://172.17.0.9:9999" },
    motivo: "servico_nao_identificado",
  },
  {
    nome: "PostgREST também em rede com internet",
    muda: (m) => (m.redes["f3e-rest"]["bridge"] = "172.17.0.4"),
    motivo: "servico_fora_da_rede_do_pg",
  },
  {
    nome: "imagem do GoTrue diferente",
    muda: (m) => (m.imagem["f3e-auth"] = "gotrue:latest"),
    motivo: "imagem_gotrue_inesperada",
  },
  {
    nome: "GoTrue apontando para outro banco",
    muda: (m) =>
      (m.env["f3e-auth"][0] =
        "GOTRUE_DB_DATABASE_URL=postgres://u:p@db.homolog.example:5432/postgres"),
    motivo: "servico_aponta_outro_banco",
  },
  {
    nome: "PostgREST com outro segredo JWT",
    muda: (m) => (m.env["f3e-rest"][1] = "PGRST_JWT_SECRET=outro"),
    motivo: "segredo_divergente",
  },
];

describe("trava do ensaio GoTrue da F3 — recusa sem escrita", () => {
  for (const c of casos) {
    it(`recusa: ${c.nome}`, () => {
      const m = mundo();
      c.muda?.(m);
      const cmds: string[][] = [];
      const r = provarIsolamento({ ...ENV, ...c.env }, dockerDe(m, cmds));
      expect(r).toEqual({ ok: false, motivo: c.motivo });
      expect(SO_LEITURA(cmds)).toBe(true);
      expect(JSON.stringify(r)).not.toContain(SEGREDO);
    });
  }
  it("controle: trio descartável íntegro é aceito, só com leituras", () => {
    const cmds: string[][] = [];
    expect(provarIsolamento(ENV, dockerDe(mundo(), cmds))).toEqual({ ok: true });
    expect(SO_LEITURA(cmds)).toBe(true);
    expect(cmds.length).toBeGreaterThan(5);
  });
  it("o arquivo do ensaio só escreve depois da trava (sql e fetch exigem a prova)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      new URL("./user-impersonation.gotrue.test.ts", import.meta.url),
      "utf8",
    );
    const corpoSql = src.slice(src.indexOf("function sql("), src.indexOf("function sql(") + 80);
    expect(corpoSql).toContain("exigirTrava();");
    expect(src.indexOf("provarIsolamento(ENV")).toBeLessThan(src.indexOf("montarAlvos();\n    //"));
    expect(src).not.toMatch(/WHERE status IN \('pending','active'\);/);
  });
});
