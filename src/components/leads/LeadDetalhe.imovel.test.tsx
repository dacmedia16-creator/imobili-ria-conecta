// @vitest-environment jsdom
// t_4ee24958 (SPEC t_b1ce3e9a, D5): a linha "Imóvel" do detalhe do lead mostra o texto livre (imovel_interesse);
// com captação vinculada mostra os dois (texto primeiro); texto que começa com http(s):// vira link em nova aba;
// sem nada, "—". Componente REAL; só a rede (leads-db) é simulada. 5 testes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";

vi.mock("@/lib/leads-db", () => ({
  aceitarLead: vi.fn(),
  anotarLead: vi.fn(),
  arquivarLead: vi.fn(),
  atribuirLead: vi.fn(),
  desarquivarLead: vi.fn(),
  listarEventos: vi.fn(async () => []),
  mudarEtapa: vi.fn(),
  registrarLigacao: vi.fn(),
}));
vi.mock("@/components/leads/LeadConversaIa", () => ({ LeadConversaIa: () => null }));
vi.mock("@/components/leads/LeadTarefas", () => ({ LeadTarefas: () => null }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { LeadDetalhe } from "@/components/leads/LeadDetalhe";
import type { CapturaOpcao, Lead, LeadConfig, Pessoa } from "@/lib/leads";

const pessoas = [{ id: "cap-pessoa", nome: "Captador Ficticio" }] as unknown as Pessoa[];
const capturas = [
  { id: "cap-1", tipo: "Casa", bairro: "Centro", captador: "Captador Ficticio" },
] as unknown as CapturaOpcao[];
const agora = "2026-12-13T12:00:00.000Z";
const lead = (p: Partial<Lead> = {}): Lead =>
  ({
    id: "lead-1",
    nome: "Cliente Ficticio",
    telefone: null,
    email: null,
    origem: "manual",
    mensagem: null,
    etapa: "novo",
    etapa_em: agora,
    responsavel_id: null,
    atribuido_em: null,
    capture_id: null,
    captador_id: null,
    motivo_perda_id: null,
    motivo_perda_obs: null,
    created_at: agora,
    updated_at: agora,
    aceito_em: agora,
    ultima_interacao_em: null,
    no_banco_desde: null,
    simulado: false,
    contato_liberado: true,
    imovel_interesse: null,
    ...p,
  }) as Lead;

afterEach(cleanup);

function linhaImovel(l: Lead) {
  render(
    <LeadDetalhe
      lead={l}
      gestor
      userId="u-1"
      config={{} as LeadConfig}
      pessoas={pessoas}
      capturas={capturas}
      motivos={[]}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );
  const dt = screen.getAllByText("Imóvel").find((e) => e.tagName === "DT");
  expect(dt).toBeTruthy();
  return dt!.nextElementSibling as HTMLElement;
}

describe("LeadDetalhe — linha Imóvel com o texto livre (t_4ee24958)", () => {
  it("1. mostra o texto digitado, com quebra de palavra (sem estourar no celular)", () => {
    const dd = linhaImovel(lead({ imovel_interesse: "Casa Ficticia cod 123, Rua Exemplo" }));
    expect(dd.textContent).toBe("Casa Ficticia cod 123, Rua Exemplo");
    expect(dd.querySelector("a")).toBeNull();
    expect(dd.innerHTML).toMatch(/break-words/);
  });

  it("2. texto começando com http(s):// vira link em nova aba (noopener noreferrer) e quebra linha", () => {
    for (const url of ["https://exemplo.test/anuncio/123", "http://exemplo.test/a?b=1"]) {
      const dd = linhaImovel(lead({ imovel_interesse: url }));
      const a = dd.querySelector("a")!;
      expect(a).not.toBeNull();
      expect(a.getAttribute("href")).toBe(url);
      expect(a.textContent).toBe(url);
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
      expect(a.className).toMatch(/break-all/);
      cleanup();
    }
  });

  it("3. texto que só CONTÉM um link (ou javascript:) não vira link", () => {
    for (const t of ["ver https://exemplo.test/1", "javascript:alert(1)", "HTTPS//exemplo"]) {
      const dd = linhaImovel(lead({ imovel_interesse: t }));
      expect(dd.querySelector("a")).toBeNull();
      expect(dd.textContent).toBe(t);
      cleanup();
    }
  });

  it("4. com captação vinculada também: texto primeiro, depois 'Casa · Centro — captador: …'", () => {
    const dd = linhaImovel(
      lead({
        imovel_interesse: "Apto Ficticio",
        capture_id: "cap-1",
        captador_id: "cap-pessoa",
      }),
    );
    const t = dd.textContent ?? "";
    expect(t).toContain("Apto Ficticio");
    expect(t).toContain("Casa · Centro — captador: Captador Ficticio");
    expect(t.indexOf("Apto Ficticio")).toBeLessThan(t.indexOf("Casa · Centro"));
    // Só captação (como antes): continua igual.
    cleanup();
    const so = linhaImovel(lead({ capture_id: "cap-1", captador_id: "cap-pessoa" }));
    expect(so.textContent).toBe("Casa · Centro — captador: Captador Ficticio");
  });

  it("5. sem texto e sem captação (null, vazio ou só espaços): '—'", () => {
    for (const v of [null, undefined, "", "   "]) {
      const dd = linhaImovel(lead({ imovel_interesse: v }));
      expect(dd.textContent).toBe("—");
      cleanup();
    }
  });
});
