// t_adc476cc — texto do contrato editável na tela: regras puras (spec piloto-locacao §8.1, itens 14 a 21).
// Só dados fictícios (__fixtures__/locacao-contrato-casos.ts).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { modeloPadrao } from "./locacao-modelos";
import {
  LIMITES_TEXTO,
  MSG_CONCORRENCIA,
  blocosFaltando,
  camposMudaram,
  compararComGerado,
  conferirRevisao,
  dadosDoTexto,
  docParaEditor,
  docParaParagrafos,
  docParaPdf,
  docsIguais,
  editorParaDoc,
  exigeConfirmacaoTrava,
  hashDados,
  lerVersoes,
  marcadoresPendentes,
  paragrafosParaDoc,
  podeEditarTexto,
  problemasParaGuardar,
  referenciaComparacao,
  resumoMudancas,
  textoParaGuardar,
  textoValeParaModelo,
  travadasAlteradas,
  validarDoc,
  type DocTexto,
} from "./locacao-texto";
import { casoContrato, todosOsCasos } from "./__fixtures__/locacao-contrato-casos";

const MIG = readFileSync("supabase/migrations/20270211120000_locacao_texto_contrato.sql", "utf8");
const RB = readFileSync(
  "docs/sql/rollback/20270211120000_locacao_texto_contrato.rollback.sql",
  "utf8",
);

const doc = (...ps: string[]): DocTexto => paragrafosParaDoc(ps);
const trocar = (d: DocTexto, i: number, t: string): DocTexto => ({
  ...d,
  paragrafos: d.paragrafos.map((p, j) => (j === i ? { tipo: "p", trechos: [{ t }] } : p)),
});

describe("ida e volta do texto (item 14)", () => {
  it("paragrafosParaDoc → docParaParagrafos devolve exatamente os mesmos parágrafos, em todos os modelos", () => {
    const casos = todosOsCasos();
    expect(casos.map((c) => c.nome)).toEqual(
      expect.arrayContaining([
        "fiador",
        "caucao_dinheiro",
        "caucao_imovel",
        "seguro_porto",
        "loft",
        "fiador_intermediacao",
        "loft_intermediacao",
      ]),
    );
    for (const c of casos) {
      const d = paragrafosParaDoc(c.paragrafos);
      expect(docParaParagrafos(d), c.nome).toEqual(c.paragrafos);
      expect(validarDoc(d), c.nome).toEqual([]);
      // Também passando pelo formato do editor (TipTap) e voltando.
      expect(docParaParagrafos(editorParaDoc(docParaEditor(d))), c.nome).toEqual(
        c.paragrafos.filter((p) => p.trim()),
      );
      // Sem edição, o PDF recebe o mesmo texto simples de antes.
      expect(docParaPdf(d), c.nome).toEqual(c.paragrafos);
    }
  });
  it("cadeado: parágrafos travados do modelo (seguradora/Loft) chegam marcados ao editor", () => {
    const c = casoContrato("seguro_porto");
    const modelo = modeloPadrao("seguro_porto");
    const d = paragrafosParaDoc(c.paragrafos, modelo);
    const travados = d.paragrafos.filter((p) => p.trava).length;
    expect(travados).toBe(modelo.paragrafos.filter((p) => p.trava && !p.dest && !p.cond).length);
    expect(editorParaDoc(docParaEditor(d)).paragrafos.filter((p) => p.trava).length).toBe(travados);
  });
  it("editor → documento: negrito, título, alinhamento e quebra de linha; o resto é descartado", () => {
    const d = editorParaDoc({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2, textAlign: "center" },
          content: [{ type: "text", text: "TÍTULO" }],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "justify" },
          content: [
            { type: "text", text: "Normal " },
            { type: "text", text: "forte", marks: [{ type: "bold" }, { type: "italic" }] },
            { type: "hardBreak" },
            { type: "text", text: "linha 2", marks: [{ type: "link" }] },
            { type: "image", attrs: { src: "x" } },
          ],
        },
        { type: "bulletList", content: [{ type: "text", text: "lista" }] },
        { type: "paragraph", content: [] },
      ],
    });
    expect(d).toEqual({
      v: 1,
      paragrafos: [
        { tipo: "titulo", al: "centro", trechos: [{ t: "TÍTULO" }] },
        {
          tipo: "p",
          al: "justificado",
          trechos: [{ t: "Normal " }, { t: "forte", n: true }, { t: "\nlinha 2" }],
        },
      ],
    });
    expect(docParaPdf(d)).toEqual([
      { trechos: [{ t: "TÍTULO" }], titulo: true, al: "centro" },
      {
        trechos: [{ t: "Normal " }, { t: "forte", n: true }, { t: "\nlinha 2" }],
        al: "justificado",
      },
    ]);
  });
});

describe("validação do documento por lista branca (item 15)", () => {
  const ok = doc("Texto válido.");
  it("aceita o documento simples", () => expect(validarDoc(ok)).toEqual([]));
  it.each([
    ["tipo de nó fora da lista", { v: 1, paragrafos: [{ tipo: "imagem", trechos: [{ t: "x" }] }] }],
    ["marca fora da lista", { v: 1, paragrafos: [{ tipo: "p", trechos: [{ t: "x", i: true }] }] }],
    ["chave extra", { v: 1, html: "<b>x</b>", paragrafos: [{ tipo: "p", trechos: [{ t: "x" }] }] }],
    ["HTML/script", doc("<script>alert(1)</script>")],
    ["HTML com atributo", doc('Clique <a href="x">aqui</a>')],
    ["texto vazio", { v: 1, paragrafos: [] }],
    ["parágrafo só com espaços", doc("   ")],
    [
      "mais de 400 parágrafos",
      doc(...Array.from({ length: LIMITES_TEXTO.paragrafos + 1 }, () => "x")),
    ],
    ["parágrafo > 6.000 caracteres", doc("a".repeat(LIMITES_TEXTO.caracteres + 1))],
    ["versão desconhecida", { v: 2, paragrafos: [{ tipo: "p", trechos: [{ t: "x" }] }] }],
    ["não é objeto", "texto"],
  ])("rejeita: %s", (_nome, raw) => expect(validarDoc(raw)).not.toEqual([]));
  it("maior que 300 KB é recusado", () => {
    const grande = doc(...Array.from({ length: 60 }, () => "á".repeat(5900)));
    expect(validarDoc(grande).join(" ")).toMatch(/300 KB/);
  });
  it("comparação texto/sinal de menor não é HTML (ex.: 'valor < 3 aluguéis')", () =>
    expect(validarDoc(doc("valor < 3 aluguéis e > 1"))).toEqual([]));
  it("o banco repete os mesmos limites", () => {
    expect(MIG).toContain("jsonb_array_length(_c->'paragrafos') > 400");
    expect(MIG).toContain("length(_t) > 6000");
    expect(MIG).toContain("octet_length(_c::text) > 307200");
    expect(MIG).toContain("k NOT IN ('tipo', 'al', 'trava', 'trechos')");
    expect(MIG).toContain("k NOT IN ('t', 'n')");
  });
});

describe("guardar como minuta: blocos obrigatórios e campos pendentes (item 16)", () => {
  const c = casoContrato("fiador");
  const base = paragrafosParaDoc(c.paragrafos);
  it("texto gerado completo pode ser guardado", () => {
    expect(problemasParaGuardar("fiador", base)).toEqual([]);
    for (const x of todosOsCasos())
      expect(
        problemasParaGuardar(x.nome.replace(/-comercial$/, ""), paragrafosParaDoc(x.paragrafos)),
        x.nome,
      ).toEqual([]);
  });
  it("sem a qualificação do locador ou sem as assinaturas → recusa com a lista do que falta", () => {
    const i = c.paragrafos.findIndex((p) => /^LOCADORA?:\s*\S/.test(p));
    const semLocador = trocar(base, i, "Texto que apagou o locador.");
    expect(blocosFaltando("fiador", semLocador)).toEqual(["Qualificação do(s) locador(es)"]);
    const j = c.paragrafos.findIndex((p) => /^FIADORA?:$/.test(p));
    const semAssinaturaFiador = trocar(base, j, "Sem assinatura");
    expect(problemasParaGuardar("fiador", semAssinaturaFiador)).toEqual([
      "Faltam blocos obrigatórios do contrato: Local, data e assinaturas.",
    ]);
    // O fiador só é exigido no modelo de fiador.
    expect(
      blocosFaltando("seguro_porto", paragrafosParaDoc(casoContrato("seguro_porto").paragrafos)),
    ).toEqual([]);
  });
  it("campo ainda com chave {{...}}, [CAMPO] ou [[BLOCO]] → recusa", () => {
    const d = trocar(
      trocar(base, 10, "O aluguel é {{aluguel}} e [VALOR_ALUGUEL]."),
      11,
      "[[ASSINATURAS]]",
    );
    expect(marcadoresPendentes(d)).toEqual(["{{aluguel}}", "[VALOR_ALUGUEL]", "[[ASSINATURAS]]"]);
    expect(problemasParaGuardar("fiador", d).join(" ")).toMatch(
      /Campos sem preencher: \{\{aluguel\}\}/,
    );
  });
});

describe("dados do texto: impressão digital e o que mudou (item 17)", () => {
  const c = casoContrato("fiador");
  const dados = dadosDoTexto(c.base, c.m, c.c);
  it("muda quando muda aluguel, prazo ou nome; não muda ao reordenar as chaves", () => {
    const h = hashDados(dados);
    expect(h).toMatch(/^[0-9a-f]{26}$/);
    const invertido = Object.fromEntries(Object.entries(dados).reverse());
    expect(hashDados(invertido)).toBe(h);
    expect(hashDados({ ...dados, aluguel: "3100.00" })).not.toBe(h);
    expect(hashDados({ ...dados, prazo_meses: "36" })).not.toBe(h);
    expect(hashDados({ ...dados, loc_nome: "Outro Locatário Teste" })).not.toBe(h);
  });
  it("dados do texto incluem os campos da montagem e da ficha (sem as cópias d_*)", () => {
    expect(dados.aluguel).toBe("3000.00");
    expect(dados.prazo_meses).toBe("30");
    expect(dados.loc_nome).toBe("Locatário Teste");
    expect(Object.keys(dados).some((k) => k.startsWith("d_"))).toBe(false);
  });
  it("camposMudaram lista rótulo + valor antigo/novo", () => {
    const ms = camposMudaram(
      { ...dados, aluguel: "2800.00" },
      { ...dados, aluguel: "3000.00", prazo_meses: "36" },
    );
    expect(ms).toEqual([
      { campo: "aluguel", rotulo: "Aluguel", antes: "R$ 2.800,00", depois: "R$ 3.000,00" },
      { campo: "prazo_meses", rotulo: "Prazo", antes: "30 meses", depois: "36 meses" },
    ]);
    expect(resumoMudancas(ms)).toBe(
      "Aluguel (R$ 2.800,00 → R$ 3.000,00), Prazo (30 meses → 36 meses)",
    );
    expect(camposMudaram(dados, { ...dados })).toEqual([]);
  });
});

describe("concorrência (item 18)", () => {
  it("salvar com versão-base antiga → erro de concorrência", () => {
    expect(() => conferirRevisao(3, 2)).toThrow(MSG_CONCORRENCIA);
    expect(() => conferirRevisao(3, 3)).not.toThrow();
  });
  it("o banco recusa com a mesma mensagem", () => {
    expect(
      MIG.match(/Outra pessoa editou este texto; recarregue\./g)?.length,
    ).toBeGreaterThanOrEqual(2);
    // Rodada 2: a recusa fica centralizada na conferência da revisão da locação.
    expect(MIG.match(/locacao_texto_confere_rev\(_l\.id, _revisao_base\)/g)?.length).toBe(3);
  });
});

describe("rodada 2: revisão da locação, histórico real e texto do Gerar e guardar", () => {
  it("revisão vem de um gatilho por LOCAÇÃO (max+1) e toda RPC de escrita confere a revisão da locação", () => {
    expect(MIG).toContain("NEW.revisao := public.locacao_texto_rev(NEW.locacao_id) + 1");
    expect(MIG).not.toMatch(/revisao\)\s*\n?\s*VALUES[^;]*,\s*1,\s*auth\.uid\(\)/);
    for (const f of ["rascunho_salvar", "regerar", "guardar"]) {
      const ini = MIG.indexOf(`FUNCTION public.locacao_texto_${f}(`);
      const corpo = MIG.slice(ini, MIG.indexOf("END $$;", ini));
      expect(corpo, f).toContain("public.locacao_texto_confere_rev(_l.id, _revisao_base)");
    }
  });
  it("lerVersoes lê minutas só-PDF (anexo/gerada antiga) com o id da minuta, sem inventar texto", () => {
    const [v] = lerVersoes([
      { id: "m1", versao: 1, estado: "guardado", origem: "anexo", minuta_id: "m1", so_pdf: true },
    ]);
    expect(v).toMatchObject({ origem: "anexo", soPdf: true, minutaId: "m1", modeloChave: "" });
  });
  it("referenciaComparacao: gerada guardada anterior do mesmo modelo; nenhuma para a própria v1, só-PDF ou outra garantia", () => {
    const vs = lerVersoes([
      { id: "t4", versao: 4, estado: "guardado", origem: "editado", modelo_chave: "fianca" },
      { id: "t3", versao: 3, estado: "guardado", origem: "gerado", modelo_chave: "fianca" },
      { id: "t2", versao: 2, estado: "guardado", origem: "editado", modelo_chave: "seguro_porto" },
      { id: "t1", versao: 1, estado: "guardado", origem: "gerado", modelo_chave: "seguro_porto" },
      {
        id: "a",
        versao: null,
        estado: "arquivado",
        origem: "editado",
        modelo_chave: "seguro_porto",
      },
      { id: "m0", versao: 5, estado: "guardado", origem: "anexo", minuta_id: "m0", so_pdf: true },
    ]);
    const por = (id: string) => vs.find((v) => v.id === id)!;
    expect(referenciaComparacao(vs, por("t2"))?.id).toBe("t1");
    expect(referenciaComparacao(vs, por("t4"))?.id).toBe("t3");
    expect(referenciaComparacao(vs, por("a"))?.id).toBe("t1");
    expect(referenciaComparacao(vs, por("t1"))).toBeNull();
    expect(referenciaComparacao(vs, por("t3"))).toBeNull();
    expect(referenciaComparacao(vs, por("m0"))).toBeNull();
  });
  it("textoParaGuardar: texto do Gerar e guardar com hash dos dados; sem modelo ou inválido → null", () => {
    const c = casoContrato("seguro_porto");
    const m = modeloPadrao("seguro_porto");
    const t = textoParaGuardar(c.paragrafos, m, { aluguel: "2800" });
    expect(t?.hash).toBe(hashDados({ aluguel: "2800" }));
    expect(validarDoc(t!.conteudo)).toEqual([]);
    expect(docParaParagrafos(t!.conteudo)).toEqual(c.paragrafos.filter((p) => p.trim()));
    expect(textoParaGuardar(c.paragrafos, null, {})).toBeNull();
    expect(textoParaGuardar(["<script>x</script>"], m, {})).toBeNull();
  });
});

describe("voltar à versão gerada não apaga o histórico (item 19)", () => {
  it("a RPC arquiva o rascunho anterior e não apaga nada", () => {
    expect(MIG).not.toMatch(/DELETE\s+FROM/i);
    const regerar = MIG.slice(
      MIG.indexOf("FUNCTION public.locacao_texto_regerar("),
      MIG.indexOf("FUNCTION public.locacao_texto_guardar("),
    );
    expect(regerar).toContain("SET estado = 'arquivado'");
    expect(regerar).toContain("INSERT INTO public.locacao_minuta_textos");
  });
  it("lista de versões mostra guardadas e arquivadas com origem e selo", () => {
    const vs = lerVersoes([
      {
        id: "a",
        versao: 2,
        estado: "guardado",
        origem: "editado",
        modelo_chave: "fiador",
        campos_travados_alterados: true,
        minuta_versao: 2,
        criado_em: "2027-01-02",
      },
      {
        id: "b",
        versao: null,
        estado: "arquivado",
        origem: "editado",
        modelo_chave: "fiador",
        criado_em: "2027-01-01",
      },
      { id: "", versao: 1 },
    ]);
    expect(vs.map((v) => [v.id, v.versao, v.estado, v.travadaAlterada])).toEqual([
      ["a", 2, "guardado", true],
      ["b", null, "arquivado", false],
    ]);
  });
  it("comparar com a versão gerada destaca parágrafos alterados e removidos", () => {
    const g = doc("A", "B", "C");
    const a = {
      ...trocar(g, 1, "B editado"),
      paragrafos: [...trocar(g, 1, "B editado").paragrafos.slice(0, 2)],
    };
    expect(compararComGerado(g, a)).toEqual({ alterados: [1], removidos: ["B", "C"] });
    const negrito: DocTexto = {
      v: 1,
      paragrafos: [g.paragrafos[0], { tipo: "p", trechos: [{ t: "B", n: true }] }, g.paragrafos[2]],
    };
    expect(compararComGerado(g, negrito).alterados).toEqual([1]);
    expect(docsIguais(g, doc("A", "B", "C"))).toBe(true);
    expect(docsIguais(g, negrito)).toBe(false);
  });
  it("texto de outro modelo (garantia trocada) é tratado como arquivado", () => {
    expect(textoValeParaModelo("seguro_porto", "seguro_porto")).toBe(true);
    expect(textoValeParaModelo("seguro_porto", "fiador")).toBe(false);
    expect(textoValeParaModelo(null, "fiador")).toBe(false);
  });
});

describe("editar não escreve no modelo (item 20)", () => {
  it("cliente do texto só chama as RPCs de texto; nunca as de modelo", async () => {
    const chamadas: string[] = [];
    vi.resetModules();
    vi.doMock("@/integrations/supabase/client", () => ({
      supabase: {
        rpc: (nome: string) => {
          chamadas.push(nome);
          return Promise.resolve({ data: { revisao: 1, versao: 1 }, error: null });
        },
        storage: { from: () => ({ uploadToSignedUrl: () => Promise.resolve({ error: null }) }) },
        auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
      },
    }));
    vi.doMock("@/lib/locacao.functions", () => ({
      prepararEnvioMinutaLocacao: () =>
        Promise.resolve({
          path: "org/loc/minutas/00000000-0000-4000-8000-000000000000.pdf",
          token: "t",
          selo: "selo-opaco",
        }),
    }));
    // F2: o registro vai pelo servidor (selo da reserva). Aqui registra o nome da RPC que ele chamaria.
    vi.doMock("@/lib/locacao-envio.functions", () => ({
      registrarEnvioLocacao: ({ data }: { data: { registro: { tipo: string } } }) => {
        chamadas.push(`locacao_${data.registro.tipo}`);
        return Promise.resolve({ id: null, versao: 1, revisao: 1, revisaoFicha: null });
      },
    }));
    const db = await import("./locacao-db");
    const d = doc("Texto.");
    await db.lerTextoContrato("loc");
    await db.salvarRascunhoTexto("loc", {
      conteudo: d,
      revisaoBase: 0,
      modeloChave: "fiador",
      modeloVersao: 0,
      hash: "abcdef12",
      dados: {},
    });
    await db.regerarTextoContrato("loc", {
      conteudo: d,
      revisaoBase: 1,
      modeloChave: "fiador",
      modeloVersao: 0,
      hash: "abcdef12",
      dados: {},
    });
    await db.guardarTextoComoMinuta("loc", new Blob(["%PDF"]), "c.pdf", {
      revisaoBase: 1,
      hashAtual: "abcdef12",
      dadosAtuais: {},
      confirmaTrava: false,
      conferiDados: false,
    });
    expect(chamadas).toEqual([
      "locacao_texto_ler",
      "locacao_texto_rascunho_salvar",
      "locacao_texto_regerar",
      "locacao_texto_guardar",
    ]);
    expect(chamadas.some((c) => /modelo_(salvar|restaurar)/.test(c))).toBe(false);
    vi.doUnmock("@/integrations/supabase/client");
    vi.doUnmock("@/lib/locacao.functions");
    vi.doUnmock("@/lib/locacao-envio.functions");
  });
  it("a migration não grava em locacao_modelos", () => {
    expect(MIG).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+public\.locacao_modelos/i);
  });
});

describe("cláusula travada (item 21)", () => {
  const modelo = modeloPadrao("seguro_porto");
  const c = casoContrato("seguro_porto");
  const d = paragrafosParaDoc(c.paragrafos, modelo);
  it("sem edição: nada travado alterado", () => {
    expect(travadasAlteradas(d, modelo)).toBe(false);
    expect(exigeConfirmacaoTrava(d, modelo, false)).toBeNull();
  });
  it("editar ou apagar cláusula travada marca e exige confirmação", () => {
    const i = d.paragrafos.findIndex((p) => p.trava);
    const editado = trocar(d, i, `${docParaParagrafos(d)[i]} (ajuste)`);
    expect(travadasAlteradas(editado, modelo)).toBe(true);
    expect(exigeConfirmacaoTrava(editado, modelo, false)).toMatch(/confirme/);
    expect(exigeConfirmacaoTrava(editado, modelo, true)).toBeNull();
    const apagado: DocTexto = { ...d, paragrafos: d.paragrafos.filter((_, j) => j !== i) };
    expect(travadasAlteradas(apagado, modelo)).toBe(true);
  });
  it("cláusula travada REPETIDA no modelo: editar só uma das cópias também marca (roteiro §8.2 item 14)", () => {
    // O modelo Porto tem a mesma cláusula travada duas vezes ("A PORTO SEGURO ... (LMG)."). Comparar só pelo
    // conjunto de textos deixava a outra cópia "provar" que nada mudou.
    const textos = docParaParagrafos(d);
    const j = d.paragrafos.findIndex((p, k) => p.trava && textos.indexOf(textos[k]) !== k);
    expect(j).toBeGreaterThan(-1);
    const editado = trocar(d, j, `${textos[j]} (ajuste numa das cópias)`);
    expect(travadasAlteradas(editado, modelo)).toBe(true);
    expect(exigeConfirmacaoTrava(editado, modelo, false)).toMatch(/confirme/);
    const semUma: DocTexto = { ...d, paragrafos: d.paragrafos.filter((_, k) => k !== j) };
    expect(travadasAlteradas(semUma, modelo)).toBe(true);
  });
  it("negritar uma cláusula travada sem mudar o texto não conta como alteração", () => {
    const i = d.paragrafos.findIndex((p) => p.trava);
    const t = docParaParagrafos(d)[i];
    const neg: DocTexto = {
      ...d,
      paragrafos: d.paragrafos.map((p, j) => (j === i ? { ...p, trechos: [{ t, n: true }] } : p)),
    };
    expect(travadasAlteradas(neg, modelo)).toBe(false);
  });
});

describe("quem edita (item 25, regra pura)", () => {
  const base = { contratos: true, etapa: "minuta", situacao: "ativa", temModelo: true };
  it("só contratos, na etapa Minuta, locação ativa, com modelo e em tela grande", () => {
    expect(podeEditarTexto(base).pode).toBe(true);
    expect(podeEditarTexto({ ...base, contratos: false }).pode).toBe(false);
    expect(podeEditarTexto({ ...base, etapa: "assinatura" }).motivo).toMatch(/somente leitura/);
    expect(podeEditarTexto({ ...base, situacao: "encerrada" }).motivo).toMatch(/encerrada/);
    expect(podeEditarTexto({ ...base, temModelo: false }).motivo).toMatch(/anexe a minuta/);
    expect(podeEditarTexto({ ...base, celular: true }).motivo).toMatch(/celular/);
  });
});

describe("rollback", () => {
  it("solta tudo o que a migration cria e restaura a assinatura antiga de locacao_minuta_registrar", () => {
    for (const fn of [
      ...MIG.matchAll(/CREATE OR REPLACE FUNCTION public\.(locacao_texto_\w+)\(/g),
    ].map((m) => m[1]))
      expect(RB, fn).toContain(`DROP FUNCTION IF EXISTS public.${fn}(`);
    expect(RB).toContain("DROP TABLE IF EXISTS public.locacao_minuta_textos");
    expect(RB).toContain("DROP COLUMN IF EXISTS texto_id");
    expect(RB).toContain("CHECK (origem IN ('anexo', 'gerada', 'externa'))");
    expect(RB).toContain(
      "_modelo_chave text DEFAULT NULL, _modelo_versao integer DEFAULT NULL)\nRETURNS jsonb",
    );
    const original = readFileSync(
      "supabase/migrations/20261217130000_locacao_intermediacao_financeiro.sql",
      "utf8",
    );
    const corpo = (s: string) =>
      s.slice(
        s.indexOf("CREATE OR REPLACE FUNCTION public.locacao_minuta_registrar"),
        s.indexOf(
          "END $$;",
          s.indexOf("CREATE OR REPLACE FUNCTION public.locacao_minuta_registrar"),
        ),
      );
    expect(corpo(RB)).toBe(corpo(original));
  });
});
