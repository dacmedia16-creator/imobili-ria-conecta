import { describe, expect, it } from "vitest";
import {
  connectPortalHref,
  portalFromSearch,
  portalLabel,
  safeConnectorOrigin,
  ticketIsActive,
  ticketStatusLabel,
} from "./portal-connector";

describe("entrada para conectar portal", () => {
  it("aceita só os quatro portais e nunca transforma busca em URL arbitrária", () => {
    expect(portalFromSearch("zap")).toBe("zap");
    expect(portalLabel("chavesnamao")).toBe("Chaves na Mão");
    expect(portalFromSearch("http://localhost:9224/json")).toBeNull();
    expect(portalFromSearch("../../conexoes")).toBeNull();
    expect(portalFromSearch(["zap"])).toBeNull();
  });
  it("link do botão Reconectar da tela Conexões dos portais", () => {
    expect(connectPortalHref("imovelweb")).toBe("/conectar-portal?portal=imovelweb");
  });
  it("sem origem HTTPS segura não abre navegador", () => {
    expect(safeConnectorOrigin(undefined)).toBeNull();
    expect(safeConnectorOrigin("http://localhost:6080")).toBeNull();
    expect(safeConnectorOrigin("https://example.test:443/")).toBe("https://example.test");
    expect(safeConnectorOrigin("https://user:pass@example.test/")).toBeNull();
    expect(safeConnectorOrigin("https://example.test/evil")).toBeNull();
    // http só em desenvolvimento local e só 127.0.0.1
    expect(safeConnectorOrigin("http://127.0.0.1:8188/")).toBeNull();
    expect(safeConnectorOrigin("http://127.0.0.1:8188/", true)).toBe("http://127.0.0.1:8188");
    expect(safeConnectorOrigin("http://evil.test/", true)).toBeNull();
  });
  it("estado da janela em português e quem ainda pode ser encerrada", () => {
    expect(ticketStatusLabel({ status: "done", listings_updated: 794 })).toBe(
      "Pronto, 794 anúncios atualizados",
    );
    expect(ticketIsActive({ status: "collecting" })).toBe(true);
    expect(ticketIsActive({ status: "done" })).toBe(false);
    expect(ticketIsActive({ status: "revoked" })).toBe(false);
  });
});
