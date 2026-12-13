// @vitest-environment jsdom
/**
 * F2 "tela do corretor" da aprovação automática da captação manual (SPEC t_29c5d321 §5 e §12 T17–T26; cartão
 * t_e37cca2b; decisão B de Denis 08/12: só a–d bloqueiam, o resto aprova com selo).
 * Executa o componente real (EnvioAutoManual) e as chamadas reais de captacao-auto-db com o cliente simulado.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, type ReactNode } from "react";

// ---------------------------------------------------------------- Fatia 2 (t_ea1d49ed): rede falsa (kit modelo-rota-real)
// O cliente do app (@/integrations/supabase/client) é o supabase-js REAL; só o `fetch` é falso e registra cada chamada
// com o `sub` do JWT de quem age. Os testes antigos deste arquivo passam o próprio cliente e não usam este.
type Resp = { status: number; body: unknown };
type ChamadaRede = { url: string; metodo: string; corpo: unknown; sub: string | null };
const R = vi.hoisted(() => {
  const r = {
    URL: "https://exemplo-teste.supabase.co",
    uid: null as string | null,
    chamadas: [] as ChamadaRede[],
    fora: 0,
    toasts: [] as string[],
    avisos: [] as unknown[],
    leituras: [] as string[],
    banco: (() => ({ status: 404, body: {} })) as (
      url: string,
      metodo: string,
      sub: string | null,
      corpo: unknown,
      objeto: boolean,
    ) => Resp,
    fetchFalso: null as unknown as (i: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  };
  r.fetchFalso = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(r.URL)) {
      r.fora++;
      return new Response("{}", { status: 599 });
    }
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const meio = (h.get("authorization") ?? "").replace(/^Bearer\s+/i, "").split(".")[1] ?? "";
    const sub = meio.startsWith("u-") ? meio.slice(2) : null;
    let corpo: unknown = null;
    try {
      corpo = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    } catch {
      corpo = null;
    }
    const caminho = url.slice(r.URL.length);
    const metodo = init?.method ?? "GET";
    r.chamadas.push({ url: caminho, metodo, corpo, sub });
    const objeto = (h.get("accept") ?? "").includes("vnd.pgrst.object");
    const x = r.banco(caminho, metodo, sub, corpo, objeto);
    return new Response(JSON.stringify(x.body), {
      status: x.status,
      headers: { "content-type": "application/json" },
    });
  };
  return r;
});
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const clientes = new Map<string, object>();
  const atual = () => {
    const uid = R.uid ?? "";
    if (!clientes.has(uid))
      clientes.set(
        uid,
        createClient(R.URL, "sb_publishable_teste_ficticio", {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: {
            fetch: R.fetchFalso as unknown as typeof fetch,
            ...(uid ? { headers: { Authorization: `Bearer cabecalho.u-${uid}.assinatura` } } : {}),
          },
        }),
      );
    return clientes.get(uid)!;
  };
  return {
    supabase: new Proxy(
      {},
      {
        get: (_, p) => {
          const c = atual();
          const v = Reflect.get(c, p);
          return typeof v === "function" ? v.bind(c) : v;
        },
      },
    ),
  };
});
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: Record<string, unknown>) => ({
    options: opts,
    useParams: () => ({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }),
  }),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  Outlet: () => null,
  useNavigate: () => () => Promise.resolve(),
  useRouter: () => ({}),
  useRouterState: () => ({}),
  redirect: (o: unknown) => o,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createMiddleware: () => ({ server: (f: unknown) => f }),
  createServerFn: () => {
    const b = {
      middleware: () => b,
      validator: () => b,
      inputValidator: () => b,
      handler: () => async () => {
        throw new Error("server function fora do escopo do teste");
      },
    };
    return b;
  },
}));
vi.mock("sonner", () => {
  const t = (m: unknown) => void R.toasts.push(String(m));
  return { toast: Object.assign(t, { success: t, error: t, info: t, warning: t }) };
});
vi.mock("@/lib/exclusive-captures-ai.functions", () => ({
  extractCaptureDocument: () => Promise.resolve({ ok: false }),
  extractSignedContract: (a: { data: { storagePath: string } }) => {
    R.leituras.push(a.data.storagePath); // V15: a leitura só existe para o arquivo efetivamente anexado
    return Promise.resolve({ ok: true, values: {} });
  },
}));
vi.mock("@/lib/captacao-remover-documento.functions", () => ({
  limparArquivoSubstituido: () => Promise.resolve(null),
  removerDocumentoCaptacao: () => Promise.resolve(null),
  removerProprietarioCaptacao: () => Promise.resolve(null),
}));
// Aviso pós-transição (avisarTransicao): registra o evento pedido; "enviada" = aprovada=false.
vi.mock("@/lib/captacao-notifications.functions", () => ({
  notifyCaptureTransition: (input: unknown) => {
    R.avisos.push(input);
    return Promise.resolve({ notified: 0, sent: 0 });
  },
}));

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

// =====================================================================================================
// Fatia 2 da SPEC t_1877a57d (cartão t_ea1d49ed): confirmação do Enviar (P2), frase prévia acima de "Enviar para o
// gestor", "A data está errada" que nunca aprova e leitura já contestada (P1). Molde do kit
// (modelo-rota-real.test.ts): ROTA REAL /exclusividades/$id montada, supabase-js REAL e SÓ o `fetch` falso (R acima),
// com o banco respondendo pelo JWT de quem age. Dados 100% fictícios.
// TOTAL esperado = 23 = 20 positivos (V1–V16, com V8 em 5 linhas) + 3 negativos de papel (V17–V19), conferido no
// afterAll (it.skip, filtro ou teste a menos derrubam a suíte).
// =====================================================================================================
import { AuthContextParaTeste } from "@/lib/auth";
import { Route as RotaCaptacao } from "@/routes/_authenticated/exclusividades.$id";
import { Route as RotaAutenticada } from "@/routes/_authenticated/route";
import {
  TEXTO_APROVADA,
  TEXTO_ENVIADO_GESTOR,
  TEXTO_ENVIADO_GESTOR_AGUARDA,
  TEXTO_ERRO_TELA_AUTO_VALENDO,
  TEXTO_TUDO_CERTO,
} from "@/lib/captacao-auto-textos";

// Textos da §4 copiados LITERALMENTE da SPEC (não das constantes): o teste falha se a tela divergir da spec.
const SPEC_CONFIRMA =
  "Você conferiu os dados lidos do contrato e a data de assinatura? Ao enviar, a captação é aprovada na hora e passa a contar no mês da assinatura.";
const SPEC_CONFIRMA_SELO =
  "Você conferiu os dados lidos do contrato e a data de assinatura? Ao enviar, a captação é aprovada na hora com um selo e o gestor confere depois. Ela passa a contar no mês da assinatura.";
const SPEC_PREVIA_APROVA =
  "Ao tocar aqui, a captação será aprovada com selo e o gestor revisa depois.";
const SPEC_PREVIA_AGUARDA =
  "Ao tocar aqui, a captação vai ficar aguardando o gestor. Ela não é aprovada antes disso.";
const SPEC_CONFIRMA_DATA_ERRADA =
  "Vou mandar só esta captação para o gestor corrigir a data. Ela fica aguardando o gestor e não é aprovada antes disso. Pode ser?";
const SPEC_CONTESTADA =
  "A data deste contrato foi marcada como errada. O gestor precisa corrigir antes. Toque em Enviar para o gestor.";
// Confirmação do caminho de hoje (so_registrar), que não pode mudar.
const CONFIRMA_LEGADO =
  "Você conferiu os dados lidos do contrato assinado e a data de assinatura? Ao enviar, a captação é aprovada na hora e passa a contar no mês da assinatura.";

const TOTAL_FATIA2 = 23;
let executadosFatia2 = 0;

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_OUTRA = "22222222-2222-4222-8222-222222222222";
const CAP_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const CAP_OUTRA = "eeeeeeee-eeee-4eee-8eee-ffffffffffff"; // captação da OUTRA imobiliária (fixture distinta)
const CAPTADOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GESTOR_LIDER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OUTRO_CORRETOR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ADM = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const MAX_SUPER = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";
const LOCACAO = "aaaaaaaa-aaaa-4aaa-8aaa-000000000003";
const CORRETOR_OUTRA_ORG = "aaaaaaaa-aaaa-4aaa-8aaa-000000000004";
const ADM_OUTRA_ORG = "aaaaaaaa-aaaa-4aaa-8aaa-000000000005";
// Matriz §6 (fixtures fictícias): imobiliária e papel de cada pessoa. "abre" = RLS exclusive_can_view da captação.
const PESSOAS: Record<string, { org: string; papeis: string[] }> = {
  [CAPTADOR]: { org: ORG, papeis: ["corretor"] },
  [GESTOR_LIDER]: { org: ORG, papeis: ["gestor"] },
  [OUTRO_CORRETOR]: { org: ORG, papeis: ["corretor"] },
  [ADM]: { org: ORG, papeis: ["admin"] },
  [MAX_SUPER]: { org: ORG, papeis: ["super_admin"] }, // MAX dentro da imobiliária (contexto de plataforma)
  [LOCACAO]: { org: ORG, papeis: ["locacao"] },
  [CORRETOR_OUTRA_ORG]: { org: ORG_OUTRA, papeis: ["corretor"] },
  [ADM_OUTRA_ORG]: { org: ORG_OUTRA, papeis: ["admin"] },
};
const DOC_ID = "99999999-9999-4999-8999-000000000001";
const LEITURA_EM = "2026-11-30T12:00:01+00:00";
type Linha = Record<string, unknown>;
const B = {
  capture: {} as Linha,
  outra: {} as Linha, // captação da outra imobiliária
  docs: [] as Linha[],
  tela: null as unknown as unknown | (() => unknown),
  telaFalha: false,
  modo: "valendo",
  aoEnviar: null as null | ((rpc: string, corpo: Linha) => Linha),
};
// Quem vê a captação (exclusive_can_view): o captador e, na MESMA imobiliária, gestor líder, Adm e MAX.
// Outro corretor, Locação, qualquer pessoa de outra imobiliária e anon não.
const veCap = (sub: string | null, cap: Linha) => {
  const p = sub ? PESSOAS[sub] : undefined;
  if (!p || p.org !== cap.organization_id) return false;
  return (
    sub === cap.captor_id || p.papeis.some((r) => ["gestor", "admin", "super_admin"].includes(r))
  );
};
const ve = (sub: string | null) => veCap(sub, B.capture);
const idDaUrl = (url: string) => /[?&]id=eq\.([0-9a-f-]+)/.exec(url)?.[1] ?? null;
const erroPg = (status: number, code: string, message: string): Resp => ({
  status,
  body: { code, message, details: null, hint: null },
});
function bancoFatia2(
  url: string,
  metodo: string,
  sub: string | null,
  corpo: unknown,
  objeto: boolean,
) {
  const [caminho] = url.split("?");
  const c = (corpo ?? {}) as Linha;
  if (caminho.startsWith("/storage/v1/object/"))
    return { status: 200, body: { Key: caminho, Id: "arquivo-ficticio" } };
  if (caminho === "/rest/v1/exclusive_captures") {
    const id = idDaUrl(url);
    const linhas = [B.capture, B.outra].filter((l) => veCap(sub, l) && (!id || l.id === id));
    return objeto
      ? linhas.length === 1
        ? { status: 200, body: linhas[0] }
        : erroPg(406, "PGRST116", "JSON object requested, multiple (or no) rows returned")
      : { status: 200, body: linhas };
  }
  if (caminho === "/rest/v1/exclusive_documents")
    return { status: 200, body: ve(sub) ? B.docs : [] };
  if (caminho === "/rest/v1/user_roles")
    return { status: 200, body: (PESSOAS[sub ?? ""]?.papeis ?? []).map((role) => ({ role })) };
  if (!caminho.startsWith("/rest/v1/rpc/"))
    return objeto ? erroPg(406, "PGRST116", "sem linha") : { status: 200, body: [] };
  const rpc = caminho.slice("/rest/v1/rpc/".length);
  if (!sub) return erroPg(401, "42501", "permission denied");
  switch (rpc) {
    case "current_org_id":
      return { status: 200, body: PESSOAS[sub]?.org ?? null };
    case "is_platform_super_admin":
      return { status: 200, body: false };
    case "exclusive_auto_modo":
      return { status: 200, body: B.modo };
    case "exclusive_auto_tela":
      if (!ve(sub)) return erroPg(400, "P0001", "Captação não disponível");
      return B.telaFalha
        ? erroPg(500, "XX000", "falha simulada")
        : {
            status: 200,
            body: typeof B.tela === "function" ? (B.tela as () => unknown)() : B.tela,
          };
    case "exclusive_save":
      B.capture.form_data = c._form;
      return { status: 200, body: null };
    case "exclusive_register_document":
      B.docs = B.docs.filter((d) => d.kind !== c._kind);
      B.docs.push({
        id: `99999999-9999-4999-8999-00000000000${B.docs.length + 2}`,
        capture_id: CAP_ID,
        kind: c._kind,
        owner_index: c._owner,
        storage_path: c._path,
        file_name: c._file_name,
        created_at: new Date().toISOString(),
      });
      return { status: 200, body: null };
    case "exclusive_auto_enviar":
    case "exclusive_auto_enviar_gestor": {
      // Mesma guarda da função: só o captador (captor_id = auth.uid()) envia.
      if (sub !== B.capture.captor_id) return erroPg(400, "P0001", "Ação não permitida");
      const r = B.aoEnviar?.(rpc, c) ?? { status: "aprovada", destino: "auto" };
      B.capture.status = r.status;
      return { status: 200, body: r };
    }
    case "exclusive_transition":
      if (sub !== B.capture.captor_id) return erroPg(400, "P0001", "Ação não permitida");
      B.capture.status = "aprovada";
      return { status: 200, body: null };
    case "exclusive_history_view":
    case "exclusive_address_conflicts":
      return { status: 200, body: [] };
    default:
      return { status: 200, body: null };
  }
}

const avF = (p: Partial<AvaliacaoAuto> = {}): AvaliacaoAuto => ({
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
const telaF = (a: AvaliacaoAuto | null, doc: string | null = DOC_ID) => ({
  modo: "valendo",
  manual: true,
  data_travada: !!a?.data_base,
  avaliacao: a,
  document_id: doc,
  leitura_em: doc ? LEITURA_EM : null,
});
function preparaF(o: { tela?: unknown; comContrato?: boolean; modo?: string } = {}) {
  B.capture = {
    id: CAP_ID,
    organization_id: ORG,
    unit_id: null,
    captor_id: CAPTADOR,
    created_by: CAPTADOR,
    broker_name: "Corretor Ficticio",
    broker_cpf: "",
    broker_creci: "",
    status: "rascunho",
    manual: true,
    signed_on: null,
    archived_at: null,
    discarded_at: null,
    finalizada_at: null,
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00Z",
    form_data: {
      dossie: [],
      data_assinatura: "2026-11-20",
      imovel: { endereco: "Rua Ficticia 1", municipio: "Cidade Ficticia" },
      condicoes: { prazo_dias_numero: "180", comissao_percentual_numero: "6" },
      proprietario_1: { nome_completo: "Proprietario Ficticio" },
    },
  };
  B.docs =
    (o.comContrato ?? true)
      ? [
          {
            id: DOC_ID,
            capture_id: CAP_ID,
            kind: "assinado",
            owner_index: 0,
            storage_path: `${ORG}/${CAP_ID}/contrato.pdf`,
            file_name: "contrato.pdf",
            created_at: "2026-11-30T12:00:00Z",
          },
        ]
      : [];
  // Isole a leitura/contestação do contrato com os demais documentos já anexados.
  for (const kind of ["cnh", "matricula", "iptu"]) {
    B.docs.push({
      id: kind,
      capture_id: CAP_ID,
      kind,
      owner_index: kind === "cnh" ? 1 : 0,
      storage_path: `teste/${kind}.pdf`,
      file_name: `${kind}.pdf`,
      created_at: "2026-11-30T12:00:00Z",
    });
  }
  B.outra = {
    ...B.capture,
    id: CAP_OUTRA,
    organization_id: ORG_OUTRA,
    captor_id: CORRETOR_OUTRA_ORG,
    created_by: CORRETOR_OUTRA_ORG,
    broker_name: "Corretor Outra Ficticia",
  };
  B.tela = o.tela ?? telaF(avF());
  B.telaFalha = false;
  B.modo = o.modo ?? (o.tela as { modo?: string } | undefined)?.modo ?? "valendo";
  B.aoEnviar = null;
}
function montaRota(uid: string | null, roles: string[] = ["corretor"]) {
  R.uid = uid;
  const Pagina = (RotaCaptacao as unknown as { options: { component: () => ReactNode } }).options
    .component;
  const auth = {
    session: null,
    user: uid ? { id: uid } : null,
    roles,
    loading: false,
    hasRole: (r: string) => roles.includes(r),
    hasAny: (rs: string[]) => rs.some((r) => roles.includes(r)),
    platformAdmin: false,
    platformContext: null,
    platformReady: true,
  } as never;
  return render(
    createElement(AuthContextParaTeste.Provider, { value: auth }, createElement(Pagina)),
  );
}
const rpcs = (nome: string) =>
  R.chamadas.filter((c) => c.url === `/rest/v1/rpc/${nome}`).map((c) => c.corpo);
const ESCRITAS = [
  "exclusive_auto_enviar",
  "exclusive_auto_enviar_gestor",
  "exclusive_auto_informar_data",
  "exclusive_transition",
  "exclusive_set_signed_on",
  "exclusive_confirmar_data_assinatura",
];
const escritasF = () =>
  R.chamadas.map((c) => c.url.replace("/rest/v1/rpc/", "")).filter((n) => ESCRITAS.includes(n));
async function abrirEnvio() {
  await waitFor(() => expect(rpcs("exclusive_auto_tela").length).toBeGreaterThan(0));
  fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
  return screen.findByTestId("envio-auto");
}
/** A frase prévia vem ANTES (acima, numa coluna) do botão "Enviar para o gestor". */
const acimaDe = (a: Element, b: Element) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
let confirmarF: ReturnType<typeof vi.fn>;

describe("Fatia 2 — confirmação do Enviar, frase prévia e 'A data está errada' (rota real, t_ea1d49ed)", () => {
  beforeEach(() => {
    R.chamadas = [];
    R.fora = 0;
    R.toasts = [];
    R.avisos = [];
    R.banco = bancoFatia2;
    vi.stubGlobal("fetch", R.fetchFalso); // qualquer fetch fora do cliente também é contado
    confirmarF = vi.fn(() => true);
    window.confirm = confirmarF as unknown as typeof window.confirm;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    expect(R.fora).toBe(0);
  });
  afterAll(() => {
    expect(executadosFatia2).toBe(TOTAL_FATIA2);
  });

  it("V1: Enviar abre a confirmação e NENHUMA RPC de envio sai antes do Sim", async () => {
    executadosFatia2++;
    preparaF();
    let escritasNaHora = -1;
    confirmarF.mockImplementation(() => {
      escritasNaHora = escritasF().length;
      return false;
    });
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    expect(confirmarF).toHaveBeenCalledTimes(1);
    expect(escritasNaHora).toBe(0);
  });

  it("V2: Cancelar/Voltar na confirmação: nenhuma RPC, nenhum toast, nenhum aviso", async () => {
    executadosFatia2++;
    preparaF();
    confirmarF.mockReturnValue(false);
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    R.chamadas = [];
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    await new Promise((r) => setTimeout(r, 50));
    expect(R.chamadas.filter((c) => c.url.startsWith("/rest/v1/rpc/"))).toEqual([]);
    expect(R.toasts).toEqual([]);
    expect(R.avisos).toEqual([]);
    expect(B.capture.status).toBe("rascunho");
  });

  it("V3: Sim = exatamente 1 chamada exclusive_auto_enviar, payload só com o id e o JWT do captador", async () => {
    executadosFatia2++;
    preparaF();
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    await waitFor(() => expect(R.toasts).toContain(TEXTO_APROVADA));
    expect(rpcs("exclusive_auto_enviar")).toEqual([{ _id: CAP_ID }]);
    expect(escritasF()).toEqual(["exclusive_auto_enviar"]);
    expect(R.chamadas.find((c) => c.url === "/rest/v1/rpc/exclusive_auto_enviar")?.sub).toBe(
      CAPTADOR,
    );
  });

  it("V4: texto da confirmação SEM aviso nem motivo, exato da §4", async () => {
    executadosFatia2++;
    preparaF();
    confirmarF.mockReturnValue(false);
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    expect(confirmarF).toHaveBeenCalledWith(SPEC_CONFIRMA);
  });

  it("V5: texto da confirmação COM aviso (e–h) ou motivo G, exato da §4", async () => {
    executadosFatia2++;
    for (const a of [
      avF({ avisos: ["e"], destino: "selo" }),
      avF({ avisos: ["h"], destino: "selo" }),
      avF({ motivos_gestor: ["G3"], destino: "selo" }),
    ]) {
      preparaF({ tela: telaF(a) });
      confirmarF.mockClear();
      confirmarF.mockReturnValue(false);
      montaRota(CAPTADOR);
      const caixa = await abrirEnvio();
      fireEvent.click(within(caixa).getByTestId("auto-enviar"));
      expect(confirmarF).toHaveBeenCalledWith(SPEC_CONFIRMA_SELO);
      cleanup();
    }
    expect(escritasF()).toEqual([]);
  });

  it("V6: bloqueio a–d: o Enviar continua desligado (regressão) e não abre confirmação", async () => {
    executadosFatia2++;
    for (const b of ["a", "b", "c", "d"]) {
      preparaF({
        tela: telaF(
          avF({ bloqueios: [b], destino: "bloqueado", ...(b === "a" ? { data_base: null } : {}) }),
        ),
      });
      montaRota(CAPTADOR);
      const caixa = await abrirEnvio();
      const enviar = within(caixa).getByTestId("auto-enviar") as HTMLButtonElement;
      expect(enviar.disabled).toBe(true);
      fireEvent.click(enviar);
      cleanup();
    }
    expect(confirmarF).not.toHaveBeenCalled();
    expect(escritasF()).toEqual([]);
  });

  it("V7: frase prévia sem bloqueio = 'será aprovada com selo', acima de 'Enviar para o gestor' (sem confirmação, P3)", async () => {
    executadosFatia2++;
    preparaF();
    B.aoEnviar = () => ({ status: "aprovada", destino: "auto" });
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    const previa = within(caixa).getByTestId("auto-previa-gestor");
    expect(previa.textContent).toBe(SPEC_PREVIA_APROVA);
    const gestor = within(caixa).getByTestId("auto-enviar-gestor");
    expect(acimaDe(previa, gestor)).toBe(true);
    fireEvent.click(gestor);
    await waitFor(() => expect(R.toasts).toContain(TEXTO_ENVIADO_GESTOR));
    expect(confirmarF).not.toHaveBeenCalled(); // P3: a frase prévia basta
  });

  const AGUARDA: [string, AvaliacaoAuto][] = [
    ["a", avF({ bloqueios: ["a"], data_base: null, data_fonte: null, destino: "bloqueado" })],
    ["b", avF({ bloqueios: ["b"], destino: "bloqueado" })],
    ["c", avF({ bloqueios: ["c"], vence_em: "2026-01-10", destino: "bloqueado" })],
    ["d", avF({ bloqueios: ["d"], destino: "bloqueado" })],
    [
      "sem_leitura",
      avF({ tem_leitura: false, bloqueios: ["a"], data_base: null, data_fonte: null }),
    ],
  ];
  for (const [nome, a] of AGUARDA)
    it(`V8 [${nome}]: frase prévia "vai ficar aguardando o gestor", acima do botão`, async () => {
      executadosFatia2++;
      preparaF({ tela: telaF(a) });
      montaRota(CAPTADOR);
      const caixa = await abrirEnvio();
      const previa = within(caixa).getByTestId("auto-previa-gestor");
      expect(previa.textContent).toBe(SPEC_PREVIA_AGUARDA);
      expect(within(caixa).queryByText(SPEC_PREVIA_APROVA)).toBeNull();
      expect(acimaDe(previa, within(caixa).getByTestId("auto-enviar-gestor"))).toBe(true);
    });

  it("V9: erro de conferência (erro_valendo): frase 'aguardando' acima da saída; a saída só encaminha e não aprova", async () => {
    executadosFatia2++;
    preparaF();
    B.telaFalha = true;
    B.aoEnviar = () => ({ status: "enviada", destino: "erro" });
    montaRota(CAPTADOR);
    fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
    const erro = await screen.findByTestId("auto-erro");
    expect(within(erro).getByText(TEXTO_ERRO_TELA_AUTO_VALENDO)).toBeTruthy();
    const previa = within(erro).getByTestId("auto-previa-gestor");
    expect(previa.textContent).toBe(SPEC_PREVIA_AGUARDA);
    const saida = within(erro).getByTestId("auto-erro-enviar-gestor") as HTMLButtonElement;
    expect(acimaDe(previa, saida)).toBe(true);
    expect(saida.disabled).toBe(false);
    fireEvent.click(saida);
    await waitFor(() => expect(R.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
    expect(rpcs("exclusive_auto_enviar_gestor")).toEqual([
      {
        _id: CAP_ID,
        _data_errada: false,
        _document_id: null,
        _leitura_em: null,
        _so_encaminhar: true,
      },
    ]);
    expect(escritasF()).toEqual(["exclusive_auto_enviar_gestor"]);
    expect(B.capture.status).toBe("enviada");
    expect(R.toasts).not.toContain(TEXTO_APROVADA);
    expect(confirmarF).not.toHaveBeenCalled(); // P3: a frase prévia basta
    await waitFor(() =>
      expect(R.avisos).toEqual([{ data: { captureId: CAP_ID, evento: "enviada" } }]),
    );
  });

  it("V10: 'A data está errada' abre a confirmação NOVA, com o texto exato da §4", async () => {
    executadosFatia2++;
    preparaF();
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    const grupo = within(caixa).getByTestId("auto-confirma-data");
    expect(within(grupo).getByText(SPEC_CONFIRMA_DATA_ERRADA)).toBeTruthy();
    expect(within(grupo).getByRole("button", { name: "Sim, enviar" })).toBeTruthy();
    expect(within(grupo).getByRole("button", { name: "Voltar" })).toBeTruthy();
    expect(escritasF()).toEqual([]);
  });

  it("V11: 'Sim, enviar' da data errada: _data_errada=true, _document_id e _leitura_em mostrados, SEM data", async () => {
    executadosFatia2++;
    preparaF();
    B.aoEnviar = () => ({ status: "enviada", destino: "auto" });
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    await waitFor(() => expect(rpcs("exclusive_auto_enviar_gestor")).toHaveLength(1));
    const corpo = rpcs("exclusive_auto_enviar_gestor")[0] as Linha;
    expect(corpo).toEqual({
      _id: CAP_ID,
      _data_errada: true,
      _document_id: DOC_ID,
      _leitura_em: LEITURA_EM,
      _so_encaminhar: false,
    });
    expect(Object.keys(corpo)).not.toContain("_date");
    expect(JSON.stringify(corpo).replace(LEITURA_EM, "")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(escritasF()).toEqual(["exclusive_auto_enviar_gestor"]);
    expect(confirmarF).not.toHaveBeenCalled(); // a confirmação desta ação é a da própria tela
  });

  it("V12: banco devolve 'enviada' → 'Enviado! O gestor foi avisado.' e aviso com aprovada=false", async () => {
    executadosFatia2++;
    preparaF();
    B.aoEnviar = () => ({ status: "enviada", destino: "auto" });
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_DATA_ERRADA }));
    fireEvent.click(within(caixa).getByRole("button", { name: BOTAO_CONFIRMA_SIM }));
    await waitFor(() => expect(R.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
    expect(TEXTO_ENVIADO_GESTOR_AGUARDA).toBe("Enviado! O gestor foi avisado.");
    expect(R.toasts).not.toContain(TEXTO_APROVADA);
    expect(R.toasts).not.toContain(TEXTO_ENVIADO_GESTOR);
    // avisarTransicao("enviar", id, notify, false) → evento "enviada" (nunca "aprovada_manual").
    await waitFor(() =>
      expect(R.avisos).toEqual([{ data: { captureId: CAP_ID, evento: "enviada" } }]),
    );
    expect(B.capture.status).toBe("enviada");
  });

  it("V13: leitura já contestada (G6): Enviar desligado, frase da §4, prévia 'aguardando' e só 'Enviar para o gestor' ativo", async () => {
    executadosFatia2++;
    preparaF({ tela: telaF(avF({ motivos_gestor: ["G6"], destino: "selo" })) });
    B.capture.status = "devolvida";
    B.aoEnviar = () => ({ status: "enviada", destino: "selo" });
    montaRota(CAPTADOR);
    const caixa = await abrirEnvio();
    // O CARTÃO INTEIRO (título, texto de envio, prévia do contrato e o bloco de envio), não só o envio-auto.
    const cartaoInteiro = caixa.closest("div.space-y-3") as HTMLElement;
    expect(cartaoInteiro).toBeTruthy();
    const textoCartao = cartaoInteiro.textContent ?? "";
    expect(within(cartaoInteiro).getAllByText(SPEC_CONTESTADA)).toHaveLength(1);
    expect(textoCartao).not.toMatch(/aprovada na hora/);
    expect(textoCartao).not.toMatch(/será aprovada/);
    expect(textoCartao).not.toContain(TEXTO_MOTIVO_GESTOR); // "aprovada com um selo" seria falso
    expect(within(cartaoInteiro).queryByTestId("texto-envio-manual")).toBeNull();
    expect(document.body.textContent).not.toMatch(/aprovada na hora/);
    expect((within(caixa).getByTestId("auto-enviar") as HTMLButtonElement).disabled).toBe(true);
    expect(within(caixa).queryByRole("button", { name: BOTAO_DATA_ERRADA })).toBeNull();
    expect(within(caixa).getByTestId("auto-previa-gestor").textContent).toBe(SPEC_PREVIA_AGUARDA);
    const gestor = within(caixa).getByTestId("auto-enviar-gestor") as HTMLButtonElement;
    expect(gestor.disabled).toBe(false);
    fireEvent.click(within(caixa).getByTestId("auto-enviar"));
    expect(confirmarF).not.toHaveBeenCalled();
    fireEvent.click(gestor);
    await waitFor(() => expect(R.toasts).toContain(TEXTO_ENVIADO_GESTOR_AGUARDA));
    expect(escritasF()).toEqual(["exclusive_auto_enviar_gestor"]);
    expect(R.toasts).not.toContain(TEXTO_APROVADA);
  });

  it("V14: so_registrar = tela de hoje (mesmo cartão do banco sem a F2; sem frase prévia; confirmação antiga)", async () => {
    executadosFatia2++;
    const cartao = async () => {
      await waitFor(() => expect(rpcs("exclusive_auto_tela").length).toBeGreaterThan(0));
      await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
      fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
      return (await screen.findByTestId("texto-envio-manual")).closest(
        "div.space-y-3",
      ) as HTMLElement;
    };
    preparaF({
      tela: { modo: "so_registrar", manual: true, data_travada: false, avaliacao: null },
    });
    montaRota(CAPTADOR);
    const html1 = (await cartao()).innerHTML;
    cleanup();
    // Controle: banco SEM a F2 (função ausente); o modo confirmado é so_registrar.
    preparaF({ modo: "so_registrar" });
    R.banco = (url, m, sub, corpo, objeto) =>
      url.startsWith("/rest/v1/rpc/exclusive_auto_tela")
        ? erroPg(404, "PGRST202", "Could not find the function")
        : bancoFatia2(url, m, sub, corpo, objeto);
    montaRota(CAPTADOR);
    const c = await cartao();
    expect(c.innerHTML).toBe(html1);
    expect(screen.queryByTestId("auto-previa-gestor")).toBeNull();
    expect(screen.queryByTestId("envio-auto")).toBeNull();
    fireEvent.click(within(c).getByRole("button", { name: /Enviar e aprovar/ }));
    await waitFor(() => expect(rpcs("exclusive_transition")).toHaveLength(1));
    expect(confirmarF.mock.calls).toEqual([[CONFIRMA_LEGADO]]);
    expect(escritasF()).toEqual(["exclusive_transition"]);
  });

  it("V15: jornada do celular no caminho feliz = 3 toques (arquivo, Enviar, Sim), leitura do arquivo anexado", async () => {
    executadosFatia2++;
    preparaF({ comContrato: false });
    // Falso backend: a avaliação só fica pronta para o documento EFETIVAMENTE registrado E lido pela IA (mesmo
    // storage_path). Antes disso, a tela é a de "sem leitura" (Enviar desligado).
    const semLeitura = telaF(
      avF({ tem_leitura: false, bloqueios: ["a"], data_base: null, data_fonte: null }),
      null,
    );
    let telaPronta: { document_id: string | null } | null = null;
    B.tela = () => {
      const doc = B.docs.find((d) => d.kind === "assinado");
      if (!doc || !R.leituras.includes(String(doc.storage_path))) return semLeitura;
      telaPronta = telaF(avF(), String(doc.id));
      return telaPronta;
    };
    let toques = 0;
    const toque = (alvo: Element, e: "click" | "change" = "click", dados?: object) => {
      toques++;
      if (e === "change") fireEvent.change(alvo, dados);
      else fireEvent.click(alvo);
    };
    confirmarF.mockImplementation(() => {
      toques++; // toque 3: "OK"/"Sim" na confirmação nativa
      return true;
    });
    montaRota(CAPTADOR);
    const input = await screen.findByLabelText("Enviar Contrato assinado (PDF ou foto)");
    expect(R.leituras).toEqual([]);
    toque(input, "change", {
      target: { files: [new File(["%PDF-1.4"], "contrato.pdf", { type: "application/pdf" })] },
    }); // toque 1: arquivo/foto
    // Sem toque no passo: depois da leitura a rota leva direto ao envio.
    const caixa = await screen.findByTestId("envio-auto", {}, { timeout: 4000 });
    await within(caixa).findByText(TEXTO_TUDO_CERTO("28/11/2026"));
    const registrado = rpcs("exclusive_register_document") as Linha[];
    expect(registrado).toHaveLength(1);
    const doc = B.docs.find((d) => d.kind === "assinado")!;
    expect(doc.storage_path).toBe(registrado[0]._path);
    expect(R.leituras).toEqual([registrado[0]._path]); // a leitura é do arquivo anexado
    expect(telaPronta).toMatchObject({ document_id: doc.id }); // avaliação ligada ao documento criado
    expect(doc.id).not.toBe(DOC_ID);
    toque(within(caixa).getByTestId("auto-enviar")); // toque 2: Enviar
    await waitFor(() => expect(R.toasts).toContain(TEXTO_APROVADA));
    expect(toques).toBe(3);
    expect(confirmarF).toHaveBeenCalledTimes(1);
    expect(rpcs("exclusive_auto_enviar")).toEqual([{ _id: CAP_ID }]);
    expect(escritasF()).toEqual(["exclusive_auto_enviar"]);
    expect(B.capture.status).toBe("aprovada");
  });

  it("V16: Chrome 390 px na ROTA VIVA /exclusividades/$id (AppShell real): botões ≥ 48 px, prévia acima do gestor, sem rolagem horizontal", async () => {
    executadosFatia2++;
    // Pior caso de texto: aviso longo (e). Dados fictícios; o app real (vite dev) lê este banco por HTTP local.
    preparaF({ tela: telaF(avF({ avisos: ["e"], destino: "selo" })) });
    const r = await medirRotaVivaNoChrome390();
    console.log("V16 medida Chrome 390px (rota viva, dados fictícios):", JSON.stringify(r));
    expect(r.errosPagina).toEqual([]);
    for (const m of [r.sobreposta, r.classica]) {
      expect(m.caminho).toBe(`/exclusividades/${CAP_ID}`);
      expect(m.dentroDoAppShell).toBe(true); // o cartão está dentro do <main id="conteudo-principal"> do AppShell
      expect(m.viewport).toBe(390);
      expect(m.rolagemHorizontal).toBe(false);
      expect(Object.keys(m.botoes).sort()).toEqual([
        "auto-data-errada",
        "auto-enviar",
        "auto-enviar-gestor",
      ]);
      for (const b of Object.values(m.botoes)) {
        expect(b.altura).toBeGreaterThanOrEqual(48);
        expect(b.esquerda).toBeGreaterThanOrEqual(0);
        expect(b.direita).toBeLessThanOrEqual(m.larguraUtil);
        expect(b.livreParaToque).toBe(true); // nada cobre o botão (cabeçalho, barra inferior)
      }
      expect(m.previa.texto).toBe(SPEC_PREVIA_APROVA);
      expect(m.previa.fundoPagina).toBeLessThanOrEqual(m.botoes["auto-enviar-gestor"].topoPagina);
      expect(m.botoes["auto-enviar"].topoPagina).toBeLessThan(m.previa.topoPagina); // Enviar, prévia, gestor
    }
    expect(r.sobreposta.larguraUtil).toBe(390);
    expect(r.classica.larguraUtil).toBeLessThan(390); // a barra clássica de fato ocupou largura
    expect(r.escritas).toEqual([]); // só abrir e medir: nenhuma escrita
  }, 300000);

  // Papéis que ABREM a captação (§6: gestor/Adm/MAX veem a leitura) mas NÃO têm o envio (a RPC exige o captador).
  const ABREM: [string, string, string[]][] = [
    ["gestor líder", GESTOR_LIDER, ["gestor"]],
    ["Adm", ADM, ["admin"]],
    ["MAX", MAX_SUPER, ["super_admin"]],
  ];
  it("V17 (neg.): gestor líder, Adm e MAX abrem a captação → sem envio, no estado normal e no erro_valendo", async () => {
    executadosFatia2++;
    for (const [, uid, papeis] of ABREM)
      for (const erro of [false, true]) {
        preparaF();
        B.telaFalha = erro;
        R.chamadas = [];
        montaRota(uid, papeis);
        await waitFor(() => expect(rpcs("exclusive_auto_tela").length).toBeGreaterThan(0));
        if (erro)
          await waitFor(() => expect(rpcs("exclusive_auto_modo").length).toBeGreaterThan(0));
        fireEvent.click(await screen.findByRole("button", { name: /Envio e aprovação/ }));
        await screen.findByTestId("texto-envio-manual"); // a captação está visível para este papel
        await new Promise((r) => setTimeout(r, 30));
        expect(screen.queryByTestId("envio-auto")).toBeNull();
        expect(screen.queryByTestId("auto-erro")).toBeNull();
        expect(screen.queryByTestId("auto-erro-enviar-gestor")).toBeNull();
        expect(screen.queryByTestId("auto-previa-gestor")).toBeNull();
        expect(screen.queryByTestId("auto-enviar")).toBeNull();
        expect(screen.queryByRole("button", { name: BOTAO_ENVIAR_GESTOR })).toBeNull();
        expect(screen.queryByRole("button", { name: /Enviar e aprovar/ })).toBeNull();
        expect(escritasF()).toEqual([]);
        expect(R.chamadas.every((c) => c.sub === uid)).toBe(true);
        expect(B.capture.status).toBe("rascunho");
        cleanup();
      }
    expect(confirmarF).not.toHaveBeenCalled();
  });

  it("V18 (neg.): outro corretor, Locação e outra imobiliária → captação indisponível, sem envio e sem escrita", async () => {
    executadosFatia2++;
    const NAO_ABREM: [string, string, string[]][] = [
      ["outro corretor", OUTRO_CORRETOR, ["corretor"]],
      ["Locação", LOCACAO, ["locacao"]],
      ["corretor de outra imobiliária", CORRETOR_OUTRA_ORG, ["corretor"]],
      ["Adm de outra imobiliária", ADM_OUTRA_ORG, ["admin"]],
    ];
    for (const [, uid, papeis] of NAO_ABREM) {
      preparaF();
      const antes = JSON.stringify([B.capture, B.outra, B.docs]);
      R.chamadas = [];
      montaRota(uid, papeis);
      expect(await screen.findByText("Captação não encontrada ou sem acesso.")).toBeTruthy();
      expect(screen.queryByTestId("envio-auto")).toBeNull();
      expect(screen.queryByTestId("auto-erro")).toBeNull();
      expect(screen.queryByTestId("auto-previa-gestor")).toBeNull();
      expect(screen.queryByRole("button", { name: BOTAO_ENVIAR_GESTOR })).toBeNull();
      expect(rpcs("exclusive_auto_tela")).toEqual([]);
      expect(escritasF()).toEqual([]);
      expect(R.chamadas.every((c) => c.sub === uid)).toBe(true);
      expect(JSON.stringify([B.capture, B.outra, B.docs])).toBe(antes);
      cleanup();
    }
    // A outra imobiliária tem a PRÓPRIA captação (fixture distinta) e o corretor dela a enxerga: o vazio acima é de
    // escopo, não de dado ausente.
    expect(
      bancoFatia2(
        `/rest/v1/exclusive_captures?select=*&id=eq.${CAP_OUTRA}`,
        "GET",
        CORRETOR_OUTRA_ORG,
        null,
        true,
      ),
    ).toMatchObject({ status: 200, body: { id: CAP_OUTRA, organization_id: ORG_OUTRA } });
    // Locação: a guarda da rota autenticada (antes do componente) já manda para o Início.
    R.uid = LOCACAO;
    const { supabase: cli } = await import("@/integrations/supabase/client");
    const sessao = vi
      .spyOn(cli.auth, "getSession")
      .mockResolvedValue({ data: { session: { user: { id: LOCACAO } } }, error: null } as never);
    const beforeLoad = (
      RotaAutenticada as unknown as {
        options: { beforeLoad: (a: { location: { pathname: string } }) => Promise<void> };
      }
    ).options.beforeLoad;
    R.chamadas = [];
    await expect(
      beforeLoad({ location: { pathname: `/exclusividades/${CAP_ID}` } }),
    ).rejects.toMatchObject({ to: "/dashboard" });
    sessao.mockRestore();
    expect(escritasF()).toEqual([]);
    expect(rpcs("exclusive_auto_tela")).toEqual([]);
  });

  it("V19 (neg.): sem login → a rota redireciona para /auth e nenhuma RPC é chamada", async () => {
    executadosFatia2++;
    preparaF();
    R.uid = null;
    const beforeLoad = (
      RotaAutenticada as unknown as {
        options: { beforeLoad: (a: { location: { pathname: string } }) => Promise<void> };
      }
    ).options.beforeLoad;
    await expect(
      beforeLoad({ location: { pathname: `/exclusividades/${CAP_ID}` } }),
    ).rejects.toEqual({ to: "/auth" });
    expect(R.chamadas.filter((c) => c.url.startsWith("/rest/v1/"))).toEqual([]);
    expect(escritasF()).toEqual([]);
  });
});

type MedidaV16 = {
  caminho: string;
  viewport: number;
  larguraUtil: number;
  rolagemHorizontal: boolean;
  dentroDoAppShell: boolean;
  previa: { texto: string; topoPagina: number; fundoPagina: number };
  botoes: Record<
    string,
    {
      altura: number;
      largura: number;
      esquerda: number;
      direita: number;
      topoPagina: number;
      livreParaToque: boolean;
    }
  >;
};

/**
 * V16 (rodada 3): mede a ROTA VIVA /exclusividades/$id no Google Chrome a 390 px.
 * 1. Sobe um Supabase falso em 127.0.0.1 que responde com o MESMO `bancoFatia2` dos outros casos (RLS por `sub` do
 *    JWT, dados fictícios) e mais o mínimo do layout autenticado (módulo ligado, perfil ativo, sem ficha pendente).
 * 2. Sobe o app de verdade (`vite dev` do repositório: rota _authenticated → AppShell → ExclusiveDetail, CSS real)
 *    apontando para esse Supabase falso.
 * 3. Roda e2e/captacao-envio-auto-390/medir.mjs: abre a URL no Chrome (DevTools Protocol, viewport 390 × 844, toque),
 *    TOCA em "Envio e aprovação" e mede no DOM vivo os três botões, a frase prévia e a rolagem horizontal, com a
 *    barra de rolagem sobreposta (celular) e com a clássica. Rede externa bloqueada. Sem Chrome = o teste FALHA.
 */
async function medirRotaVivaNoChrome390(): Promise<{
  sobreposta: MedidaV16;
  classica: MedidaV16;
  errosPagina: string[];
  escritas: string[];
}> {
  const http = await import("node:http");
  const path = await import("node:path");
  const { spawn } = await import("node:child_process");
  const raiz = process.cwd();
  const escritas: string[] = [];
  const subDoJwt = (auth: string | undefined) => {
    try {
      const meio = (auth ?? "").replace(/^Bearer\s+/i, "").split(".")[1] ?? "";
      return (
        (JSON.parse(Buffer.from(meio, "base64url").toString("utf8")) as { sub?: string }).sub ??
        null
      );
    } catch {
      return null;
    }
  };
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
    "access-control-expose-headers": "content-range",
  };
  const banco = http.createServer(async (req, res) => {
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const envia = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", ...cors });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return envia(204, undefined);
    const url = req.url ?? "/";
    const [caminho] = url.split("?");
    const sub = subDoJwt(req.headers.authorization);
    let corpo: unknown = null;
    try {
      corpo = partes.length ? JSON.parse(Buffer.concat(partes).toString("utf8")) : null;
    } catch {
      corpo = null;
    }
    if (caminho.startsWith("/auth/v1/user")) {
      if (!sub) return envia(401, { msg: "invalid jwt" });
      return envia(200, {
        id: sub,
        aud: "authenticated",
        role: "authenticated",
        email: "corretor@example.com",
        app_metadata: {},
        user_metadata: { nome: "Corretor Ficticio" },
      });
    }
    if (caminho.startsWith("/auth/v1/")) return envia(200, {});
    const rpc = caminho.startsWith("/rest/v1/rpc/") ? caminho.slice("/rest/v1/rpc/".length) : null;
    if (rpc && ESCRITAS.includes(rpc)) escritas.push(rpc);
    // Mínimo do layout autenticado (guardas da rota e porteiros do AppShell), só para quem tem login.
    if (sub && rpc === "exclusive_capture_enabled") return envia(200, true);
    if (sub && rpc === "ficha_minha_situacao") return envia(200, { aplica: false });
    if (sub && caminho === "/rest/v1/profiles") {
      const p = {
        id: sub,
        ativo: true,
        nome: "Corretor Ficticio",
        telefone: "(15) 90000-0000",
        avatar_url: null,
        organization_id: ORG,
      };
      return envia(200, (req.headers.accept ?? "").includes("vnd.pgrst.object") ? p : [p]);
    }
    const x = bancoFatia2(
      url,
      req.method ?? "GET",
      sub,
      corpo,
      (req.headers.accept ?? "").includes("vnd.pgrst.object"),
    );
    return envia(x.status, x.body);
  });
  await new Promise<void>((ok) => banco.listen(0, "127.0.0.1", () => ok()));
  const portaBanco = (banco.address() as { port: number }).port;
  const livre = await new Promise<number>((ok) => {
    const s = http.createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => ok(p));
    });
  });
  const urlBanco = `http://127.0.0.1:${portaBanco}`;
  const app = `http://127.0.0.1:${livre}`;
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: urlBanco,
    SUPABASE_URL: urlBanco,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_teste_ficticio",
    NODE_ENV: "development",
  };
  const vite = spawn(
    process.execPath,
    [
      path.join(raiz, "node_modules/vite/bin/vite.js"),
      "dev",
      "--port",
      String(livre),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: raiz, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let logVite = "";
  vite.stdout?.on("data", (b) => (logVite += String(b)));
  vite.stderr?.on("data", (b) => (logVite += String(b)));
  try {
    const fim = Date.now() + 180000;
    for (;;) {
      // `fetch` global está trocado pelo falso nesta suíte: a espera usa node:http direto.
      const ok = await new Promise<boolean>((pronto) => {
        const q = http.get(`${app}/exclusividades/${CAP_ID}`, (s) => {
          s.resume();
          pronto((s.statusCode ?? 500) < 500);
        });
        q.on("error", () => pronto(false));
        q.setTimeout(60000, () => q.destroy());
      });
      if (ok) break;
      if (Date.now() > fim || vite.exitCode !== null)
        throw new Error("vite dev não subiu: " + logVite.slice(-800));
      await new Promise((r) => setTimeout(r, 500));
    }
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const sessao = {
      access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: CAPTADOR, exp, role: "authenticated", session_id: "s-v16" })}.ficticio`,
      refresh_token: "r-ficticio",
      token_type: "bearer",
      expires_in: 3600,
      expires_at: exp,
      user: {
        id: CAPTADOR,
        email: "corretor@example.com",
        aud: "authenticated",
        role: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    };
    const saida = await new Promise<string>((ok, falha) => {
      const p = spawn(
        process.execPath,
        [path.join(raiz, "e2e/captacao-envio-auto-390/medir.mjs")],
        {
          cwd: raiz,
          env: { ...process.env, APP: app, CAPTURA: CAP_ID, SESSAO: JSON.stringify(sessao) },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let o = "";
      let e = "";
      p.stdout.on("data", (b) => (o += String(b)));
      p.stderr.on("data", (b) => (e += String(b)));
      p.on("exit", () => (o.includes("MEDIDA_V16 ") ? ok(o) : falha(new Error(o + e))));
    });
    const json = JSON.parse(saida.slice(saida.indexOf("MEDIDA_V16 ") + 11).split("\n")[0]);
    if (json.erro) throw new Error(`medição no Chrome falhou: ${json.erro}`);
    return { ...json, escritas };
  } finally {
    try {
      if (vite.pid) process.kill(-vite.pid, "SIGKILL");
    } catch {
      /* já saiu */
    }
    await new Promise<void>((ok) => banco.close(() => ok()));
  }
}
