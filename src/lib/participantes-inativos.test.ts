import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { participantesInativos, textoAvisoInativos } from "./participantes-inativos";

// t_1223bf29 item 3: listas sem conta de teste/inativa + aviso de pessoa inativa salva na venda.
const ATIVOS = new Set(["a1", "a2"]);

describe("aviso de participante inativo na venda", () => {
  it("caso da venda 630601005-118: líder do captador inativo gera aviso com o papel e o nome", () => {
    const lista = participantesInativos(
      {
        lider_captador_id: "gestor-teste",
        lider_captador_nome: "gestor",
        corretor_captador_id: "a1",
      },
      ATIVOS,
    );
    expect(lista).toEqual([{ papel: "Líder do captador", nome: "gestor" }]);
    expect(textoAvisoInativos(lista)).toContain(
      'Líder do captador "gestor": não está mais na lista de pessoas ativas',
    );
    expect(textoAvisoInativos(lista)).toContain("antes de enviar ao Financeiro");
  });

  it("cobre também o corretor responsável e os extras com conta (ignora extra 'sem cadastro' confirmado)", () => {
    const lista = participantesInativos({ corretor_id: "x" }, ATIVOS, [
      { papel: "gestor", nome: "Extra", user_id: "y" },
      { papel: "corretor_vendedor", nome: "Livre", user_id: "z", sem_cadastro_confirmado: true },
      { papel: "team_leader", nome: "Ok", user_id: "a1" },
    ]);
    expect(lista).toEqual([
      { papel: "Corretor responsável", nome: null },
      { papel: "Gestor", nome: "Extra" },
    ]);
    expect(textoAvisoInativos(lista)).toMatch(/^Corretor responsável; Gestor "Extra": não estão/);
  });

  it("todos ativos ou campos vazios: sem aviso", () => {
    expect(
      participantesInativos(
        { corretor_captador_id: "a1", corretor_vendedor_id: "a2", lider_vendedor_id: null },
        ATIVOS,
      ),
    ).toEqual([]);
    expect(textoAvisoInativos([])).toBeNull();
  });

  it("lista de ativos ainda não carregada: não acusa ninguém", () => {
    expect(participantesInativos({ lider_captador_id: "x" }, new Set())).toEqual([]);
  });

  it("vários inativos: cita todos, no plural", () => {
    const lista = participantesInativos(
      { corretor_vendedor_id: "x", corretor_vendedor: " Ana ", indicador_vendedor_id: "y" },
      ATIVOS,
    );
    expect(lista).toEqual([
      { papel: "Vendedor", nome: "Ana" },
      { papel: "Indicador do vendedor", nome: null },
    ]);
    expect(textoAvisoInativos(lista)).toContain("não estão mais");
  });
});

const V = "20270117120000";
const mig = readFileSync(
  new URL(`../../supabase/migrations/${V}_finalizar_ocorrencia_atomica.sql`, import.meta.url),
  "utf8",
);
const rb = readFileSync(
  new URL(
    `../../docs/sql/rollback/${V}_finalizar_ocorrencia_atomica.rollback.sql`,
    import.meta.url,
  ),
  "utf8",
);
const corpo = (sql: string, fn: string) => {
  const i = sql.indexOf(`FUNCTION public.${fn}(`);
  return sql.slice(i, sql.indexOf("$function$;", i));
};

describe(`migration ${V}`, () => {
  it.each([
    "list_active_corretores",
    "list_active_gestores",
    "list_active_team_leaders",
    "list_active_users",
  ])("%s: continua só ativos e passa a tirar conta de teste; rollback volta sem o filtro", (fn) => {
    expect(corpo(mig, fn)).toContain("p.ativo = true");
    expect(corpo(mig, fn)).toContain("NOT public.eh_conta_teste(p.email)");
    expect(corpo(mig, fn)).toContain("public.is_active_user(auth.uid())");
    expect(corpo(rb, fn)).toContain("p.ativo = true");
    expect(corpo(rb, fn)).not.toContain("eh_conta_teste");
  });

  it("conta de teste = e-mail @teste.com.br", () => {
    expect(corpo(mig, "eh_conta_teste")).toContain("= 'teste.com.br'");
  });

  it("finalizar_ocorrencia roda com o login de quem clicou (RLS de hoje) e não abre para anon", () => {
    const f = corpo(mig, "finalizar_ocorrencia");
    expect(f).toContain("SECURITY INVOKER");
    expect(f).not.toContain("SECURITY DEFINER");
    expect(mig).toMatch(
      /REVOKE ALL ON FUNCTION public\.finalizar_ocorrencia\(uuid, text\) FROM PUBLIC, anon;/,
    );
    expect(mig).not.toMatch(/GRANT[^;]*finalizar_ocorrencia[^;]*\banon\b/);
  });

  it("finalizar_ocorrencia grava ocorrência, venda, histórico e log, nessa ordem", () => {
    const f = corpo(mig, "finalizar_ocorrencia");
    const ordem = [
      "UPDATE public.occurrences SET status = 'concluida'",
      "UPDATE public.sales SET status = 'ocorrencia_concluida'",
      "INSERT INTO public.sale_status_history",
      "INSERT INTO public.activity_logs",
    ].map((t) => f.indexOf(t));
    expect(ordem.every((i) => i > 0)).toBe(true);
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
  });

  it("rollback apaga as 2 funções novas", () => {
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.finalizar_ocorrencia(uuid, text);");
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.eh_conta_teste(text);");
  });
});
