// PR3b (SPEC t_9394be96 seção 4.8, cartão t_07a05e76): fim da etapa de aprovação.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ultimaDefinicao } from "./metas-2027/captacao-mes-migrations";
import { PAINEL_CARDS, ETAPAS_CAPTACAO, textoAprovacao } from "./captacoes-painel";
import { eventoDaAcao, textoAvisoCaptacao } from "./captacao-auditoria";
import { captureNextAction } from "./exclusive-captures";
import * as regras from "./captacao-sem-aprovacao";

// Arquivo ausente vira "" (antes do PR o cartão extraído não existe: cada teste falha sozinho, não o arquivo todo).
const ler = (p: string) => {
  try {
    return readFileSync(resolve(__dirname, "../..", p), "utf8");
  } catch {
    return "";
  }
};
const ROTA = ler("src/routes/_authenticated/exclusividades.$id.tsx");
const CARTAO = ler("src/components/exclusividades/CartaoGestorCaptacao.tsx");
const RESUMO = ler("src/components/exclusividades/DocumentoAssinadoResumo.tsx");
const semComentario = (s: string) => s.replace(/--[^\n]*/g, "");
const HOJE = "2026-12-06";

describe("captacao-sem-aprovacao › não existe mais aprovação pelo botão", () => {
  it("não existe mais botão Aprovar nem aprovarBloqueio", () => {
    for (const src of [ROTA, CARTAO]) {
      expect(src).not.toContain("Aprovar captação");
      expect(src).not.toContain("aprovarBloqueio");
      expect(src).not.toMatch(/action\("aprovar"\)/);
      expect(src).not.toContain("BLOQUEIO_SEM_ASSINADO");
    }
  });
  it("banco: exclusive_transition('aprovar') responde 'Ação não permitida' para todos", () => {
    const { corpo } = ultimaDefinicao("exclusive_transition");
    const ramo =
      semComentario(corpo).split("ELSIF _action = 'aprovar' THEN")[1]?.split("ELSIF")[0] ?? "";
    expect(ramo.trim()).toBe("RAISE EXCEPTION 'Ação não permitida';");
  });
  it("banco: clicksign_attach_signed não engole mais o erro da aprovação", () => {
    const { corpo } = ultimaDefinicao("clicksign_attach_signed");
    expect(semComentario(corpo)).not.toMatch(/EXCEPTION\s+WHEN\s+others/i);
    expect(corpo).toContain("PERFORM public.exclusive_aprovar_auto(_c.id, 'clicksign')");
  });
  it("banco: desfazer aprovada (devolver) exige admin", () => {
    const { corpo } = ultimaDefinicao("exclusive_transition");
    const ramo = corpo.split("ELSIF _action = 'devolver' AND _c.status = 'aprovada' THEN")[1] ?? "";
    expect(ramo.split("ELSIF")[0]).toMatch(
      /has_any_role\(auth\.uid\(\), ARRAY\['admin','super_admin'\]/,
    );
  });
});

describe("captacao-sem-aprovacao › portas da aprovação (só Clicksign e cadastro manual)", () => {
  const MIGS = ler("supabase/migrations/20270225120000_captacao_fim_aprovacao.sql");
  // B1 (t_2f8dfddf, Denis 08/12): + 'papel' (captação normal assinada no papel, anexada com a data). Nada além disso.
  it("exclusive_aprovar_auto aceita só as origens 'clicksign', 'manual' e 'papel' (B1)", () => {
    const { corpo } = ultimaDefinicao("exclusive_aprovar_auto");
    expect(corpo).toContain("_origem NOT IN ('clicksign', 'manual', 'papel')");
    expect(corpo).not.toContain("assinatura_externa");
  });
  it("só clicksign_attach_signed e o enviar do cadastro manual chamam exclusive_aprovar_auto", () => {
    const chamadas = [
      ...semComentario(MIGS).matchAll(/PERFORM public\.exclusive_aprovar_auto\(([^)]*)\)/g),
    ].map((m) => m[1]);
    expect(chamadas.sort()).toEqual(["_c.id, 'clicksign'", "_id, 'manual'"]);
  });
  it("não existe porta do gestor para anexar assinado e aprovar (RPC, cliente e tela)", () => {
    expect(MIGS).not.toContain("exclusive_anexar_assinado_externo");
    expect(ler("src/lib/exclusive-captures-db.ts")).not.toContain("anexarAssinadoExterno");
    expect(ROTA).not.toContain("anexarAssinadoExterno");
    expect(CARTAO).not.toContain("onAnexarExterno");
    expect(CARTAO).not.toContain("anexar-assinado-externo");
  });
  it("exclusive_aprovar_auto é interna: sem EXECUTE para anon, authenticated e service_role", () => {
    expect(MIGS).toContain(
      "REVOKE ALL ON FUNCTION public.exclusive_aprovar_auto(uuid, text) FROM PUBLIC, anon, authenticated, service_role;",
    );
    expect(MIGS).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.exclusive_aprovar_auto[^;]*(authenticated|anon|service_role)/,
    );
  });
  // B1 (t_2f8dfddf): chamado direto continua recusado; só a porta exclusive_anexar_assinado_papel (que aprova na mesma
  // transação) passa. O comportamento é provado no banco por supabase/tests/run-captacao-assinado-papel.sh.
  it("register_document não aceita o assinado do fluxo normal fora da porta do papel (sem 'assinado anexado e não aprovado')", () => {
    const { corpo } = ultimaDefinicao("exclusive_register_document");
    const ramo = semComentario(
      corpo.split("ELSIF _kind = 'assinado' THEN")[1]?.split("ELSIF")[0] ?? "",
    ).replace(/\s+/g, " ");
    expect(ramo).toContain(
      "IF position('function public.exclusive_anexar_assinado_papel(uuid,text,text,date)' IN _ctx) = 0 THEN RAISE EXCEPTION 'No fluxo normal o contrato assinado chega pela Clicksign",
    );
    const porta = ultimaDefinicao("exclusive_anexar_assinado_papel").corpo;
    expect(porta).toContain("PERFORM public.exclusive_aprovar_auto(_id, 'papel')");
  });
});

describe("captacao-sem-aprovacao › cadastro manual", () => {
  it("cadastro manual com assinado e data válida vira aprovada na hora", () => {
    expect(
      regras.bloqueioCadastroManual({
        docs: [{ kind: "assinado" }],
        dataAssinatura: "2026-11-30",
        hoje: HOJE,
      }),
    ).toBeNull();
    const { corpo } = ultimaDefinicao("exclusive_transition");
    const ramo =
      corpo.split("IF _action = 'enviar' AND _c.manual THEN")[1]?.split("ELSIF")[0] ?? "";
    expect(ramo).toContain("PERFORM public.exclusive_aprovar_auto(_id, 'manual');");
    expect(eventoDaAcao("enviar", true)).toBe("aprovada_manual");
  });
  it("sem data, data futura ou anterior a 2000-01-01 é recusado", () => {
    const docs = [{ kind: "assinado" as const }];
    expect(regras.bloqueioCadastroManual({ docs, dataAssinatura: "", hoje: HOJE })).toMatch(
      /Informe/,
    );
    expect(
      regras.bloqueioCadastroManual({ docs, dataAssinatura: "2026-12-07", hoje: HOJE }),
    ).toMatch(/futura/);
    expect(
      regras.bloqueioCadastroManual({ docs, dataAssinatura: "1999-12-31", hoje: HOJE }),
    ).toMatch(/2000/);
    expect(regras.erroDataAssinatura("2000-01-01", HOJE)).toBeNull();
    expect(regras.erroDataAssinatura(HOJE, HOJE)).toBeNull();
  });
  it("sem assinado é recusado", () => {
    expect(
      regras.bloqueioCadastroManual({ docs: [], dataAssinatura: "2026-11-30", hoje: HOJE }),
    ).toMatch(/contrato assinado/);
  });
  it("aviso aprovada_manual vai ao líder e ao admin (texto próprio, sem dados do proprietário)", () => {
    const t = textoAvisoCaptacao({
      evento: "aprovada_manual",
      captureId: "e5d5f854-0000-4000-8000-000000000000",
      corretor: "Corretor Exemplo",
      motivo: null,
      appUrl: "https://exemplo.test",
    });
    expect(t.titulo).toBe("Cadastro manual aprovado: confira (#E5D5F854)");
    expect(t.whatsapp).toContain("Corretor Exemplo");
    expect(captureNextAction("enviada", true, true)).not.toMatch(/aprovar/i);
  });
});

describe("captacao-sem-aprovacao › textos", () => {
  it('textoAprovacao lê histórico antigo "aprovada por Fulano" e o novo automático', () => {
    const antigo = {
      action: "aprovar",
      created_at: "2026-10-15T13:31:00Z",
      actor_nome: "Bruno",
      detail: null,
    };
    expect(textoAprovacao([antigo])).toBe("Captação aprovada por Bruno em 15/10/2026 às 10:31");
    const auto = (detail: string) => ({ ...antigo, created_at: "2026-12-06T13:31:00Z", detail });
    expect(
      textoAprovacao([antigo, auto("Aprovada automaticamente: contrato assinado pela Clicksign")]),
    ).toBe(
      "Captação aprovada automaticamente em 06/12/2026 às 10:31 (contrato assinado pela Clicksign)",
    );
    expect(
      textoAprovacao([
        auto(
          "Aprovada automaticamente: cadastro manual com contrato assinado anexado (assinado em 01/12/2026)",
        ),
      ]),
    ).toBe("Captação aprovada automaticamente em 06/12/2026 às 10:31 (cadastro manual)");
    expect(
      textoAprovacao([
        auto(
          "Aprovada automaticamente na mudança de regra de 04/12/2026: contrato assinado anexado",
        ),
      ]),
    ).toBe(
      "Captação aprovada automaticamente em 06/12/2026 às 10:31 (mudança de regra de 04/12/2026)",
    );
  });
  it('cartão Aguardando gestor não pede mais "aprovar"', () => {
    const card = PAINEL_CARDS.find((c) => c.key === "aguardando_gestor");
    expect(card?.frase).toBe("Vez do gestor: conferir e gerar o contrato.");
    expect(ETAPAS_CAPTACAO.at(-1)?.label).toBe("Aprovada automaticamente");
    expect(RESUMO).not.toContain("botão Aprovar");
    expect(RESUMO).toContain("Captação aprovada automaticamente com este contrato.");
  });
});

describe("captacao-sem-aprovacao › cada botão visível executa a ação", () => {
  it("desfazer só para admin; corrigir data para admin/gestor; cartão do gestor antes de assinar", () => {
    const b = { admin: true, status: "aprovada", archived: false, temVendaAtiva: false };
    expect(regras.podeDesfazerAprovada(b)).toBe(true);
    expect(regras.podeDesfazerAprovada({ ...b, admin: false })).toBe(false);
    expect(regras.podeDesfazerAprovada({ ...b, temVendaAtiva: true })).toBe(false);
    expect(
      regras.podeCorrigirDataAssinatura({ manager: true, status: "aprovada", archived: false }),
    ).toBe(true);
    expect(
      regras.podeCorrigirDataAssinatura({ manager: false, status: "aprovada", archived: false }),
    ).toBe(false);
    expect(
      regras.mostraCartaoGestor({ manager: true, status: "em_assinatura", manual: false }),
    ).toBe(true);
    expect(regras.mostraCartaoGestor({ manager: true, status: "aprovada", manual: false })).toBe(
      false,
    );
  });
  it("os botões do cartão chamam a ação certa (devolver, desfazer, corrigir data)", () => {
    expect(CARTAO).toMatch(/onClick=\{\(\) => onDevolver\(\)\}/);
    expect(CARTAO).toMatch(/onClick=\{\(\) => onDesfazer\(\)\}/);
    expect(CARTAO).toMatch(/onClick=\{\(\) => onCorrigirData\(novaData, motivoData\)\}/);
    expect(ROTA).toContain("corrigirDataAssinatura(id, d, motivo)");
    expect(ROTA).toContain('transitionCapture(id, "devolver", reason)');
    expect(ROTA).toContain("podeDesfazerAprovada({");
  });
  it("lista: filtro Cadastro manual e Sem data de assinatura", () => {
    const c = (manual: boolean, status: string, signed_on: string | null) =>
      ({ manual, status, signed_on }) as never;
    expect(regras.noFiltroOrigem(c(true, "aprovada", "2026-01-01"), "manual")).toBe(true);
    expect(regras.noFiltroOrigem(c(false, "aprovada", "2026-01-01"), "manual")).toBe(false);
    expect(regras.noFiltroOrigem(c(false, "aprovada", null), "sem_data")).toBe(true);
    expect(ler("src/routes/_authenticated/exclusividades.index.tsx")).toContain(
      "noFiltroOrigem(c, origem)",
    );
  });
});
