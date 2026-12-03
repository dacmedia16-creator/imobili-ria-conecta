// Caução: comprovante de renda do locatário na pré-análise (3 últimos holerites OU 3 últimos extratos), pedido de
// Denis em 03/12/2026 (t_e5abad95). Regras puras do front + conferência de que a migration 20270208120000 e o rollback
// seguem as mesmas regras. A suíte do banco é supabase/tests/locacao-caucao-renda.sql (run-locacao-caucao-renda.sh).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MSG_COMPROVANTE_RENDA,
  MSG_COMPROVANTE_RENDA_PJ,
  RENDA_TIPO_LABEL,
  RENDA_TIPO_LABEL_PJ,
  rendaTiposDe,
  textosCaucaoRenda,
  faltaComprovanteRenda,
  faltasPreAprovacao,
  itemRendaLocatario,
  lerLocacao,
} from "./locacao";

const MIG = readFileSync(
  "supabase/migrations/20270208120000_locacao_caucao_comprovante_renda.sql",
  "utf8",
);
const RB = readFileSync(
  "supabase/rollback/20270208120000_locacao_caucao_comprovante_renda.sql",
  "utf8",
);
const PRE = readFileSync("supabase/migrations/20261124130000_locacao_pre_aprovacao.sql", "utf8");
const REUNIAO = readFileSync(
  "supabase/migrations/20261201150000_locacao_reuniao_16_11.sql",
  "utf8",
);
const SEMADM = readFileSync(
  "supabase/migrations/20261217120000_locacao_sem_administracao.sql",
  "utf8",
);
const FN = readFileSync("src/lib/locacao-pre-links.functions.ts", "utf8");

/** Corpo (entre os delimitadores $$ / $function$) da ÚLTIMA definição da função no arquivo, sem espaços extras. */
function corpo(sql: string, nome: string): string {
  const re = new RegExp(
    `CREATE (?:OR REPLACE )?FUNCTION public\\.${nome}\\([\\s\\S]*?AS (\\$\\$|\\$function\\$)([\\s\\S]*?)\\1`,
    "g",
  );
  let ultimo = "";
  for (const m of sql.matchAll(re)) ultimo = m[2];
  return ultimo.replace(/\s+/g, " ").trim();
}

const base = {
  garantia: "caucao" as const,
  cep: "18000-000",
  endereco: "Rua Teste, 100",
  aluguel: 2000,
  condominio: 0,
  iptu: 0,
  candidato: {
    cpf: "529.982.247-25",
    nome: "Fulano Teste",
    nascimento: "1990-01-01",
    telefone: "(15) 90000-0000",
    email: "a@b.co",
    renda: "7800.00",
  },
  fiador: { nome: "", cpf: "", renda: "", matricula: "" },
  observacao: "",
};

describe("caução: comprovante de renda do locatário na pré-análise", () => {
  it("item da Documentação que recebe os arquivos (espelho de locacao_pre_item_renda)", () => {
    // Lista padrão: o item do locatário PF.
    expect(
      itemRendaLocatario(
        { locatario: ["RG/CNH do locatário", "Comprovante de renda do locatário"] },
        "pf",
      ),
    ).toBe("Comprovante de renda do locatário");
    // Imobiliária que tirou o item: o banco devolve o item garantido (locacao_docs_grupo).
    expect(itemRendaLocatario({ locatario: ["RG/CNH do locatário"] }, "pf")).toBe(
      "Comprovante de renda do locatário",
    );
    // Item opcional não conta (o banco acrescenta o obrigatório no fim).
    expect(itemRendaLocatario({ locatario: ["Comprovante de renda (opcional)"] }, "pf")).toBe(
      "Comprovante de renda do locatário",
    );
    // Nome próprio da imobiliária é respeitado.
    expect(itemRendaLocatario({ locatario: ["Holerites / renda do locatário"] }, "pf")).toBe(
      "Holerites / renda do locatário",
    );
    // PJ (decisão de Denis 03/12): sempre há item, independentemente da lista da empresa.
    // Lista padrão PJ: o item de faturamento/extrato da empresa.
    expect(
      itemRendaLocatario(
        {
          locatario_pj: [
            "Cartão CNPJ da empresa locatária",
            "Faturamento 12 meses ou extrato bancário da empresa locatária",
          ],
        },
        "pj",
      ),
    ).toBe("Faturamento 12 meses ou extrato bancário da empresa locatária");
    // Lista PJ sem item de renda/extrato/faturamento/balanço: item fixo da empresa.
    expect(itemRendaLocatario({ locatario_pj: ["Cartão CNPJ da empresa locatária"] }, "pj")).toBe(
      "Comprovante de renda da empresa locatária",
    );
    expect(
      itemRendaLocatario(
        { locatario_pj: [], locatario: ["Comprovante de renda do locatário"] },
        "pj",
      ),
    ).toBe("Comprovante de renda do locatário");
    expect(itemRendaLocatario({ locatario_pj: [], locatario: ["RG/CNH do locatário"] }, "pj")).toBe(
      "Comprovante de renda da empresa locatária",
    );
  });

  it("PJ: extratos da empresa OU balanço/DRE, com aviso próprio", () => {
    expect(MSG_COMPROVANTE_RENDA_PJ).toBe(
      "comprovante de renda da empresa (extratos ou balanço/DRE)",
    );
    expect(RENDA_TIPO_LABEL_PJ).toEqual({
      extratos: "3 últimos extratos bancários da empresa",
      balanco_dre: "Balanço/DRE",
    });
    expect(rendaTiposDe("pf")).toEqual(["holerites", "extratos"]);
    expect(rendaTiposDe("pj")).toEqual(["extratos", "balanco_dre"]);
    // Holerite não vale para PJ; balanço não vale para PF.
    expect(
      faltaComprovanteRenda({ exigido: true, tipo: "holerites", arquivos: 1, pessoa: "pj" }),
    ).toBe(true);
    expect(
      faltaComprovanteRenda({ exigido: true, tipo: "balanco_dre", arquivos: 1, pessoa: "pf" }),
    ).toBe(true);
    expect(
      faltaComprovanteRenda({ exigido: true, tipo: "balanco_dre", arquivos: 1, pessoa: "pj" }),
    ).toBe(false);
    expect(
      faltaComprovanteRenda({ exigido: true, tipo: "extratos", arquivos: 0, pessoa: "pj" }),
    ).toBe(true);
    expect(
      faltasPreAprovacao({
        ...base,
        comprovanteRenda: { exigido: true, tipo: null, arquivos: 0, pessoa: "pj" },
      }),
    ).toEqual([MSG_COMPROVANTE_RENDA_PJ]);
    expect(lerLocacao({ pre_renda_tipo: "balanco_dre" }).preRendaTipo).toBe("balanco_dre");
    // Banco usa os mesmos textos e aceita o tipo novo.
    expect(MIG).toContain(`'${MSG_COMPROVANTE_RENDA_PJ}'`);
    expect(MIG).toMatch(/CHECK \(pre_renda_tipo IN \('holerites', 'extratos', 'balanco_dre'\)\)/);
    expect(MIG).toContain("'Comprovante de renda da empresa locatária'");
  });

  it("textos da tela na caução: PF fala de holerites/extratos, PJ de extratos da empresa ou Balanço/DRE", () => {
    const pf = textosCaucaoRenda("pf");
    const pj = textosCaucaoRenda("pj");
    expect(pf.subtitulo).toBe("dados + comprovante de renda do locatário.");
    expect(pj.subtitulo).toBe("dados + comprovante de renda da empresa locatária.");
    expect(pf.aviso).toContain("3 últimos holerites ou 3 últimos extratos bancários");
    expect(pj.aviso).toContain("3 últimos extratos bancários da empresa ou Balanço/DRE");
    expect(pj.aviso).not.toMatch(/holerite/i);
    for (const t of [pf, pj]) expect(t.etapa).not.toMatch(/não se pede documento/i);
    expect(pf.etapa).toContain("comprovante de renda do locatário");
    expect(pj.etapa).toContain("comprovante de renda da empresa");
    const ficha = readFileSync("src/components/locacao/LocacaoFicha.tsx", "utf8");
    const det = readFileSync("src/components/locacao/LocacaoDetalhe.tsx", "utf8");
    expect(ficha).not.toContain("3 últimos holerites ou 3 últimos extratos");
    expect(ficha).toContain("textosCaucaoRenda");
    expect(det).toContain("textosCaucaoRenda");
  });

  it("falta: escolher o tipo E anexar pelo menos 1 arquivo; só quando exigido", () => {
    expect(MSG_COMPROVANTE_RENDA).toBe("comprovante de renda (holerites ou extratos)");
    expect(RENDA_TIPO_LABEL).toEqual({
      holerites: "3 últimos holerites",
      extratos: "3 últimos extratos bancários",
    });
    expect(faltaComprovanteRenda({ exigido: true, tipo: null, arquivos: 0 })).toBe(true);
    expect(faltaComprovanteRenda({ exigido: true, tipo: "holerites", arquivos: 0 })).toBe(true);
    expect(faltaComprovanteRenda({ exigido: true, tipo: null, arquivos: 2 })).toBe(true);
    expect(faltaComprovanteRenda({ exigido: true, tipo: "extratos", arquivos: 1 })).toBe(false);
    expect(faltaComprovanteRenda({ exigido: false, tipo: null, arquivos: 0 })).toBe(false);
  });

  it("aviso do envio à gestora, na mesma ordem do banco (logo depois dos dados do locatário)", () => {
    const sem = { exigido: true, tipo: null, arquivos: 0 };
    expect(
      faltasPreAprovacao({
        ...base,
        candidato: { ...base.candidato, renda: "" },
        comprovanteRenda: sem,
      }),
    ).toEqual(["renda do locatário", MSG_COMPROVANTE_RENDA]);
    expect(faltasPreAprovacao({ ...base, comprovanteRenda: sem })).toEqual([MSG_COMPROVANTE_RENDA]);
    expect(
      faltasPreAprovacao({
        ...base,
        comprovanteRenda: { exigido: true, tipo: "holerites", arquivos: 1 },
      }),
    ).toEqual([]);
    // Tela antiga (sem o campo) e locação dispensada não travam.
    expect(faltasPreAprovacao(base)).toEqual([]);
    expect(
      faltasPreAprovacao({
        ...base,
        comprovanteRenda: { exigido: false, tipo: null, arquivos: 0 },
      }),
    ).toEqual([]);
  });

  it("detalhe lê o tipo escolhido e a dispensa das locações antigas", () => {
    const d = lerLocacao({ pre_renda_tipo: "extratos", pre_renda_dispensada: true });
    expect(d.preRendaTipo).toBe("extratos");
    expect(d.preRendaDispensada).toBe(true);
    const x = lerLocacao({ pre_renda_tipo: "boleto" });
    expect(x.preRendaTipo).toBeNull();
    expect(x.preRendaDispensada).toBe(false);
  });

  it("migration: locações já enviadas à gestora ficam dispensadas (não travam)", () => {
    expect(MIG).toMatch(/ADD COLUMN pre_renda_dispensada boolean NOT NULL DEFAULT false/);
    expect(MIG).toMatch(
      /ADD COLUMN pre_renda_tipo text CONSTRAINT locacoes_pre_renda_tipo_check CHECK \(pre_renda_tipo IN \('holerites', 'extratos', 'balanco_dre'\)\)/,
    );
    expect(MIG).toContain("e.descricao = 'Pré-análise enviada à gestora'");
    expect(MIG).toMatch(/SET pre_renda_dispensada = true\s+WHERE etapa <> 'pre_analise' OR EXISTS/);
    // A mensagem do banco é a mesma do front.
    expect(MIG).toContain(`'${MSG_COMPROVANTE_RENDA}'`);
  });

  it("migration: segurança igual à da matrícula (tipo, tamanho, até 3 arquivos, só service_role no link)", () => {
    expect(MIG).toContain("_ext NOT IN ('pdf', 'jpg', 'jpeg', 'png', 'webp')");
    expect(MIG).toMatch(
      />= 3 THEN\s+RAISE EXCEPTION 'Limite de 3 arquivos do comprovante de renda\.'/,
    );
    expect(MIG).toContain("'/pre-' || _k.parte || '/'");
    // Revisão: corretor + link nunca passam de 3 arquivos ativos no item.
    expect(MIG).toContain("LIMIT greatest(0, 3 - public.locacao_pre_renda_ativos(_l))");
    expect(MIG).toMatch(
      /REVOKE ALL ON FUNCTION public\.locacao_pre_item_renda\(public\.locacoes\), public\.locacao_pre_exige_renda\(public\.locacoes\)\s+FROM PUBLIC, anon, authenticated;/,
    );
    expect(MIG).not.toMatch(/GRANT [^;]*TO (anon|authenticated)[^;]*locacao_pre_link_/);
    // O servidor só assina upload em pre-fiador/ ou pre-locatario/ desta locação.
    expect(FN).toContain("\\/pre-(fiador|locatario)\\/");
  });

  it("migration redefine as funções a partir do texto que está no ar (nada some)", () => {
    // Trecho de cada versão anterior que tem de continuar na nova.
    expect(corpo(MIG, "locacao_salvar_pre")).toContain(
      "taxa_adm = CASE WHEN _sem THEN 0 ELSE coalesce((_dados->>'taxa_adm')::numeric, CASE WHEN sem_administracao THEN 10 ELSE taxa_adm END) END",
    );
    expect(corpo(MIG, "locacao_pre_faltando")).toContain("IF _l.imovel_tipo IS NULL THEN");
    expect(corpo(MIG, "locacao_pre_link_enviar")).toContain(
      "_f := public.locacao_pre_parte_faltando(_k.parte, _l.garantia, _k.dados);",
    );
  });

  it("rollback devolve o texto exato anterior das 11 funções e tira as colunas", () => {
    const anteriores: [string, string][] = [
      ["locacao_pre_faltando", REUNIAO],
      ["locacao_salvar_pre", SEMADM],
      ["locacao_documento_preparar", PRE],
      ["locacao_documento_registrar", PRE],
      ["locacao_documento_remover", PRE],
      ["locacao_pre_links_lista", PRE],
      ["locacao_pre_link_ler", PRE],
      ["locacao_pre_link_salvar", PRE],
      ["locacao_pre_link_preparar", PRE],
      ["locacao_pre_link_registrar", PRE],
      ["locacao_pre_link_enviar", PRE],
    ];
    for (const [nome, sql] of anteriores) {
      expect(corpo(RB, nome), nome).toBe(corpo(sql, nome));
      expect(corpo(MIG, nome), nome).not.toBe(corpo(sql, nome));
    }
    expect(RB).toContain("DROP FUNCTION public.locacao_pre_exige_renda(public.locacoes)");
    expect(RB).toContain("DROP FUNCTION public.locacao_pre_item_renda(public.locacoes)");
    expect(RB).toContain("DROP FUNCTION public.locacao_pre_renda_ativos(public.locacoes)");
    expect(RB).toContain("DROP COLUMN pre_renda_tipo");
    expect(RB).toContain("DROP COLUMN pre_renda_dispensada");
    // Documentos já anexados continuam na Documentação (não apaga arquivo nem documento).
    expect(RB).not.toMatch(/DELETE FROM public\.locacao_documentos|storage\.objects WHERE/);
    expect(RB.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(11);
  });
});
