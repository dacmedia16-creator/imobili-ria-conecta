import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { situacaoReativacao, type ItemReativacao } from "./leads-reativo";

// t_7e41ecca (Denis 07/12/2026): na Reativação, um corretor de outra região respondeu "Sou seu colega, corretor ...
// Se precisar de imóvel aqui me chame." e foi para "Responderam com interesse". O comportamento no banco (frase real,
// falha antes / passa depois / rollback) é provado na homologação: supabase/tests/run-leads-reativacao-corretor.sh.
// Aqui: a migration traz a regra, preserva "adiar = interesse" e a tela mostra o motivo.
const MIG_PATH = "supabase/migrations/20270228120000_leads_reativacao_corretor.sql";
const RB_PATH = "docs/sql/rollback/20270228120000_leads_reativacao_corretor.rollback.sql";
const ler = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const MIG = ler(MIG_PATH);
const RB = ler(RB_PATH);
const COD = MIG.split("\n")
  .map((l) => l.replace(/--.*$/, ""))
  .join("\n");
const fn = (nome: string) => {
  const i = COD.indexOf(`FUNCTION public.${nome}(`);
  return i < 0 ? "" : COD.slice(i, COD.indexOf("$function$;", i));
};

// Espelho JS das regras de lead_aquecer_corretor (mesmas regex, texto normalizado como lead_ia_norm).
function regraCorretor(): (t: string) => boolean {
  const corpo = fn("lead_aquecer_corretor");
  const js = (r: string) => r.replace(/\\M/g, "\\b").replace(/\(\^\|\\W\)/g, "(?:^|\\W)");
  // Exceção (antes do 1º "AND (n ~"): busca ativa E (sem "client" OU intenção de compra para si).
  const corte = corpo.indexOf("\n     AND (n ~");
  const propria = [...corpo.slice(0, corte).matchAll(/n ~ '((?:[^']|'')*)'/g)].map(
    (m) => new RegExp(js(m[1])),
  );
  const res = [...corpo.slice(corte).matchAll(/n ~ '((?:[^']|'')*)'/g)].map((m) => js(m[1]));
  const busca =
    /(^|\W)(ainda (estou |to |tou |estamos )?(procurando|buscando|procuro|busco)|(estou|to|tou|estamos) (procurando|buscando|a procura|na procura)|(ainda )?(quero|queremos|pretendo|pretendemos) comprar|(procuro|busco|procuramos|buscamos) (uma |um )?(casa|apartamento|apto|ap|imovel|terreno|sobrado|chacara))\b/;
  return (t: string) => {
    const n = t
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const m = n.replace(/\bnao( \w+){1,3}/g, " ");
    if (busca.test(m) && (!/client/.test(n) || propria.some((r) => r.test(n)))) return false;
    return res.some((r) => new RegExp(r).test(n));
  };
}

const FRASE_REAL =
  "Bom dia Victoria. Obrigado por sua mensagem.  Sou seu colega, corretor, admirador da sua empresa Única Escolha. " +
  "Trabalho Cidade Um e região de Cidade Dois. Se precisar de imóvel aqui me chame.  Devo ter pego um imóvel seu em " +
  "pesquisa,  não lembro qual foi este imóvel. Grande abraço.";

// Revisão do PR #530 (t_c214f8ab): busca para si + "cliente" em outro trecho NÃO é corretor.
const FRASE_PARA_MIM_E_CLIENTE =
  "Sou corretor, trabalho com imóveis e estou procurando casa para mim; meu cliente também quer apartamento";

describe("Reativação — corretor/colega que responde não vira interesse", () => {
  it("migration e rollback existem", () => {
    expect(MIG).not.toBe("");
    expect(RB).not.toBe("");
  });

  it("frase real do corretor é reconhecida; 'Vou deixar pro ano que vem, obrigado' NÃO", () => {
    const e = regraCorretor();
    expect(e(FRASE_REAL)).toBe(true);
    expect(e("Vou deixar pro ano que vem, obrigado")).toBe(false);
    expect(e("Sou corretor, mas estou procurando casa para mim")).toBe(false);
    expect(e("Já tenho corretor")).toBe(false);
    expect(e("Sou da imobiliária Casa Boa")).toBe(true);
  });

  it("revisão PR #530: busca PARA SI vale mesmo com 'cliente' em outro trecho", () => {
    const e = regraCorretor();
    expect(e(FRASE_PARA_MIM_E_CLIENTE)).toBe(false);
    expect(
      e("Sou corretora e estou procurando apartamento pra minha família, tenho clientes também"),
    ).toBe(false);
    expect(
      e("Sou corretor, procuro um terreno para uso próprio; meus clientes atendo à parte"),
    ).toBe(false);
    // sem intenção para si, "cliente" continua indicando corretor; adiar continua fora da regra
    expect(e("Sou corretor, estou procurando casa para um cliente")).toBe(true);
    expect(e("Vou deixar pro ano que vem, obrigado")).toBe(false);
  });

  it("na reativação, corretor fecha como 'nao' (motivo corretor), sem convite e com despedida", () => {
    const rr = fn("lead_aquecer_retorno_receber");
    expect(rr).toMatch(
      /_c\.aquecer_reativacao AND _tipo = 'texto' AND _cls IN \('outro', 'sim'\) AND public\.lead_aquecer_corretor\(_texto\) THEN\s+_cls := 'nao';/,
    );
    expect(rr).toContain("public.lead_aquecer_motivo_nao(_texto) <> 'corretor'");
    expect(fn("lead_aquecer_motivo_nao")).toContain(
      "WHEN public.lead_aquecer_corretor(_t) THEN 'corretor'",
    );
    expect(fn("lead_aquecer_saida_texto")).toMatch(/_motivo = 'corretor' THEN '[^']*abraço/);
    expect(COD).toContain(
      "CHECK (motivo IN ('ja_comprou', 'desistiu', 'sem_interesse', 'corretor'))",
    );
  });

  it("adiar continua interesse: a classificação (lead_aquecer_resposta_tipo) não é redefinida", () => {
    expect(COD).not.toMatch(/FUNCTION public\.lead_aquecer_resposta_tipo\(/);
  });

  it("função nova só para service_role; rollback volta funções, CHECK e apaga a nova", () => {
    expect(COD).toMatch(
      /REVOKE ALL ON FUNCTION public\.lead_aquecer_corretor\(text\) FROM PUBLIC, anon, authenticated;/,
    );
    for (const f of [
      "lead_aquecer_motivo_nao",
      "lead_aquecer_saida_texto",
      "lead_aquecer_retorno_receber",
    ])
      expect(RB).toContain(`CREATE OR REPLACE FUNCTION public.${f}(`);
    expect(RB).toContain("DROP FUNCTION IF EXISTS public.lead_aquecer_corretor(text);");
    expect(RB).toContain("CHECK (motivo IN ('ja_comprou', 'desistiu', 'sem_interesse'))");
  });

  it("tela: motivo 'corretor' aparece como 'Sem interesse · é corretor'", () => {
    const i = { situacao: "nao", motivo: "corretor" } as unknown as ItemReativacao;
    expect(situacaoReativacao(i).texto).toBe("Sem interesse · é corretor");
  });
});
