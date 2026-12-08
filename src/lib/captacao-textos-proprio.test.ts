import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  captacaoPropriaGestorTexto,
  destinoEnvio,
  DICA_CADASTRO_MANUAL,
  mostraConferenciaGestor,
  OPCAO_ASSINAR_SISTEMA,
  OPCAO_JA_ASSINADO,
  ROTULO_PASSO_MANUAL_ENVIO,
  seloEtapaCaptacao,
  SELO_PRONTA_ASSINATURA,
  textoBotaoEnvio,
  textoConfiraConflito,
  textoGerarPdfAssinatura,
  textoPdfOficial,
  textoPendenciaManual,
  TEXTO_MANUAL_ENVIO,
  tituloCartaoEnvio,
} from "./captacao-textos-proprio";
import { SELO_ETAPA } from "./captacoes-painel";

// t_489c7e76 (diagnóstico t_1db6efed, 5A): captação do próprio gestor/TL não fala em "gestor".
const semGestor = (t: string) => expect(t.toLowerCase()).not.toMatch(/gestor/);

describe("captação própria do gestor/TL: textos", () => {
  it("captação própria vale também para o cadastro manual dele", () => {
    expect(captacaoPropriaGestorTexto({ captor_id: "u1" }, "u1", true)).toBe(true);
    expect(captacaoPropriaGestorTexto({ captor_id: "u1" }, "u1", false)).toBe(false);
    expect(captacaoPropriaGestorTexto({ captor_id: "u2" }, "u1", true)).toBe(false);
    expect(captacaoPropriaGestorTexto({ captor_id: "u1" }, undefined, true)).toBe(false);
    expect(captacaoPropriaGestorTexto(null, "u1", true)).toBe(false);
  });

  it("documentos, prévia, pendências e conflito sem 'gestor' na captação própria", () => {
    semGestor(destinoEnvio(true));
    expect(destinoEnvio(true)).toBe("enviar");
    semGestor(textoPdfOficial(true));
    expect(textoPdfOficial(true)).toBe("O PDF oficial é gerado no envio.");
    semGestor(textoPendenciaManual(true));
    semGestor(textoConfiraConflito(true));
    // Corretor comum continua vendo o gestor.
    expect(destinoEnvio(false)).toBe("enviar ao gestor");
    expect(textoPdfOficial(false)).toMatch(/gerado pelo gestor/);
  });

  it("passo manual 'Envio e aprovação' e texto antigo 'O gestor confere e aprova' removido", () => {
    expect(ROTULO_PASSO_MANUAL_ENVIO).toBe("Envio e aprovação");
    semGestor(TEXTO_MANUAL_ENVIO);
    expect(TEXTO_MANUAL_ENVIO).toMatch(/aprovada na hora/);
    semGestor(DICA_CADASTRO_MANUAL);
  });

  it("botão e título do envio: próprio gestor e manual sem 'gestor'; corretor comum igual a antes", () => {
    for (const dirty of [false, true]) {
      semGestor(textoBotaoEnvio({ proprioGestor: true, manual: false, dirty }));
      semGestor(textoBotaoEnvio({ proprioGestor: false, manual: true, dirty }));
    }
    semGestor(tituloCartaoEnvio({ proprioGestor: true, manual: false }));
    semGestor(tituloCartaoEnvio({ proprioGestor: false, manual: true }));
    expect(textoBotaoEnvio({ proprioGestor: false, manual: false, dirty: false })).toBe(
      "Enviar ao gestor",
    );
    expect(textoBotaoEnvio({ proprioGestor: false, manual: false, dirty: true })).toBe(
      "Salvar e enviar ao gestor",
    );
  });

  it("cartão 'Conferência do gestor' escondido na captação própria", () => {
    expect(mostraConferenciaGestor({ mostraCartao: true, proprioGestor: true })).toBe(false);
    expect(mostraConferenciaGestor({ mostraCartao: true, proprioGestor: false })).toBe(true);
    expect(mostraConferenciaGestor({ mostraCartao: false, proprioGestor: false })).toBe(false);
  });

  it("selo da lista: própria enviada = 'Pronta para assinatura'; dos outros segue 'Com o gestor'", () => {
    const c = { status: "enviada" as const, captor_id: "u1", manual: false };
    expect(seloEtapaCaptacao(c, "u1", true)).toEqual(SELO_PRONTA_ASSINATURA);
    expect(seloEtapaCaptacao(c, "u2", true)).toEqual(SELO_ETAPA.enviada);
    expect(seloEtapaCaptacao(c, "u1", false)).toEqual(SELO_ETAPA.enviada);
    expect(seloEtapaCaptacao({ ...c, status: "aprovada" }, "u1", true)).toEqual(
      SELO_ETAPA.aprovada,
    );
  });

  it("cartão 'Gerar PDF para assinatura' sem corretor/gestor na captação própria", () => {
    const proprio = textoGerarPdfAssinatura(true);
    semGestor(proprio);
    expect(proprio.toLowerCase()).not.toMatch(/corretor/);
    expect(proprio).toContain("Plano de Marketing");
    expect(textoGerarPdfAssinatura(false)).toContain("Só gestor, team leader ou ADM pode gerar.");
  });

  it("passo Revisão deixa clara a escolha Clicksign × já assinado", () => {
    expect(OPCAO_ASSINAR_SISTEMA.titulo).toBe("Assinar pelo sistema (Clicksign)");
    expect(OPCAO_JA_ASSINADO.titulo).toBe("Já tenho assinado");
    semGestor(OPCAO_ASSINAR_SISTEMA.texto);
    semGestor(OPCAO_JA_ASSINADO.texto);
  });
});

describe("tela da captação: sem textos fixos de gestor que ignoram a captação própria", () => {
  const tela = readFileSync("src/routes/_authenticated/exclusividades.$id.tsx", "utf8");
  const lista = readFileSync("src/routes/_authenticated/exclusividades.index.tsx", "utf8");
  const plano = (s: string) => s.replace(/\s+/g, " ");

  it("não sobra nenhum dos textos fixos do diagnóstico", () => {
    const t = plano(tela);
    expect(t).not.toContain("não dá para enviar ao gestor");
    expect(t).not.toContain("obrigatórios para enviar ao gestor");
    expect(t).not.toContain("O PDF oficial é gerado pelo gestor depois do envio");
    expect(t).not.toContain("O gestor confere e aprova");
    expect(t).not.toContain('label: "Envio ao gestor"');
    expect(t).not.toContain("Confira os dados enviados pelo corretor e gere o PDF");
    expect(plano(lista)).not.toContain("confira e o gestor aprova");
    expect(lista).not.toContain("SELO_ETAPA[c.status]");
  });

  it("o cartão do gestor passa pela regra da captação própria", () => {
    expect(tela).toContain("mostraConferenciaGestor(");
    expect(tela).toContain('data-testid="escolha-propria-revisao"');
  });
});
