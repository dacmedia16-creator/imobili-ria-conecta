import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mostraAvisoLigacaoAutomatica, type ListingContext } from "./feedback-captacao";

// Ligação automática captação <-> anúncio (t_e697af31, migration 20270110120000).
type Link = NonNullable<ListingContext["link"]>;
const link = (o: Partial<Link>): Link => ({
  id: "l1",
  listing_code: "630600000-1",
  status: "ativo",
  outro_id: false,
  linked_at: "2026-11-29T12:00:00Z",
  decided_at: null,
  linked_by_nome: null,
  decided_by_nome: null,
  seen: null,
  ...o,
});

describe("aviso da ligação automática ao captador", () => {
  it("mostra quando o vínculo vigente é automático", () => {
    expect(mostraAvisoLigacaoAutomatica(link({ origem: "automatica" }))).toBe(true);
    expect(
      mostraAvisoLigacaoAutomatica(link({ origem: "automatica", status: "aguardando_gestor" })),
    ).toBe(true);
  });
  it("não mostra em vínculo manual, antigo (sem origem), desfeito ou sem vínculo", () => {
    expect(mostraAvisoLigacaoAutomatica(link({ origem: "manual" }))).toBe(false);
    expect(mostraAvisoLigacaoAutomatica(link({}))).toBe(false);
    expect(mostraAvisoLigacaoAutomatica(link({ origem: "automatica", status: "encerrado" }))).toBe(
      false,
    );
    expect(mostraAvisoLigacaoAutomatica(link({ origem: "automatica", status: "recusado" }))).toBe(
      false,
    );
    expect(mostraAvisoLigacaoAutomatica(null)).toBe(false);
  });
});

// Guarda de regressão: a migration precisa manter as travas combinadas com Denis.
describe("migration da ligação automática", () => {
  const sql = readFileSync(
    new URL(
      "../../supabase/migrations/20270110120000_ligacao_automatica_anuncio.sql",
      import.meta.url,
    ),
    "utf8",
  );
  it("exige candidato único dos dois lados (sem empate)", () => {
    expect(sql).toMatch(/count\(\*\) FROM par p2 WHERE p2\.capture_id = p\.capture_id\) = 1/);
    expect(sql).toMatch(/count\(\*\) FROM par p3 WHERE p3\.code_key = p\.code_key\) = 1/);
  });
  it("preço até ±10%, mesma rua, número e tipo", () => {
    expect(sql).toContain("abs(a.preco - cap.valor) <= cap.valor * 0.10");
    expect(sql).toContain("public.remax_norm_rua(a.rua) = cap.rua");
    expect(sql).toContain("public.remax_tipo_grupo(a.tipo) = cap.tipo");
  });
  it("par desfeito/recusado nunca volta sozinho e nada é sobrescrito", () => {
    expect(sql).toMatch(/k\.status IN \('encerrado', 'recusado'\)/);
    expect(sql).not.toMatch(
      /UPDATE public\.exclusive_listing_links SET status = 'encerrado'[^;]*origem = 'manual'/,
    );
    expect(sql).toContain("EXCEPTION WHEN unique_violation");
  });
  it("falha da ligação não quebra coleta nem aprovação", () => {
    expect(sql).toMatch(/EXCEPTION WHEN others THEN\s+RAISE WARNING/);
  });
  it("não grava dados das captações (remax_valor só lê)", () => {
    expect(sql).not.toMatch(/UPDATE public\.exclusive_captures/);
  });
});
