// @vitest-environment jsdom
// t_4ee24958 (SPEC t_b1ce3e9a, D4, pedido de Denis 13/12): "Imóvel de interesse" vira campo de texto livre, para gestor
// E para corretor/TL, nos 3 funis; a lista de captações sai. Componente REAL; só criarLead (rede) é simulado — o payload
// do rpc é provado em src/lib/leads-criar-imovel-payload.test.ts.
// 8 testes: gestor vê o campo (1) e corretor vê o campo (2), ambos sem select de captação; atributos (3); posição (4);
// gestor salva texto nos 3 funis (5); corretor salva texto (6); vazio/espaços -> "" (7); reabrir após salvar limpa (8).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";

const criarLead = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => "lead-novo"));
vi.mock("@/lib/leads-db", () => ({ criarLead }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import { NovoLeadDialog } from "@/components/leads/NovoLeadDialog";
import type { NovoLeadForm, Pessoa } from "@/lib/leads";
import type { Funil } from "@/lib/crm";

const pessoas = [{ id: "p-outro", nome: "Pessoa Ficticia" }] as unknown as Pessoa[];
const PLACEHOLDER = "Ex.: código, endereço ou link do anúncio";

afterEach(() => {
  cleanup();
  criarLead.mockReset();
  criarLead.mockImplementation(async () => "lead-novo");
});

function abrir(p: { gestor: boolean; funilInicial?: Funil }) {
  return render(
    <NovoLeadDialog
      open
      onOpenChange={() => {}}
      pessoas={pessoas}
      onCreated={() => {}}
      gestor={p.gestor}
      funilInicial={p.funilInicial ?? "venda"}
    />,
  );
}
const campo = () => document.getElementById("lead-imovel") as HTMLInputElement | null;

async function preencherESalvar(imovel: string, tel = "15900000001") {
  fireEvent.change(document.getElementById("lead-nome")!, {
    target: { value: "Cliente Ficticio" },
  });
  fireEvent.change(document.getElementById("lead-tel")!, { target: { value: tel } });
  fireEvent.change(campo()!, { target: { value: imovel } });
  fireEvent.click(screen.getByRole("button", { name: "Cadastrar" }));
  await waitFor(() => expect(criarLead).toHaveBeenCalledTimes(1));
  return criarLead.mock.calls[0] as unknown as [NovoLeadForm, { comResponsavel?: boolean }?];
}

describe("NovoLeadDialog — Imóvel de interesse em texto livre (t_4ee24958)", () => {
  for (const [n, gestor, quem] of [
    [1, true, "gestor"],
    [2, false, "corretor/TL"],
  ] as const) {
    it(`${n}. ${quem}: campo de texto 'Imóvel de interesse (opcional)' com o placeholder; nenhum select de captação`, () => {
      abrir({ gestor });
      const c = campo();
      expect(c).not.toBeNull();
      expect(c!.tagName).toBe("INPUT");
      expect(screen.getByLabelText("Imóvel de interesse (opcional)")).toBe(c);
      expect(c!.placeholder).toBe(PLACEHOLDER);
      // A lista antiga sumiu: nem select, nem o rótulo "(captação)", nem a opção "Sem imóvel".
      expect(document.querySelector("select#lead-imovel")).toBeNull();
      expect(screen.queryByText("Imóvel de interesse (captação)")).toBeNull();
      expect(screen.queryByRole("option", { name: "Sem imóvel" })).toBeNull();
    });
  }

  it("3. maxLength 300, texto de uma linha e fonte de 16 px no celular (classe text-base do Input)", () => {
    abrir({ gestor: false });
    const c = campo()!;
    expect(c.maxLength).toBe(300);
    expect(c.type).toBe("text");
    // text-base = 16 px (sem zoom do iPhone); md:text-sm só a partir de 768 px.
    expect(c.className.split(/\s+/)).toContain("text-base");
  });

  it("4. posição: gestor antes de Responsável; corretor logo depois de Origem e antes da Mensagem", () => {
    const ordem = () =>
      Array.from(
        document.querySelectorAll("#lead-origem, #lead-imovel, #lead-resp, #lead-msg"),
      ).map((e) => e.id);
    abrir({ gestor: true });
    expect(ordem()).toEqual(["lead-origem", "lead-imovel", "lead-resp", "lead-msg"]);
    cleanup();
    abrir({ gestor: false });
    expect(ordem()).toEqual(["lead-origem", "lead-imovel", "lead-msg"]);
  });

  it("5. gestor nos 3 funis: criarLead recebe imovelInteresse digitado e captureId vazio", async () => {
    for (const f of ["venda", "captacao", "locacao"] as const) {
      abrir({ gestor: true, funilInicial: f });
      const [form, opts] = await preencherESalvar("Casa Ficticia cod 123");
      expect(form.imovelInteresse).toBe("Casa Ficticia cod 123");
      expect(form.captureId).toBe("");
      expect(form.funil).toBe(f);
      expect(opts).toBeUndefined();
      cleanup();
      criarLead.mockClear();
    }
  });

  it("6. corretor/TL nos 3 funis: criarLead recebe imovelInteresse digitado, sem responsável nem captação", async () => {
    for (const f of ["venda", "captacao", "locacao"] as const) {
      abrir({ gestor: false, funilInicial: f });
      const [form, opts] = await preencherESalvar("https://exemplo.test/anuncio/1");
      expect(form.imovelInteresse).toBe("https://exemplo.test/anuncio/1");
      expect(form.captureId).toBe("");
      expect(form.responsavelId).toBe("");
      expect(form.funil).toBe(f);
      expect(opts).toEqual({ comResponsavel: false });
      cleanup();
      criarLead.mockClear();
    }
  });

  it("7. campo não preenchido: imovelInteresse vazio (criarLead manda null)", async () => {
    abrir({ gestor: true });
    const [form] = await preencherESalvar("");
    expect(form.imovelInteresse).toBe("");
  });

  it("8. depois de salvar, o campo volta vazio ao reabrir", async () => {
    const { rerender } = abrir({ gestor: false });
    await preencherESalvar("Apto Ficticio Centro");
    const el = (open: boolean) => (
      <NovoLeadDialog
        open={open}
        onOpenChange={() => {}}
        pessoas={pessoas}
        onCreated={() => {}}
        gestor={false}
      />
    );
    rerender(el(false));
    rerender(el(true));
    expect(campo()!.value).toBe("");
  });
});
