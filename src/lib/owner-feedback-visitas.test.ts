import { describe, expect, it } from "vitest";
import { ownerMessage, type ListingFeedback } from "@/lib/owner-feedback";
import { resumirVisitas, visitasTexto, type VisitaFeedbackRow } from "@/lib/owner-feedback-visitas";

// Dados 100% fictícios.
const v = (o: Partial<VisitaFeedbackRow> = {}): VisitaFeedbackRow => ({
  data_visita: "2026-11-20",
  respondida: false,
  nota_localizacao: null,
  nota_tamanho: null,
  nota_planta: null,
  nota_acabamento: null,
  nota_conservacao: null,
  nota_areas_comuns: null,
  nota_preco: null,
  nota_corretor: null,
  comentario: null,
  ...o,
});

describe("resumo das visitas do Visita MAX no Feedback", () => {
  it("sem visitas = nada (a tela e a mensagem ficam como antes)", () => {
    expect(resumirVisitas([])).toBeNull();
    expect(visitasTexto(null)).toBe("");
  });

  it("conta visitas e pesquisas, faz média por nota e geral e ignora nota inválida", () => {
    const r = resumirVisitas([
      v({
        respondida: true,
        nota_localizacao: 5,
        nota_preco: 2,
        nota_corretor: 5,
        comentario: "  Gostou da   vista ",
      }),
      v({ respondida: true, nota_localizacao: 4, nota_preco: 3, nota_corretor: 7 as number }),
      v(),
    ])!;
    expect(r.visitas).toBe(3);
    expect(r.pesquisas).toBe(2);
    expect(r.medias.find((m) => m.label === "Localização")).toEqual({
      label: "Localização",
      media: 4.5,
      respostas: 2,
    });
    expect(r.medias.find((m) => m.label === "Preço")?.media).toBe(2.5);
    expect(r.medias.find((m) => m.label === "Atendimento do corretor")).toEqual({
      label: "Atendimento do corretor",
      media: 5,
      respostas: 1,
    });
    expect(r.medias.find((m) => m.label === "Planta")?.media).toBeNull();
    expect(r.media).toBe(3.8); // (5+2+5+4+3)/5
    expect(r.comentarios).toEqual(["Gostou da vista"]);
  });

  it("texto para o proprietário sem identificar quem visitou", () => {
    const t = visitasTexto(
      resumirVisitas([
        v({ respondida: true, nota_localizacao: 4, comentario: "Achou o preço alto" }),
        v(),
      ]),
    );
    expect(t).toContain("Visitas presenciais no período: 2 (1 com pesquisa respondida)");
    expect(t).toContain("Nota média dos visitantes: 4,0 de 5");
    expect(t).toContain('"Achou o preço alto"');
  });

  it("entra na mensagem do WhatsApp só quando há visitas", () => {
    const listing: ListingFeedback = {
      code: "630591004-289",
      brokerId: null,
      lines: [],
    } as unknown as ListingFeedback;
    const sem = ownerMessage({ listing, recommendation: "Rec." });
    expect(sem).not.toContain("Visitas presenciais");
    const com = ownerMessage({
      listing,
      recommendation: "Rec.",
      visitas: resumirVisitas([v({ respondida: true, nota_preco: 3 })]),
    });
    expect(com).toContain("Visitas presenciais no período: 1 (1 com pesquisa respondida)");
  });
});
