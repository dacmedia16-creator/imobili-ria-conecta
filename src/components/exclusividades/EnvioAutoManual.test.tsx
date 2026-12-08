// @vitest-environment jsdom
/**
 * F2 "tela do corretor" da aprovação automática da captação manual (SPEC t_29c5d321 §5 e §12 T17–T26; cartão
 * t_e37cca2b; decisão B de Denis 08/12: só a–d bloqueiam, o resto aprova com selo).
 * Executa o componente real (EnvioAutoManual) e as chamadas reais de captacao-auto-db com o cliente simulado.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));

import { EnvioAutoManual } from "./EnvioAutoManual";
import {
  encaminharAoGestorAuto,
  enviarAoGestorAuto,
  enviarAuto,
  informarDataAuto,
  lerTelaAuto,
} from "@/lib/captacao-auto-db";
import {
  autoValendo,
  BOTAO_CONFIRMA_SIM,
  BOTAO_CONFIRMA_VOLTAR,
  BOTAO_CONTINUAR,
  BOTAO_DATA_ERRADA,
  BOTAO_ENVIAR_GESTOR,
  CONFIRMA_DATA_ERRADA,
  mensagensAuto,
  TEXTO_DUPLICADO,
  TEXTO_ILEGIVEL,
  TEXTO_MOTIVO_GESTOR,
  TEXTO_SEM_DATA,
  TEXTO_SEM_LEITURA,
  TEXTO_SEM_PRAZO,
  textoDataLida,
  type AvaliacaoAuto,
  type TelaAuto,
} from "@/lib/captacao-auto-textos";
import { TEXTO_MANUAL_ENVIO } from "@/lib/captacao-textos-proprio";

afterEach(() => cleanup());

const av = (p: Partial<AvaliacaoAuto> = {}): AvaliacaoAuto => ({
  bloqueios: [],
  avisos: [],
  motivos_gestor: [],
  destino: "auto",
  tem_leitura: true,
  data_base: "2026-11-28",
  data_fonte: "registro",
  vence_em: "2027-05-27",
  ...p,
});
const tela = (a: AvaliacaoAuto | null, modo: TelaAuto["modo"] = "valendo"): TelaAuto => ({
  modo,
  manual: true,
  data_travada: true,
  avaliacao: a,
  document_id: "doc-1",
  leitura_em: "2026-11-30T12:00:00+00:00",
});

function monta(t: TelaAuto | null, pendencias = 0) {
  const cb = { onEnviar: vi.fn(), onInformarData: vi.fn(), onEnviarGestor: vi.fn() };
  const r = render(
    <EnvioAutoManual
      tela={t}
      busy={false}
      rotuloEnviar="Enviar e aprovar"
      pendencias={pendencias}
      hoje="2026-12-08"
      {...cb}
    />,
  );
  return { ...cb, ...r };
}
const enviar = () => screen.getByRole("button", { name: "Enviar e aprovar" }) as HTMLButtonElement;
const gestor = () => screen.getByRole("button", { name: BOTAO_ENVIAR_GESTOR }) as HTMLButtonElement;

describe("T17–T20 bloqueios a–d: texto exato da §5, Enviar desligado, 'Enviar para o gestor' visível e funcional", () => {
  const casos: [string, AvaliacaoAuto, string][] = [
    [
      "a sem data",
      av({ bloqueios: ["a"], data_base: null, data_fonte: null, destino: "bloqueado" }),
      TEXTO_SEM_DATA,
    ],
    ["b sem prazo/comissão", av({ bloqueios: ["b"], destino: "bloqueado" }), TEXTO_SEM_PRAZO],
    [
      "c vencido",
      av({ bloqueios: ["c"], destino: "bloqueado", vence_em: "2026-06-01" }),
      "Este contrato já venceu em 01/06/2026. Para uma exclusividade nova, anexe o contrato atual. Se acha que isso está errado, toque em Enviar para o gestor.",
    ],
    [
      "d ilegível",
      av({ bloqueios: ["d", "a"], data_base: null, data_fonte: null, destino: "bloqueado" }),
      TEXTO_ILEGIVEL,
    ],
  ];
  for (const [nome, a, texto] of casos)
    it(nome, () => {
      const cb = monta(tela(a));
      expect(screen.getByText(texto)).toBeTruthy();
      expect(enviar().disabled).toBe(true);
      expect(gestor().disabled).toBe(false);
      fireEvent.click(gestor());
      expect(cb.onEnviarGestor).toHaveBeenCalledWith(null);
      expect(cb.onEnviar).not.toHaveBeenCalled();
      expect(screen.queryByTestId("auto-tudo-certo")).toBeNull();
    });

  it("textos idênticos aos da §5 da spec (a, b, d)", () => {
    expect(TEXTO_SEM_DATA).toBe(
      "Não consegui ler a data de assinatura neste contrato. Digite a data que aparece no documento e toque em Continuar. Se preferir, toque em Enviar para o gestor.",
    );
    expect(TEXTO_SEM_PRAZO).toBe(
      "Não achei o prazo e/ou a comissão no contrato. Veja se enviou todas as páginas e preencha o que falta. Se não tiver como, toque em Enviar para o gestor.",
    );
    expect(TEXTO_ILEGIVEL).toBe(
      "Não consegui ler este arquivo ou ele não parece ser o contrato de exclusividade. Tire outra foto com boa luz, com a página inteira, ou envie o PDF. Se não der, toque em Enviar para o gestor.",
    );
  });

  it("(a) com leitura: o campo de data só aparece aqui; Continuar manda a data digitada", () => {
    const cb = monta(
      tela(av({ bloqueios: ["a"], data_base: null, data_fonte: null, destino: "bloqueado" })),
    );
    const campo = screen.getByLabelText("Data de assinatura que aparece no contrato");
    const cont = screen.getByRole("button", { name: BOTAO_CONTINUAR }) as HTMLButtonElement;
    expect(cont.disabled).toBe(true);
    fireEvent.change(campo, { target: { value: "2026-11-20" } });
    fireEvent.click(cont);
    expect(cb.onInformarData).toHaveBeenCalledWith("2026-11-20");
  });

  it("sem leitura do contrato atual: pede para anexar de novo, Enviar desligado, sem campo de data", () => {
    monta(tela(av({ tem_leitura: false, bloqueios: ["a"], data_base: null, data_fonte: null })));
    expect(screen.getByText(TEXTO_SEM_LEITURA)).toBeTruthy();
    expect(screen.queryByText(TEXTO_SEM_DATA)).toBeNull();
    expect(screen.queryByTestId("auto-informar-data")).toBeNull();
    expect(enviar().disabled).toBe(true);
    expect(gestor().disabled).toBe(false);
  });

  it("campo de data não aparece quando a data veio do contrato (corretor vê, não edita)", () => {
    monta(tela(av()));
    expect(screen.queryByTestId("auto-informar-data")).toBeNull();
    expect(document.querySelector('input[type="date"]')).toBeNull();
  });
});

describe("T21–T23 avisos e/f/g/duplicado e motivos: o Enviar principal envia (aprova com selo)", () => {
  it("e, f, g, h e G: frases da §5, Enviar ligado e chama o envio", () => {
    const cb = monta(
      tela(av({ avisos: ["e", "f", "g", "h"], motivos_gestor: ["G1", "G3"], destino: "selo" })),
    );
    expect(
      screen.getByText(
        "Atenção: o nome ou CPF do proprietário no contrato é diferente do cadastro. Você pode enviar; o gestor vai conferir.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Atenção: o endereço do contrato é diferente do cadastro. Você pode enviar; o gestor vai conferir.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Atenção: não vi a assinatura do proprietário. Você pode enviar; o gestor vai conferir.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(TEXTO_DUPLICADO)).toBeTruthy();
    // G1–G7: uma frase só (decisão B: aprova com selo, o gestor confere depois).
    expect(screen.getAllByText(TEXTO_MOTIVO_GESTOR)).toHaveLength(1);
    expect(screen.queryByTestId("auto-tudo-certo")).toBeNull();
    expect(enviar().disabled).toBe(false);
    fireEvent.click(enviar());
    expect(cb.onEnviar).toHaveBeenCalledTimes(1);
    expect(cb.onEnviarGestor).not.toHaveBeenCalled();
  });

  it("tudo certo: frase da §5 com a data e Enviar ligado (2 toques: anexar + Enviar)", () => {
    const cb = monta(tela(av()));
    expect(
      screen.getByText(
        "Tudo certo! Contrato assinado em 28/11/2026. Toque em Enviar e a captação já fica aprovada.",
      ),
    ).toBeTruthy();
    fireEvent.click(enviar());
    expect(cb.onEnviar).toHaveBeenCalledTimes(1);
  });

  it("pendência do formulário (Plano de Marketing) também desliga o Enviar; 'Enviar para o gestor' segue", () => {
    monta(tela(av()), 1);
    expect(enviar().disabled).toBe(true);
    expect(gestor().disabled).toBe(false);
  });
});

describe("T24 'A data está errada'", () => {
  it("pede confirmação; Voltar não envia; Sim, enviar manda só esta captação com dataErrada", () => {
    const cb = monta(tela(av()));
    fireEvent.click(screen.getByRole("button", { name: BOTAO_DATA_ERRADA }));
    expect(screen.getByText(CONFIRMA_DATA_ERRADA)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: BOTAO_CONFIRMA_VOLTAR }));
    expect(cb.onEnviarGestor).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(screen.getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    expect(cb.onEnviarGestor).toHaveBeenCalledTimes(1);
    expect(cb.onEnviarGestor).toHaveBeenCalledWith({
      documentId: "doc-1",
      leituraEm: "2026-11-30T12:00:00+00:00",
    });
    expect(cb.onEnviar).not.toHaveBeenCalled();
  });
  it("leitura atualizada com a confirmação aberta: cancela, avisa e NÃO contesta o contrato novo", () => {
    const cb = monta(tela(av()));
    fireEvent.click(screen.getByRole("button", { name: BOTAO_DATA_ERRADA }));
    expect(screen.getByText(CONFIRMA_DATA_ERRADA)).toBeTruthy();
    const nova = {
      ...tela(av({ data_base: "2026-11-20" })),
      leitura_em: "2026-11-30T13:00:00+00:00",
    };
    cb.rerender(
      <EnvioAutoManual
        tela={nova}
        busy={false}
        rotuloEnviar="Enviar e aprovar"
        pendencias={0}
        hoje="2026-12-08"
        onEnviar={cb.onEnviar}
        onInformarData={cb.onInformarData}
        onEnviarGestor={cb.onEnviarGestor}
      />,
    );
    expect(screen.queryByText(CONFIRMA_DATA_ERRADA)).toBeNull();
    expect(screen.queryByRole("button", { name: BOTAO_CONFIRMA_SIM })).toBeNull();
    expect(screen.getByTestId("auto-contrato-mudou")).toBeTruthy();
    expect(cb.onEnviarGestor).not.toHaveBeenCalled();
    // Nova confirmação fixa a leitura NOVA (positivo estável).
    fireEvent.click(screen.getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(screen.getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    expect(cb.onEnviarGestor).toHaveBeenCalledWith({
      documentId: "doc-1",
      leituraEm: "2026-11-30T13:00:00+00:00",
    });
  });
  it("Enviar para o gestor (sem contestar) manda null", () => {
    const cb = monta(tela(av()));
    fireEvent.click(gestor());
    expect(cb.onEnviarGestor).toHaveBeenCalledWith(null);
  });
  it("não aparece quando a data foi digitada pelo corretor ou não existe", () => {
    monta(tela(av({ data_fonte: "corretor", motivos_gestor: ["G7"], destino: "selo" })));
    expect(screen.queryByRole("button", { name: BOTAO_DATA_ERRADA })).toBeNull();
  });
});

describe("T25 payload real do RPC (cliente simulado) não leva data quando a data vem da leitura", () => {
  const cliente = () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    return { rpc, client: { rpc } as unknown as SupabaseClient };
  };
  it("Enviar e Enviar para o gestor: só id, a marca e o contrato mostrado (G6)", async () => {
    const { rpc, client } = cliente();
    await enviarAuto("cap-1", client);
    await enviarAoGestorAuto("cap-1", null, client);
    await enviarAoGestorAuto("cap-1", { documentId: "doc-9", leituraEm: "v9" }, client);
    expect(rpc.mock.calls).toEqual([
      ["exclusive_auto_enviar", { _id: "cap-1" }],
      [
        "exclusive_auto_enviar_gestor",
        {
          _id: "cap-1",
          _data_errada: false,
          _document_id: null,
          _leitura_em: null,
          _so_encaminhar: false,
        },
      ],
      [
        "exclusive_auto_enviar_gestor",
        {
          _id: "cap-1",
          _data_errada: true,
          _document_id: "doc-9",
          _leitura_em: "v9",
          _so_encaminhar: false,
        },
      ],
    ]);
    for (const [, args] of rpc.mock.calls) {
      expect(Object.keys(args)).not.toContain("_date");
      expect(JSON.stringify(args)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });
  it("saída do estado de erro: pedido explícito de só encaminhar, sem data nem G6", async () => {
    const { rpc, client } = cliente();
    await encaminharAoGestorAuto("cap-1", client);
    expect(rpc.mock.calls).toEqual([
      [
        "exclusive_auto_enviar_gestor",
        {
          _id: "cap-1",
          _data_errada: false,
          _document_id: null,
          _leitura_em: null,
          _so_encaminhar: true,
        },
      ],
    ]);
  });
  it("informar data (só caso a) leva a data digitada; tela só lê pelo id", async () => {
    const { rpc, client } = cliente();
    await informarDataAuto("cap-1", "2026-11-20", client);
    await lerTelaAuto("cap-1", "org-1", client);
    expect(rpc.mock.calls[0]).toEqual([
      "exclusive_auto_informar_data",
      { _id: "cap-1", _date: "2026-11-20" },
    ]);
    expect(rpc.mock.calls[1]).toEqual(["exclusive_auto_tela", { _id: "cap-1" }]);
  });
  it("erro do banco sobe com a mensagem (a tela mostra no toast)", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "Ação não permitida" } });
    await expect(
      enviarAoGestorAuto("cap-1", null, { rpc } as unknown as SupabaseClient),
    ).rejects.toThrow("Ação não permitida");
  });
  // Cliente que responde exclusive_auto_tela com `tela` e exclusive_auto_modo com `modo`.
  const duplo = (tela: unknown, modo: unknown) => {
    const rpc = vi.fn((n: string) =>
      n === "exclusive_auto_tela"
        ? typeof tela === "function"
          ? (tela as () => unknown)()
          : Promise.resolve(tela)
        : typeof modo === "function"
          ? (modo as () => unknown)()
          : Promise.resolve(modo),
    );
    return { rpc, client: { rpc } as unknown as SupabaseClient };
  };
  const falha = { data: null, error: { message: "x", code: "" } };
  it("falha/retorno inválido + modo NÃO confirmado = 'erro' (nunca so_registrar por conta própria)", async () => {
    const casos: unknown[] = [
      falha,
      () => Promise.reject(new Error("rede")),
      { data: { modo: "outro", manual: true }, error: null },
      { data: "texto", error: null },
      { data: { modo: "valendo", manual: true, avaliacao: { bloqueios: "a" } }, error: null },
      { data: { modo: "valendo", manual: true, avaliacao: null }, error: null },
    ];
    for (const t of casos) {
      expect(await lerTelaAuto("cap-1", "org-1", duplo(t, falha).client)).toBe("erro");
      expect(
        await lerTelaAuto("cap-1", "org-1", duplo(t, { data: "inventado", error: null }).client),
      ).toBe("erro");
      expect(await lerTelaAuto("cap-1", null, duplo(t, { data: "so_registrar" }).client)).toBe(
        "erro",
      );
    }
  });
  it("falha/retorno inválido + modo `valendo` confirmado = 'erro_valendo' (saída para o gestor)", async () => {
    for (const t of [
      falha,
      { data: { modo: "valendo", manual: true, avaliacao: {} }, error: null },
    ]) {
      const { rpc, client } = duplo(t, { data: "valendo", error: null });
      expect(await lerTelaAuto("cap-1", "org-1", client)).toBe("erro_valendo");
      expect(rpc.mock.calls[1]).toEqual(["exclusive_auto_modo", { _org: "org-1" }]);
    }
  });
  it("função ausente (migration não aplicada) só vira tela de hoje com o modo CONFIRMADO pelo banco", async () => {
    const ausente = { data: null, error: { message: "x", code: "PGRST202" } };
    for (const modo of ["so_registrar", "desligado"])
      expect(
        await lerTelaAuto("cap-1", "org-1", duplo(ausente, { data: modo, error: null }).client),
      ).toMatchObject({ modo, avaliacao: null });
    expect(await lerTelaAuto("cap-1", "org-1", duplo(ausente, falha).client)).toBe("erro");
  });
  it("recuperação: resposta válida volta a valer na nova tentativa", async () => {
    let n = 0;
    const t = () => Promise.resolve(n++ === 0 ? falha : { data: tela(av()), error: null });
    const { client } = duplo(t, { data: "valendo", error: null });
    expect(await lerTelaAuto("cap-1", "org-1", client)).toBe("erro_valendo");
    expect(await lerTelaAuto("cap-1", "org-1", client)).toMatchObject({ modo: "valendo" });
  });
});

describe("T26 fora de 'valendo' a tela é a de hoje", () => {
  for (const modo of ["so_registrar", "desligado"] as const)
    it(`${modo}: componente não desenha nada e autoValendo=false`, () => {
      const { container } = monta(tela(av({ bloqueios: ["d"] }), modo));
      expect(container.innerHTML).toBe("");
      expect(autoValendo(tela(av(), modo))).toBe(false);
    });
  it("sem resposta (erro/sem módulo) ou captação normal: nada muda", () => {
    expect(monta(null).container.innerHTML).toBe("");
    expect(autoValendo(null)).toBe(false);
    expect(autoValendo({ ...tela(av()), manual: false })).toBe(false);
    expect(autoValendo(tela(av()))).toBe(true);
  });
  it("texto do cartão de envio em so_registrar continua o atual (#541)", () => {
    expect(TEXTO_MANUAL_ENVIO).toBe(
      "Contrato assinado anexado. Ao enviar, a captação é aprovada na hora: passa a contar como assinada, entra no mapa e no alerta de vencimento.",
    );
  });
});

describe("mensagensAuto (regra pura)", () => {
  it("decisão B: só a–d desligam o Enviar; avisos e motivos não", () => {
    expect(mensagensAuto(av({ avisos: ["e", "h"], motivos_gestor: ["G5"] })).podeEnviar).toBe(true);
    for (const b of ["a", "b", "c", "d"])
      expect(mensagensAuto(av({ bloqueios: [b] })).podeEnviar).toBe(false);
    expect(mensagensAuto(null).podeEnviar).toBe(false);
  });
  it("frase da data diz de onde o prazo conta (data_inicio quando existe)", () => {
    expect(textoDataLida(av())).toBe(
      "Data de assinatura lida do contrato: 28/11/2026. O prazo e o alerta de vencimento contam a partir dela.",
    );
    expect(textoDataLida(av({ data_inicio: "2026-12-01" }))).toBe(
      "Data de assinatura lida do contrato: 28/11/2026. A vigência começa em 01/12/2026: o prazo e o alerta de vencimento contam a partir do início da vigência.",
    );
    expect(textoDataLida(av({ data_base: null }))).toMatch(/sai da leitura do contrato/);
    expect(autoValendo("erro")).toBe(false);
  });
  it("informativo do mesmo corretor (h_mesmo_corretor) não vira aviso", () => {
    const m = mensagensAuto(av({ informativos: ["h_mesmo_corretor"] }));
    expect(m.avisos).toHaveLength(0);
    expect(m.tudoCerto).not.toBeNull();
  });
});
