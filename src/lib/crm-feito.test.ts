// t_32c9eb41 (SPEC t_cdb7bcae, fatia A): "✅ Feito" no próximo contato — payload real do rpc, textos e erros.
import { afterEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() =>
  vi.fn(async () => ({ data: "2026-12-14" as string | null, error: null as unknown })),
);
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@tanstack/react-router", () => ({ redirect: vi.fn() }));

import { registrarContatoFeito } from "@/lib/crm-db";
import {
  mensagemErroCrm,
  RESULTADO_CONTATO_LABEL,
  RESULTADOS_CONTATO,
  validarFeito,
} from "@/lib/crm";
import { textoEvento, type LeadEvento } from "@/lib/leads";

afterEach(() => rpc.mockClear());

const ultimoPayload = () => {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [nome, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
  return { nome, args };
};

describe("T1 registrarContatoFeito — payload do rpc crm_contato_feito", () => {
  it("manda as 6 chaves com os valores aparados", async () => {
    await registrarContatoFeito("lead-1", {
      resultado: "falei",
      obs: "  pediu para voltar na sexta ",
      data: "2026-12-14",
      motivo: "  ligar de novo ",
      vistoEm: "2026-12-05",
    });
    const { nome, args } = ultimoPayload();
    expect(nome).toBe("crm_contato_feito");
    expect(args).toEqual({
      _lead: "lead-1",
      _resultado: "falei",
      _obs: "pediu para voltar na sexta",
      _proximo_em: "2026-12-14",
      _proximo_motivo: "ligar de novo",
      _visto_em: "2026-12-05",
    });
  });

  it("observação vazia/em branco vai null; sem data vista vai _visto_em null", async () => {
    await registrarContatoFeito("lead-2", {
      resultado: "nao_atendeu",
      obs: "   ",
      data: "2026-12-10",
      motivo: "tentar de novo",
      vistoEm: null,
    });
    const { args } = ultimoPayload();
    expect(args._obs).toBeNull();
    expect(args._visto_em).toBeNull();
    expect(Object.keys(args).sort()).toEqual(
      ["_lead", "_obs", "_proximo_em", "_proximo_motivo", "_resultado", "_visto_em"].sort(),
    );
  });

  it("erro do banco vira mensagem de tela", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Proximo contato ja foi alterado" },
    });
    await expect(
      registrarContatoFeito("lead-3", {
        resultado: "mensagem",
        obs: "",
        data: "2026-12-10",
        motivo: "x",
        vistoEm: "2026-12-01",
      }),
    ).rejects.toThrow("Este contato já foi alterado. Atualizei a tela.");
  });
});

describe("resultados e validação do Feito", () => {
  it("3 resultados com os rótulos da spec", () => {
    expect([...RESULTADOS_CONTATO]).toEqual(["falei", "nao_atendeu", "mensagem"]);
    expect(RESULTADO_CONTATO_LABEL).toEqual({
      falei: "Falei com o cliente",
      nao_atendeu: "Não atendeu",
      mensagem: "Mandei mensagem",
    });
  });

  it("validarFeito: exige resultado, data e motivo válidos; obs até 500", () => {
    const hoje = "2026-12-07";
    expect(validarFeito("", "", "2026-12-14", "ligar", hoje)).toMatch(/como foi/i);
    expect(validarFeito("falei", "", "", "ligar", hoje)).toMatch(/data e o motivo/);
    expect(validarFeito("falei", "", "2026-12-14", "  ", hoje)).toMatch(/data e o motivo/);
    expect(validarFeito("falei", "", "2026-12-06", "ligar", hoje)).toMatch(/passado/);
    expect(validarFeito("falei", "a".repeat(501), "2026-12-14", "ligar", hoje)).toMatch(/500/);
    expect(validarFeito("falei", "a".repeat(500), "2026-12-07", "ligar", hoje)).toBeNull();
    expect(validarFeito("outro" as never, "", "2026-12-14", "ligar", hoje)).toMatch(/como foi/i);
  });

  it("mensagens do banco do Feito em português de tela (a da aba antiga vem antes da genérica)", () => {
    expect(mensagemErroCrm("Proximo contato ja foi alterado")).toBe(
      "Este contato já foi alterado. Atualizei a tela.",
    );
    expect(mensagemErroCrm("Resultado do contato invalido")).toBe("Escolha como foi o contato.");
    expect(mensagemErroCrm("Observacao do contato longa demais")).toBe(
      "Observação longa demais (até 500 caracteres).",
    );
    // Sem regressão nas de antes.
    expect(mensagemErroCrm("Informe a data e o motivo do proximo contato")).toBe(
      "Informe a data e o motivo do próximo contato.",
    );
    expect(mensagemErroCrm("Data do proximo contato invalida")).toBe(
      "Data do próximo contato inválida.",
    );
  });
});

describe("T9 textoEvento contato_feito", () => {
  const ev = (p: Partial<LeadEvento>): LeadEvento => ({
    id: "e",
    lead_id: "l",
    tipo: "contato_feito",
    de: null,
    para: null,
    nota: null,
    autor_id: null,
    created_at: "2026-12-07T18:40:00Z",
    ...p,
  });
  const nome = () => "Pessoa";

  it("resultado sem observação", () => {
    expect(textoEvento(ev({ para: "nao_atendeu" }), nome)).toBe("Contato feito: Não atendeu");
  });
  it("com observação acrescenta o texto", () => {
    expect(textoEvento(ev({ para: "falei", nota: "pediu para voltar na sexta" }), nome)).toBe(
      "Contato feito: Falei com o cliente — pediu para voltar na sexta",
    );
  });
  it("resultado desconhecido e tipo desconhecido não quebram", () => {
    expect(textoEvento(ev({ para: "xyz" }), nome)).toBe("Contato feito");
    expect(() => textoEvento(ev({ tipo: "novo_tipo" as never }), nome)).not.toThrow();
  });
  it("proximo_contato segue igual (a linha da nova data)", () => {
    expect(textoEvento(ev({ tipo: "proximo_contato", para: "2026-12-14" }), nome)).toBe(
      "Próximo contato: 14/12/2026",
    );
  });
});
