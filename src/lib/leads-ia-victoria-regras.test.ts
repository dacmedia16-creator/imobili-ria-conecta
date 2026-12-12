// t_d5d81a01 / t_433c1d53 (F1 de t_880e24ce, Denis 11/12/2026, tópico 6238): a Victoria segue as regras 1 a 4 de atendimento.
//   1) pediu link/foto/vídeo/endereço/"onde fica" = manda o link do anúncio do imóvel em foco (texto fixo);
//   2) sem link = diz que não tem e passa ao corretor (pediu_pessoa), sem mudar de assunto;
//   4) rua no campo bairro do XML nunca sai como "bairro X".
// t_433c1d53 (F1a, divisão do t_d5d81a01): SÓ link, rua≠bairro e pedidos de link/foto/endereço. A clarificação de
// pedido vago ("aquilo", "o que te pedi") e o aceite estrito do convite (SIM_P) ficam para a F1b (t_e3c4d3c8):
// aqui um bloco de não-regressão prova que esses casos continuam IGUAIS à main 772e3fd1.
// Roda o caminho REAL do servidor: XML (mapXmlListing) -> regra do banco para o link (xml_url_anuncio_ok, igual a
// urlAnuncioSegura) -> ficha/parecido -> responderEEnviar (roteiro -> redação com modelo FALSO -> modo equipe).
// Conversas reais anonimizadas (src/lib/__fixtures__/leads-ia-victoria-casos.json): sem nome, telefone nem id.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { mapXmlListing, urlAnuncioSegura, linkAnuncioRemax } from "./remax-xml";
import {
  responderEEnviar,
  type DepsRetorno,
  type MensagemZion,
  type RespostaBanco,
} from "./leads-ia-retorno.server";
import {
  ehRua,
  SEM_LINK,
  intencaoLink,
  type ContextoIa,
  type DadosQualificacao,
  type FichaIa,
  type ImovelParecido,
} from "./leads-ia";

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
) as {
  imoveis_xml: Record<string, XmlCaso>;
  casos: Record<
    string,
    {
      anuncio: string;
      parecido?: string;
      pediu_outro?: string;
      resposta_ia_antes?: string;
      pedidos: string[];
    }
  >;
};

/** O <Listing> do XML RE/MAX como chega do feed (o link vem em http://remax.com.br/<código>). */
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
/** Anúncio depois da coleta: parser real + a trava do banco para o link (xml_url_anuncio_ok = urlAnuncioSegura). */
function doBanco(code: string) {
  const l = mapXmlListing(listingXml(code, FIX.imoveis_xml[code]), "remax")!;
  expect(l).not.toBeNull();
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

const ctxDe = (
  anuncio: string,
  dados: DadosQualificacao,
  ficha: FichaIa | null = fichaDe(anuncio),
): ContextoIa =>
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
    anuncio_codigo: anuncio,
    imovel_frase: null,
    ficha,
    imovel_fonte: "xml",
  }) as ContextoIa;
const msg = (texto: string): MensagemZion =>
  ({
    id: "m1",
    telefone: "5515900000000",
    texto,
    tipo: "texto",
    grupo: false,
    status: false,
    proprio: false,
  }) as MensagemZion;

/** Modelo FALSO (sem gasto): responde exatamente o texto genérico que saiu no caso real de 10/12. */
const GENERICO = "Que bom que gostou! Quer saber mais algum detalhe?";
const ENV = { LEADS_IA_MODELO: "gemini", GEMINI_API_KEY: "teste" };
const modeloFalso = (mensagem: string, corpos: string[]): typeof fetch =>
  (async (_u: unknown, init?: { body?: string }) => {
    corpos.push(String(init?.body ?? ""));
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({ mensagem, acao: "responder", codigo: null, registro: {} }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

type Fala = { autor: "ia" | "cliente"; texto: string };
/** Um turno pelo caminho real (Única: modo equipe, redação e chave de permuta/repetição ligados). */
async function turno(
  ctx: ContextoIa,
  texto: string,
  o: {
    parecidos?: ImovelParecido[];
    historico?: Fala[];
    redacao?: boolean;
    modelo?: string;
    corpos?: string[];
  } = {},
) {
  const aplicar = vi.fn(async (_a: Record<string, unknown>) => ({
    data: { ok: true },
    error: null,
  }));
  const corpos = o.corpos ?? [];
  const redacao = o.redacao ?? true;
  const deps: DepsRetorno = {
    receber: vi.fn(),
    aplicar,
    reservar: vi.fn(async () => ({ data: [], error: null })),
    resultado: vi.fn(async () => undefined),
    registrarUso: vi.fn(async () => undefined),
    env: redacao ? ENV : {},
    fetchFn: redacao ? modeloFalso(o.modelo ?? GENERICO, corpos) : undefined,
    esperar: async () => undefined,
    rand: () => 0,
    modoEquipe: async () => true, // Única: lead_config.ia_modo_equipe = true
    permutaFluxo: async () => true, // chave de repetição/ortografia ligada (pior caso para o link repetido)
    redacaoLigada: async () => redacao,
    modoValidador: async () => "bloquear",
    historico: async () => [...(o.historico ?? []), { autor: "cliente", texto }],
    buscarParecidos: vi.fn(async () => ({ referencia: {}, itens: o.parecidos ?? [] })),
  } as DepsRetorno;
  const banco = {
    r: "ok",
    responder: true,
    lead_id: "l1",
    organization_id: "unica",
    tipo: "texto",
    ctx,
  } as RespostaBanco;
  await responderEEnviar(banco, msg(texto), deps);
  const a = aplicar.mock.calls[0][0] as {
    _resposta: string;
    _fim: string | null;
    _resumo: string | null;
    _dados: DadosQualificacao;
    _passo: string;
  };
  return {
    resposta: a._resposta,
    fim: a._fim,
    resumo: a._resumo,
    dados: a._dados,
    passo: a._passo,
    corpos,
  };
}
const PROIBIDO = /Quer saber mais algum detalhe|outras op[cç][oõ]es parecidas|Que bom que gostou/;

describe("(i) parser RE/MAX: link montado pelo código real", () => {
  it("http://remax.com.br/630591114-53 vira https://www.remax.com.br/630591114-53 e passa na trava do banco", () => {
    const l = mapXmlListing(listingXml("630591114-53", FIX.imoveis_xml["630591114-53"]), "remax")!;
    expect(l.url).toBe(LINK("630591114-53"));
    expect(urlAnuncioSegura(l.url)).toBe(LINK("630591114-53"));
  });
  it("todos os anúncios dos casos chegam com o link https do próprio código", () => {
    for (const code of Object.keys(FIX.imoveis_xml)) expect(doBanco(code).link).toBe(LINK(code));
  });
  it("código fora do padrão: sem link (e o anúncio RE/MAX continua recusado)", () => {
    for (const c of [
      "63059111-53",
      "630591114-1234567",
      "630591114x53",
      "../630591114-53",
      "",
      "630591114-53/x",
    ])
      expect(linkAnuncioRemax(c)).toBeNull();
    expect(
      mapXmlListing(listingXml("ABC123", FIX.imoveis_xml["630591114-53"]), "remax"),
    ).toBeNull();
  });
  it("o parser não altera o bairro do XML (a rua continua no campo bairro)", () => {
    expect(doBanco("630591114-53").bairro).toBe("Avenida Ipanema");
  });
  it("VIP7 genérico não muda: o link do feed (https seguro) continua como veio; http segue recusado", () => {
    const x = FIX.imoveis_xml["630591114-53"];
    const ok = listingXml("VIP0137", {
      ...x,
      url: "https://www.vip7imoveis.com.br/imovel/VIP0137",
    });
    expect(mapXmlListing(ok, "generico")!.url).toBe(
      "https://www.vip7imoveis.com.br/imovel/VIP0137",
    );
    expect(
      mapXmlListing(
        listingXml("VIP0137", { ...x, url: "http://www.vip7imoveis.com.br/imovel/VIP0137" }),
        "generico",
      )!.url,
    ).toBeNull();
  });
});

describe("(a)(b) caso 1, 10/12: 'Legal, pode me mandar o link?' e 'O link do anuncio, por favor'", () => {
  const c = FIX.casos["1"];
  const p = () => parecidoDe(c.parecido!);
  it("a oferta do parecido diz 'na Avenida Ipanema', nunca 'bairro Avenida Ipanema'", async () => {
    const r = await turno(ctxDe(c.anuncio, { aquecer: true }), c.pediu_outro!, {
      parecidos: [p()],
      redacao: false,
    });
    expect(r.resposta).toContain("Avenida Ipanema");
    expect(r.resposta).not.toMatch(/bairro Avenida Ipanema/i);
  });
  it("as duas respostas (texto FINAL, depois da redação e do modo equipe) levam o link e nada genérico", async () => {
    const hist: Fala[] = [
      { autor: "cliente", texto: c.pediu_outro! },
      { autor: "ia", texto: c.resposta_ia_antes! },
    ];
    const d0: DadosQualificacao = {
      aquecer: true,
      interesse: true,
      parecidos: [c.parecido!],
      parecido_atual: p(),
      ultimo_parecido: p(),
      convite_visita: true,
    };
    const r1 = await turno(ctxDe(c.anuncio, d0), c.pedidos[0], { historico: hist });
    expect(r1.resposta).toContain(LINK(c.parecido!));
    expect(r1.resposta).not.toMatch(PROIBIDO);
    expect(r1.fim).toBeNull();
    const r2 = await turno(ctxDe(c.anuncio, r1.dados), c.pedidos[1], {
      historico: [
        ...hist,
        { autor: "cliente", texto: c.pedidos[0] },
        { autor: "ia", texto: r1.resposta },
      ],
    });
    expect(r2.resposta).toContain(LINK(c.parecido!));
    expect(r2.resposta).not.toMatch(PROIBIDO);
    expect(r2.fim).toBeNull();
    for (const r of [r1, r2]) expect(r.resposta).not.toMatch(/bairro Avenida Ipanema/i);
  });
  it("dados ao modelo: a rua vai como 'rua', nunca como 'bairro'", async () => {
    const corpos: string[] = [];
    await turno(
      ctxDe(c.anuncio, {
        aquecer: true,
        interesse: true,
        parecido_atual: p(),
        ultimo_parecido: p(),
        parecidos: [c.parecido!],
      }),
      "e quanto é o condomínio dele?",
      { corpos },
    );
    expect(corpos.length).toBeGreaterThan(0);
    const usuario = corpos.join("\n");
    expect(usuario).toContain('\\"rua\\":\\"Avenida Ipanema\\"');
    expect(usuario).not.toContain('\\"bairro\\":\\"Avenida Ipanema\\"');
  });
  it("ficha com rua no bairro: 'Qual imóvel foi?' diz 'na Avenida Ipanema', sem 'bairro'", async () => {
    const r = await turno(ctxDe("630591114-53", { aquecer: true }), "Qual imóvel foi?", {
      redacao: false,
    });
    expect(r.resposta).toMatch(/na Avenida Ipanema/);
    expect(r.resposta).not.toMatch(/bairro Avenida Ipanema/i);
  });
  it("ehRua: prefixos de rua com ou sem ponto; bairro de verdade não", () => {
    for (const v of [
      "Avenida Ipanema",
      "Av. Ipanema",
      "Av Ipanema",
      "Rua Alemanha",
      "R. Alemanha",
      "Alameda Santos",
      "Al. Santos",
      "Estrada do Ferraz",
      "Rodovia Raposo",
      "Rod. Raposo",
      "Travessa A",
      "Praça Central",
      "praca central",
    ])
      expect(ehRua(v)).toBe(true);
    for (const v of [
      "Jardim Novo Horizonte",
      "Éden",
      "Residencial Alto",
      "Alto da Boa Vista",
      "Ravena",
      "Rubens",
      "",
      "Campolim",
    ])
      expect(ehRua(v)).toBe(false);
  });
});

describe("(c)(d)(e)(f) pedidos de link, foto e endereço nos casos 2 a 6", () => {
  it("(c) caso 2: 'Manda o link...' -> link", async () => {
    const c = FIX.casos["2"];
    const r = await turno(ctxDe(c.anuncio, { aquecer: true }), c.pedidos[0]);
    expect(r.resposta).toContain(LINK(c.anuncio));
    expect(r.resposta).not.toMatch(PROIBIDO);
  });
  it("(d) caso 3: corretor pedindo o link 'para uma cliente' -> link (não vira 'não é lead')", async () => {
    const c = FIX.casos["3"];
    const r = await turno(
      ctxDe(c.anuncio, {
        aquecer: true,
        interesse: true,
        convite_visita: true,
        detalhe_perguntado: 1,
      }),
      c.pedidos[0],
    );
    expect(r.resposta).toContain(LINK(c.anuncio));
    expect(r.resposta).not.toMatch(PROIBIDO);
    expect(r.fim).toBeNull();
  });
  // Decisão 3685 (MAX Principal, 12/12): plano B na mensagem inteira, sem exceção. "Tem foto? Não me recordo" tem
  // negação na fala e cita foto -> uma pessoa atende. "Tem foto?" sozinho continua recebendo o link.
  it("(e) caso 4: 'Tem foto? Não me recordo' -> pessoa, sem URL (decisão 3685)", async () => {
    const c = FIX.casos["4"];
    const r = await turno(ctxDe(c.anuncio, { aquecer: true, interesse: true }), c.pedidos[1]);
    expect(r.resposta).not.toMatch(/https?:\/\//);
    expect(r.fim).toBe("pediu_pessoa");
  });
  it("(e) caso 4: 'Tem foto?' sozinho -> link", async () => {
    const c = FIX.casos["4"];
    const r = await turno(ctxDe(c.anuncio, { aquecer: true, interesse: true }), "Tem foto?");
    expect(r.resposta).toContain(LINK(c.anuncio));
    expect(r.fim).toBeNull();
  });
  it("(e) caso 5: 'Fotos' -> link do parecido em foco (não do anúncio antigo)", async () => {
    const c = FIX.casos["5"];
    const p = parecidoDe(c.parecido!);
    const d: DadosQualificacao = {
      aquecer: true,
      interesse: true,
      finalidade: "comprar",
      parecidos: [c.parecido!],
      ultimo_parecido: p,
      parecido_interesse: c.parecido!,
      convite_visita: true,
      detalhe_perguntado: 1,
    };
    const r = await turno(ctxDe(c.anuncio, d), c.pedidos[0]);
    expect(r.resposta).toContain(LINK(c.parecido!));
    expect(r.resposta).not.toContain(LINK(c.anuncio));
    expect(r.fim).toBeNull();
  });
  it("(e) caso 6: 'Made foto' -> link", async () => {
    const c = FIX.casos["6"];
    const r = await turno(
      ctxDe(c.anuncio, {
        aquecer: true,
        interesse: true,
        finalidade: "comprar",
        convite_visita: true,
      }),
      c.pedidos[0],
    );
    expect(r.resposta).toContain(LINK(c.anuncio));
    expect(r.fim).toBeNull();
  });
  it("(f) 'Aonde fica msm?' e 'qual o endereço?' -> link", async () => {
    const c = FIX.casos["4"];
    for (const t of [c.pedidos[0], "qual o endereço?"]) {
      const r = await turno(ctxDe(c.anuncio, { aquecer: true }), t);
      expect(r.resposta).toContain(LINK(c.anuncio));
      expect(r.resposta).not.toMatch(PROIBIDO);
    }
  });
  it("o link sai inteiro no texto fixo: 'Claro! Aqui está o anúncio: <link>' e no máximo 1 pergunta", async () => {
    const c = FIX.casos["2"];
    const r = await turno(ctxDe(c.anuncio, { aquecer: true }), c.pedidos[0]);
    expect(r.resposta.startsWith(`Claro! Aqui está o anúncio: ${LINK(c.anuncio)}`)).toBe(true);
    expect((r.resposta.match(/\?/g) ?? []).length).toBeLessThanOrEqual(1);
  });
});

describe("(g) imóvel sem link: diz com clareza e passa ao corretor", () => {
  it("'Tem foto?' sem link -> 'Não tenho o link desse anúncio aqui.' + pediu_pessoa, sem mudar de assunto", async () => {
    const c = FIX.casos["4"];
    const ficha = { ...fichaDe(c.anuncio), link: undefined };
    // Decisão 3685: "Tem foto? Não me recordo" tem negação -> vai para uma pessoa antes (teste abaixo).
    for (const t of ["Tem foto?", "Manda o link...", "Aonde fica msm?"]) {
      const r = await turno(ctxDe(c.anuncio, { aquecer: true, interesse: true }, ficha), t);
      expect(r.resposta).toContain("Não tenho o link desse anúncio aqui.");
      expect(r.resposta).not.toMatch(PROIBIDO);
      expect(r.resposta).not.toMatch(/op[cç][oõ]es|https?:/);
      expect(r.fim).toBe("pediu_pessoa");
      expect(r.resumo).toContain(`Cliente pediu o link/foto/endereço do imóvel ${c.anuncio}`);
    }
  });
  it("'Tem foto? Não me recordo' sem link -> pessoa, sem URL (decisão 3685)", async () => {
    const c = FIX.casos["4"];
    const ficha = { ...fichaDe(c.anuncio), link: undefined };
    const r = await turno(
      ctxDe(c.anuncio, { aquecer: true, interesse: true }, ficha),
      c.pedidos[1],
    );
    expect(r.resposta).not.toMatch(/https?:/);
    expect(r.fim).toBe("pediu_pessoa");
    expect(r.resumo).toContain("com negação");
  });
});

// Devolução 1 do revisor (PR #601, HEAD 222b0f96): intenções combinadas no texto FINAL de responderEEnviar
// (modo equipe e redação ligados), sempre com o contexto de cada caso.
describe("devolução 1: intenções combinadas no texto final", () => {
  const c2 = FIX.casos["2"];
  it("1) 'Manda o link e qual o valor do condomínio?' sem condomínio na ficha: o link exato fica na resposta", async () => {
    const r = await turno(
      ctxDe(c2.anuncio, { aquecer: true, interesse: true }),
      "Manda o link e qual o valor do condomínio?",
    );
    expect(r.resposta).toContain(LINK(c2.anuncio));
    expect(r.resposta).not.toMatch(PROIBIDO);
  });
  it("1) mesmo pedido combinado fora da reativação (piloto da equipe) também preserva o link", async () => {
    const r = await turno(
      ctxDe(c2.anuncio, { interesse: true }),
      "Manda o link e qual o valor do condomínio?",
      {
        historico: [{ autor: "ia", texto: "Anotei essa dúvida para a equipe." }],
      },
    );
    expect(r.resposta).toContain(LINK(c2.anuncio));
  });
  it("1) controles: link simples e link pedido de novo continuam saindo inteiros", async () => {
    const r1 = await turno(ctxDe(c2.anuncio, { aquecer: true }), "Manda o link");
    expect(r1.resposta.startsWith(`Claro! Aqui está o anúncio: ${LINK(c2.anuncio)}`)).toBe(true);
    const r2 = await turno(ctxDe(c2.anuncio, r1.dados), "manda o link de novo", {
      historico: [
        { autor: "cliente", texto: "Manda o link" },
        { autor: "ia", texto: r1.resposta },
      ],
    });
    expect(r2.resposta).toContain(LINK(c2.anuncio));
    expect(r2.fim).toBeNull();
  });
  it("2) 'Já vi as fotos, mas me manda o link?' recebe o link", async () => {
    const r = await turno(
      ctxDe(c2.anuncio, { aquecer: true, interesse: true }),
      "Já vi as fotos, mas me manda o link?",
    );
    expect(r.resposta).toContain(LINK(c2.anuncio));
    expect(r.resposta).not.toMatch(PROIBIDO);
  });
  it("2) controle: 'Já vi as fotos' sozinho não manda link", async () => {
    const r = await turno(ctxDe(c2.anuncio, { aquecer: true, interesse: true }), "Já vi as fotos");
    expect(r.resposta).not.toMatch(/https?:\/\//);
  });
});

// Devolução 1 do revisor no PR #603 (HEAD 24ded1e6): prioridade do pedido de link e intenção (pedido x menção x
// negativa), sempre no texto FINAL de responderEEnviar com modo equipe e redação ligados.
describe("devolução 1 do #603: pedido de link x menção x negativa", () => {
  const c2 = FIX.casos["2"];
  const d = (): DadosQualificacao => ({ aquecer: true, interesse: true });
  it("1) 'Qual imóvel foi? E me manda o link?' -> o link exato (o pedido não perde para o fecho)", async () => {
    const r = await turno(
      ctxDe("630591114-53", { aquecer: true }),
      "Qual imóvel foi? E me manda o link?",
    );
    expect(r.resposta).toContain(LINK("630591114-53"));
    expect(r.resposta).not.toMatch(PROIBIDO);
    expect(r.fim).toBeNull();
  });
  it("1) controle: 'Qual imóvel foi?' sozinho descreve o imóvel, sem link", async () => {
    const r = await turno(ctxDe("630591114-53", { aquecer: true }), "Qual imóvel foi?");
    expect(r.resposta).toMatch(/na Avenida Ipanema/);
    expect(r.resposta).not.toMatch(/https?:\/\//);
  });
  it("2) 'Já vi as fotos e me manda o link?' -> link", async () => {
    const r = await turno(ctxDe(c2.anuncio, d()), "Já vi as fotos e me manda o link?");
    expect(r.resposta).toContain(LINK(c2.anuncio));
    expect(r.resposta).not.toMatch(PROIBIDO);
  });
  for (const t of [
    "Não me manda o link.",
    "Obrigado pelo link!",
    "Não precisa mandar as fotos",
    "Já recebi o link, obrigada",
  ])
    it(`2) negativa/menção '${t}' -> sem link`, async () => {
      const r = await turno(ctxDe(c2.anuncio, d()), t);
      expect(r.resposta).not.toMatch(/https?:\/\//);
    });
  it("2) controles: pedido, pedido depois de já ter visto e 'link?' -> link", async () => {
    for (const t of ["Manda o link", "Já vi as fotos, mas me manda o link?", "link?"]) {
      const r = await turno(ctxDe(c2.anuncio, d()), t);
      expect(r.resposta).toContain(LINK(c2.anuncio));
    }
  });
  it("3) (b) com redação e modo equipe ligados: 'Qual imóvel foi?' diz 'na Avenida Ipanema', sem 'bairro'", async () => {
    const r = await turno(ctxDe("630591114-53", { aquecer: true }), "Qual imóvel foi?");
    expect(r.resposta).toMatch(/na Avenida Ipanema/);
    expect(r.resposta).not.toMatch(/bairro Avenida Ipanema/i);
  });
  it("3) (b) com redação e modo equipe ligados: o modelo escreve 'no bairro Avenida Ipanema' e o texto final sai 'na Avenida Ipanema'", async () => {
    const c = FIX.casos["1"];
    const corpos: string[] = [];
    const r = await turno(ctxDe(c.anuncio, { aquecer: true }), c.pediu_outro!, {
      parecidos: [parecidoDe(c.parecido!)],
      modelo: "Tenho uma casa no bairro Avenida Ipanema, em Sorocaba. Quer ver?",
      corpos,
    });
    expect(corpos.length).toBeGreaterThan(0); // a redação rodou de verdade
    expect(r.resposta).toContain("Avenida Ipanema");
    expect(r.resposta).not.toMatch(/bairro Avenida Ipanema/i);
  });
});

// Plano B do PR #603 (MAX Principal, 12/12, comentário 3677): negação + link/foto/vídeo/endereço/site = uma pessoa
// atende (sem URL, pediu_pessoa); sem negação e com pedido = URL exata; sem negação e sem pedido = fluxo normal.
// Texto FINAL de responderEEnviar, com modo equipe e redação ligados.
describe("plano B do #603: negação vai para uma pessoa; pedido afirmativo recebe o link", () => {
  const c2 = FIX.casos["2"];
  const d = (): DadosQualificacao => ({ aquecer: true, interesse: true });
  for (const t of [
    "Não quero o link nem as fotos.",
    "Não precisa mandar fotos e vídeos.",
    "Não precisa mandar fotos e enviar o link.",
    "Não quero o link errado.",
    "Não me manda o link.",
    "Não quero as fotos, mas me manda o link.",
    "O link não abre.",
    // Decisão 3685: a guarda olha a MENSAGEM INTEIRA (negação e objeto podem estar em frases diferentes).
    "Manda o link. Não precisa enviar.",
    "Tem foto? Não manda, por favor.",
    "Tem foto? Não me recordo",
  ])
    it(`pessoa, sem URL: '${t}'`, async () => {
      const r = await turno(ctxDe(c2.anuncio, d()), t);
      expect(r.resposta).not.toMatch(/https?:\/\//);
      expect(r.resposta).not.toMatch(PROIBIDO);
      expect(r.fim).toBe("pediu_pessoa");
      expect(r.resumo).toContain("com negação");
    });
  for (const t of [
    "Manda o link, por favor.",
    "Já vi as fotos e me manda o link?",
    "Já vi as fotos, mas me manda o link?",
    "Já vi as fotos, pode me mandar o link?",
    "Qual imóvel foi? E me manda o link?",
    "Manda o link e qual o valor do condomínio?",
    "Tem foto?",
  ])
    it(`com URL: '${t}'`, async () => {
      const r = await turno(ctxDe(c2.anuncio, d()), t);
      expect(r.resposta).toContain(LINK(c2.anuncio));
      expect(r.resposta).not.toMatch(PROIBIDO);
      // Dúvida sem resposta na reativação já passa ao responsável ("qualificado", t_58a9a47d); nunca "pessoa".
      expect(r.fim).not.toBe("pediu_pessoa");
    });
  for (const t of ["Já vi as fotos", "Obrigado pelo link!"])
    it(`sem URL, fluxo normal: '${t}'`, async () => {
      const r = await turno(ctxDe(c2.anuncio, d()), t);
      expect(r.resposta).not.toMatch(/https?:\/\//);
      expect(r.fim).not.toBe("pediu_pessoa");
    });
  it("unidade: intencaoLink decide numa função só (pessoa / pedido / null)", () => {
    expect(intencaoLink("Não quero o link errado.")).toBe("pessoa");
    expect(intencaoLink("O link não abre.")).toBe("pessoa");
    expect(intencaoLink("Já vi as fotos, pode me mandar o link?")).toBe("pedido");
    expect(intencaoLink("Tem foto? Não me recordo")).toBe("pessoa"); // decisão 3685: mensagem inteira, sem exceção
    expect(intencaoLink("Manda o link. Não precisa enviar.")).toBe("pessoa");
    expect(intencaoLink("Tem foto?")).toBe("pedido");
    expect(intencaoLink("Já vi as fotos")).toBeNull();
    expect(intencaoLink("Obrigado pelo link!")).toBeNull();
    expect(intencaoLink("Não quero visitar agora")).toBeNull(); // negação sem link/foto: fora desta regra
  });
});
