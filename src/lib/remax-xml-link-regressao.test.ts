// regressao: link http do XML RE/MAX (t_433c1d53, piloto "toda correção vira teste automático", Denis 12/12/2026).
// Erro real que protege: o feed RE/MAX manda <DetailViewUrl>http://remax.com.br/<código></DetailViewUrl>; o parser
// guardava esse http, a trava do banco (xml_url_anuncio_ok, só https) o recusava e, desde 17/11, nenhuma ficha nem
// parecido chegava à Victoria com link. Sem rede e sem banco: parser real + urlAnuncioSegura (mesma regra do banco)
// + responderEEnviar com modelo falso.
import { describe, expect, it, vi } from "vitest";
import { linkAnuncioRemax, mapXmlListing, urlAnuncioSegura } from "./remax-xml";
import {
  responderEEnviar,
  type DepsRetorno,
  type MensagemZion,
  type RespostaBanco,
} from "./leads-ia-retorno.server";
import { SEM_LINK, type ContextoIa, type FichaIa } from "./leads-ia";

const listing = (o: { code?: string; url?: string }) => `
<Listing>
  ${o.code !== undefined ? `<ListingID>${o.code}</ListingID>` : ""}
  <TransactionType>For Sale</TransactionType>
  ${o.url !== undefined ? `<DetailViewUrl>${o.url}</DetailViewUrl>` : ""}
  <Details>
    <PropertyType>Residential / Apartment</PropertyType>
    <ListPrice currency="BRL">179999</ListPrice>
    <Bedrooms>2</Bedrooms>
  </Details>
  <Location displayAddress="Street">
    <City>Sorocaba</City>
    <Neighborhood>Jardim Exemplo</Neighborhood>
  </Location>
</Listing>`;

describe("regressao: link http do XML RE/MAX", () => {
  it("1) XML com URL em http:// -> link válido https://www.remax.com.br/<código> (não nulo e aceito pela trava do banco)", () => {
    const l = mapXmlListing(
      listing({ code: "630591114-53", url: "http://remax.com.br/630591114-53" }),
      "remax",
    );
    expect(l).not.toBeNull();
    expect(l!.url).toBe("https://www.remax.com.br/630591114-53");
    expect(urlAnuncioSegura(l!.url)).toBe("https://www.remax.com.br/630591114-53");
  });

  it("2) XML sem URL, mas com código -> link montado pelo código", () => {
    const l = mapXmlListing(listing({ code: "630601201-107" }), "remax");
    expect(l).not.toBeNull();
    expect(l!.url).toBe("https://www.remax.com.br/630601201-107");
    expect(urlAnuncioSegura(l!.url)).not.toBeNull();
  });

  it("3) XML sem URL e sem código -> nenhum link inventado, e a Victoria responde 'Não tenho o link desse anúncio aqui.'", async () => {
    // Sem código o anúncio RE/MAX não entra (e nenhum link é montado).
    expect(mapXmlListing(listing({}), "remax")).toBeNull();
    expect(linkAnuncioRemax("")).toBeNull();
    expect(linkAnuncioRemax(undefined)).toBeNull();
    // A ficha desse imóvel chega à Victoria SEM link: ela diz que não tem e passa ao corretor.
    const ficha: FichaIa = {
      tipo: "apartamento",
      bairro: "Jardim Exemplo",
      cidade: "Sorocaba",
      quartos: "2",
      negocio: "venda",
      preco: "R$ 179.999",
      preco_valor: 179999,
    };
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
      env: {},
      esperar: async () => undefined,
      rand: () => 0,
      modoEquipe: async () => true,
      permutaFluxo: async () => true,
      redacaoLigada: async () => false,
      modoValidador: async () => "bloquear",
      historico: async () => [{ autor: "cliente", texto: "Manda o link" }],
      buscarParecidos: vi.fn(async () => ({ referencia: {}, itens: [] })),
    } as unknown as DepsRetorno;
    const ctx = {
      conversa_id: "cv",
      estado: "ativa",
      versao: 3,
      passo: "interesse",
      dados: { aquecer: true, interesse: true },
      ia_nome: "Victoria",
      lead_nome: "",
      org_nome: "RE/MAX Única Escolha",
      transacao: "venda",
      anuncio_codigo: null,
      imovel_frase: null,
      ficha,
      imovel_fonte: "xml",
    } as unknown as ContextoIa;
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
      texto: "Manda o link",
      tipo: "texto",
      grupo: false,
      status: false,
      proprio: false,
    } as MensagemZion;
    await responderEEnviar(banco, m, deps);
    const a = aplicar.mock.calls[0][0] as { _resposta: string; _fim: string | null };
    expect(a._resposta).toContain("Não tenho o link desse anúncio aqui.");
    expect(SEM_LINK).toBe("Não tenho o link desse anúncio aqui.");
    expect(a._resposta).not.toMatch(/https?:\/\//);
    expect(a._fim).toBe("pediu_pessoa");
  });
});
