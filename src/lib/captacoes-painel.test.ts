import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as painel from "./captacoes-painel";
import {
  alternarCard,
  avisoSemAssinado,
  AVISO_SEM_ASSINADO,
  captacaoVisivel,
  contarPainel,
  noCard,
  PAINEL_CARDS,
  podeCaptadorInformarData,
  PREFIXO_APROVACAO_AUTOMATICA,
  textoAprovacao,
} from "./captacoes-painel";
import { deveRecarregar, INTERVALO_MIN_RECARGA_MS } from "./use-recarregar-ao-focar";

const HOJE = "2026-10-15";
const SEM_VENDA: ReadonlySet<string> = new Set();
const c = (status: string, extra: Record<string, unknown> = {}) =>
  ({ status, archived_at: null, signed_on: null, ...extra }) as never;

describe("painel de contadores", () => {
  const lista = [
    c("enviada"),
    c("enviada"),
    c("em_assinatura"),
    c("devolvida"),
    c("aprovada", { signed_on: "2026-10-02" }),
    c("aprovada", { signed_on: "2026-09-30" }),
    c("aprovada"),
    c("enviada", { archived_at: "2026-10-01T00:00:00Z" }),
    c("enviada", { discarded_at: "2026-10-01T00:00:00Z" }),
    c("rascunho"),
  ];
  it("conta só ativas, por status, e aprovadas no mês de São Paulo", () => {
    expect(contarPainel(lista, HOJE, SEM_VENDA)).toEqual({
      aguardando_gestor: 2,
      em_assinatura: 1,
      devolvidas: 1,
      aprovadas_mes: 1,
      aprovadas_total: 3,
    });
  });
  it("aprovadas (total) ignora data e exclui arquivadas/descartadas", () => {
    const l = [
      ...lista,
      c("aprovada", { archived_at: "2026-10-01T00:00:00Z" }),
      c("aprovada", { discarded_at: "2026-10-01T00:00:00Z" }),
    ];
    expect(contarPainel(l, HOJE, SEM_VENDA).aprovadas_total).toBe(3);
  });
  it("filtro do cartão bate com o contador", () => {
    expect(lista.filter((x) => noCard(x, "aguardando_gestor", HOJE, SEM_VENDA))).toHaveLength(2);
    expect(lista.filter((x) => noCard(x, "aprovadas_mes", HOJE, SEM_VENDA))).toHaveLength(1);
    expect(lista.filter((x) => noCard(x, "aprovadas_total", HOJE, SEM_VENDA))).toHaveLength(3);
  });
  it("clicar de novo limpa o filtro", () => {
    expect(alternarCard(null, "devolvidas")).toBe("devolvidas");
    expect(alternarCard("devolvidas", "devolvidas")).toBeNull();
    expect(alternarCard("devolvidas", "em_assinatura")).toBe("em_assinatura");
  });
});

// PR2b (SPEC t_9394be96, D8), cartão t_c20f3723.
describe("cartão Ativas (valendo) — regra única captacaoAtiva", () => {
  const prazo = (p: string) => ({ condicoes: { prazo_dias_numero: p } });
  const ativas = [
    c("aprovada", { id: "ok", signed_on: "2026-10-01", form_data: prazo("180") }),
    c("aprovada", { id: "sem-prazo", signed_on: "2025-01-01", form_data: prazo("") }),
    c("aprovada", { id: "vendida", signed_on: "2026-10-01", form_data: prazo("180") }),
    c("aprovada", { id: "vencida", signed_on: "2026-01-01", form_data: prazo("90") }),
    c("aprovada", {
      id: "finalizada",
      signed_on: "2026-10-01",
      finalizada_at: "2026-10-10T00:00:00Z",
    }),
  ];
  const vendidas = new Set(["vendida"]);
  it('cartão "Ativas" usa captacaoAtiva: vendida e vencida saem', () => {
    expect(contarPainel(ativas, HOJE, vendidas).aprovadas_total).toBe(2);
    expect(
      ativas
        .filter((x) => noCard(x, "aprovadas_total", HOJE, vendidas))
        .map((x: { id: string }) => x.id),
    ).toEqual(["ok", "sem-prazo"]);
  });
  it("venda cancelada (não vem como vendida) devolve a captação ao cartão", () => {
    expect(contarPainel(ativas, HOJE, new Set()).aprovadas_total).toBe(3);
  });
  it('título "Ativas (valendo)" com tooltip "aprovada, não vendida, não vencida"', () => {
    const card = PAINEL_CARDS.find((p) => p.key === "aprovadas_total")!;
    expect(card.titulo).toBe("Ativas (valendo)");
    expect(card.info).toBe("aprovada, não vendida, não vencida");
    expect(PAINEL_CARDS.some((p) => p.titulo === "Aprovadas (total)")).toBe(false);
  });
  it("renomeação: captacaoVisivel continua filtrando a lista (arquivada/descartada fora; vendida fica)", () => {
    expect(captacaoVisivel(c("aprovada"))).toBe(true);
    expect(captacaoVisivel(c("aprovada", { archived_at: "x" }))).toBe(false);
    expect(captacaoVisivel(c("enviada", { discarded_at: "x" }))).toBe(false);
    // a lista não usa a regra de ativa: vendida e vencida continuam visíveis na lista e nos chips
    expect(ativas.filter(captacaoVisivel)).toHaveLength(5);
    expect((painel as Record<string, unknown>).captacaoAtiva).toBeUndefined();
  });
  it("tela: lista passa as vendidas ao cartão e o tooltip fica fora do botão", () => {
    const tela = readFileSync(
      resolve(process.cwd(), "src/routes/_authenticated/exclusividades.index.tsx"),
      "utf8",
    );
    expect(tela).toContain("const vendidas = idsVendidas(vendas.values());");
    expect(tela).toContain("contarPainel(captures, today, vendidas)");
    expect(tela).toContain("noCard(c, card, today, vendidas)");
    expect(tela).toMatch(
      /\{botao\}\n\s*<InfoDot text=\{p\.info\} label=\{`Sobre \$\{p\.titulo\}`\} \/>/,
    );
  });
});

describe("avisos de aprovação", () => {
  it("sem contrato assinado mostra o aviso exato", () => {
    expect(avisoSemAssinado([{ kind: "gerado" }])).toBe(AVISO_SEM_ASSINADO);
    // PR3b: não há aprovação a liberar; o aviso explica a aprovação automática.
    expect(AVISO_SEM_ASSINADO).toBe(
      "A captação é aprovada automaticamente quando o contrato assinado chegar (Clicksign) ou for anexado com a data.",
    );
    expect(avisoSemAssinado([{ kind: "gerado" }, { kind: "assinado" }])).toBeNull();
  });
  it("texto de aprovação usa o último evento, com nome e horário de Brasília", () => {
    const h = [
      { action: "aprovar", created_at: "2026-10-10T12:00:00Z", actor_nome: "Ana" },
      { action: "aprovar", created_at: "2026-10-15T13:31:00Z", actor_nome: "Bruno" },
      { action: "enviar", created_at: "2026-10-16T00:00:00Z", actor_nome: "Carla" },
    ];
    expect(textoAprovacao(h)).toBe("Captação aprovada por Bruno em 15/10/2026 às 10:31");
    expect(
      textoAprovacao([{ action: "aprovar", created_at: "2026-10-15T13:31:00Z", actor_nome: null }]),
    ).toBe("Captação aprovada por gestor em 15/10/2026 às 10:31");
    expect(textoAprovacao([])).toBe("Captação aprovada");
  });
  it("aprovação automática aparece como automática, sem o nome do captador (t_2cbd375c)", () => {
    const auto = {
      action: "aprovar",
      created_at: "2026-11-13T13:31:00Z",
      actor_nome: "Carlos Corretor",
      detail: `${PREFIXO_APROVACAO_AUTOMATICA} contrato assinado pela Clicksign e Plano de Marketing marcado`,
    };
    expect(textoAprovacao([auto])).toBe(
      "Captação aprovada automaticamente em 13/11/2026 às 10:31 (contrato assinado pela Clicksign)",
    );
    // Devolvida e aprovada de novo pelo botão: vale a última (manual).
    expect(textoAprovacao([auto])).not.toContain("Carlos");
    const manual = {
      ...auto,
      actor_nome: "Gestor Exemplo",
      created_at: "2026-11-14T13:31:00Z",
      detail: null,
    };
    expect(textoAprovacao([auto, manual])).toBe(
      "Captação aprovada por Gestor Exemplo em 14/11/2026 às 10:31",
    );
  });
  it("o prefixo é o mesmo que a migration grava no histórico", () => {
    const mig = readFileSync(
      resolve(
        __dirname,
        "../../supabase/migrations/20261123120000_captacao_autoaprovacao_clicksign.sql",
      ),
      "utf8",
    );
    expect(mig).toContain(`'${PREFIXO_APROVACAO_AUTOMATICA} contrato assinado pela Clicksign`);
  });
});

describe("campo de data de assinatura do captador", () => {
  const cap = (status: string, extra: Record<string, unknown> = {}) =>
    ({ status, captor_id: "u1", archived_at: null, ...extra }) as never;
  it("aparece para o próprio captador antes da aprovação", () => {
    expect(podeCaptadorInformarData(cap("enviada"), "u1", false, true)).toBe(true);
    expect(podeCaptadorInformarData(cap("em_assinatura"), "u1", false, true)).toBe(true);
  });
  it("some depois de aprovada, para outro corretor, gestor, rascunho ou arquivada", () => {
    expect(podeCaptadorInformarData(cap("aprovada"), "u1", false, true)).toBe(false);
    expect(podeCaptadorInformarData(cap("enviada"), "u2", false, true)).toBe(false);
    expect(podeCaptadorInformarData(cap("enviada"), "u1", true, true)).toBe(false);
    expect(podeCaptadorInformarData(cap("rascunho"), "u1", false, true)).toBe(false);
    expect(podeCaptadorInformarData(cap("enviada", { archived_at: "x" }), "u1", false, true)).toBe(
      false,
    );
    expect(podeCaptadorInformarData(cap("enviada"), undefined, false, true)).toBe(false);
  });
  it("não aparece sem o contrato assinado anexado (t_77132312)", () => {
    expect(podeCaptadorInformarData(cap("enviada"), "u1", false, false)).toBe(false);
    expect(podeCaptadorInformarData(cap("em_assinatura"), "u1", false, false)).toBe(false);
  });
});

describe("recarregar ao voltar para a aba", () => {
  it("só com a aba visível e após o intervalo mínimo", () => {
    expect(deveRecarregar(true, INTERVALO_MIN_RECARGA_MS, 0)).toBe(true);
    expect(deveRecarregar(true, INTERVALO_MIN_RECARGA_MS - 1, 0)).toBe(false);
    expect(deveRecarregar(false, INTERVALO_MIN_RECARGA_MS * 2, 0)).toBe(false);
  });
});
