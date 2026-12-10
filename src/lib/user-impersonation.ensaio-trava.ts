// Trava do ensaio GoTrue/PostgREST da F3 (revisão 2 do PR #557). NÃO é código de produção: só os testes
// importam. Prova, SÓ COM LEITURAS (docker inspect), que Postgres, GoTrue e PostgREST formam um trio
// DESCARTÁVEL antes de qualquer escrita do ensaio:
//   - as 4 variáveis presentes; URLs só http://<IP privado>:<porta fixa>, sem caminho/query/usuário;
//   - container Postgres com nome do ensaio (f3e-*) e TODAS as redes internas (sem internet);
//   - GoTrue e PostgREST achados pelo IP (um container cada), com nome f3e-*, só em redes internas e numa
//     rede em comum com o Postgres; imagem do GoTrue fixa;
//   - o banco configurado no GoTrue e no PostgREST é ESTE Postgres (host), e o segredo JWT dos dois é o do
//     ensaio (comparado em memória, nunca impresso).
// Falha = motivo fixo (sem valores). O executor de docker é injetável para os testes negativos.
export type Docker = (args: string[]) => { ok: boolean; out: string };
export type EnvEnsaio = {
  gotrue?: string;
  rest?: string;
  secret?: string;
  pg?: string;
};
export const IMAGEM_GOTRUE = "public.ecr.aws/supabase/gotrue:v2.197.0";
const NOME = /^f3e-[a-z0-9-]{1,40}$/;

function privado(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return (
    p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168)
  );
}

function urlDoEnsaio(u: string | undefined, porta: string): string | null {
  if (!u) return null;
  let x: URL;
  try {
    x = new URL(u);
  } catch {
    return null;
  }
  if (x.protocol !== "http:" || x.port !== porta || !privado(x.hostname)) return null;
  if ((x.pathname !== "/" && x.pathname !== "") || x.search || x.hash || x.username || x.password)
    return null;
  return x.hostname;
}

export function provarIsolamento(
  env: EnvEnsaio,
  docker: Docker,
): { ok: true } | { ok: false; motivo: string } {
  const falha = (motivo: string) => ({ ok: false as const, motivo });
  if (!env.gotrue || !env.rest || !env.secret || !env.pg) return falha("variaveis_ausentes");
  const ipG = urlDoEnsaio(env.gotrue, "9999");
  const ipR = urlDoEnsaio(env.rest, "3000");
  if (!ipG || !ipR) return falha("url_fora_do_ensaio");
  if (!NOME.test(env.pg)) return falha("container_pg_fora_do_ensaio");
  const ins = (fmt: string, alvo: string, tipo: "container" | "network" = "container") => {
    const r = docker([tipo === "network" ? "network" : "container", "inspect", "-f", fmt, alvo]);
    return r.ok ? r.out.trim() : null;
  };
  const redes = (c: string): Record<string, string> | null => {
    const s = ins("{{json .NetworkSettings.Networks}}", c);
    if (!s) return null;
    try {
      const j = JSON.parse(s) as Record<string, { IPAddress?: string } | null>;
      return Object.fromEntries(Object.entries(j).map(([n, v]) => [n, v?.IPAddress ?? ""]));
    } catch {
      return null;
    }
  };
  const interna = (n: string) => NOME.test(n) && ins("{{.Internal}}", n, "network") === "true";
  const env_ = (c: string): Record<string, string> | null => {
    const s = ins("{{json .Config.Env}}", c);
    if (!s) return null;
    try {
      const arr = JSON.parse(s) as string[];
      return Object.fromEntries(
        arr
          .filter((e) => e.includes("="))
          .map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]),
      );
    } catch {
      return null;
    }
  };
  const rPg = redes(env.pg);
  if (!rPg || !Object.keys(rPg).length || !Object.keys(rPg).every(interna))
    return falha("pg_fora_de_rede_interna");
  const ps = docker(["ps", "--format", "{{.Names}}"]);
  if (!ps.ok) return falha("docker_indisponivel");
  const nomes = ps.out
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => NOME.test(s));
  const dono = (ip: string) => nomes.filter((n) => Object.values(redes(n) ?? {}).includes(ip));
  const [g, ...g2] = dono(ipG);
  const [r, ...r2] = dono(ipR);
  if (!g || g2.length || !r || r2.length) return falha("servico_nao_identificado");
  for (const c of [g, r]) {
    const rc = redes(c);
    if (!rc || !Object.keys(rc).every(interna) || !Object.keys(rc).some((n) => n in rPg))
      return falha("servico_fora_da_rede_do_pg");
  }
  if (ins("{{.Config.Image}}", g) !== IMAGEM_GOTRUE) return falha("imagem_gotrue_inesperada");
  const eg = env_(g);
  const er = env_(r);
  if (!eg || !er) return falha("configuracao_ilegivel");
  const host = (u: string | undefined) => {
    try {
      return u ? new URL(u).hostname : null;
    } catch {
      return null;
    }
  };
  const ipsPg = new Set([env.pg, ...Object.values(rPg)]);
  if (!ipsPg.has(host(eg.GOTRUE_DB_DATABASE_URL) ?? "") || !ipsPg.has(host(er.PGRST_DB_URI) ?? ""))
    return falha("servico_aponta_outro_banco");
  if (eg.GOTRUE_JWT_SECRET !== env.secret || er.PGRST_JWT_SECRET !== env.secret)
    return falha("segredo_divergente");
  return { ok: true };
}

/** Executor real (só leitura): docker inspect/ps, sem shell. */
export async function dockerReal(): Promise<Docker> {
  const { spawnSync } = await import("node:child_process");
  return (args) => {
    const r = spawnSync("docker", args, { encoding: "utf8" });
    return { ok: r.status === 0, out: r.stdout ?? "" };
  };
}
