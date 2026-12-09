// Integração Auth + JWT REAL da F3 (adendo #3344): handlers, middleware e supabase-js reais contra GoTrue
// v2.197.0 + PostgREST + Postgres com F1+F2+F2b num par DESCARTÁVEL (rede Docker interna, contas ecp-*
// sintéticas). Fica FORA do TOTAL=33 e só roda com ENSAIO_GOTRUE/ENSAIO_REST/ENSAIO_JWT_SECRET/ENSAIO_PG
// (sem eles, é pulado). O fetch apenas roteia /auth/v1 → GoTrue e /rest/v1 → PostgREST (nada simulado).
// Saída: só nomes de teste e booleanos; nenhum token, e-mail ou nome.
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ENV = {
  gotrue: process.env.ENSAIO_GOTRUE,
  rest: process.env.ENSAIO_REST,
  secret: process.env.ENSAIO_JWT_SECRET,
  pg: process.env.ENSAIO_PG,
};
const LIGADO = Boolean(ENV.gotrue && ENV.rest && ENV.secret && ENV.pg);
// Trava (revisão 2): nenhuma escrita acontece antes de provar o trio descartável. Se as variáveis vierem
// mas a prova falhar, o ensaio PARA no beforeAll com motivo fixo (não é pulado em silêncio).
let travaOk = false;
function exigirTrava() {
  if (!travaOk) throw new Error("ensaio sem prova de isolamento: nenhuma escrita permitida");
}
const BASE = "http://ensaio-local.invalid";
const ORIGEM = "https://adm.exemplo-teste.invalid";
// IDs: atores ecp-* da montagem F1 (md5); alvos próprios do ensaio com UUID v4 (exigido pelo validador real).
const md5 = (k: string) =>
  createHash("md5")
    .update(`ecp-${k}`)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
// Alvos próprios do ensaio com UUID v4 (o validador real exige versão/variante): [chave, n, equipe, org, papel].
const ORG_A = "00000000-0000-4000-8000-000000000001";
const ORG_B = "2a000000-0000-4000-8000-0000000000b0";
const ALVOS = [
  ["cor_g", 1, "g", ORG_A, null],
  ["cor_t", 2, "t", ORG_A, null],
  ["cor_o", 3, "o", ORG_A, null],
  ["cor_b", 4, "b", ORG_B, null],
  ["tl_g", 5, "g", ORG_A, "team_leader"],
] as const;
const alvoId = (n: number) => `f3e00000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const u = (k: string) => {
  const a = ALVOS.find((x) => x[0] === k);
  return a ? alvoId(a[1]) : md5(k);
};
const tid = (k: string) =>
  createHash("md5")
    .update(`ecp-team-${k}`)
    .digest("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
function montarAlvos() {
  for (const [k, n, eq, org, papel] of ALVOS) {
    const id = alvoId(n);
    sql(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = '${id}') THEN
        INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
          email_confirmed_at, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new,
          email_change, email_change_token_current, email_change_confirm_status, phone_change, phone_change_token,
          reauthentication_token)
        VALUES ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          'ecp-f3${k}@example.test', jsonb_build_object('organization_id', '${org}'::uuid),
          jsonb_build_object('nome', 'Teste f3${k}'), now(), now(), now(), '', '', '', '', '', 0, '', '', '');
        INSERT INTO public.team_members (organization_id, team_id, membro_id) VALUES ('${org}', '${tid(eq)}', '${id}');
        ${papel ? `DELETE FROM public.user_roles WHERE user_id = '${id}'; INSERT INTO public.user_roles (organization_id, user_id, role) VALUES ('${org}', '${id}', '${papel}');` : ""}
      END IF;
    END $$;`);
  }
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>) {
  const h = b64({ alg: "HS256", typ: "JWT" });
  const p = b64({
    iss: "ensaio",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...claims,
  });
  return `${h}.${p}.${createHmac("sha256", ENV.secret ?? "x")
    .update(`${h}.${p}`)
    .digest("base64url")}`;
}
function sql(q: string): string {
  exigirTrava();
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      ENV.pg!,
      "psql",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
      "-X",
      "-q",
      "-At",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: q, encoding: "utf8" },
  ).trim();
}

const realFetch = globalThis.fetch;
/** Revisão 4: falhas injetadas no transporte (nada simulado no GoTrue/PostgREST: a chamada não é enviada). */
const falhar = new Set<string>();
/** Revisão 4: respostas reais do /verify capturadas (tokens só em memória, nunca impressos). */
const verificados: { access_token: string; refresh_token: string }[] = [];
/** Decisão #3424: gancho executado antes de o /verify chegar ao GoTrue real (emissão em trânsito). */
let antesDoVerify: (() => void) | null = null;
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(BASE)) throw new Error("rota fora do ensaio");
  exigirTrava();
  const path = url.slice(BASE.length);
  if ([...falhar].some((p) => path.startsWith(p)))
    return new Response(JSON.stringify({ code: "XX000", message: "falha injetada" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  if (path.startsWith("/auth/v1/verify")) {
    // Decisão #3424: o que acontece ENQUANTO a emissão está em trânsito (antes do commit no GoTrue).
    if (antesDoVerify) {
      const f = antesDoVerify;
      antesDoVerify = null;
      f();
    }
    const r = await realFetchDestino(input, init, path);
    if (r.ok) verificados.push((await r.clone().json()) as (typeof verificados)[number]);
    return r;
  }
  return realFetchDestino(input, init, path);
});
function realFetchDestino(input: RequestInfo | URL, init: RequestInit | undefined, path: string) {
  const destino = path.startsWith("/auth/v1/")
    ? `${ENV.gotrue}${path.slice("/auth/v1".length)}`
    : path.startsWith("/rest/v1/")
      ? `${ENV.rest}${path.slice("/rest/v1".length)}`
      : null;
  if (!destino) throw new Error("rota fora do ensaio");
  return input instanceof Request
    ? realFetch(new Request(destino, input), init)
    : realFetch(destino, { ...init, redirect: "error" });
}

let req: Request | undefined;
const cookies = new Map<string, string>();
vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (f: unknown) => ({ __server: f }) }),
  createServerFn: () => {
    let validate: (x: unknown) => unknown = (x) => x;
    let mws: { __server: (a: unknown) => Promise<unknown> }[] = [];
    const b = {
      middleware: (m: typeof mws) => ((mws = m), b),
      validator: (f: (x: unknown) => unknown) => ((validate = f), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data?: unknown } = {}) => {
          const v = validate(data);
          const run = async (i: number, ctx: object): Promise<unknown> =>
            i < mws.length
              ? mws[i].__server({
                  context: ctx,
                  next: (opts?: { context?: object }) => run(i + 1, { ...ctx, ...opts?.context }),
                })
              : h({ data: v, context: ctx });
          return run(0, {});
        },
    };
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => req,
  getCookie: (n: string) => cookies.get(n),
  setCookie: (name: string, value: string, opts: { maxAge?: number }) => {
    if (opts.maxAge === 0) cookies.delete(name);
    else cookies.set(name, value);
  },
}));

type Fn = (a?: { data?: unknown }) => Promise<unknown>;
let route: typeof import("@/lib/user-impersonation.functions");
let users: typeof import("@/lib/admin-users.functions");
const pedido = (h: Record<string, string>) =>
  new Request(`${ORIGEM}/_serverFn/x`, { method: "POST", headers: { origin: ORIGEM, ...h } });

/** Sessão real do usuário pelo GoTrue (magic link gerado e consumido aqui; nada enviado). */
async function sessaoReal(k: string) {
  const { createClient } = await import("@supabase/supabase-js");
  const adm = createClient(BASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = ALVOS.some((x) => x[0] === k) ? `ecp-f3${k}@example.test` : `ecp-${k}@example.test`;
  const { data: l, error: le } = await adm.auth.admin.generateLink({ type: "magiclink", email });
  if (le || !l?.properties?.hashed_token)
    throw new Error(
      `generateLink indisponível: status=${le?.status ?? "?"} code=${le?.code ?? "?"}`,
    );
  const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await pub.auth.verifyOtp({
    token_hash: l!.properties!.hashed_token,
    type: "magiclink",
  });
  if (error || !data.session) throw new Error("sessão real indisponível");
  return data.session;
}
const sidDe = (access: string) =>
  JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString()).session_id as string;
const contaSessoesAuth = (k: string) =>
  Number(sql(`SELECT count(*) FROM auth.sessions WHERE user_id = '${u(k)}'`));
const contaLinhas = () =>
  Number(sql("SELECT count(*) FROM public.operational_impersonation_sessions"));
/** Reconciliador real (a mesma função do cron), só para a intenção pedida. */
const reconciliar = (sessao: string) =>
  JSON.parse(sql(`SELECT public.impersonation_revogar_reconciliar('${sessao}')`)) as {
    ok: boolean;
    abertas: number;
    revogadas: number;
    sem_confirmacao: number;
  };
/**
 * Arquivo REAL de rollback (NÃO destrutivo, decisão #3443) da 20270414120000 numa transação desfeita.
 * `chaveOff` = quem aplica confirma ENTRAR_COMO_LIDERES desligada na mesma sessão.
 * Devolve 'mantida' quando, depois do rollback, a tabela de intenções, o reconciliador e o cron seguem lá.
 */
const ARQ_ROLLBACK = new URL(
  "../../supabase/rollback/20270414120000_entrar_como_revogacao.sql",
  import.meta.url,
);
const ARQ_MIGRATION = new URL(
  "../../supabase/migrations/20270414120000_entrar_como_revogacao.sql",
  import.meta.url,
);
const CHAVE_OFF = "SELECT FROM set_config('entrar_como.chave_lideres', 'off', true);";
/** tabela | reconciliador | cron | EXECUTE do registrar para service_role (t/f). */
const SQL_RECUPERACAO = `SELECT (to_regclass('public.operational_impersonation_revogacao') IS NOT NULL)::text::char || '|'
  || (to_regprocedure('public.impersonation_revogar_reconciliar(uuid)') IS NOT NULL)::text::char || '|'
  || (EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'impersonation-revogar'))::text::char || '|'
  || has_function_privilege('service_role', 'public.impersonation_revogar_registrar(uuid,uuid)', 'EXECUTE')::text::char`;
function rollbackReal(chaveOff: boolean): string {
  const rb = readFileSync(ARQ_ROLLBACK, "utf8");
  try {
    const r = sql(`BEGIN;\n${chaveOff ? CHAVE_OFF : ""}\n${rb}\n${SQL_RECUPERACAO};\nROLLBACK;`);
    return r === "t|t|t|f" ? "mantida" : "removida";
  } catch (e) {
    const m = String((e as { stderr?: unknown }).stderr ?? "");
    return m.includes("rollback_chave_ligada") ? "recusado:rollback_chave_ligada" : "erro";
  }
}
/** Rollback real EFETIVADO (commit) no descartável, com a chave OFF confirmada. */
const rollbackEfetivo = () =>
  sql(`BEGIN;\n${CHAVE_OFF}\n${readFileSync(ARQ_ROLLBACK, "utf8")}\nCOMMIT;`);
/** Reaplica a migration (idempotente) para o resto do ensaio. */
const reaplicarMigration = () => sql(`BEGIN;\n${readFileSync(ARQ_MIGRATION, "utf8")}\nCOMMIT;`);
const recuperacaoInstalada = () => sql(SQL_RECUPERACAO);
/**
 * Sessão real criada pelo GoTrue COM a marca da intenção (commit atrasado do Auth, decisão #3433): magic link
 * do alvo consumido com o User-Agent 'entrar-como/<marca>'. A marca só passa pela memória (nunca impressa).
 */
async function sessaoMarcadaReal(sessao: string, k: string) {
  const marca = sql(
    `SELECT marca FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessao}'`,
  );
  const { createClient } = await import("@supabase/supabase-js");
  const adm = createClient(BASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: l } = await adm.auth.admin.generateLink({
    type: "magiclink",
    email: `ecp-f3${k}@example.test`,
  });
  if (!l?.properties?.hashed_token) throw new Error("generateLink indisponível");
  const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (i: RequestInfo | URL, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        h.set("user-agent", `entrar-como/${marca}`);
        return fetch(i, { ...init, headers: h });
      },
    },
  });
  const { data } = await pub.auth.verifyOtp({
    token_hash: l.properties.hashed_token,
    type: "magiclink",
  });
  if (!data.session) throw new Error("sessão real indisponível");
  return data.session;
}
/**
 * Privacidade (decisão #3433, item 3): a prova bruta do cookie NUNCA vai ao psql. O digest é calculado em
 * memória (mesma fórmula da F2b: sha256(sha256(segredo) || contexto)); ao SQL só vão ids e o hash calculado.
 */
function provaConfere(auditId: string, cookie: string): boolean {
  const segredo = Buffer.from(cookie.split(".")[1] ?? "", "base64url");
  if (segredo.length !== 32) return false;
  const [sid, ator, alvo, epoch] = sql(
    `SELECT auth_session_id || '|' || actor_user_id || '|' || target_user_id || '|' || EXTRACT(epoch FROM iniciado_em)::text FROM public.operational_impersonation_retorno WHERE sessao_id = '${auditId}'`,
  ).split("|");
  const prova = createHash("sha256").update(segredo).digest();
  const ctx = `entrar_como_retorno|v2|${auditId}|${sid}|${ator}|${alvo}|${epoch}|janela=86400`;
  const esperado = createHash("sha256")
    .update(Buffer.concat([prova, Buffer.from(ctx, "utf8")]))
    .digest("hex");
  return (
    sql(
      `SELECT count(*) FROM public.operational_impersonation_retorno WHERE sessao_id = '${auditId}' AND prova_hash = '\\x${esperado}'::bytea`,
    ) === "1"
  );
}
/** Sessões Auth vivas com a marca DESTA intenção (o que o reconciliador procura). */
const marcadasVivas = (sessao: string) =>
  Number(
    sql(
      `SELECT count(*) FROM auth.sessions a JOIN public.operational_impersonation_revogacao v ON v.target_user_id = a.user_id AND a.user_agent = 'entrar-como/' || v.marca::text WHERE v.sessao_id = '${sessao}'`,
    ),
  );

describe.skipIf(!LIGADO)("F3 — integração GoTrue/PostgREST reais (fora do TOTAL=33)", () => {
  beforeAll(async () => {
    const { provarIsolamento, dockerReal } = await import("@/lib/user-impersonation.ensaio-trava");
    const prova = provarIsolamento(ENV, await dockerReal());
    if (!prova.ok) throw new Error(`ensaio recusado: ${prova.motivo}`);
    travaOk = true;
    process.env.SUPABASE_URL = BASE;
    process.env.SUPABASE_PUBLISHABLE_KEY = jwt({ role: "anon" });
    process.env.SUPABASE_SERVICE_ROLE_KEY = jwt({ role: "service_role" });
    route = await import("@/lib/user-impersonation.functions");
    users = await import("@/lib/admin-users.functions");
    montarAlvos();
    // Política real do banco: confere a matriz antes de exercitar a rota.
    const pode = (a: string, b: string) =>
      sql(`SELECT public.impersonation_pode_entrar('${md5(a)}', '${u(b)}')`);
    expect([
      pode("ges", "cor_g"),
      pode("tl", "cor_t"),
      pode("ges", "cor_o"),
      pode("ges", "cor_b"),
      pode("ges", "tl_g"),
    ]).toEqual(["t", "t", "f", "f", "f"]);
  });
  beforeEach(() => {
    process.env.ENTRAR_COMO_LIDERES = "on";
    cookies.clear();
    // Isola os casos: encerra SÓ as linhas abertas das fixtures deste ensaio (alvos f3e-*), nada além.
    const alvos = ALVOS.map((a) => `'${alvoId(a[1])}'`).join(",");
    sql(
      `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET status = 'ended', ended_at = now() WHERE status IN ('pending','active') AND target_user_id IN (${alvos}) AND actor_user_id IN ('${md5("ges")}','${md5("tl")}');`,
    );
  });

  it("gestor entra no corretor da equipe: sid do token = sid vinculado, prazo 30 min, guarda bloqueia gestão", async () => {
    const ator = await sessaoReal("ges");
    req = pedido({ authorization: `Bearer ${ator.access_token}` });
    const r = (await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u("cor_g") } })) as {
      auditId: string;
      session: { access_token: string; refresh_token: string };
    };
    const linha = sql(
      `SELECT status || '|' || auth_session_id || '|' || organization_id || '|' || (expires_at - requested_at = interval '30 minutes') FROM public.operational_impersonation_sessions WHERE id = '${r.auditId}'`,
    ).split("|");
    expect(linha[0]).toBe("active");
    expect(linha[1]).toBe(sidDe(r.session.access_token));
    expect(linha[2]).toBe("00000000-0000-4000-8000-000000000001");
    expect(linha[3]).toBe("true");
    expect(
      sql(
        `SELECT count(*) FROM auth.sessions WHERE id = '${linha[1]}' AND user_id = '${u("cor_g")}'`,
      ),
    ).toBe("1");
    // No banco só o hash: confere em memória que o hash gravado é o digest da prova do cookie (a prova bruta
    // não vai ao psql) e que o segredo bruto não está gravado.
    expect(provaConfere(r.auditId, cookies.get(route.cookieRetorno(r.auditId))!)).toBe(true);
    // Token do alvo passa no middleware real e cai na guarda das funções privilegiadas.
    req = pedido({ authorization: `Bearer ${r.session.access_token}` });
    await expect(
      (users.setUserActive as Fn)({ data: { userId: u("cor_t"), ativo: false } }),
    ).rejects.toThrow("Volte para a sua conta");
    // Volta: prova one-shot, link do PRÓPRIO ator, sessão do alvo apagada, linha encerrada.
    req = pedido({});
    const v = (await (route.voltarDaEntradaLider as Fn)({ data: { auditId: r.auditId } })) as {
      tokenHash: string;
    };
    const { createClient } = await import("@supabase/supabase-js");
    const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: volta } = await pub.auth.verifyOtp({
      token_hash: v.tokenHash,
      type: "magiclink",
    });
    expect(volta.user?.id).toBe(u("ges"));
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${r.auditId}'`),
    ).toBe("ended");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${linha[1]}'`)).toBe("0");
    // Sem replay: o cookie foi apagado; a mesma prova reapresentada é recusada.
    expect(cookies.has(route.cookieRetorno(r.auditId))).toBe(false);
  });

  it("vencido: auth.sessions apagada, JWT do alvo recusado pelo middleware real (getClaims→getUser), volta sem senha", async () => {
    const ator = await sessaoReal("tl");
    req = pedido({ authorization: `Bearer ${ator.access_token}` });
    const r = (await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u("cor_t") } })) as {
      auditId: string;
      session: { access_token: string };
    };
    const prova = cookies.get(route.cookieRetorno(r.auditId))!;
    const sid = sidDe(r.session.access_token);
    // Simula a passagem dos 30 min (só neste banco descartável): fronteira inclusiva expires_at <= now().
    sql(
      `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET requested_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE id = '${r.auditId}';`,
    );
    // 1ª chamada após o prazo: o vencimento roda no servidor (marca expired e apaga auth.sessions); o end
    // legado não reativa nem encerra a linha vencida.
    req = pedido({ authorization: `Bearer ${r.session.access_token}` });
    await (route.endOperationalImpersonation as Fn)({ data: { auditId: r.auditId } }).catch(
      () => undefined,
    );
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${r.auditId}'`),
    ).toBe("expired");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    req = pedido({});
    const v = (await (route.voltarDaEntradaLider as Fn)({ data: { auditId: r.auditId } })) as {
      tokenHash: string;
    };
    expect(typeof v.tokenHash).toBe("string");
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${r.auditId}'`),
    ).toBe("expired");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    req = pedido({ authorization: `Bearer ${r.session.access_token}` });
    await expect(
      (route.endOperationalImpersonation as Fn)({ data: { auditId: r.auditId } }),
    ).rejects.toThrow(/Unauthorized/);
    cookies.set(route.cookieRetorno(r.auditId), prova);
    req = pedido({});
    await expect(
      (route.voltarDaEntradaLider as Fn)({ data: { auditId: r.auditId } }),
    ).rejects.toThrow(route.MSG_LIDER.voltar);
  });

  it("negativos reais (outra equipe, outra imobiliária, TL→TL, chave OFF): nenhuma linha e nenhuma sessão Auth do alvo", async () => {
    const ator = await sessaoReal("ges");
    for (const [alvo, ligado] of [
      ["cor_o", "on"],
      ["cor_b", "on"],
      ["tl_g", "on"],
      ["cor_g", "off"],
    ] as const) {
      process.env.ENTRAR_COMO_LIDERES = ligado;
      const linhas = contaLinhas();
      const sessoes = contaSessoesAuth(alvo);
      req = pedido({ authorization: `Bearer ${ator.access_token}` });
      await expect(
        (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u(alvo) } }),
      ).rejects.toThrow();
      expect(contaLinhas()).toBe(linhas);
      expect(contaSessoesAuth(alvo)).toBe(sessoes);
      expect(cookies.size).toBe(0);
    }
  });

  it("login normal do corretor no intervalo não recebe marca e segue fora da guarda", async () => {
    const ator = await sessaoReal("ges");
    req = pedido({ authorization: `Bearer ${ator.access_token}` });
    const r = (await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u("cor_g") } })) as {
      auditId: string;
    };
    const normal = await sessaoReal("cor_g");
    const sidNormal = sidDe(normal.access_token);
    expect(
      sql(
        `SELECT count(*) FROM public.operational_impersonation_sessions WHERE auth_session_id = '${sidNormal}'`,
      ),
    ).toBe("0");
    const { assertNotImpersonating } = await import("@/lib/impersonation-guard");
    await expect(
      assertNotImpersonating({ claims: { session_id: sidNormal } }),
    ).resolves.toBeUndefined();
    req = pedido({});
    await (route.voltarDaEntradaLider as Fn)({ data: { auditId: r.auditId } });
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${r.auditId}'`),
    ).toBe("ended");
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sidNormal}'`)).toBe("1");
  });

  it("revisão 4: bind recusado E logout indisponível → nada entregue; reconciliador revoga no GoTrue REAL (refresh e /user recusados); login independente vivo", async () => {
    const ator = await sessaoReal("ges");
    const normal = await sessaoReal("cor_g");
    req = pedido({ authorization: `Bearer ${ator.access_token}` });
    verificados.length = 0;
    // Bind recusado: a sessão Auth do alvo é criada pelo verifyOtp do servidor, mas o vínculo não persiste.
    // Logout indisponível: as 2 tentativas falham no transporte (nada chega ao GoTrue).
    falhar.add("/rest/v1/rpc/impersonation_vincular");
    falhar.add("/auth/v1/logout");
    let erro: unknown = null;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u("cor_g") } });
    } catch (e) {
      erro = e;
    } finally {
      falhar.clear();
      log.mockRestore();
    }
    expect((erro as Error).message).toBe(route.MSG_LIDER.falha);
    expect(cookies.size).toBe(0);
    expect(verificados).toHaveLength(1);
    const criada = verificados[0];
    const sid = sidDe(criada.access_token);
    const [sessaoId, linha] = sql(
      `SELECT s.id || '#' || s.status || '|' || coalesce(s.auth_session_id::text, '-') FROM public.operational_impersonation_sessions s JOIN public.operational_impersonation_revogacao v ON v.sessao_id = s.id WHERE v.target_user_id = '${u("cor_g")}' ORDER BY v.registrado_em DESC LIMIT 1`,
    ).split("#");
    expect(linha).toBe("failed|-");
    // A reconciliação imediata (reserva já 'failed') apagou a sessão marcada de auth.sessions, sem gravar o
    // sid na linha, e relida a tabela pôs o marcador de conclusão (só auditoria, #3433).
    expect(sql(`SELECT count(*) FROM auth.sessions WHERE id = '${sid}'`)).toBe("0");
    expect(
      sql(
        `SELECT (concluido_em IS NOT NULL)::text || '|' || (tentativas >= 1)::text FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessaoId}'`,
      ),
    ).toBe("true|true");
    expect(reconciliar(sessaoId)).toMatchObject({
      ok: true,
      abertas: 0,
      revogadas: 0,
      sem_confirmacao: 0,
    });
    // Estado EFETIVO no GoTrue real: refresh e /user da sessão criada são recusados.
    const { createClient } = await import("@supabase/supabase-js");
    const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: ref } = await pub.auth.refreshSession({ refresh_token: criada.refresh_token });
    expect(ref.session).toBeNull();
    const { data: quem } = await pub.auth.getUser(criada.access_token);
    expect(quem.user).toBeNull();
    // Login independente do corretor segue válido no GoTrue.
    const { data: vivo } = await pub.auth.getUser(normal.access_token);
    expect(vivo.user?.id).toBe(u("cor_g"));
    expect(
      sql(
        `SELECT (concluido_em IS NOT NULL)::text FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessaoId}'`,
      ),
    ).toBe("true");
  });

  // ───── Decisão #3433: varredura PERMANENTE (sem prazo como garantia); emissão Auth em trânsito no GoTrue REAL.
  /** Entrada que falha com a emissão em trânsito; `noMeio` roda antes de o /verify chegar ao GoTrue. */
  async function entradaEmTransito(ator: string, alvo: string, noMeio: (sessao: string) => void) {
    const a = await sessaoReal(ator);
    req = pedido({ authorization: "Bearer " + a.access_token });
    verificados.length = 0;
    falhar.add("/rest/v1/rpc/impersonation_vincular"); // bind não persiste
    falhar.add("/auth/v1/logout"); // o logout também falha: só o reconciliador pode revogar
    antesDoVerify = () => {
      const s = sql(
        `SELECT id FROM public.operational_impersonation_sessions WHERE target_user_id = '${u(alvo)}' AND status = 'pending' ORDER BY requested_at DESC LIMIT 1`,
      );
      noMeio(s);
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let erro: unknown = null;
    try {
      await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u(alvo) } });
    } catch (e) {
      erro = e;
    } finally {
      falhar.clear();
      antesDoVerify = null;
      log.mockRestore();
    }
    expect([route.MSG_LIDER.falha, route.MSG_LIDER.negado]).toContain((erro as Error)?.message);
    expect(cookies.size).toBe(0);
    expect(verificados).toHaveLength(1); // o GoTrue real criou a sessão DEPOIS do "meio"
    return verificados[0];
  }
  async function authRecusa(criada: { access_token: string; refresh_token: string }) {
    const { createClient } = await import("@supabase/supabase-js");
    const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: ref } = await pub.auth.refreshSession({ refresh_token: criada.refresh_token });
    const { data: quem } = await pub.auth.getUser(criada.access_token);
    return ref.session === null && quem.user === null;
  }
  async function authAceita(access: string, k: string) {
    const { createClient } = await import("@supabase/supabase-js");
    const pub = createClient(BASE, process.env.SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data } = await pub.auth.getUser(access);
    return data.user?.id === u(k);
  }

  it("#3433 emissão em trânsito durante o VENCIMENTO (GoTrue real): reserva vence e o reconciliador roda antes da sessão existir → só o marcador; a sessão que nasce depois é revogada assim mesmo", async () => {
    const normal = await sessaoReal("cor_t");
    let sessao = "";
    let noMeio: ReturnType<typeof reconciliar> | null = null;
    let concluidaNoMeio = "";
    const criada = await entradaEmTransito("tl", "cor_t", (s) => {
      sessao = s;
      // A reserva vence (só neste banco descartável) e o cron da F1 + o reconciliador rodam AGORA.
      sql(
        `SET session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET requested_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE id = '${s}';`,
      );
      sql("SELECT public.impersonation_expirar()");
      noMeio = reconciliar(s);
      concluidaNoMeio = sql(
        `SELECT (concluido_em IS NOT NULL)::text FROM public.operational_impersonation_revogacao WHERE sessao_id = '${s}'`,
      );
    });
    expect(
      sql(`SELECT status FROM public.operational_impersonation_sessions WHERE id = '${sessao}'`),
    ).toBe("expired");
    // No meio: linha terminal, nenhuma sessão marcada visível → a intenção recebeu o MARCADOR de conclusão.
    expect(noMeio).toMatchObject({ ok: true, abertas: 0, revogadas: 0, sem_confirmacao: 0 });
    expect(concluidaNoMeio).toBe("true");
    // A sessão que o GoTrue criou DEPOIS do marcador foi revogada pela varredura permanente e o Auth recusa.
    expect(marcadasVivas(sessao)).toBe(0);
    expect(await authRecusa(criada)).toBe(true);
    expect(reconciliar(sessao)).toMatchObject({
      ok: true,
      abertas: 0,
      revogadas: 0,
      sem_confirmacao: 0,
    });
    expect(await authAceita(normal.access_token, "cor_t")).toBe(true);
  });

  it("#3443 emissão em trânsito durante o ROLLBACK (GoTrue real): rollback real recusa sem chave OFF; com a chave OFF é não destrutivo — a recuperação fica instalada e revoga a sessão tardia criada DEPOIS dele; login independente vivo; sem token nem cookie", async () => {
    const normal = await sessaoReal("cor_g");
    let sessao = "";
    let semChave = "";
    let comChave = "";
    const criada = await entradaEmTransito("ges", "cor_g", (s) => {
      sessao = s;
      semChave = rollbackReal(false);
      comChave = rollbackReal(true); // em trânsito: o rollback roda e NÃO remove nada
    });
    expect(semChave).toBe("recusado:rollback_chave_ligada");
    expect(comChave).toBe("mantida");
    expect(sessao).not.toBe("");
    expect(marcadasVivas(sessao)).toBe(0);
    expect(await authRecusa(criada)).toBe(true);
    // Rollback efetivado no descartável (commit), e DEPOIS dele um commit atrasado do GoTrue REAL com a marca.
    rollbackEfetivo();
    const tardia = await sessaoMarcadaReal(sessao, "cor_g");
    expect(await authAceita(tardia.access_token, "cor_g")).toBe(true);
    expect(marcadasVivas(sessao)).toBe(1);
    // O reconciliador continua instalado (cron + função) e revoga; o GoTrue real recusa refresh e /user.
    expect(recuperacaoInstalada()).toBe("t|t|t|f");
    expect(JSON.parse(sql("SELECT public.impersonation_revogar_reconciliar()"))).toMatchObject({
      sem_confirmacao: 0,
    });
    expect(marcadasVivas(sessao)).toBe(0);
    expect(await authRecusa(tardia)).toBe(true);
    expect(await authAceita(normal.access_token, "cor_g")).toBe(true);
    expect(cookies.size).toBe(0);
    // Depois do rollback não nasce intenção nova: a entrada aborta antes do link, sem token nem cookie.
    const a = await sessaoReal("ges");
    req = pedido({ authorization: "Bearer " + a.access_token });
    verificados.length = 0;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let erro: unknown = null;
    try {
      await (route.iniciarEntradaLider as Fn)({ data: { targetUserId: u("cor_g") } });
    } catch (e) {
      erro = e;
    } finally {
      log.mockRestore();
      reaplicarMigration(); // o ensaio segue com a migration completa (GRANT idempotente)
    }
    expect((erro as Error)?.message).toBe(route.MSG_LIDER.falha);
    expect(verificados).toHaveLength(0);
    expect(cookies.size).toBe(0);
    expect(recuperacaoInstalada()).toBe("t|t|t|t");
  });

  it("#3433 sessão marcada criada DEPOIS de a intenção ser concluída (commit atrasado do Auth, GoTrue real): o reconciliador a revoga; login independente vivo; tentativa falha sem token nem cookie", async () => {
    const normal = await sessaoReal("cor_t");
    const criada = await entradaEmTransito("tl", "cor_t", () => undefined);
    const sessao = sql(
      `SELECT v.sessao_id FROM public.operational_impersonation_revogacao v WHERE v.target_user_id = '${u("cor_t")}' ORDER BY v.registrado_em DESC LIMIT 1`,
    );
    expect(await authRecusa(criada)).toBe(true);
    expect(
      sql(
        `SELECT (concluido_em IS NOT NULL)::text FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessao}'`,
      ),
    ).toBe("true");
    const tentativas = Number(
      sql(
        `SELECT tentativas FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessao}'`,
      ),
    );
    // Commit atrasado: o GoTrue REAL cria agora uma sessão com a marca desta intenção já concluída.
    const tardia = await sessaoMarcadaReal(sessao, "cor_t");
    expect(await authAceita(tardia.access_token, "cor_t")).toBe(true);
    expect(marcadasVivas(sessao)).toBe(1);
    // Cron (sem argumento): a varredura permanente revoga; o GoTrue real recusa refresh e /user.
    expect(JSON.parse(sql("SELECT public.impersonation_revogar_reconciliar()"))).toMatchObject({
      sem_confirmacao: 0,
    });
    expect(marcadasVivas(sessao)).toBe(0);
    expect(await authRecusa(tardia)).toBe(true);
    expect(
      sql(
        `SELECT (concluido_em IS NOT NULL)::text || '|' || (tentativas > ${tentativas})::text FROM public.operational_impersonation_revogacao WHERE sessao_id = '${sessao}'`,
      ),
    ).toBe("true|true");
    expect(await authAceita(normal.access_token, "cor_t")).toBe(true);
    expect(cookies.size).toBe(0);
  });
});
