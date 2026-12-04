import { describe, expect, it, vi } from "vitest";
import { portalStatusLabel, filterPortalAdmins, sendPortalAlert } from "./portal-connections";

describe("queda de portal: o aviso não depende da entrega vazia do cron antigo", () => {
  it("seleciona somente admins ativos da própria imobiliária e respeita opt-out", () => {
    const people = [
      { id: "a", organization_id: "org-a", ativo: true, telefone: "11999999999" },
      { id: "b", organization_id: "org-b", ativo: true, telefone: "11999999998" },
      { id: "c", organization_id: "org-a", ativo: false, telefone: "11999999997" },
    ];
    const roles = [
      { user_id: "a", organization_id: "org-a", role: "admin", notificar_whatsapp: true },
      { user_id: "a", organization_id: "org-a", role: "corretor", notificar_whatsapp: false },
      { user_id: "b", organization_id: "org-b", role: "super_admin", notificar_whatsapp: true },
      { user_id: "c", organization_id: "org-a", role: "admin", notificar_whatsapp: true },
    ];
    expect(filterPortalAdmins("org-a", people, roles)).toEqual([]);
    expect(filterPortalAdmins("org-b", people, roles).map((r) => r.id)).toEqual(["b"]);
  });

  it("dry-run nunca chama a rede; env desligada ou telefone inválido também não chama", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 201 }));
    const p = {
      portal: "zap" as const,
      phone: "11999999999",
      live: false,
      apiKey: "fake",
      fetchImpl,
    };
    expect(await sendPortalAlert(p)).toBe("dry_run");
    expect(await sendPortalAlert({ ...p, live: true, apiKey: undefined })).toBe("not_configured");
    expect(await sendPortalAlert({ ...p, live: true, phone: "123" })).toBe("invalid_phone");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("avisa pelo canal atual do ADM com telefone válido apenas quando ligado", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 201 }));
    expect(
      await sendPortalAlert({
        portal: "zap",
        phone: "11999999999",
        live: true,
        apiKey: "fake",
        fetchImpl,
      }),
    ).toBe("accepted");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://app.ziontalk.com/api/send_message/");
    expect(String(init.body)).toContain("mobile_phone=5511999999999");
    // A coleta usa o Chrome da VPS: não mandar o admin "entrar pelo navegador" (não reconecta nada).
    const msg = new URLSearchParams(String(init.body)).get("msg") ?? "";
    expect(msg).toContain("equipe MAX ja foi avisada");
    expect(msg.toLowerCase()).not.toContain("navegador");
  });

  it("validade informada define o vence em horas sem inventar prazo de sessão", () => {
    const now = new Date("2026-12-04T12:00:00Z");
    expect(
      portalStatusLabel({ status: "connected", expires_at: "2026-12-04T21:00:00Z" }, now),
    ).toBe("Vence em 9 h");
    expect(portalStatusLabel({ status: "connected", expires_at: null }, now)).toBe("Conectado");
    expect(portalStatusLabel({ status: "disconnected", expires_at: null }, now)).toBe(
      "Desconectado",
    );
  });
});
