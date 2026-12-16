// t_adc476cc — tela do editor do texto do contrato (spec piloto-locacao §8.1, itens 25 a 28).
// Padrão do repo: renderToStaticMarkup no ambiente node (sem navegador). Só dados fictícios.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { modeloPadrao } from "@/lib/locacao-modelos";
import {
  camposMudaram,
  paragrafosParaDoc,
  podeEditarTexto,
  type DocTexto,
  type VersaoTexto,
} from "@/lib/locacao-texto";
import { casoContrato } from "@/lib/__fixtures__/locacao-contrato-casos";
import {
  BotaoEditarTexto,
  FaixaDadosDesatualizados,
  PainelVersoes,
  RodapeGuardar,
  TextoLeitura,
  guardarComoMinuta,
} from "./LocacaoEditorTexto";

const h = (el: React.ReactElement) => renderToStaticMarkup(el);
const texto = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const noop = () => undefined;

describe("botão do editor (item 25)", () => {
  const base = { contratos: true, etapa: "minuta", situacao: "ativa", temModelo: true };
  const botao = (x: Partial<typeof base> & { celular?: boolean }) => {
    const p = podeEditarTexto({ ...base, ...x });
    return h(
      React.createElement(BotaoEditarTexto, {
        temModelo: x.temModelo ?? true,
        pode: p.pode,
        motivo: p.motivo,
        onAbrir: noop,
      }),
    );
  };
  it("contratos na etapa Minuta com modelo: 'Editar texto do contrato'", () => {
    expect(texto(botao({}))).toBe("Editar texto do contrato");
  });
  it("sem modelo: botão ausente", () => expect(botao({ temModelo: false })).toBe(""));
  it("fora da etapa Minuta, encerrada ou no celular: só leitura, com o motivo", () => {
    for (const x of [{ etapa: "assinatura" }, { situacao: "encerrada" }, { celular: true }]) {
      const out = botao(x);
      expect(texto(out)).toBe("Ver texto do contrato (somente leitura)");
      expect(out).toMatch(/title="[^"]+"/);
    }
  });
  it("na Montagem o botão só aparece para quem vê a Montagem (contratos) — LocacaoDetalhe já filtra", async () => {
    const { readFileSync } = await import("node:fs");
    const detalhe = readFileSync("src/components/locacao/LocacaoDetalhe.tsx", "utf8");
    expect(detalhe).toContain("{contratos && <LocacaoMontarContrato");
    const montagem = readFileSync("src/components/locacao/LocacaoMontarContrato.tsx", "utf8");
    expect(montagem).toContain("<BotaoEditarTexto");
    expect(montagem).toContain("temModelo={Boolean(modelo)}");
  });
  it("texto em leitura mostra negrito, título e cadeado", () => {
    const d: DocTexto = {
      v: 1,
      paragrafos: [
        { tipo: "titulo", trechos: [{ t: "DAS GARANTIAS" }] },
        {
          tipo: "p",
          trava: true,
          al: "justificado",
          trechos: [{ t: "Texto da " }, { t: "seguradora", n: true }],
        },
      ],
    };
    const out = h(React.createElement(TextoLeitura, { doc: d }));
    expect(out).toContain("<h4");
    expect(out).toContain("<b>seguradora</b>");
    expect(texto(out)).toContain("🔒 Texto da seguradora");
  });
});

describe("faixa de dados desatualizados e caixa 'Conferi' (item 26)", () => {
  const c = casoContrato("fiador");
  const antigo = { aluguel: "2800.00", prazo_meses: "30" };
  const atual = { aluguel: "3000.00", prazo_meses: "36" };
  it("aparece quando o hash difere, com a lista de campos (antes → depois)", () => {
    const out = h(
      React.createElement(FaixaDadosDesatualizados, {
        mudancas: camposMudaram(antigo, atual),
        podeEditar: true,
        onRegerar: noop,
        onComparar: noop,
      }),
    );
    expect(texto(out)).toContain(
      "Os dados mudaram depois da sua edição: Aluguel (R$ 2.800,00 → R$ 3.000,00), Prazo (30 meses → 36 meses)",
    );
    expect(texto(out)).toContain("Seu texto foi mantido");
    expect(texto(out)).toContain("Regerar do modelo");
    expect(texto(out)).toContain("Ver comparação");
  });
  it("sem mudança: faixa não aparece", () => {
    expect(
      h(
        React.createElement(FaixaDadosDesatualizados, {
          mudancas: [],
          podeEditar: true,
          onRegerar: noop,
          onComparar: noop,
        }),
      ),
    ).toBe("");
  });
  const rodape = (x: {
    desatualizado: boolean;
    conferi: boolean;
    problemas?: string[];
    travaAlterada?: boolean;
  }) =>
    h(
      React.createElement(RodapeGuardar, {
        podeEditar: true,
        busy: false,
        desatualizado: x.desatualizado,
        conferi: x.conferi,
        setConferi: noop,
        travaAlterada: x.travaAlterada ?? false,
        problemas: x.problemas ?? [],
        onPdf: noop,
        onGuardar: noop,
      }),
    );
  const guardarDesabilitado = (out: string) =>
    /<button[^>]*disabled=""[^>]*data-testid="texto-guardar"/.test(out);
  it("dados desatualizados: 'Guardar como minuta' só com a caixa 'Conferi' marcada", () => {
    const sem = rodape({ desatualizado: true, conferi: false });
    expect(texto(sem)).toContain("Conferi: o texto ainda bate com os dados");
    expect(guardarDesabilitado(sem)).toBe(true);
    expect(guardarDesabilitado(rodape({ desatualizado: true, conferi: true }))).toBe(false);
    const ok = rodape({ desatualizado: false, conferi: false });
    expect(ok).not.toContain("texto-conferi");
    expect(guardarDesabilitado(ok)).toBe(false);
  });
  it("problemas (bloco obrigatório/campo pendente) travam e aparecem listados; selo de cláusula travada", () => {
    const out = rodape({
      desatualizado: false,
      conferi: false,
      problemas: ["Campos sem preencher: {{aluguel}}."],
      travaAlterada: true,
    });
    expect(guardarDesabilitado(out)).toBe(true);
    expect(texto(out)).toContain("Campos sem preencher: {{aluguel}}.");
    expect(texto(out)).toContain("Cláusula travada alterada");
  });
  it("o caso fictício gera dados com aluguel e prazo (base do hash)", () => {
    expect(c.dados.aluguel).toBe("3000.00");
  });
});

describe("painel de versões (item 27)", () => {
  const versoes = [
    {
      id: "b",
      versao: 2,
      estado: "guardado" as const,
      origem: "editado" as const,
      modeloChave: "fiador",
      travadaAlterada: true,
      minutaVersao: 2,
      criadoEm: "",
      criadoPorNome: null,
      minutaId: null,
      soPdf: false,
    },
    {
      id: "a",
      versao: 1,
      estado: "guardado" as const,
      origem: "gerado" as const,
      modeloChave: "fiador",
      travadaAlterada: false,
      minutaVersao: 1,
      criadoEm: "",
      criadoPorNome: null,
      minutaId: null,
      soPdf: false,
    },
    {
      id: "z",
      versao: null,
      estado: "arquivado" as const,
      origem: "editado" as const,
      modeloChave: "seguro_porto",
      travadaAlterada: false,
      minutaVersao: null,
      criadoEm: "",
      criadoPorNome: null,
      minutaId: null,
      soPdf: false,
    },
  ];
  const soPdf: VersaoTexto = {
    id: "m3",
    versao: 3,
    estado: "guardado" as const,
    origem: "anexo" as const,
    modeloChave: "",
    travadaAlterada: false,
    minutaVersao: 3,
    criadoEm: "",
    criadoPorNome: null,
    minutaId: "m3",
    soPdf: true,
  };
  const painel = (podeEditar: boolean, extra: VersaoTexto[] = []) =>
    h(
      React.createElement(PainelVersoes, {
        versoes: [...extra, ...versoes],
        onAbrirPdf: noop,
        modeloAtual: "fiador",
        podeEditar,
        onAbrir: noop,
        onComparar: noop,
        onVoltarGerada: noop,
      }),
    );
  it("lista v2 (editada), v1 (gerada) e o rascunho arquivado, com Abrir e Comparar", () => {
    const t = texto(painel(true));
    expect(t).toContain("v2 (editada) · guardada como minuta · minuta v2");
    expect(t).toContain("v1 (gerada) · guardada como minuta · minuta v1");
    expect(t).toContain("rascunho anterior (editada) · arquivada");
    expect(t).toContain("gerada com a garantia anterior");
    expect(t).toContain("🔒 cláusula travada alterada");
    expect(t.match(/Abrir/g)?.length).toBe(3);
    expect(t.match(/Comparar/g)?.length).toBe(3);
    expect(t).toContain("Voltar à versão gerada");
  });
  it("minuta sem texto (anexo/gerada antiga): só 'Abrir PDF', sem Abrir/Comparar texto fabricado", () => {
    const t = texto(painel(true, [soPdf]));
    expect(t).toContain("v3 (anexada) · só o PDF · minuta v3");
    expect(t).toContain("Abrir PDF");
    expect(t.match(/Comparar/g)?.length).toBe(3);
    expect(t).not.toContain("gerada com a garantia anterior · Abrir PDF");
  });
  it("somente leitura: sem 'Voltar à versão gerada'", () => {
    expect(texto(painel(false))).not.toContain("Voltar à versão gerada");
  });
});

describe("guardar como minuta (item 28)", () => {
  const c = casoContrato("seguro_porto");
  const doc = paragrafosParaDoc(c.paragrafos, modeloPadrao("seguro_porto"));
  it("gera o PDF do texto editado, chama a gravação com origem 'editada' (RPC de texto) e dispara onGuardada", async () => {
    const gerarPdf = vi.fn(async () => new Blob(["%PDF"]));
    const guardar = vi.fn(async () => ({ versao: 4, revisao: 9 }));
    const onGuardada = vi.fn();
    const v = await guardarComoMinuta({
      locacaoId: "loc-ficticia",
      nomePdf: "contrato-TESTE.pdf",
      modeloChave: "seguro_porto",
      doc,
      revisao: 3,
      podeEditar: true,
      hashAtual: "abcdef1234",
      dadosAtuais: { aluguel: "3000.00" },
      confirmaTrava: false,
      conferiDados: false,
      gerarPdf,
      guardar,
      onGuardada,
    });
    expect(v).toBe(4);
    expect(gerarPdf).toHaveBeenCalledWith(c.paragrafos);
    expect(guardar).toHaveBeenCalledWith("loc-ficticia", expect.any(Blob), "contrato-TESTE.pdf", {
      revisaoBase: 3,
      hashAtual: "abcdef1234",
      dadosAtuais: { aluguel: "3000.00" },
      confirmaTrava: false,
      conferiDados: false,
    });
    expect(onGuardada).toHaveBeenCalledTimes(1);
  });
  it("a gravação usa a RPC que registra a minuta com origem 'editada'", async () => {
    const { readFileSync } = await import("node:fs");
    const db = readFileSync("src/lib/locacao-db.ts", "utf8");
    // F2: o registro passou ao servidor (selo da reserva); o cliente pede tipo "texto_guardar".
    expect(db).toContain('tipo: "texto_guardar"');
    const envio = readFileSync("src/lib/locacao-envio.functions.ts", "utf8");
    expect(envio).toContain('"locacao_texto_guardar"');
    const mig = readFileSync(
      "supabase/migrations/20270211120000_locacao_texto_contrato.sql",
      "utf8",
    );
    expect(mig).toContain("public.locacao_minuta_registrar(_l.id, _path, _nome, 'editada'");
  });
  it("texto com campo pendente não chega a gerar o PDF", async () => {
    const gerarPdf = vi.fn(async () => new Blob(["%PDF"]));
    const ruim: DocTexto = {
      ...doc,
      paragrafos: [...doc.paragrafos, { tipo: "p", trechos: [{ t: "Valor {{aluguel}}." }] }],
    };
    await expect(
      guardarComoMinuta({
        locacaoId: "x",
        nomePdf: "c.pdf",
        modeloChave: "seguro_porto",
        doc: ruim,
        revisao: 1,
        podeEditar: true,
        hashAtual: "abcdef12",
        dadosAtuais: {},
        confirmaTrava: false,
        conferiDados: false,
        gerarPdf,
        guardar: vi.fn(),
      }),
    ).rejects.toThrow(/Campos sem preencher/);
    expect(gerarPdf).not.toHaveBeenCalled();
  });
  it("somente leitura: guardar recusa antes de gerar PDF ou chamar o banco", async () => {
    const gerarPdf = vi.fn(async () => new Blob(["%PDF"]));
    const guardar = vi.fn();
    await expect(
      guardarComoMinuta({
        locacaoId: "x",
        nomePdf: "c.pdf",
        modeloChave: "seguro_porto",
        doc,
        revisao: 1,
        podeEditar: false,
        hashAtual: "abcdef12",
        dadosAtuais: {},
        confirmaTrava: false,
        conferiDados: false,
        gerarPdf,
        guardar,
      }),
    ).rejects.toThrow(/Somente leitura/);
    expect(gerarPdf).not.toHaveBeenCalled();
    expect(guardar).not.toHaveBeenCalled();
  });
});
