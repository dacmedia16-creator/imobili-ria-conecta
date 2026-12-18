// @vitest-environment jsdom
/**
 * E3 (6238): abrir venda de OUTRA imobiliária troca a sessão (RPC trocar_unidade, auditada) e abre a venda.
 * O "banco" falso imita o que o servidor faz em trocar_unidade (migration m6): recusa sem vínculo ativo com
 * 42501, confirma a imobiliária pedida e registra a ação na auditoria. Dados fictícios.
 *
 * TOTAL = 14 (a, b1-b3, d1-d2, e1-e2, h1-h2, g, textos, trava de loop, total conferido).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AVISO_APOS_TROCA_KEY,
  TENTATIVA_TROCA_KEY,
  abrirVendaDeOutraImobiliaria,
  podeTrocarParaVenda,
  textoFalhaAbrir,
  textoVocePassouPara,
} from "./abrir-venda-outra-imobiliaria";
import { AVISO_TROCA_KEY, CHAVES_DA_UNIDADE_SESSAO, type Unidade } from "./unidade-ativa";

const A = "0a000000-0000-4000-8000-00000000000a";
const B = "0b000000-0000-4000-8000-00000000000b";
const C = "0c000000-0000-4000-8000-00000000000c";
const UID = "a0000000-0000-4000-8000-000000000001";
const VENDA = "5e000000-0000-4000-8000-000000000001";
const NOME_B = "Imobiliária Exemplo Norte";

const unidades = (...ids: Array<[string, boolean]>): Unidade[] =>
  ids.map(([id, atual]) => ({ id, nome: id === B ? NOME_B : "Outra", atual, origem: atual }));
const AB = unidades([A, true], [B, false]);

function bancoFalso(vinculos: string[]) {
  const auditoria: Array<{ org: string; acao: string }> = [];
  const chamadas: string[] = [];
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    chamadas.push(fn);
    if (fn !== "trocar_unidade") return { data: null, error: { message: "inesperada" } };
    const org = String(args?._org);
    if (!vinculos.includes(org))
      return { data: null, error: { code: "42501", message: "Unidade indisponivel para voce" } };
    auditoria.push({ org, acao: "TROCA" });
    return { data: { organization_id: org }, error: null };
  });
  return { rpc, auditoria, chamadas };
}

let executados = 0;
const TOTAL_ESPERADO = 14;
afterAll(() => expect(executados).toBe(TOTAL_ESPERADO));
beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const base = (
  banco: ReturnType<typeof bancoFalso>,
  extra: Partial<Parameters<typeof abrirVendaDeOutraImobiliaria>[0]> = {},
) => {
  const recarregar = vi.fn();
  const args = {
    uid: UID,
    vendaId: VENDA,
    orgDestino: B,
    nomeDestino: NOME_B,
    unidades: AB,
    deps: { rpc: banco.rpc, recarregar, sessao: window.sessionStorage, local: window.localStorage },
    ...extra,
  };
  return { args, recarregar };
};

describe("abrir venda de outra imobiliária", () => {
  it("a) venda de B: troca para B (auditado) e abre /vendas/<id>; aviso 'Você está na <nome>' guardado", async () => {
    executados++;
    const banco = bancoFalso([A, B]);
    const { args, recarregar } = base(banco);
    const r = await abrirVendaDeOutraImobiliaria(args);
    expect(r).toEqual({ ok: true });
    expect(banco.chamadas).toEqual(["trocar_unidade"]);
    expect(banco.rpc).toHaveBeenCalledWith("trocar_unidade", { _org: B });
    expect(banco.auditoria).toEqual([{ org: B, acao: "TROCA" }]);
    expect(recarregar).toHaveBeenCalledTimes(1);
    expect(recarregar).toHaveBeenCalledWith(`/vendas/${VENDA}`);
    expect(window.sessionStorage.getItem(AVISO_APOS_TROCA_KEY)).toBe(textoVocePassouPara(NOME_B));
    expect(textoVocePassouPara(NOME_B)).not.toMatch(/unidade|tenant|contexto/i);
    // as outras abas recebem o aviso da troca
    expect(window.localStorage.getItem(AVISO_TROCA_KEY)).toContain(B);
  });

  it("b1) sem vínculo ativo em B (não está em minhas_unidades): não chama o banco, trava mantida", async () => {
    executados++;
    const banco = bancoFalso([A]);
    const { args, recarregar } = base(banco, { unidades: unidades([A, true]) });
    const r = await abrirVendaDeOutraImobiliaria(args);
    expect(r).toMatchObject({ ok: false, motivo: "sem_vinculo" });
    expect(banco.rpc).not.toHaveBeenCalled();
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("b2) servidor recusa (sem vínculo no banco, 42501): não abre, mensagem de falha, lista intacta", async () => {
    executados++;
    window.sessionStorage.setItem(CHAVES_DA_UNIDADE_SESSAO[0], '{"filtro":1}');
    const banco = bancoFalso([A]); // a tela achava que tinha vínculo, o servidor diz que não
    const { args, recarregar } = base(banco);
    const r = await abrirVendaDeOutraImobiliaria(args);
    expect(r).toEqual({ ok: false, motivo: "falhou", mensagem: textoFalhaAbrir(NOME_B) });
    expect(banco.auditoria).toEqual([]);
    expect(recarregar).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(CHAVES_DA_UNIDADE_SESSAO[0])).toBe('{"filtro":1}');
  });

  it("b3) imobiliária atual não confirmada (minhas_unidades sem 'atual'): falha fechada, sem troca", async () => {
    executados++;
    const banco = bancoFalso([A, B]);
    const { args } = base(banco, { unidades: unidades([A, false], [B, false]) });
    expect((await abrirVendaDeOutraImobiliaria(args)).ok).toBe(false);
    expect(banco.rpc).not.toHaveBeenCalled();
    expect(podeTrocarParaVenda([], B)).toBe(false);
    expect(podeTrocarParaVenda(AB, null)).toBe(false);
    expect(podeTrocarParaVenda(AB, C)).toBe(false);
  });

  it("d1) falha na troca (erro de rede): 'Não foi possível abrir a venda da <imobiliária>. Tente de novo.' e nada muda", async () => {
    executados++;
    window.sessionStorage.setItem(CHAVES_DA_UNIDADE_SESSAO[1], "lista");
    const rpc = vi.fn(async () => ({ data: null, error: { message: "Failed to fetch" } }));
    const { args, recarregar } = base(bancoFalso([A, B]), {
      deps: { rpc, recarregar: vi.fn(), sessao: window.sessionStorage, local: window.localStorage },
    });
    const r = await abrirVendaDeOutraImobiliaria(args);
    expect(r).toEqual({
      ok: false,
      motivo: "falhou",
      mensagem: `Não foi possível abrir a venda da ${NOME_B}. Tente de novo.`,
    });
    expect(window.sessionStorage.getItem(CHAVES_DA_UNIDADE_SESSAO[1])).toBe("lista");
    expect(window.sessionStorage.getItem(AVISO_APOS_TROCA_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(TENTATIVA_TROCA_KEY)).toBeNull();
    expect(window.localStorage.getItem(AVISO_TROCA_KEY)).toBeNull();
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("d2) banco confirma outra imobiliária que não a pedida: erro, não abre", async () => {
    executados++;
    const rpc = vi.fn(async () => ({ data: { organization_id: C }, error: null }));
    const recarregar = vi.fn();
    const { args } = base(bancoFalso([A, B]), {
      deps: { rpc, recarregar, sessao: window.sessionStorage, local: window.localStorage },
    });
    expect((await abrirVendaDeOutraImobiliaria(args)).ok).toBe(false);
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("e1) rascunho do Meu Plano aberto protege a troca: não chama o banco", async () => {
    executados++;
    window.localStorage.setItem(`meu-plano-2026:fila:${UID}`, JSON.stringify({ meta: 3 }));
    const banco = bancoFalso([A, B]);
    const { args, recarregar } = base(banco);
    const r = await abrirVendaDeOutraImobiliaria(args);
    expect(r).toMatchObject({ ok: false, motivo: "pendencia" });
    expect((r as { mensagem: string }).mensagem).toContain("ainda não salvas");
    expect(banco.rpc).not.toHaveBeenCalled();
    expect(recarregar).not.toHaveBeenCalled();
  });

  it("e2) fila só com campos automáticos (ui./ms.) não trava a troca", async () => {
    executados++;
    window.localStorage.setItem(`meu-plano-2026:fila:${UID}`, JSON.stringify({ "ui.ult": 1 }));
    const { args } = base(bancoFalso([A, B]));
    expect((await abrirVendaDeOutraImobiliaria(args)).ok).toBe(true);
  });

  it("h1) venda da imobiliária atual: não há troca", async () => {
    executados++;
    expect(podeTrocarParaVenda(AB, A)).toBe(false);
  });

  it("h2) pessoa com 1 imobiliária: nada a trocar", async () => {
    executados++;
    expect(podeTrocarParaVenda(unidades([A, true]), B)).toBe(false);
  });

  it("g) equivalência: a lista só intercepta o clique com a chave ligada (sem 'aoAbrirOutraImobiliaria' o componente é o de hoje)", async () => {
    executados++;
    const { readFileSync } = await import("node:fs");
    const lista = readFileSync("src/components/vendas/ListaVendas.tsx", "utf8");
    expect(lista).toContain("aoAbrirOutraImobiliaria?.(s)");
    expect(lista).toContain("interceptar?.()");
  });

  it("textos para a pessoa nunca dizem unidade/tenant/contexto", async () => {
    executados++;
    expect(textoFalhaAbrir("UE3")).not.toMatch(/unidade|tenant|contexto/i);
    expect(textoVocePassouPara("UE3")).toBe("Você está na UE3");
  });

  it("falha na troca limpa a trava de loop (a pessoa pode tentar de novo)", async () => {
    executados++;
    const rpc = vi.fn(async () => ({ data: null, error: { message: "x" } }));
    const { args } = base(bancoFalso([A, B]), {
      deps: { rpc, recarregar: vi.fn(), sessao: window.sessionStorage, local: window.localStorage },
    });
    await abrirVendaDeOutraImobiliaria(args);
    expect(window.sessionStorage.getItem(TENTATIVA_TROCA_KEY)).toBeNull();
  });

  it("total de casos conferido", () => {
    executados++;
    expect(executados).toBe(TOTAL_ESPERADO);
  });
});
