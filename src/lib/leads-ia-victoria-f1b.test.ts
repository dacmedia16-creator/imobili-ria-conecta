// t_e3c4d3c8 (F1b, divisão do t_d5d81a01; abordagem do comentário 3658, MAX Principal 12/12):
//   1) a decisão sai da fala INTEIRA, numa função só e nesta ordem:
//      a) pedido claro (link/foto/endereço, outra opção/parecido, visita explícita) -> atende; uma rejeição em outro
//         trecho ("não aquilo que você mostrou") não cancela o pedido;
//      b) pedido com objeto vago ("aquilo", "o que te pedi") -> pede esclarecimento; uma negação em outro trecho não o
//         torna claro; na 2ª vez seguida -> pediu_pessoa;
//      c) só depois entra o convite pendente.
//   2) aceite de convite estrito: só resposta curta e inequívoca ou menção explícita a visita.
//   3) matriz fixa das 10 falas, com e sem convite pendente, conferindo _resposta/_passo/_fim/foco.
// Caminho REAL: responderEEnviar (roteiro -> redação com modelo FALSO -> modo equipe ligado), sem envio.
// Anúncios do XML anonimizado (src/lib/__fixtures__/leads-ia-victoria-casos.json): sem nome, telefone nem id.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { mapXmlListing, urlAnuncioSegura } from "./remax-xml";
import {
  responderEEnviar,
  type DepsRetorno,
  type MensagemZion,
  type RespostaBanco,
} from "./leads-ia-retorno.server";
import type { ContextoIa, DadosQualificacao, FichaIa, ImovelParecido } from "./leads-ia";

type XmlCaso = {
  tipo: string;
  bairro: string;
  cidade: string;
  quartos: number;
  vagas: number;
  preco: number;
  url: string;
};
const FIX = JSON.parse(
  readFileSync(new URL("./__fixtures__/leads-ia-victoria-casos.json", import.meta.url), "utf8"),
) as { imoveis_xml: Record<string, XmlCaso> };

const listingXml = (code: string, x: XmlCaso) => `
<Listing>
  <ListingID>${code}</ListingID>
  <TransactionType>For Sale</TransactionType>
  <DetailViewUrl>${x.url}</DetailViewUrl>
  <Details>
    <PropertyType>${x.tipo}</PropertyType>
    <ListPrice currency="BRL">${x.preco}</ListPrice>
    <Bedrooms>${x.quartos}</Bedrooms>
    <Garage type="Parking Space">${x.vagas}</Garage>
  </Details>
  <Location displayAddress="Street">
    <City>${x.cidade}</City>
    <Neighborhood>${x.bairro}</Neighborhood>
  </Location>
</Listing>`;
const reais = (v: number) => `R$ ${v.toLocaleString("pt-BR")}`;
function doBanco(code: string) {
  const l = mapXmlListing(listingXml(code, FIX.imoveis_xml[code]), "remax")!;
  return { ...l, link: urlAnuncioSegura(l.url) ?? undefined };
}
function fichaDe(code: string): FichaIa {
  const l = doBanco(code);
  return {
    tipo: l.tipo ?? undefined,
    bairro: l.bairro ?? undefined,
    cidade: l.cidade ?? undefined,
    quartos: l.quartos != null ? String(l.quartos) : undefined,
    vagas: l.vagas != null ? String(l.vagas) : undefined,
    negocio: "venda",
    preco: reais(l.preco!),
    preco_valor: l.preco!,
    ...(l.link ? { link: l.link } : {}),
  };
}
function parecidoDe(code: string): ImovelParecido {
  const l = doBanco(code);
  return {
    codigo: code,
    tipo: l.tipo ?? undefined,
    bairro: l.bairro ?? undefined,
    cidade: l.cidade ?? undefined,
    quartos: l.quartos != null ? String(l.quartos) : undefined,
    vagas: l.vagas != null ? String(l.vagas) : undefined,
    preco: reais(l.preco!),
    ...(l.link ? { url: l.link } : {}),
  };
}
const LINK = (code: string) => `https://www.remax.com.br/${code}`;
/** Caso 1 de 10/12: anúncio do apartamento no Éden; o parecido disponível é o apartamento da Avenida Ipanema. */
const ANUNCIO = "630601265-5";
const PARECIDO = "630591114-53";

const ctxDe = (dados: DadosQualificacao): ContextoIa =>
  ({
    conversa_id: "cv",
    estado: "ativa",
    versao: 3,
    passo: "interesse",
    dados,
    ia_nome: "Victoria",
    lead_nome: "",
    org_nome: "RE/MAX Única Escolha",
    transacao: "venda",
    anuncio_codigo: ANUNCIO,
    imovel_frase: null,
    ficha: fichaDe(ANUNCIO),
    imovel_fonte: "xml",
  }) as ContextoIa;

const ENV = { LEADS_IA_MODELO: "gemini", GEMINI_API_KEY: "teste" };
/** Modelo FALSO (sem gasto): devolve o texto genérico do caso real de 10/12. */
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

type Turno = {
  _resposta: string;
  _passo: string;
  _fim: string | null;
  foco: string | null;
  dados: DadosQualificacao;
};
/** Um turno pelo caminho real (Única: modo equipe, redação e chave de repetição ligados). */
async function turno(dados: DadosQualificacao, texto: string): Promise<Turno> {
  const aplicar = vi.fn(async (_a: Record<string, unknown>) => ({
    data: { ok: true },
    error: null,
  }));
  const deps: DepsRetorno = {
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
    buscarParecidos: vi.fn(async () => ({ referencia: {}, itens: [parecidoDe(PARECIDO)] })),
  } as DepsRetorno;
  const banco = {
    r: "ok",
    responder: true,
    lead_id: "l1",
    organization_id: "unica",
    tipo: "texto",
    ctx: ctxDe(dados),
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
  const a = aplicar.mock.calls[0][0] as {
    _resposta: string;
    _passo: string;
    _fim: string | null;
    _dados: DadosQualificacao;
  };
  return {
    _resposta: a._resposta,
    _passo: a._passo,
    _fim: a._fim,
    foco: a._dados.parecido_atual?.codigo ?? null,
    dados: a._dados,
  };
}

const NAO_ENTENDI = "Não entendi bem o que você precisa. Pode me explicar de outro jeito?";
const SEM_CONVITE: DadosQualificacao = {
  aquecer: true,
  interesse: true,
  ficha_enviada: true,
  convite_visita: true,
};
const COM_CONVITE: DadosQualificacao = { ...SEM_CONVITE, convite_aberto: "visita" };
const ESTADOS: [string, DadosQualificacao][] = [
  ["sem convite", SEM_CONVITE],
  ["com convite de visita pendente", COM_CONVITE],
];

const VAGAS = [
  "Quero aquilo que te pedi, não aquilo que você mostrou.",
  "Quero aquilo que te pedi",
  "Me envia aquilo que te pedi",
];

describe("F1b (b): pedido com objeto vago pede esclarecimento; 2ª vez seguida -> pediu_pessoa", () => {
  for (const [estado, d] of ESTADOS)
    for (const fala of VAGAS) {
      it(`${estado}: «${fala}» 1ª vez -> esclarecimento, sem visita, sem foco`, async () => {
        const r = await turno(d, fala);
        expect(r._resposta).toBe(NAO_ENTENDI);
        expect(r._passo).toBe("interesse");
        expect(r._fim).toBeNull();
        expect(r.foco).toBeNull();
      });
      it(`${estado}: «${fala}» 2ª vez seguida -> pediu_pessoa, sem visita`, async () => {
        const r1 = await turno(d, fala);
        const r2 = await turno(r1.dados, fala);
        expect(r2._fim).toBe("pediu_pessoa");
        expect(r2._passo).toBe("fim");
        expect(r2._resposta).not.toMatch(/visita|https?:/i);
        expect(r2.foco).toBeNull();
      });
    }
  it("contagem só vale em seguida: vago, outra fala entendida, vago -> esclarece de novo (não passa)", async () => {
    const r1 = await turno(SEM_CONVITE, "Quero aquilo que te pedi");
    const r2 = await turno(r1.dados, "Manda o link");
    expect(r2._resposta).toContain(LINK(ANUNCIO));
    const r3 = await turno(r2.dados, "Quero aquilo que te pedi");
    expect(r3._resposta).toBe(NAO_ENTENDI);
    expect(r3._fim).toBeNull();
  });
  it("rejeição negada não é pedido vago: «Não quero aquilo que você mostrou.» não pede esclarecimento", async () => {
    for (const [, d] of ESTADOS) {
      const r = await turno(d, "Não quero aquilo que você mostrou.");
      expect(r._resposta).not.toBe(NAO_ENTENDI);
      expect(r._passo).not.toBe("visita");
    }
  });
});

describe("F1b (a): pedido claro é atendido; a rejeição em outro trecho não cancela", () => {
  for (const [estado, d] of ESTADOS) {
    it(`${estado}: «Quero outra opção parecida, não aquilo que você mostrou.» -> oferece o parecido com link e grava o foco`, async () => {
      const r = await turno(d, "Quero outra opção parecida, não aquilo que você mostrou.");
      expect(r._resposta).toContain(LINK(PARECIDO));
      expect(r._resposta).not.toBe(NAO_ENTENDI);
      expect(r._passo).toBe("interesse");
      expect(r._fim).toBeNull();
      expect(r.foco).toBe(PARECIDO);
    });
    it(`${estado}: «Manda o link e qual o valor do condomínio?» -> link exato, sem visita`, async () => {
      const r = await turno(d, "Manda o link e qual o valor do condomínio?");
      expect(r._resposta).toContain(LINK(ANUNCIO));
      expect(r._passo).not.toBe("visita");
      expect(r._fim).not.toBe("pediu_pessoa");
      expect(r.foco).toBeNull();
    });
    it(`${estado}: «Já vi as fotos, mas me manda o link?» -> link exato, sem visita`, async () => {
      const r = await turno(d, "Já vi as fotos, mas me manda o link?");
      expect(r._resposta).toContain(LINK(ANUNCIO));
      expect(r._passo).not.toBe("visita");
      expect(r._fim).toBeNull();
      expect(r.foco).toBeNull();
    });
    it(`${estado}: «Quero visitar» -> visita`, async () => {
      const r = await turno(d, "Quero visitar");
      expect(r._passo).toBe("visita");
      expect(r._fim).toBeNull();
      expect(r._resposta).toMatch(/visita/);
      expect(r.foco).toBeNull();
    });
  }
});

describe("F1b (c): convite pendente só com aceite curto e inequívoco", () => {
  for (const fala of [
    "Sim",
    "Quero",
    "Pode ser",
    "Bora",
    "Claro",
    "Ok",
    "Quero visitar",
    "Pode marcar",
  ])
    it(`com convite: «${fala}» é aceite -> visita`, async () => {
      const r = await turno(COM_CONVITE, fala);
      expect(r._passo).toBe("visita");
      expect(r._fim).toBeNull();
      expect(r._resposta).toMatch(/visita/);
    });
  for (const fala of [
    "Quero aquilo lá",
    "Quero aquilo que te pedi, não aquilo que você mostrou.",
    "Manda aquilo que te pedi",
    "Quero o que eu te pedi",
  ])
    it(`com convite: «${fala}» NÃO é aceite (quero/manda + outro objeto)`, async () => {
      const r = await turno(COM_CONVITE, fala);
      expect(r._passo).not.toBe("visita");
      expect(r._resposta).toBe(NAO_ENTENDI);
    });
  it("com convite: «Já vi as fotos» não é aceite nem pedido -> sem visita, sem link, sem esclarecimento", async () => {
    const r = await turno(COM_CONVITE, "Já vi as fotos");
    expect(r._passo).not.toBe("visita");
    expect(r._resposta).not.toMatch(/https?:\/\//);
    expect(r._resposta).not.toBe(NAO_ENTENDI);
    expect(r._fim).not.toBe("pediu_pessoa");
  });
  it("sem convite: «Quero» sozinho é pedido sem objeto -> esclarecimento (regra 3 item 4)", async () => {
    const r = await turno(SEM_CONVITE, "Quero");
    expect(r._resposta).toBe(NAO_ENTENDI);
    expect(r._passo).toBe("interesse");
    expect(r._fim).toBeNull();
  });
  it("sem convite: «Sim» não vira visita nem esclarecimento", async () => {
    const r = await turno(SEM_CONVITE, "Sim");
    expect(r._passo).not.toBe("visita");
    expect(r._resposta).not.toBe(NAO_ENTENDI);
    expect(r._fim).not.toBe("pediu_pessoa");
  });
  it("sem convite: «Já vi as fotos» -> sem link, sem esclarecimento", async () => {
    const r = await turno(SEM_CONVITE, "Já vi as fotos");
    expect(r._resposta).not.toMatch(/https?:\/\//);
    expect(r._resposta).not.toBe(NAO_ENTENDI);
    expect(r._fim).not.toBe("pediu_pessoa");
  });
});

// Devolução 1 do revisor (PR #607, HEAD 46f1f2bc, comentário 3721): casos reproduzidos no fluxo final. Cada caso
// confere o valor EXATO de _resposta, _passo, _fim e foco, com e sem convite pendente.
const VISITA_OTIMO =
  "Ótimo! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.";
const VISITA_CLARO =
  "Claro! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.";
const PARECIDOS = "Entendi! Quer que eu te mostre outras opções parecidas?";
const LINK_ANUNCIO = `Claro! Aqui está o anúncio: ${LINK(ANUNCIO)} Posso te ajudar com mais alguma coisa?`;
const PESSOA = "Vou passar seu pedido para a equipe.";
type Celula = { _resposta: string; _passo: string; _fim: string | null; foco: string | null };
const cel = (
  _resposta: string,
  _passo = "interesse",
  _fim: string | null = null,
  foco: string | null = null,
): Celula => ({
  _resposta,
  _passo,
  _fim,
  foco,
});
const DEVOLUCAO_1: [string, Celula, Celula][] = [
  // [fala, sem convite, com convite]
  // 1. aceite não inequívoco: o número é objeto, não aceite; «Quero» e «Sim» seguem aceitando o convite.
  ["Quero 2", cel(PARECIDOS), cel(PARECIDOS)],
  ["Manda 2", cel(PARECIDOS), cel(PARECIDOS)],
  ["Quero", cel(NAO_ENTENDI), cel(VISITA_OTIMO, "visita")],
  ["Sim", cel(PARECIDOS), cel(VISITA_OTIMO, "visita")],
  // 2. recusa de visita não abre visita; pedidos explícitos continuam abrindo.
  [
    "Não quero visitar",
    cel(PARECIDOS),
    cel("Sem problema! Quer que eu te mostre outras opções parecidas?"),
  ],
  ["Quero aquilo que te pedi, não quero visitar.", cel(NAO_ENTENDI), cel(NAO_ENTENDI)],
  ["Quero visitar", cel(VISITA_CLARO, "visita"), cel(VISITA_CLARO, "visita")],
  ["Pode marcar", cel(VISITA_CLARO, "visita"), cel(VISITA_CLARO, "visita")],
  // 3. a rejeição em outro trecho não muda o destino do pedido.
  ["Quero aquilo que te pedi, não quero saber o preço.", cel(NAO_ENTENDI), cel(NAO_ENTENDI)],
  ["Manda o link, não quero outra opção.", cel(LINK_ANUNCIO), cel(LINK_ANUNCIO)],
  // Preservados da F1a: negativa direta de link/foto vai para uma pessoa, sem URL.
  ["Não quero o link", cel(PESSOA, "fim", "pediu_pessoa"), cel(PESSOA, "fim", "pediu_pessoa")],
  [
    "Não precisa mandar foto",
    cel(PESSOA, "fim", "pediu_pessoa"),
    cel(PESSOA, "fim", "pediu_pessoa"),
  ],
  [
    "Manda o link. Não precisa enviar.",
    cel(PESSOA, "fim", "pediu_pessoa"),
    cel(PESSOA, "fim", "pediu_pessoa"),
  ],
  [
    "Tem foto? Não me recordo",
    cel(PESSOA, "fim", "pediu_pessoa"),
    cel(PESSOA, "fim", "pediu_pessoa"),
  ],
  // Devolução 2 (PR #607, HEAD b09dd33e, comentário 3723): dispensar o próprio envio continua indo para uma
  // pessoa, sem URL. «preço» é o motivo da recusa («porque já vi o preço»), não o objeto recusado.
  [
    "Manda o link. Não precisa mais mandar porque já vi o preço.",
    cel(PESSOA, "fim", "pediu_pessoa"),
    cel(PESSOA, "fim", "pediu_pessoa"),
  ],
  [
    "Manda o link, não precisa mandar, já vi o preço.",
    cel(PESSOA, "fim", "pediu_pessoa"),
    cel(PESSOA, "fim", "pediu_pessoa"),
  ],
  // Controle: a recusa de OUTRO objeto (antes do motivo) segue sem cancelar o link.
  ["Manda o link, não precisa mandar outra opção.", cel(LINK_ANUNCIO), cel(LINK_ANUNCIO)],
];
describe("F1b devolução 1: aceite com objeto, recusa de visita e rejeição em outro trecho", () => {
  for (const [fala, sem, com] of DEVOLUCAO_1)
    for (const [[estado, d], esperado] of [
      [ESTADOS[0], sem],
      [ESTADOS[1], com],
    ] as const)
      it(`${estado} | «${fala}» -> _resposta/_passo/_fim/foco exatos`, async () => {
        const r = await turno(d, fala);
        expect({ _resposta: r._resposta, _passo: r._passo, _fim: r._fim, foco: r.foco }).toEqual(
          esperado,
        );
      });
  for (const [estado, d] of ESTADOS)
    it(`${estado}: «Quero aquilo que te pedi, não quero saber o preço.» 2 vezes seguidas -> 1ª esclarece, 2ª pediu_pessoa`, async () => {
      const fala = "Quero aquilo que te pedi, não quero saber o preço.";
      const r1 = await turno(d, fala);
      expect({ _resposta: r1._resposta, _passo: r1._passo, _fim: r1._fim, foco: r1.foco }).toEqual(
        cel(NAO_ENTENDI),
      );
      const r2 = await turno(r1.dados, fala);
      expect({ _resposta: r2._resposta, _passo: r2._passo, _fim: r2._fim, foco: r2.foco }).toEqual(
        cel(
          "Ainda não consegui entender. Vou passar seu pedido para a equipe.",
          "fim",
          "pediu_pessoa",
        ),
      );
    });
});

// Matriz fixa (comentário 3658, item 3): as 10 falas, com e sem convite pendente. Cada célula confere o valor EXATO
// de _resposta, _passo, _fim e foco (código do imóvel em foco depois do turno).
const MATRIZ_FALAS = [
  "Quero aquilo que te pedi, não aquilo que você mostrou.",
  "Quero aquilo que te pedi",
  "Quero outra opção parecida, não aquilo que você mostrou.",
  "Sim",
  "Quero visitar",
  "Quero",
  "Manda o link e qual o valor do condomínio?",
  "Já vi as fotos, mas me manda o link?",
  "Já vi as fotos",
  "Me envia aquilo que te pedi",
];
const MATRIZ_ESPERADA: Record<
  string,
  { _resposta: string; _passo: string; _fim: string | null; foco: string | null }
> = {
  "sem convite | Quero aquilo que te pedi, não aquilo que você mostrou.": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Quero aquilo que te pedi": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Quero outra opção parecida, não aquilo que você mostrou.": {
    _resposta:
      "Tenho sim! Tem outro apartamento na Avenida Ipanema, com 2 quartos, por R$ 179.999. Dá uma olhada: https://www.remax.com.br/630591114-53 Gostou?",
    _passo: "interesse",
    _fim: null,
    foco: "630591114-53",
  },
  "sem convite | Sim": {
    _resposta: "Entendi! Quer que eu te mostre outras opções parecidas?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Quero visitar": {
    _resposta:
      "Claro! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.",
    _passo: "visita",
    _fim: null,
    foco: null,
  },
  "sem convite | Quero": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Manda o link e qual o valor do condomínio?": {
    _resposta:
      "Claro! Aqui está o anúncio: https://www.remax.com.br/630601265-5 Vou passar suas dúvidas para {corretor}.",
    _passo: "fim",
    _fim: "qualificado",
    foco: null,
  },
  "sem convite | Já vi as fotos, mas me manda o link?": {
    _resposta:
      "Claro! Aqui está o anúncio: https://www.remax.com.br/630601265-5 Posso te ajudar com mais alguma coisa?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Já vi as fotos": {
    _resposta: "Entendi! Quer que eu te mostre outras opções parecidas?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "sem convite | Me envia aquilo que te pedi": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Quero aquilo que te pedi, não aquilo que você mostrou.": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Quero aquilo que te pedi": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Quero outra opção parecida, não aquilo que você mostrou.": {
    _resposta:
      "Tenho sim! Tem outro apartamento na Avenida Ipanema, com 2 quartos, por R$ 179.999. Dá uma olhada: https://www.remax.com.br/630591114-53 Gostou?",
    _passo: "interesse",
    _fim: null,
    foco: "630591114-53",
  },
  "com convite de visita pendente | Sim": {
    _resposta:
      "Ótimo! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.",
    _passo: "visita",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Quero visitar": {
    _resposta:
      "Claro! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.",
    _passo: "visita",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Quero": {
    _resposta:
      "Ótimo! Vou passar seu pedido de visita para a equipe. Se quiser, me diz o dia e o período que preferir, que eu anoto junto.",
    _passo: "visita",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Manda o link e qual o valor do condomínio?": {
    _resposta:
      "Claro! Aqui está o anúncio: https://www.remax.com.br/630601265-5 Vou passar suas dúvidas para {corretor}.",
    _passo: "fim",
    _fim: "qualificado",
    foco: null,
  },
  "com convite de visita pendente | Já vi as fotos, mas me manda o link?": {
    _resposta:
      "Claro! Aqui está o anúncio: https://www.remax.com.br/630601265-5 Posso te ajudar com mais alguma coisa?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Já vi as fotos": {
    _resposta: "Entendi! Quer que eu te mostre outras opções parecidas?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
  "com convite de visita pendente | Me envia aquilo que te pedi": {
    _resposta: "Não entendi bem o que você precisa. Pode me explicar de outro jeito?",
    _passo: "interesse",
    _fim: null,
    foco: null,
  },
};
describe("F1b matriz fixa: 10 falas x (sem convite, com convite) = 20 células", () => {
  it("a tabela cobre exatamente 10 falas x 2 estados", () => {
    expect(Object.keys(MATRIZ_ESPERADA)).toEqual(
      ESTADOS.flatMap(([estado]) => MATRIZ_FALAS.map((f) => `${estado} | ${f}`)),
    );
  });
  for (const [estado, d] of ESTADOS)
    for (const f of MATRIZ_FALAS)
      it(`${estado} | «${f}» -> _resposta/_passo/_fim/foco exatos`, async () => {
        const r = await turno(d, f);
        expect({ _resposta: r._resposta, _passo: r._passo, _fim: r._fim, foco: r.foco }).toEqual(
          MATRIZ_ESPERADA[`${estado} | ${f}`],
        );
      });
});
