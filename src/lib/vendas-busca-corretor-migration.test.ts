import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Busca da tela Vendas pelo NOME do corretor vinculado (t_aef944a2, spec t_69cabf30, raiz t_dba1382c).
// O comportamento por papel/organização é provado em supabase/tests/vendas_busca_nome_corretor.sql
// (run-vendas-busca-nome-corretor.sh, BEGIN…ROLLBACK). Aqui: o contrato do SQL e os textos da tela.
const raiz = new URL("../../", import.meta.url);
const ler = (p: string) => readFileSync(new URL(p, raiz), "utf8");
const MIG = "supabase/migrations/20270328120000_vendas_busca_nome_corretor.sql";
const RB = "docs/sql/rollback/20270328120000_vendas_busca_nome_corretor.rollback.sql";
// Corpo vigente em produção das duas RPCs (md5 51041bf6…/9ef963e4…) = o desta migration.
const ANTERIOR = "supabase/migrations/20270213120000_midia_outro_detalhe.sql";
const lerSeExiste = (p: string) => (existsSync(new URL(p, raiz)) ? ler(p) : "");
const norm = (s: string) => s.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim().toLowerCase();

function corpo(sql: string, nome: string): string {
  const s = norm(sql);
  const i = s.indexOf(`create or replace function public.${nome}(`);
  if (i < 0) return "";
  const fim = s.indexOf("$function$;", s.indexOf("$function$", i) + 10);
  return s.slice(i, fim + "$function$;".length);
}

// Tira o acréscimo marcado (CTE busca_ids + OR do nome) para comparar o resto com o corpo anterior.
function semAcrescimo(sql: string): string {
  return sql
    .replace(/ {2}\), busca_ids as materialized \([\s\S]*?-- t_aef944a2 busca_ids \(fim\)\n/g, "")
    .replace(
      / {8}-- t_aef944a2 nome do corretor \(início\)[\s\S]*?-- t_aef944a2 nome do corretor \(fim\)\n/g,
      "",
    );
}

const RPCS = ["list_vendas_comerciais_paginadas", "list_vendas_comerciais_paginadas_fila"] as const;

describe("busca de Vendas pelo nome do corretor (migration 20270328120000)", () => {
  const up = lerSeExiste(MIG);

  it("T1. função vendas_busca_corretor_ids: DEFINER, search_path, mesma org, 2+ caracteres, só authenticated, dono postgres", () => {
    const f = corpo(up, "vendas_busca_corretor_ids");
    expect(f).toContain("returns uuid[]");
    expect(f).toContain("language sql");
    expect(f).toContain("stable security definer");
    expect(f).toContain("set search_path to 'public'");
    expect(f).toContain("p.organization_id = public.current_org_id()");
    expect(f).toContain("p.nome ilike '%' || trim(_q) || '%'");
    expect(f).toContain("nullif(trim(_q), '') is not null");
    expect(f).toContain("length(trim(_q)) >= 2");
    expect(f).toContain("'{}'::uuid[]");
    const u = norm(up);
    expect(u).toContain("alter function public.vendas_busca_corretor_ids(text) owner to postgres;");
    expect(u).toContain(
      "revoke all on function public.vendas_busca_corretor_ids(text) from public, anon;",
    );
    expect(u).toContain(
      "grant execute on function public.vendas_busca_corretor_ids(text) to authenticated;",
    );
    expect(u).not.toContain("mt_1b_definer");
    expect(u).not.toContain("unaccent");
    expect(u).not.toContain("create extension");
  });

  it("T2. as duas RPCs seguem sql STABLE INVOKER, mesma assinatura, e chamam a função 1 vez (CTE materializada)", () => {
    for (const nome of RPCS) {
      const f = corpo(up, nome);
      expect(f, nome).toContain(
        `create or replace function public.${nome}(_page integer default 0, _page_size integer default 10, _status text default null::text, _statuses text[] default null::text[], _desde date default null::date, _ate date default null::date, _q text default null::text, _corretor_ids uuid[] default null::uuid[], _midia text default null::text, _pagamento text default null::text) returns jsonb language sql stable set search_path to 'public'`,
      );
      expect(f, nome).not.toContain("security definer");
      expect(f.split("vendas_busca_corretor_ids(").length - 1, nome).toBe(1);
      expect(f, nome).toContain(
        "busca_ids as materialized ( select public.vendas_busca_corretor_ids(_q) as ids )",
      );
      // fora de base: a CTE nasce depois de base e antes de filtradas
      expect(f.indexOf("busca_ids as materialized"), nome).toBeGreaterThan(f.indexOf("base as ("));
      expect(f.indexOf("busca_ids as materialized"), nome).toBeLessThan(
        f.indexOf("filtradas as ("),
      );
    }
  });

  it("T3. o OR do nome usa a regra de sale_corretores (4 ramos) igual nas duas RPCs", () => {
    const ors = RPCS.map((nome) => {
      const f = corpo(up, nome);
      const i = f.indexOf(
        "or (exists (select 1 from busca_ids bi where cardinality(bi.ids) > 0) and exists ( select 1 from public.sales sc cross join busca_ids bi where sc.id = b.id",
      );
      expect(i, nome).toBeGreaterThan(f.indexOf("filtradas as ("));
      const fim = f.indexOf("e.user_id is not null )) ) ))", i);
      expect(fim, nome).toBeGreaterThan(i);
      return f.slice(i, fim);
    });
    for (const o of ors) {
      expect(o).toContain("cardinality(bi.ids) > 0");
      expect(o).toContain("sc.corretor_captador_id = any(bi.ids)");
      expect(o).toContain("sc.corretor_vendedor_id = any(bi.ids)");
      expect(o).toContain(
        "e.papel in ('corretor_captador', 'corretor_vendedor') and e.user_id = any(bi.ids)",
      );
      expect(o).toContain(
        "(sc.corretor_id = any(bi.ids) and sc.corretor_captador_id is null and sc.corretor_vendedor_id is null and not exists",
      );
    }
    expect(ors[0]).toBe(ors[1]);
  });

  it("T4. fora o acréscimo, os corpos são idênticos aos de produção (20270213120000)", () => {
    const antes = ler(ANTERIOR);
    for (const nome of RPCS) {
      expect(corpo(up, nome), nome).not.toBe("");
      expect(corpo(semAcrescimo(up), nome), nome).toBe(corpo(antes, nome));
    }
  });

  it("T5. rollback restaura os corpos de produção e apaga a função", () => {
    const down = lerSeExiste(RB);
    const antes = ler(ANTERIOR);
    for (const nome of RPCS) {
      expect(corpo(down, nome), nome).not.toBe("");
      expect(corpo(down, nome), nome).toBe(corpo(antes, nome));
    }
    expect(norm(down)).toContain("drop function if exists public.vendas_busca_corretor_ids(text);");
    expect(norm(down)).not.toContain("vendas_busca_corretor_ids(_q");
  });

  it("T6. tela Vendas avisa que a busca acha por corretor (computador, celular, leitor de tela)", () => {
    const tela = ler("src/routes/_authenticated/vendas.index.tsx");
    expect(tela).toContain(
      'aria-label="Buscar por código, imóvel, endereço, bairro, cliente ou corretor"',
    );
    expect(tela).toContain('"Código, imóvel, cliente ou corretor…"');
    expect(tela).toContain('"Buscar por código, imóvel, endereço, bairro, cliente ou corretor"');
    expect(tela).not.toContain("pessoa envolvida");
  });

  // A intenção de T7: a versão é única e a definição destas 3 funções é a desta migration (nenhuma posterior as
  // redefine). "Ser a maior do repositório" quebrava com qualquer migration nova sem relação (t_3bf69511).
  it("T7. a versão 20270328120000 é única e nenhuma migration posterior redefine as 3 funções", () => {
    const arquivos = readdirSync(new URL("supabase/migrations/", raiz)).filter((a) =>
      /^\d{14}_/.test(a),
    );
    expect(arquivos.filter((a) => a.startsWith("20270328120000"))).toHaveLength(1);
    const funcoes =
      /FUNCTION\s+public\.(list_vendas_comerciais_paginadas(_fila)?|vendas_busca_corretor_ids)\s*\(/i;
    const posteriores = arquivos.filter((a) => a.slice(0, 14) > "20270328120000");
    expect(posteriores.filter((a) => funcoes.test(ler(`supabase/migrations/${a}`)))).toEqual([]);
  });
});
