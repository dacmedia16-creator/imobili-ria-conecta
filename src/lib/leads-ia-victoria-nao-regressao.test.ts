// t_433c1d53 (F1a, divisão do t_d5d81a01): NÃO-REGRESSÃO do convite de visita pendente.
// A F1a não mexe em SIM_P nem no ramo do convite; a clarificação de pedido vago fica para a F1b (t_e3c4d3c8).
// Estas 4 falas devem dar EXATAMENTE o mesmo _resposta/_passo/_fim da main 772e3fd1. Os valores esperados foram
// capturados rodando este mesmo arquivo na main (sem import novo: roda igual nas duas árvores).
// Caminho real: responderEEnviar (roteiro -> redação com modelo FALSO -> modo equipe ligado), sem envio.
import { describe, expect, it, vi } from "vitest";
import {
  responderEEnviar,
  type DepsRetorno,
  type MensagemZion,
  type RespostaBanco,
} from "./leads-ia-retorno.server";
import type { ContextoIa, DadosQualificacao, FichaIa, ImovelParecido } from "./leads-ia";

const FICHA: FichaIa = {
  tipo: "casa",
  bairro: "Jardim dos Estados",
  cidade: "Sorocaba",
  quartos: "4",
  vagas: "5",
  negocio: "venda",
  preco: "R$ 300.000",
  preco_valor: 300000,
  link: "https://www.remax.com.br/630601201-107",
};
const PARECIDO: ImovelParecido = {
  codigo: "630591114-53",
  tipo: "apartamento",
  bairro: "Jardim Europa",
  cidade: "Sorocaba",
  quartos: "2",
  vagas: "1",
  preco: "R$ 179.999",
  url: "https://www.remax.com.br/630591114-53",
};
const ENV = { LEADS_IA_MODELO: "gemini", GEMINI_API_KEY: "teste" };
const modeloFalso = (async () =>
  new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  mensagem: "Que bom que gostou! Quer saber mais algum detalhe?",
                  acao: "responder",
                  codigo: null,
                  registro: {},
                }),
              },
            ],
          },
        },
      ],
    }),
    { status: 200 },
  )) as unknown as typeof fetch;

async function turno(dados: DadosQualificacao, texto: string) {
  const aplicar = vi.fn(async (_a: Record<string, unknown>) => ({
    data: { ok: true },
    error: null,
  }));
  const deps = {
    receber: vi.fn(),
    aplicar,
    reservar: vi.fn(async () => ({ data: [], error: null })),
    resultado: vi.fn(async () => undefined),
    registrarUso: vi.fn(async () => undefined),
    env: ENV,
    fetchFn: modeloFalso,
    esperar: async () => undefined,
    rand: () => 0,
    modoEquipe: async () => true,
    permutaFluxo: async () => true,
    redacaoLigada: async () => true,
    modoValidador: async () => "bloquear",
    historico: async () => [{ autor: "cliente", texto }],
    buscarParecidos: vi.fn(async () => ({ referencia: {}, itens: [PARECIDO] })),
  } as unknown as DepsRetorno;
  const ctx = {
    conversa_id: "cv",
    estado: "ativa",
    versao: 3,
    passo: "interesse",
    dados: structuredClone(dados),
    ia_nome: "Victoria",
    lead_nome: "",
    org_nome: "RE/MAX Única Escolha",
    transacao: "venda",
    anuncio_codigo: "630601201-107",
    imovel_frase: null,
    ficha: FICHA,
    imovel_fonte: "xml",
  } as ContextoIa;
  const banco = {
    r: "ok",
    responder: true,
    lead_id: "l1",
    organization_id: "unica",
    tipo: "texto",
    ctx,
  } as RespostaBanco;
  const m = {
    id: "m1",
    telefone: "5515900000000",
    texto,
    tipo: "texto",
    grupo: false,
    status: false,
    proprio: false,
  } as MensagemZion;
  await responderEEnviar(banco, m, deps);
  expect(aplicar).toHaveBeenCalledTimes(1);
  const a = aplicar.mock.calls[0][0] as { _resposta: string; _passo: string; _fim: string | null };
  return { _resposta: a._resposta, _passo: a._passo, _fim: a._fim };
}

const VISITA_OTIMO =
  "Ótimo! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.";
/** Capturado na main 772e3fd1 com este mesmo arquivo. */
const MAIN_772E3FD1: Record<string, { _resposta: string; _passo: string; _fim: string | null }> = {
  // t_e3c4d3c8 (F1b): ÚNICA mudança intencional. Na main 772e3fd1 o "Quero" do começo virava aceite do convite
  // (VISITA_OTIMO, passo visita) — a regressão do comentário 3657. Agora: pedido vago -> esclarecimento, sem visita.
  "Quero aquilo que te pedi, não aquilo que você mostrou.": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
  },
  "Quero outra opção parecida, não aquilo que você mostrou.": {
    _resposta:
      "Agora não tenho outra opção parecida com essa por aqui, mas vou procurar para você. Vou passar seu pedido para a equipe.",
    _passo: "fim",
    _fim: "qualificado",
  },
  Sim: { _resposta: VISITA_OTIMO, _passo: "visita", _fim: null },
  "Quero visitar": {
    _resposta:
      "Claro! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.",
    _passo: "visita",
    _fim: null,
  },
};

describe("não-regressão F1a: convite de visita pendente igual à main 772e3fd1 (F1b fora desta fatia)", () => {
  const convite: DadosQualificacao = {
    aquecer: true,
    interesse: true,
    ficha_enviada: true,
    convite_visita: true,
    convite_aberto: "visita",
  };
  for (const [fala, esperado] of Object.entries(MAIN_772E3FD1))
    it(`«${fala}» -> mesmo _resposta/_passo/_fim da main`, async () => {
      expect(await turno(convite, fala)).toEqual(esperado);
    });
});
