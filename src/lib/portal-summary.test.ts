import { describe, expect, it } from "vitest";
import { summarizePortal, type PortalRun, type PortalTicketRow } from "./portal-connections";

// Status e última leitura bem-sucedida por portal (t_b76e1142), com os dados que já existem.
const now = new Date("2026-12-04T15:00:00Z");
const run = (
  portal: PortalRun["portal"],
  status: PortalRun["status"],
  at: string,
  n = 10,
): PortalRun => ({
  portal,
  status,
  listings_ok: n,
  finished_at: at,
});
describe("summarizePortal", () => {
  it("sem nenhuma coleta: Ainda não lido, sem data", () => {
    const s = summarizePortal("zap", [], [], null, now);
    expect(s).toMatchObject({ tone: "none", label: "Ainda não lido", lastOkAt: null });
  });
  it("última coleta ok recente: Lido com sucesso, com data e anúncios", () => {
    const s = summarizePortal(
      "zap",
      [run("zap", "ok", "2026-12-04T13:00:47Z", 787)],
      [],
      null,
      now,
    );
    expect(s).toMatchObject({ tone: "ok", lastOkAt: "2026-12-04T13:00:47Z", lastOkListings: 787 });
  });
  it("falha depois de um ok: mostra a falha, mas mantém a data do último sucesso", () => {
    const runs = [
      run("imovelweb", "ok", "2026-12-01T11:00:00Z", 716),
      run("imovelweb", "failed", "2026-12-03T11:00:00Z"),
    ];
    const s = summarizePortal("imovelweb", runs, [], null, now);
    expect(s).toMatchObject({
      tone: "bad",
      label: "Última leitura falhou",
      lastOkAt: "2026-12-01T11:00:00Z",
      lastAttemptAt: "2026-12-03T11:00:00Z",
    });
  });
  it("só falhas: Sem leitura com sucesso", () => {
    expect(
      summarizePortal("zap", [run("zap", "failed", "2026-12-03T11:00:00Z")], [], null, now).label,
    ).toBe("Sem leitura com sucesso");
  });
  it("sucesso com mais de 8 dias: Leitura antiga", () => {
    expect(
      summarizePortal("zap", [run("zap", "ok", "2026-11-20T11:00:00Z")], [], null, now),
    ).toMatchObject({ tone: "warn", label: "Leitura antiga" });
  });
  it("janela recusada depois do sucesso conta como última tentativa, sem apagar o sucesso", () => {
    const t: PortalTicketRow[] = [
      {
        portal: "chavesnamao",
        status: "failed",
        issued_at: "2026-12-04T13:26:00Z",
        completed_at: "2026-12-04T13:26:53Z",
        listings_updated: null,
      },
    ];
    const s = summarizePortal(
      "chavesnamao",
      [run("chavesnamao", "ok", "2026-12-03T11:04:13Z", 50)],
      t,
      null,
      now,
    );
    expect(s).toMatchObject({
      tone: "ok",
      lastOkAt: "2026-12-03T11:04:13Z",
      lastAttemptAt: "2026-12-04T13:26:53Z",
    });
  });
  it("não mistura portais", () => {
    expect(
      summarizePortal("cliqueimudei", [run("zap", "ok", "2026-12-04T13:00:00Z")], [], null, now)
        .label,
    ).toBe("Ainda não lido");
  });
  it("portal_connections desconectado prevalece", () => {
    const s = summarizePortal(
      "zap",
      [run("zap", "ok", "2026-12-04T13:00:00Z")],
      [],
      { status: "disconnected", expires_at: null },
      now,
    );
    expect(s).toMatchObject({ tone: "bad", label: "Desconectado" });
  });
});
