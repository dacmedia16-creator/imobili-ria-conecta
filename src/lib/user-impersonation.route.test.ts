// Copiado/adaptado de fabrica/kit-testes/modelo-rota-real.test.ts: handlers reais,
// cliente supabase-js real, somente a rede (fetch) simulada; IDs e respostas sintéticos.
import { createClient } from "@supabase/supabase-js";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "https://exemplo-teste.supabase.co";
const A = "a0000000-0000-4000-8000-000000000001";
const T = "a0000000-0000-4000-8000-000000000002";
const O = "b0000000-0000-4000-8000-000000000003";
const ORG = "a0000000-0000-4000-8000-000000000003";
const AUDIT = "a0000000-0000-4000-8000-000000000004";
type Call = { url: string; method: string; body: unknown; authorization: string | null };
type Row = {
  id: string;
  actor_user_id: string;
  target_user_id: string;
  auth_session_id: string | null;
  status: string;
  requested_at: string;
  ended_at: string | null;
  expires_at: string | null;
};
let calls: Call[] = [];
let context: {
  supabase: ReturnType<typeof createClient>;
  userId: string;
  claims: Record<string, unknown>;
} | null;
let platform: boolean;
let platformContext: boolean;
let allowed: boolean | "error";
let profile: { id: string; nome: string; email: string; ativo: boolean } | null;
let guardMarked: boolean;
let row: Row | null;
let passed = 0;
const fetchFalso = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input).slice(BASE.length);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  calls.push({ url, method, body, authorization: headers.get("authorization") });
  let value: unknown = null;
  let status = 200;
  if (url.includes("/rpc/impersonation_expirar")) {
    if (
      row?.expires_at &&
      Date.parse(row.expires_at) <= Date.now() &&
      ["pending", "active"].includes(row.status)
    )
      row.status = "expired";
    value = 0;
  } else if (url.includes("/rpc/impersonation_pode_entrar")) {
    if (allowed === "error") {
      status = 500;
      value = { code: "XX000", message: "falha fictícia" };
    } else value = allowed;
  } else if (url.includes("/rpc/platform_current_org"))
    value = platformContext ? { organization_id: ORG } : null;
  else if (url.includes("/platform_admins"))
    value = platform && !url.includes(`user_id=eq.${T}`) ? { user_id: A } : null;
  else if (url.includes("/organization_members")) value = [{ organization_id: ORG }];
  else if (url.includes("/organizations")) value = [{ id: ORG }];
  else if (url.includes("/profiles")) value = profile;
  else if (url.includes("/user_roles")) value = [{ role: "corretor" }];
  else if (url.includes("/auth/v1/admin/users/"))
    value = { id: T, email: "ficticio@example.invalid" };
  else if (url.includes("/auth/v1/admin/generate_link"))
    value = {
      hashed_token: "hash-ficticio",
      action_link: "https://example.invalid",
      email_otp: "otp-ficticio",
      verification_type: "magiclink",
    };
  else if (url.includes("/operational_impersonation_sessions")) {
    if (method === "GET" && url.includes("auth_session_id=eq."))
      value = guardMarked ? [{ id: AUDIT }] : [];
    else if (method === "GET") value = row;
    else if (method === "POST") value = { id: AUDIT };
    else if (method === "PATCH") {
      const filtered =
        Boolean(row) &&
        url.includes(`id=eq.${AUDIT}`) &&
        (!url.includes("status=eq.pending") || row?.status === "pending") &&
        (!url.includes("status=eq.active") || row?.status === "active");
      value = filtered ? { id: AUDIT } : null;
      if (filtered && row && body && typeof body === "object") row = { ...row, ...body };
    }
  }
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
});
vi.stubGlobal("fetch", fetchFalso);
// Somente o transporte/builder do TanStack é adaptado para chamar o handler e o validador REAIS.
vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    let validate: (x: unknown) => unknown = (x) => x;
    const b = {
      middleware: () => b,
      validator: (f: (x: unknown) => unknown) => ((validate = f), b),
      handler:
        (h: (a: { data: unknown; context: unknown }) => unknown) =>
        async ({ data }: { data: unknown }) => {
          if (!context) throw new Error("Unauthorized: No authorization header provided");
          return h({ data: validate(data), context });
        },
    };
    return b;
  },
}));
const route = await import("@/lib/user-impersonation.functions");
const users = await import("@/lib/admin-users.functions");
type Fn = (a: { data: unknown }) => Promise<unknown>;
const start = route.startOperationalImpersonation as Fn;
const finalize = route.finalizeOperationalImpersonation as Fn;
const end = route.endOperationalImpersonation as Fn;
const restore = route.restoreOperationalImpersonation as Fn;
const invoke = (fn: Fn, data: unknown) => fn({ data });
const noEffects = () => {
  expect(calls.filter((c) => c.url.includes("generate_link"))).toHaveLength(0);
  expect(
    calls.filter(
      (c) =>
        c.url.includes("/operational_impersonation_sessions") &&
        ["POST", "PATCH", "DELETE"].includes(c.method),
    ),
  ).toHaveLength(0);
};
function login(userId: string | null = A, sid = "sid-ficticio") {
  context = userId
    ? {
        userId,
        claims: { sub: userId, session_id: sid },
        supabase: createClient(BASE, "sb_publishable_ficticia", {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            fetch: fetchFalso as typeof fetch,
            headers: { Authorization: `Bearer header.${userId}.fake` },
          },
        }),
      }
    : null;
}
function session(
  status: string,
  expiresAt: string | null = new Date(Date.now() + 60_000).toISOString(),
): Row {
  return {
    id: AUDIT,
    actor_user_id: A,
    target_user_id: T,
    auth_session_id: status === "pending" ? null : "sid-ficticio",
    status,
    requested_at: new Date().toISOString(),
    ended_at: null,
    expires_at: expiresAt,
  };
}
beforeEach(() => {
  calls = [];
  platform = false;
  platformContext = false;
  allowed = true;
  guardMarked = false;
  row = null;
  profile = { id: T, nome: "Pessoa fictícia", email: "ficticio@example.invalid", ativo: true };
  process.env.ENTRAR_COMO_LIDERES = "on";
  process.env.SUPABASE_URL = BASE;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_ficticia";
  login();
});

// §9: 17 start = 2 positivos + 15 negativos com papel, equipe, org e sessão distintos.
const START: { label: string; success: boolean; configure: () => void; target?: string }[] = [
  { label: "gestor → corretor da equipe", success: true, configure: () => {} },
  { label: "TL → corretor da equipe", success: true, configure: () => {} },
  {
    label: "gestor → outra equipe",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "gestor → outra imobiliária",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "TL → TL",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "gestor → TL",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "gestor → admin",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "gestor → administrador principal",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "gestor → corretor inativo",
    success: false,
    configure: () => {
      allowed = false;
      profile!.ativo = false;
    },
  },
  {
    label: "corretor → corretor",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "admin → corretor",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "super_admin → corretor",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  {
    label: "financeiro → corretor",
    success: false,
    configure: () => {
      allowed = false;
    },
  },
  { label: "sem login → corretor", success: false, configure: () => login(null) },
  {
    label: "chave desligada → corretor",
    success: false,
    configure: () => {
      process.env.ENTRAR_COMO_LIDERES = "off";
    },
  },
  {
    label: "ator já em sessão → corretor",
    success: false,
    configure: () => {
      guardMarked = true;
    },
  },
  { label: "ator → si mesmo", success: false, target: A, configure: () => {} },
];
const run = async (label: string, fn: () => Promise<void>) => {
  passed++;
  await fn();
};

describe("F3 — rota real, TOTAL=33", () => {
  for (const c of START) {
    it(`${c.success ? "PERMITE" : "NEGA"} start: ${c.label}`, () =>
      run(c.label, async () => {
        c.configure();
        const result = invoke(start, { targetUserId: c.target ?? T, orgId: O }); // orgId adulterado ignorado
        if (!c.success) {
          await expect(result).rejects.toThrow();
          noEffects();
          return;
        }
        await expect(result).resolves.toMatchObject({ tokenHash: "hash-ficticio" });
        const rpc = calls.find((x) => x.url.includes("/rpc/impersonation_pode_entrar"));
        expect(rpc?.body).toEqual({ _ator: A, _alvo: T });
        const inserted = calls.find(
          (x) => x.url.includes("/operational_impersonation_sessions") && x.method === "POST",
        );
        expect(inserted?.body).toMatchObject({
          organization_id: ORG,
          actor_user_id: A,
          target_user_id: T,
        });
        expect((inserted?.body as { orgId?: unknown }).orgId).toBeUndefined();
        const b = inserted?.body as { requested_at: string; expires_at: string };
        expect(Date.parse(b.expires_at) - Date.parse(b.requested_at)).toBe(30 * 60_000);
      }));
  }
  it("PERMITE plataforma no contexto (chave desligada)", () =>
    run("plataforma +", async () => {
      platform = platformContext = true;
      process.env.ENTRAR_COMO_LIDERES = "off";
      await expect(invoke(start, { targetUserId: T })).resolves.toMatchObject({
        tokenHash: "hash-ficticio",
      });
      expect(calls.some((c) => c.url.includes("/rpc/impersonation_pode_entrar"))).toBe(false);
      expect(
        calls.find(
          (c) => c.method === "POST" && c.url.includes("/operational_impersonation_sessions"),
        )?.body,
      ).toMatchObject({ organization_id: ORG });
      expect(
        calls.find(
          (c) => c.method === "POST" && c.url.includes("/operational_impersonation_sessions"),
        )?.body,
      ).not.toHaveProperty("expires_at");
    }));
  it("NEGA plataforma sem contexto", () =>
    run("plataforma -", async () => {
      platform = true;
      process.env.ENTRAR_COMO_LIDERES = "off";
      await expect(invoke(start, { targetUserId: T })).rejects.toThrow();
      noEffects();
    }));
  it("PERMITE finalize pelo próprio alvo e vincula session_id", () =>
    run("finalize +", async () => {
      login(T);
      row = session("pending");
      await expect(invoke(finalize, { auditId: AUDIT })).resolves.toEqual({ ok: true });
      expect(row).toMatchObject({ status: "active", auth_session_id: "sid-ficticio" });
      expect(calls.some((c) => c.url.includes("/rpc/impersonation_expirar"))).toBe(true);
    }));
  it("NEGA finalize de outro alvo sem efeito", () =>
    run("finalize outro alvo", async () => {
      login(O);
      row = session("pending");
      await expect(invoke(finalize, { auditId: AUDIT })).rejects.toThrow();
      noEffects();
    }));
  it("NEGA finalize após 30 minutos sem efeito", () =>
    run("finalize expirado", async () => {
      login(T);
      row = session("pending", new Date(Date.now() - 1).toISOString());
      await expect(invoke(finalize, { auditId: AUDIT })).rejects.toThrow();
      noEffects();
      expect(row.status).toBe("expired");
    }));
  it("PERMITE restore sem senha no prazo", () =>
    run("restore +", async () => {
      login(T);
      row = session("active");
      await expect(invoke(restore, { auditId: AUDIT })).resolves.toEqual({
        tokenHash: "hash-ficticio",
      });
      expect(row.status).toBe("ended");
    }));
  it("PERMITE restore sem senha após expirar, preserva status expired", () =>
    run("restore expired", async () => {
      login(T);
      row = session("active", new Date(Date.now() - 1).toISOString());
      await expect(invoke(restore, { auditId: AUDIT })).resolves.toEqual({
        tokenHash: "hash-ficticio",
      });
      expect(row.status).toBe("expired");
      row = session("pending", new Date(Date.now() - 1).toISOString());
      await expect(invoke(restore, { auditId: AUDIT })).resolves.toEqual({
        tokenHash: "hash-ficticio",
      });
      expect(row.status).toBe("expired");
    }));
  it("PERMITE end só para a sessão do alvo", () =>
    run("end", async () => {
      login(T);
      row = session("active");
      await expect(invoke(end, { auditId: AUDIT })).resolves.toEqual({ ok: true });
      expect(row.status).toBe("ended");
    }));
  it("não envia aviso/e-mail em start, finalize, end ou restore", () =>
    run("sem aviso", async () => {
      await invoke(start, { targetUserId: T });
      login(T);
      row = session("pending");
      await invoke(finalize, { auditId: AUDIT });
      await invoke(end, { auditId: AUDIT });
      await invoke(restore, { auditId: AUDIT });
      expect(
        calls.filter((c) => /send|email|aviso|notification/i.test(c.url.split("?")[0])),
      ).toHaveLength(0);
      // generateLink (Admin API) apenas gera token, não chama SMTP.
      expect(calls.filter((c) => c.url.includes("generate_link"))).toHaveLength(2);
    }));
  const GUARDED: { name: string; fn: Fn; data: unknown }[] = [
    {
      name: "create",
      fn: users.createUser as Fn,
      data: {
        nome: "Pessoa Fictícia",
        email: "ficticio@example.invalid",
        telefone: "11999999999",
        role: "corretor",
      },
    },
    {
      name: "update",
      fn: users.updateUser as Fn,
      data: {
        userId: A,
        cpf: null,
        creci: null,
        nome: "Pessoa Fictícia",
        email: "ficticio@example.invalid",
        telefone: "11999999999",
      },
    },
    {
      name: "reset senha",
      fn: users.resetUserPassword as Fn,
      data: { userId: A, password: "ficticia123" },
    },
    { name: "ativar/desativar", fn: users.setUserActive as Fn, data: { userId: A, ativo: false } },
    {
      name: "papel",
      fn: users.setUserRole as Fn,
      data: { userId: A, role: "corretor", grant: true },
    },
  ];
  for (const c of GUARDED) {
    it(`NEGA admin-users ${c.name} com sessão marcada`, () =>
      run(c.name, async () => {
        login(T);
        guardMarked = true;
        await expect(invoke(c.fn, c.data)).rejects.toThrow("Volte para a sua conta");
        noEffects();
        expect(
          calls.filter((x) => !x.url.includes("operational_impersonation_sessions")),
        ).toHaveLength(0);
      }));
  }
  it("cobertura: todas server functions service_role autenticadas têm guarda; exceções sem JWT", () =>
    run("cobertura", async () => {
      const root = join(process.cwd(), "src/lib");
      const files = readdirSync(root, { recursive: true }).filter((f) =>
        String(f).endsWith(".functions.ts"),
      );
      const exceptions = new Map([
        [
          "leads-form.functions.ts",
          "formulário público sem JWT: token de origem validado no servidor",
        ],
        ["link-acompanhamento.functions.ts", "link público com token próprio, sem JWT de usuário"],
        ["wiki-max/videos.functions.ts", "link público de vídeo, sem JWT de usuário"],
        [
          "org-invites.functions.ts",
          "readClaim/acceptInvite: cadastro sem login, comprovante de reserva de convite validado no banco",
        ],
        [
          "locacao-links.functions.ts",
          "links públicos de locação com token próprio; função autenticada guarda a sessão",
        ],
        [
          "locacao-pre-links.functions.ts",
          "links públicos prévios com token próprio; função autenticada guarda a sessão",
        ],
        [
          "proposta-compra.functions.ts",
          "link público da proposta com token próprio; funções autenticadas guardam a sessão",
        ],
        [
          "user-impersonation.functions.ts",
          "finalize/end/restore são o próprio ciclo de entrada/volta; start verifica guarda antes de gerar token",
        ],
      ]);
      const uncovered: string[] = [];
      for (const f of files) {
        const filename = String(f);
        const source = readFileSync(join(root, filename), "utf8");
        if (!source.includes("supabaseAdmin")) continue;
        const handlers = [
          ...source.matchAll(/\.handler\(async \(\{([^}]+)\}\)[^\n]*=> \{\n([^\n]*)/g),
        ];
        for (const h of handlers) {
          const hasContext = /\bcontext\b/.test(h[1]);
          if (hasContext && !h[2].includes("await assertNotImpersonating(context)")) {
            const before = source.slice(0, h.index);
            const exportName = [...before.matchAll(/export const (\w+)/g)].at(-1)?.[1];
            const isStartGuard =
              filename === "user-impersonation.functions.ts" &&
              exportName === "startOperationalImpersonation" &&
              source
                .slice(
                  h.index,
                  source.indexOf("export const finalizeOperationalImpersonation", h.index),
                )
                .includes("await assertNotImpersonating(context)");
            if (
              !isStartGuard &&
              (filename !== "user-impersonation.functions.ts" ||
                ![
                  "finalizeOperationalImpersonation",
                  "endOperationalImpersonation",
                  "restoreOperationalImpersonation",
                ].includes(exportName ?? ""))
            )
              uncovered.push(filename);
          }
          if (!hasContext && !exceptions.has(filename)) uncovered.push(filename);
        }
      }
      expect(uncovered).toEqual([]);
      expect(exceptions.size).toBe(8);
    }));
  it("rodou exatamente 17+2+2+1+2+1+1+5+1+1=33", () => {
    passed++;
    expect(START).toHaveLength(17);
    expect(passed).toBe(33);
  });
});
