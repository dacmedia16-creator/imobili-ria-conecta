// t_fbd19cab (Denis, 03/12): a etapa "Conferência" da locação passa da gestora para o setor de contratos (Larissa).
// A Aprovação gestora não muda. Este teste foi escrito ANTES da mudança (falhou antes / passa depois).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ETAPAS,
  lerLocacao,
  motivoDecisaoValido,
  papelQueDecide,
  podeDecidirEtapa,
  responsavelAtual,
  textoDevolvida,
} from "./locacao";
import { MANUAL_LOCACAO } from "./ajuda-max-locacao-manual";

const V = "20270207120000_locacao_conferencia_contratos";
const MIG_PATH = `supabase/migrations/${V}.sql`;
const RB_PATH = `supabase/rollback/${V}.rollback.sql`;
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(MIG_PATH);
const RB = ler(RB_PATH);

/** Corpo de uma função (do CREATE até o fim do delimitador $$ ou $function$, este vindo do texto de produção). */
function corpo(sql: string, fn: string): string {
  const i = sql.indexOf(`FUNCTION public.${fn}(`);
  if (i < 0) return "";
  const m = /\$(function)?\$/.exec(sql.slice(i));
  if (!m) return "";
  const ini = i + m.index + m[0].length;
  return sql.slice(i, sql.indexOf(m[0], ini) + m[0].length);
}

describe("esteira: quem é dono de cada etapa", () => {
  it("conferência é do setor de contratos; aprovação continua da gestora", () => {
    const conf = ETAPAS.find((e) => e.key === "conferencia");
    expect(conf?.papel).toBe("contratos");
    expect(conf?.label).toBe("Conferência contratos");
    expect(ETAPAS.find((e) => e.key === "aprovacao")).toEqual({
      key: "aprovacao",
      label: "Aprovação gestora",
      papel: "gestora",
    });
    expect(papelQueDecide("conferencia")).toBe("contratos");
    expect(papelQueDecide("aprovacao")).toBe("gestora");
  });

  it("na conferência, contratos pode aprovar/devolver; a gestora não", () => {
    expect(podeDecidirEtapa("conferencia", ["contratos"])).toBe(true);
    expect(podeDecidirEtapa("conferencia", ["gestora"])).toBe(false);
    expect(podeDecidirEtapa("conferencia", ["vistoria", "financeiro"])).toBe(false);
    // Aprovação gestora não muda.
    expect(podeDecidirEtapa("aprovacao", ["gestora"])).toBe(true);
    expect(podeDecidirEtapa("aprovacao", ["contratos"])).toBe(false);
    // Etapas que não são de decisão nunca liberam o botão.
    expect(podeDecidirEtapa("minuta", ["contratos", "gestora"])).toBe(false);
  });

  it("responsável atual da conferência é o setor de contratos (com o nome)", () => {
    expect(
      responsavelAtual(lerLocacao({ etapa: "conferencia" }), {
        contratos: ["Larissa"],
        gestora: ["Paula"],
      }),
    ).toBe("Setor de contratos · Larissa");
  });

  it("devolução exige justificativa (mínimo 5 letras, sem contar espaços nas pontas)", () => {
    expect(motivoDecisaoValido("")).toBe(false);
    expect(motivoDecisaoValido("   ok   ")).toBe(false);
    expect(motivoDecisaoValido("RG ilegível")).toBe(true);
  });

  it("aviso de devolvida diz quem devolveu", () => {
    expect(textoDevolvida("documentacao")).toBe("Devolvida pelo setor de contratos:");
    expect(textoDevolvida("pre_analise")).toBe("Devolvida pela gestora:");
  });
});

describe(`migration ${V}`, () => {
  it("existe migration e rollback", () => {
    expect(MIG).not.toBe("");
    expect(RB).not.toBe("");
  });

  it("decisão: papel exigido por etapa — aprovação = gestora, conferência = contratos", () => {
    const f = corpo(MIG, "locacao_gestora_decidir");
    expect(f).toMatch(/SECURITY DEFINER SET search_path TO ''/);
    expect(f).toContain(
      "PERFORM public.locacao_exige(_l, ARRAY['aprovacao', 'conferencia'], public.locacao_papel_decisao(_l.etapa));",
    );
    const p = corpo(MIG, "locacao_papel_decisao");
    expect(p).toContain("WHEN 'aprovacao' THEN 'gestora'");
    expect(p).toContain("WHEN 'conferencia' THEN 'contratos'");
    // devolver exige motivo e volta para a Documentação como devolvida
    expect(f).toMatch(/IF NOT _aprovar AND \(_m IS NULL OR length\(_m\) < 5\)/);
    expect(f).toContain("public.locacao_mover(_id, 'documentacao', true, left(_m, 500))");
    // aprovar trava doc pendente e segue para a Minuta com o mesmo estado de hoje
    expect(f).toContain("cardinality(public.locacao_docs_faltando(_l)) > 0");
    expect(f).toContain("public.locacao_mover(_id, 'minuta', false, NULL)");
    expect(f).toContain("jsonb_build_object('estado', 'elaborando', 'externa', false)");
    // histórico: conferência registrada como setor de contratos; aprovação continua da gestora
    expect(f).toContain(
      "PERFORM public.locacao_evento(_l, 'contratos', 'Documentação DEVOLVIDA: ' || _m);",
    );
    expect(f).toContain("PERFORM public.locacao_evento(_l, 'gestora', 'Pré-análise APROVADA');");
    // permissões da RPC mantidas; função auxiliar fora do navegador
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.locacao_gestora_decidir\(uuid, boolean, text\) FROM PUBLIC, anon;/,
    );
    expect(MIG).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.locacao_gestora_decidir\(uuid, boolean, text\) TO authenticated;/,
    );
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.locacao_papel_decisao\(text\) FROM PUBLIC, anon, authenticated;/,
    );
  });

  it("espelho TS × SQL: mesmo papel por etapa", () => {
    const p = corpo(MIG, "locacao_papel_decisao");
    for (const e of ["aprovacao", "conferencia"] as const)
      expect(p).toContain(`WHEN '${e}' THEN '${papelQueDecide(e)}'`);
  });

  it("aviso WhatsApp de documentação devolvida cita o setor de contratos", () => {
    const f = corpo(MIG, "locacao_trg_avisos");
    expect(f).toContain("'Documentação devolvida pelo setor de contratos: '");
    expect(f).toContain("'Pré-análise devolvida pela gestora: '");
  });

  it("não altera dados: nenhuma escrita em locacoes na migration", () => {
    expect(MIG).not.toMatch(/UPDATE public\.locacoes\s+SET\s+etapa/i);
    expect(MIG).not.toMatch(/INSERT INTO public\.locacao_papeis/i);
    expect(MIG).not.toMatch(/DELETE FROM public\.locacao/i);
  });

  it("rollback volta a gestora na conferência e tira a função auxiliar", () => {
    expect(corpo(RB, "locacao_gestora_decidir")).toContain(
      "PERFORM public.locacao_exige(_l, ARRAY['aprovacao', 'conferencia'], 'gestora');",
    );
    expect(corpo(RB, "locacao_trg_avisos")).toContain("'Documentação devolvida pela gestora: '");
    expect(RB).toMatch(/FUNCTION IF EXISTS public\.locacao_papel_decisao\(text\)/);
  });
});

describe("manual da Ajuda MAX", () => {
  it("etapa 4 é do setor de contratos, na aba Contratos", () => {
    expect(MANUAL_LOCACAO).toContain("### Etapa 4 — Conferência contratos");
    expect(MANUAL_LOCACAO).toMatch(/aba \*\*Contratos\*\* → \*\*Documentações para conferir\*\*/);
    expect(MANUAL_LOCACAO).not.toMatch(/gestora abre a aba \*\*Gestora\*\* → \*\*Documentações/);
  });
});
