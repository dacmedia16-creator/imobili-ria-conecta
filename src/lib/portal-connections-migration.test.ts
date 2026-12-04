import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Ensaio com os 76 registros reais (PostgreSQL isolado, 04/12) mostrou: a mensagem real do Imovelweb é
// "HTTP 401" e uma falha no gatilho não pode impedir a coleta de ser gravada.
const sql = readFileSync("supabase/migrations/20261204120000_portal_connections.sql", "utf8");
const trigger = sql.slice(sql.indexOf("FUNCTION public.portal_connection_from_run"));
const pattern = /~\*\s*'([^']+)'/.exec(trigger)?.[1] ?? "";
const isSessionDrop = (msg: string) => new RegExp(pattern, "i").test(msg);

describe("gatilho da coleta → status do portal", () => {
  it("reconhece as mensagens reais de sessão caída dos 3 portais", () => {
    expect(
      isSessionDrop("Zap: sessão do Canal Pro caiu no Chrome 9224; Denis precisa entrar pelo VNC"),
    ).toBe(true);
    expect(
      isSessionDrop("FALHA imovelweb: Imovelweb lista HTTP 401 na pagina 1 (ja lidos 0)"),
    ).toBe(true);
    expect(
      isSessionDrop("FALHA cliqueimudei: Cliquei Mudei: sessão não encontrada (login expirado?)"),
    ).toBe(true);
  });
  it("timeout/rede/proxy não vira 'desconectado'", () => {
    expect(isSessionDrop("timeout da rede")).toBe(false);
    expect(isSessionDrop("proxy 8899 ou Chrome 9224 não subiu")).toBe(false);
  });
  it("erro no status nunca derruba a gravação da coleta", () => {
    expect(trigger).toMatch(/EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/);
  });
  it("migration tem rollback correspondente", () => {
    const rb = readFileSync("supabase/rollback/20261204120000_portal_connections.sql", "utf8");
    for (const obj of [
      "portal_connection_from_run",
      "portal_connection_queue",
      "portal_connections",
    ])
      expect(rb).toContain(obj);
  });
});
