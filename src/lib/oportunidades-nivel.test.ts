// F1 de Oportunidades (t_628585d9, SPEC t_041fa6ab §3.1–3.4 e §7): quartos nas ofertas do grupo,
// encaixe parcial "💡 Pode servir — sem faixa de valor" e ordem completo → parcial.
// Total esperado neste arquivo: 26 (catálogo da SPEC §7 F1, itens 1 a 26). Dados fictícios.
import { afterAll, describe, expect, it } from "vitest";
import {
  captureMatches,
  encaixa,
  encaixeNivel,
  encaixesVisiveis,
  groupMatches,
  pairKey,
  paresCaptacao,
  paresGrupo,
  quartosOfertados,
  sanitizeText,
  classifyPost,
  type CaptureCandidate,
  type OpportunityPost,
} from "./oportunidades";

const NOW = new Date("2026-12-09T15:00:00-03:00");
let executados = 0;
afterAll(() => expect(executados).toBe(26));

function post(p: Partial<OpportunityPost> & Pick<OpportunityPost, "id" | "kind">): OpportunityPost {
  return {
    tipo: "Casa",
    finalidade: "Venda",
    bairro: "Mangal",
    valor_min: null,
    valor_max: null,
    valor: null,
    corretor: "Ana Fictícia",
    texto: "",
    posted_at: "2026-12-09T10:00:00-03:00",
    author_profile_id: "uAna",
    ...p,
  };
}
const procura = (texto: string, extra: Partial<OpportunityPost> = {}) =>
  post({ id: "p1", kind: "procura", texto, valor_max: 900_000, ...extra });
const oferta = (texto: string, extra: Partial<OpportunityPost> = {}) =>
  post({
    id: "o1",
    kind: "oferta",
    texto,
    valor: 850_000,
    corretor: "Bruno Fictício",
    author_profile_id: "uBruno",
    ...extra,
  });
const cap = (extra: Partial<CaptureCandidate> = {}): CaptureCandidate => ({
  id: "c1",
  captor_id: "uCaio",
  captor_nome: "Caio Fictício",
  tipo: "Casa",
  finalidade: "Venda",
  bairro: "Mangal",
  municipio: "Sorocaba",
  valor: 1_100_000,
  quartos: 3,
  ...extra,
});
/** Anúncio COMPLETO do grupo como chega ao mural: texto limpo (sanitizeText) → classifyPost. */
const anuncio = (bruto: string, id = "o1"): OpportunityPost => {
  const texto = sanitizeText(bruto);
  return {
    ...classifyPost(texto),
    id,
    texto,
    corretor: "Bruno Fictício",
    author_profile_id: "uBruno",
    posted_at: "2026-12-09T10:00:00-03:00",
  };
};

/** Encaixe procura × oferta do grupo como o mural calcula (com quartos lidos do texto da oferta). */
const casaGrupo = (pr: OpportunityPost, of: OpportunityPost) =>
  groupMatches([pr, of], new Set(), NOW).has(pr.id);

describe("quartosOfertados — quartos lidos da oferta do grupo (§3.2)", () => {
  it("1: '3 dorms' = 3", () => {
    executados++;
    expect(quartosOfertados("Casa à venda no Mangal, 3 dorms, 2 vagas")).toBe(3);
  });
  it("2: '2/3 dorms' = 3 (o MAIOR, decisão D1)", () => {
    executados++;
    expect(quartosOfertados("Apartamentos de 2/3 dorms no Campolim")).toBe(3);
    // controle no anúncio completo, já limpo: vírgula separa campo, "/" segue alternativa
    const plantas = anuncio("Apartamentos à venda no Parque Campolim, 2/3 dorms, R$ 850 mil.");
    expect(quartosOfertados(plantas.texto)).toBe(3);
  });
  it("3: '2 ou 3 quartos' = 3", () => {
    executados++;
    expect(quartosOfertados("Lançamento com 2 ou 3 quartos")).toBe(3);
  });
  it("4: 'até 3 quartos' é teto, não conta (null)", () => {
    executados++;
    expect(quartosOfertados("Casas de até 3 quartos")).toBeNull();
    const teto = anuncio("Casas à venda no Parque Campolim de até 3 quartos, R$ 850 mil.");
    expect(quartosOfertados(teto.texto)).toBeNull();
  });
  it("5: '1 suíte' sozinha não conta (null)", () => {
    executados++;
    expect(quartosOfertados("Casa térrea com 1 suíte e piscina")).toBeNull();
  });
  it("6: '3 dorms sendo 1 suíte' = 3", () => {
    executados++;
    expect(quartosOfertados("Sobrado 3 dorms sendo 1 suíte")).toBe(3);
  });
  it("7: sem menção = null", () => {
    executados++;
    expect(quartosOfertados("Casa no Mangal com quintal grande")).toBeNull();
    expect(quartosOfertados(null)).toBeNull();
  });
});

describe("encaixe com oferta do grupo × quartos (§3.2)", () => {
  it("8: oferta 3 dorms × procura de 3 passa", () => {
    executados++;
    expect(casaGrupo(procura("Procuro casa 3 quartos no Mangal"), oferta("Casa 3 dorms"))).toBe(
      true,
    );
  });
  it("9: oferta 2 dorms × procura de 3 NÃO passa (erro de hoje)", () => {
    executados++;
    expect(casaGrupo(procura("Procuro casa 3 quartos no Mangal"), oferta("Casa 2 dorms"))).toBe(
      false,
    );
    // Revisão 1: número do bloco antes da vírgula não é alternativa de quartos (lia 8).
    const bloco = anuncio("Casa à venda no Parque Campolim, Bloco 8, 2 quartos, R$ 850 mil.");
    expect(bloco.kind).toBe("oferta");
    expect(quartosOfertados(bloco.texto)).toBe(2);
    const pede3 = procura("Procuro casa 3 quartos no Campolim", { bairro: "Campolim" });
    expect(casaGrupo(pede3, bloco)).toBe(false);
    expect(paresGrupo([{ ...pede3, valor_max: null }, bloco], new Set(), NOW).size).toBe(0);
    const pede2 = procura("Procuro casa 2 quartos no Campolim", { bairro: "Campolim" });
    expect(casaGrupo(pede2, bloco)).toBe(true); // controle: pedido de 2 casa
    expect(quartosOfertados("Apto Torre 4 - 2 dorms")).toBe(2);
    // Revisão 2: depois do campo do bloco/torre, "3/2" e "3 ou 2" são alternativas → o MAIOR (D1).
    const bloco32 = anuncio("Casa à venda no Parque Campolim, Bloco 8, 3/2 quartos, R$ 850 mil.");
    expect(quartosOfertados(bloco32.texto)).toBe(3);
    expect(casaGrupo(pede3, bloco32)).toBe(true);
    const torre = anuncio("Casa à venda no Parque Campolim, Torre 4 - 3 ou 2 quartos, R$ 850 mil.");
    expect(quartosOfertados(torre.texto)).toBe(3);
    expect(casaGrupo(pede3, torre)).toBe(true);
    expect(
      quartosOfertados(anuncio("Casa no Campolim, Bloco 8/2 quartos, R$ 850 mil.").texto),
    ).toBe(2);
    // Revisão 3: "Apto"/"Ap" é o tipo do imóvel, não rótulo de campo — o número é de quartos.
    const apto = {
      ...anuncio("Vendo Apto 2 quartos no Parque Campolim, R$ 850 mil."),
      bairro: "Parque Campolim",
    };
    expect(apto.kind).toBe("oferta");
    expect(quartosOfertados(apto.texto)).toBe(2);
    const pede3Ap = {
      ...anuncio(
        "Procuro apartamento para compra no Parque Campolim, 3 quartos, até R$ 900 mil.",
        "p1",
      ),
      bairro: "Parque Campolim",
      corretor: "Ana Fictícia",
      author_profile_id: "uAna",
    };
    expect(pede3Ap.kind).toBe("procura");
    const aptoAp = { ...apto, tipo: pede3Ap.tipo };
    expect(paresGrupo([pede3Ap, aptoAp], new Set(), NOW).size).toBe(0);
    expect(casaGrupo(pede3Ap, aptoAp)).toBe(false);
    const pede2Ap = { ...pede3Ap, texto: pede3Ap.texto.replace("3 quartos", "2 quartos") };
    expect(paresGrupo([pede2Ap, aptoAp], new Set(), NOW).get("p1")?.length).toBe(1);
    expect(quartosOfertados(anuncio("Vendo Apartamento 2 quartos no Campolim").texto)).toBe(2);
    expect(quartosOfertados(anuncio("Vendo Ap 2 quartos no Campolim").texto)).toBe(2);
    expect(quartosOfertados(anuncio("Vendo Apto 3 ou 2 quartos no Campolim").texto)).toBe(3);
  });
  it("10: oferta '2/3 dorms' × procura de 3 passa", () => {
    executados++;
    expect(
      casaGrupo(procura("Procuro casa 3 quartos no Mangal"), oferta("Casas de 2/3 dorms")),
    ).toBe(true);
  });
  it("11: oferta '2/3 dorms' × procura de 4 NÃO passa", () => {
    executados++;
    expect(
      casaGrupo(procura("Procuro casa 4 quartos no Mangal"), oferta("Casas de 2/3 dorms")),
    ).toBe(false);
  });
  it("12: oferta sem quartos informados passa", () => {
    executados++;
    expect(casaGrupo(procura("Procuro casa 3 quartos no Mangal"), oferta("Casa com quintal"))).toBe(
      true,
    );
  });
  it("13: procura sem quartos passa", () => {
    executados++;
    expect(casaGrupo(procura("Procuro casa no Mangal"), oferta("Casa 2 dorms"))).toBe(true);
  });
  it("14: captação segue pela ficha (regressão quartosCasa)", () => {
    executados++;
    const pr = procura("Procuro casa 3 quartos no Mangal", { valor_max: 1_200_000 });
    expect(captureMatches([pr], [cap({ quartos: 3 })], new Set(), NOW)).toHaveLength(1);
    expect(captureMatches([pr], [cap({ quartos: 2 })], new Set(), NOW)).toHaveLength(0);
    expect(captureMatches([pr], [cap({ quartos: null })], new Set(), NOW)).toHaveLength(1);
  });
});

describe("encaixe parcial sem faixa de valor (§3.3)", () => {
  const semTeto = (texto = "Alguém com casa 3 quartos no Mangal?", extra = {}) =>
    procura(texto, { valor_max: null, ...extra });

  it("15: sem teto + mesmo bairro + quartos ok = sem_valor (grupo e captação)", () => {
    executados++;
    expect(encaixeNivel(semTeto(), { ...oferta("Casa 3 dorms"), quartos: 3 })).toBe("sem_valor");
    expect(encaixeNivel(semTeto(), cap())).toBe("sem_valor");
    expect(encaixa(semTeto(), cap())).toBe(false); // encaixa() = só completo (D-A)
    // positivo de mesmo bairro específico pela cadeia do mural (grupo e captação)
    const centro = semTeto("Alguém com casa 3 quartos?", { bairro: "Centro de Sorocaba" });
    const ofCentro = oferta("Casa 3 dorms no Centro", { bairro: "Centro" });
    const g = paresGrupo([centro, ofCentro], new Set(), NOW).get("p1");
    expect(g?.map((x) => x.nivel)).toEqual(["sem_valor"]);
    const c = paresCaptacao([centro], [cap({ bairro: "Centro" })], new Set(), NOW);
    expect(c.map((x) => x.nivel)).toEqual(["sem_valor"]);
  });
  it("16: sem teto + bairro curinga (sem bairro / só cidade) = null", () => {
    executados++;
    expect(encaixeNivel(semTeto(undefined, { bairro: null }), cap())).toBeNull();
    expect(encaixeNivel(semTeto(undefined, { bairro: "Sorocaba" }), cap())).toBeNull();
    // Revisão 1: município não substitui bairro; zona genérica não é bairro.
    const centro = semTeto("Alguém com casa 3 quartos?", { bairro: "Centro de Sorocaba" });
    expect(encaixeNivel(centro, cap({ bairro: "Jardim Europa" }))).toBeNull();
    expect(encaixeNivel(centro, cap({ bairro: null }))).toBeNull();
    expect(paresCaptacao([centro], [cap({ bairro: "Jardim Europa" })], new Set(), NOW)).toEqual([]);
    const ofEuropa = oferta("Casa 3 dorms", { bairro: "Jardim Europa" });
    expect(paresGrupo([centro, ofEuropa], new Set(), NOW).size).toBe(0);
    const ofSemBairro = oferta("Casa 3 dorms", { bairro: null });
    expect(paresGrupo([centro, ofSemBairro], new Set(), NOW).size).toBe(0);
    const zona = semTeto("Alguém com casa 3 quartos?", { bairro: "Zona Sul" });
    expect(encaixeNivel(zona, cap({ bairro: "Zona Sul" }))).toBeNull();
    const ofZona = oferta("Casa 3 dorms", { bairro: "Zona Sul" });
    expect(paresGrupo([zona, ofZona], new Set(), NOW).size).toBe(0);
    // Revisão 2: zona composta ("Zona Centro Oeste") também não é bairro — grupo e captação.
    const zco = {
      ...anuncio("Procuro casa para compra na Zona Centro Oeste, 3 quartos.", "p1"),
      corretor: "Ana Fictícia",
      author_profile_id: "uAna",
    };
    expect(zco.kind).toBe("procura");
    expect(zco.valor_max).toBeNull();
    expect(zco.bairro).toBe("Zona Centro Oeste");
    const ofZco = anuncio("Casa à venda na Zona Centro Oeste, 3 quartos.");
    expect(ofZco.bairro).toBe("Zona Centro Oeste");
    expect(paresGrupo([zco, ofZco], new Set(), NOW).size).toBe(0);
    expect(encaixeNivel(zco, cap({ bairro: "Zona Centro Oeste" }))).toBeNull();
    expect(paresCaptacao([zco], [cap({ bairro: "Zona Centro Oeste" })], new Set(), NOW)).toEqual(
      [],
    );
  });
  it("17: sem teto + 'Qualquer região' = null (D2)", () => {
    executados++;
    expect(encaixeNivel(semTeto(undefined, { bairro: "Qualquer região" }), cap())).toBeNull();
  });
  it("18: sem teto + quartos incompatíveis = null", () => {
    executados++;
    expect(encaixeNivel(semTeto(), cap({ quartos: 2 }))).toBeNull();
    expect(paresGrupo([semTeto(), oferta("Casa 2 dorms")], new Set(), NOW).size).toBe(0);
  });
  it("19: tipo diferente = null", () => {
    executados++;
    expect(encaixeNivel(semTeto(), cap({ tipo: "Apartamento" }))).toBeNull();
  });
  it("20: finalidade diferente = null", () => {
    executados++;
    expect(encaixeNivel(semTeto(), cap({ finalidade: "Locação" }))).toBeNull();
  });
  it("21: com teto e valor dentro da faixa = completo", () => {
    executados++;
    expect(encaixeNivel(procura("Casa 3 quartos no Mangal"), cap({ valor: 880_000 }))).toBe(
      "completo",
    );
    // A regra do completo (e do WhatsApp) não mudou: procura com teto "Centro de Sorocaba"
    // segue casando pelo município, como antes da F1.
    const centroComTeto = procura("Casa 3 quartos", { bairro: "Centro de Sorocaba" });
    const europa = cap({ bairro: "Jardim Europa", valor: 880_000 });
    expect(encaixeNivel(centroComTeto, europa)).toBe("completo");
    expect(encaixa(centroComTeto, europa)).toBe(true);
  });
  it("22: com teto e valor fora da faixa = null (não vira parcial)", () => {
    executados++;
    const pr = procura("Casa 3 quartos no Mangal");
    expect(encaixeNivel(pr, cap({ valor: 1_100_000 }))).toBeNull();
    expect(encaixeNivel(pr, cap({ valor: null }))).toBeNull();
  });
  it("23: mesmo autor não cruza (cadastro ou nome)", () => {
    executados++;
    const pr = semTeto();
    expect(
      paresGrupo([pr, oferta("Casa 3 dorms", { author_profile_id: "uAna" })], new Set(), NOW).size,
    ).toBe(0);
    expect(paresCaptacao([pr], [cap({ captor_id: "uAna" })], new Set(), NOW)).toEqual([]);
    expect(paresCaptacao([pr], [cap({ captor_nome: "Ana Fictícia" })], new Set(), NOW)).toEqual([]);
  });
  it("24: par marcado 'não encaixa' some", () => {
    executados++;
    const pr = semTeto();
    const of = oferta("Casa 3 dorms");
    const oculto = new Set([pairKey("p1", "o1"), pairKey("p1", "c1")]);
    expect(paresGrupo([pr, of], oculto, NOW).size).toBe(0);
    expect(paresCaptacao([pr], [cap()], oculto, NOW)).toEqual([]);
    expect(
      encaixesVisiveis([pr, of], [cap()], oculto, { userId: "uGestor", isStaff: true }, NOW),
    ).toEqual({ grupo: {}, equipe: {} });
  });
  it("25: post vencido (8 dias) não entra", () => {
    executados++;
    const velha = semTeto(undefined, { posted_at: "2026-12-01T10:00:00-03:00" });
    expect(paresGrupo([velha, oferta("Casa 3 dorms")], new Set(), NOW).size).toBe(0);
    expect(paresCaptacao([velha], [cap()], new Set(), NOW)).toEqual([]);
    const ofVelha = oferta("Casa 3 dorms", { posted_at: "2026-12-01T10:00:00-03:00" });
    expect(paresGrupo([semTeto(), ofVelha], new Set(), NOW).size).toBe(0);
  });
});

describe("ordem dentro do cartão (§3.4)", () => {
  it("26: completo antes de sem_valor; empate pela postagem mais recente", () => {
    executados++;
    // Oferta o1 recebe 3 procuras: p1 sem teto (mais nova), p2 e p3 com teto (completas).
    const of = oferta("Casa 3 dorms", { valor: 850_000 });
    const p1 = post({
      id: "p1",
      kind: "procura",
      texto: "Casa 3 quartos no Mangal?",
      posted_at: "2026-12-09T14:00:00-03:00",
    });
    const p2 = post({
      id: "p2",
      kind: "procura",
      texto: "Casa no Mangal até 900 mil",
      valor_max: 900_000,
      corretor: "Eva Fictícia",
      author_profile_id: "uEva",
      posted_at: "2026-12-08T10:00:00-03:00",
    });
    const p3 = post({
      id: "p3",
      kind: "procura",
      texto: "Casa no Mangal até 950 mil",
      valor_max: 950_000,
      corretor: "Davi Fictício",
      author_profile_id: "uDavi",
      posted_at: "2026-12-09T09:00:00-03:00",
    });
    const v = encaixesVisiveis(
      [p2, of, p1, p3],
      [],
      new Set(),
      { userId: "uGestor", isStaff: true },
      NOW,
    );
    expect(v.grupo.o1).toEqual([
      { id: "p3", nivel: "completo" },
      { id: "p2", nivel: "completo" },
      { id: "p1", nivel: "sem_valor" },
    ]);
    // Na procura sem teto, a captação parcial vem com o nível; a completa vem antes.
    const semTeto = post({
      id: "p9",
      kind: "procura",
      texto: "Casa no Mangal?",
      author_profile_id: "uX",
    });
    const comTeto = { ...semTeto, id: "p8", valor_max: 1_200_000 };
    const e = encaixesVisiveis(
      [semTeto, comTeto],
      [cap()],
      new Set(),
      { userId: "uGestor", isStaff: true },
      NOW,
    ).equipe;
    expect(e.p9?.map((c) => [c.id, c.nivel])).toEqual([["c1", "sem_valor"]]);
    expect(e.p8?.map((c) => [c.id, c.nivel])).toEqual([["c1", "completo"]]);
  });
});
