// t_954c72ae — "Entrar como" travado: a entrada do admin da plataforma nascia sem prazo (expires_at NULL),
// ficava aberta para sempre e bloqueava toda entrada nova do mesmo admin (impersonacao_em_cadeia -> 403).
// Aqui: a migration (texto), as mensagens em português e o caminho da tela. O comportamento no banco real
// (cron expira linha sem prazo, admin recebe prazo, 2ª entrada funciona) é provado por
// scripts/entrar-como-test/rodar.sh (Postgres descartável), citado na entrega.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (f: unknown) => ({ __server: f }) }),
  createServerFn: () => {
    const b: Record<string, unknown> = {};
    for (const k of ["middleware", "validator", "handler"]) b[k] = () => b;
    return b;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => undefined,
  getCookie: () => undefined,
  setCookie: () => undefined,
}));

const V = "20270513120000_entrar_como_prazo_plataforma";
const lerSql = (p: string) => {
  const f = resolve(process.cwd(), p);
  return existsSync(f) ? readFileSync(f, "utf8").replace(/--.*$/gm, "") : "";
};
const mig = lerSql(`supabase/migrations/${V}.sql`);
const corpo = (sql: string, fn: string) => {
  const i = sql.indexOf(`FUNCTION public.${fn}()`);
  return i < 0 ? "" : sql.slice(i, sql.indexOf("$function$;", sql.indexOf("$function$", i) + 10));
};
// Apagar linha de auditoria: proibido (só muda status).
const APAGA_SESSAO = /DELETE\s+FROM\s+public\./i;

describe("migration entrar_como_prazo_plataforma", () => {
  it("toda entrada nova recebe prazo, inclusive a do admin da plataforma (nunca NULL)", () => {
    const v = corpo(mig, "impersonation_sessao_validade");
    expect(v).toMatch(
      /IF TG_OP = 'INSERT' THEN[\s\S]*?NEW\.expires_at := coalesce\(NEW\.expires_at, NEW\.requested_at \+ interval '30 minutes'\);[\s\S]*?ELSE/,
    );
    // o prazo não pode ficar dentro de um IF que exclui a plataforma (era o defeito)
    expect(v).not.toMatch(
      /IF NOT EXISTS \(SELECT 1 FROM public\.platform_admins WHERE user_id = NEW\.actor_user_id\) THEN\s*NEW\.expires_at/,
    );
  });
  it("o cron também expira pending/active SEM prazo com mais de 30 min (inclusive legado)", () => {
    const e = corpo(mig, "impersonation_expirar");
    expect(e).toMatch(
      /s\.expires_at IS NULL AND s\.requested_at <= now\(\) - interval '30 minutes'/,
    );
    expect(e).toMatch(/SET status = 'expired'/);
    expect(e).not.toMatch(APAGA_SESSAO);
  });
  it("nova entrada do mesmo admin da plataforma encerra a anterior aberta (ended), sem apagar", () => {
    const v = corpo(mig, "impersonation_sessao_validade");
    expect(v).toMatch(/SET status = 'ended'[\s\S]*?s\.actor_user_id = NEW\.actor_user_id/);
    expect(v).not.toMatch(APAGA_SESSAO);
  });
  it("não mexe em outras tabelas nem em papéis/preço; rollback existe", () => {
    expect(mig).not.toMatch(/ALTER TABLE|CREATE TABLE|user_roles|price|preco/i);
    expect(existsSync(resolve(process.cwd(), `supabase/rollback/${V}.sql`))).toBe(true);
  });
});

describe("mensagens do Entrar como em português", () => {
  it("mapeia os 4 códigos do banco para texto claro (nada de 'não foi possível' genérico)", async () => {
    const { mensagemEntradaBanco, MSG_ENTRADA_BANCO } =
      await import("@/lib/user-impersonation.functions");
    for (const k of [
      "impersonacao_em_cadeia",
      "impersonacao_alvo_ocupado",
      "impersonacao_so_plataforma",
      "impersonacao_expirada",
    ]) {
      const m = mensagemEntradaBanco({ code: "42501", message: k });
      expect(m).toBe(MSG_ENTRADA_BANCO[k]);
      expect(m).not.toMatch(/não foi possível/i);
      expect(m).not.toMatch(/impersonacao_/);
    }
    expect(mensagemEntradaBanco({ message: "outra coisa" })).toBeNull();
  });
  it("a tela da plataforma mostra o texto claro, não a frase genérica", async () => {
    const { entrarComoPlataformaNaTela } = await import("@/lib/entrar-como-tela");
    const r = await entrarComoPlataformaNaTela({ id: "x" }, {
      supabase: {
        auth: {
          getSession: async () => ({
            data: { session: { user: { id: "a", email: "a@x.invalid" } } },
          }),
          setSession: vi.fn(),
          verifyOtp: vi.fn(),
        },
      },
      start: async () => {
        throw new Error("impersonacao_em_cadeia");
      },
      finalize: vi.fn(),
      restore: vi.fn(),
      irPara: vi.fn(),
    } as never);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.mensagem).toMatch(/outra entrada aberta/);
      expect(r.mensagem).not.toMatch(/Não foi possível entrar como esse usuário/);
    }
  });
});
