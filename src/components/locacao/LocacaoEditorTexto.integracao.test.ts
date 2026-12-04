// @vitest-environment jsdom
// t_adc476cc (rodada 2) — jornada integrada do editor do texto do contrato com um banco falso que segue as MESMAS
// regras das RPCs da migration 20270211120000 (revisão da locação nunca reutilizada, rascunho único, histórico com
// minutas só-PDF). Cobre a devolução do revisor: concorrência entre abas (1), metadados ao usar versão anterior (2),
// histórico real gerada → editada (3) e leitura sem escrita (4). Só dados fictícios.
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modeloPadrao } from "@/lib/locacao-modelos";
import {
  MSG_CONCORRENCIA,
  docParaEditor,
  docParaParagrafos,
  editorParaDoc,
  hashDados,
  paragrafosParaDoc,
  type DocTexto,
} from "@/lib/locacao-texto";
import { casoContrato } from "@/lib/__fixtures__/locacao-contrato-casos";

// ---- banco falso (regras das RPCs) ------------------------------------------------------------------------------
type Texto = {
  id: string;
  estado: "rascunho" | "guardado" | "arquivado";
  origem: "gerado" | "editado";
  conteudo: DocTexto;
  hash_dados: string;
  dados: Record<string, string>;
  revisao: number;
  versao: number | null;
  minuta_id: string | null;
  modelo_chave: string;
  criado_em: string;
};
type Minuta = { id: string; versao: number; origem: string; texto_id: string | null };
class Banco {
  textos: Texto[] = [];
  minutas: Minuta[] = [];
  escritas: string[] = [];
  n = 0;
  rev() {
    return Math.max(0, ...this.textos.map((t) => t.revisao));
  }
  private grava(t: Texto) {
    t.revisao = this.rev() + 1;
  }
  private confere(base: number) {
    if (base !== this.rev()) throw new Error(MSG_CONCORRENCIA);
  }
  rascunho() {
    return this.textos.find((t) => t.estado === "rascunho");
  }
  novoTexto(x: Partial<Texto>): Texto {
    const t: Texto = {
      id: `t${++this.n}`,
      estado: "rascunho",
      origem: "editado",
      conteudo: { v: 1, paragrafos: [] },
      hash_dados: "",
      dados: {},
      revisao: 0,
      versao: null,
      minuta_id: null,
      modelo_chave: "seguro_porto",
      criado_em: `2027-01-0${this.n}T10:00:00Z`,
      ...x,
    };
    this.grava(t);
    this.textos.push(t);
    return t;
  }
  minuta(origem: string, texto: string | null) {
    const m = { id: `m${++this.n}`, versao: this.minutas.length + 1, origem, texto_id: texto };
    this.minutas.push(m);
    return m;
  }
  /** locacao_texto_guardar_gerada ("Gerar e guardar" sem editor). */
  gerarEGuardar(conteudo: DocTexto, hash: string, dados: Record<string, string>) {
    this.escritas.push("guardar_gerada");
    const m = this.minuta("gerada", null);
    const t = this.novoTexto({
      estado: "guardado",
      origem: "gerado",
      conteudo,
      hash_dados: hash,
      dados,
    });
    t.versao = m.versao;
    t.minuta_id = m.id;
    m.texto_id = t.id;
    return m.versao;
  }
  ler(_id: string, texto: string | null = null) {
    const r = this.rascunho();
    const versoes = [
      ...this.textos
        .filter((t) => t.estado !== "rascunho")
        .map((t) => ({
          id: t.id,
          versao: t.versao,
          estado: t.estado,
          origem: t.origem,
          modelo_chave: t.modelo_chave,
          campos_travados_alterados: false,
          minuta_id: t.minuta_id,
          minuta_versao: t.versao,
          criado_em: t.criado_em,
          so_pdf: false,
        })),
      ...this.minutas
        .filter((m) => !this.textos.some((t) => t.minuta_id === m.id))
        .map((m) => ({
          id: m.id,
          versao: m.versao,
          estado: "guardado",
          origem: m.origem === "gerada" ? "gerado" : m.origem,
          modelo_chave: null,
          minuta_id: m.id,
          minuta_versao: m.versao,
          criado_em: "",
          so_pdf: true,
        })),
    ].sort((a, b) => (b.versao ?? -1) - (a.versao ?? -1));
    const t = texto ? this.textos.find((x) => x.id === texto) : null;
    return structuredClone({
      pode_editar: true,
      revisao: this.rev(),
      rascunho: r ? { ...r, conteudo: r.conteudo, hash_dados: r.hash_dados, dados: r.dados } : null,
      versoes,
      texto: t ?? null,
    });
  }
  salvar(
    _id: string,
    x: {
      conteudo: unknown;
      revisaoBase: number;
      modeloChave: string;
      hash: string;
      dados: Record<string, string>;
    },
    novos = false,
  ) {
    this.escritas.push("salvar");
    this.confere(x.revisaoBase);
    const r = this.rascunho();
    if (!r) {
      this.novoTexto({
        conteudo: x.conteudo as DocTexto,
        hash_dados: x.hash,
        dados: x.dados,
        modelo_chave: x.modeloChave,
      });
    } else {
      r.conteudo = x.conteudo as DocTexto;
      r.origem = "editado";
      if (novos) {
        r.hash_dados = x.hash;
        r.dados = x.dados;
      }
      this.grava(r);
    }
    return { revisao: this.rev(), campos_travados_alterados: false };
  }
  regerar(
    _id: string,
    x: {
      conteudo: unknown;
      revisaoBase: number;
      modeloChave: string;
      hash: string;
      dados: Record<string, string>;
    },
  ) {
    this.escritas.push("regerar");
    this.confere(x.revisaoBase);
    const r = this.rascunho();
    if (r) {
      r.estado = "arquivado";
      this.grava(r);
    }
    this.novoTexto({
      origem: "gerado",
      conteudo: x.conteudo as DocTexto,
      hash_dados: x.hash,
      dados: x.dados,
      modelo_chave: x.modeloChave,
    });
    return { revisao: this.rev() };
  }
  guardar(
    _id: string,
    _pdf: Blob,
    _nome: string,
    x: {
      revisaoBase: number;
      hashAtual: string;
      dadosAtuais: Record<string, string>;
      conferiDados: boolean;
    },
  ) {
    this.escritas.push("guardar");
    this.confere(x.revisaoBase);
    const r = this.rascunho();
    if (!r) throw new Error(MSG_CONCORRENCIA);
    if (x.hashAtual !== r.hash_dados && !x.conferiDados)
      throw new Error('Os dados mudaram depois da edição: marque "Conferi".');
    const m = this.minuta("editada", r.id);
    r.estado = "guardado";
    r.versao = m.versao;
    r.minuta_id = m.id;
    if (x.conferiDados) {
      r.hash_dados = x.hashAtual;
      r.dados = x.dadosAtuais;
    }
    this.grava(r);
    return { versao: m.versao, revisao: this.rev() };
  }
}
let banco = new Banco();

vi.mock("@/lib/locacao-db", () => ({
  lerTextoContrato: async (id: string, t?: string | null) => banco.ler(id, t ?? null),
  salvarRascunhoTexto: async (...a: Parameters<Banco["salvar"]>) => banco.salvar(...a),
  regerarTextoContrato: async (...a: Parameters<Banco["regerar"]>) => banco.regerar(...a),
  guardarTextoComoMinuta: async (...a: Parameters<Banco["guardar"]>) => banco.guardar(...a),
  linkArquivoLocacao: async () => "about:blank",
}));
// O TipTap real é testado em locacao-editor-extensoes.test.ts; aqui um campo simples que fala o mesmo JSON.
vi.mock("./LocacaoEditorTiptap", () => ({
  default: ({ conteudo, aoMudar }: { conteudo: unknown; aoMudar: (j: unknown) => void }) =>
    React.createElement("textarea", {
      "data-testid": "editor-falso",
      value: docParaParagrafos(editorParaDoc(conteudo)).join("\n"),
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
        aoMudar(docParaEditor(paragrafosParaDoc(e.target.value.split("\n")))),
    }),
}));

const { LocacaoEditorTexto, LocacaoTextoLeitura, mostraTextoLeitura } =
  await import("./LocacaoEditorTexto");

// ---- dados fictícios ---------------------------------------------------------------------------------------------
const modelo = modeloPadrao("seguro_porto");
const caso = casoContrato("seguro_porto");
const gerado = paragrafosParaDoc(caso.paragrafos, modelo);
const dados3000 = { aluguel: "3000", prazo_meses: "30" };
const dados2800 = { aluguel: "2800", prazo_meses: "30" };
const i = caso.paragrafos.findIndex(
  (p) => p.trim() && !modelo.paragrafos.some((m) => m.trava && m.t === p),
);
const comTroca = (t: string) =>
  paragrafosParaDoc(
    caso.paragrafos.map((p, k) => (k === i ? t : p)),
    modelo,
  );

function editor(nome: string, props: Partial<Parameters<typeof LocacaoEditorTexto>[0]> = {}) {
  const r = render(
    React.createElement(
      "div",
      { "data-testid": nome },
      React.createElement(LocacaoEditorTexto, {
        locacaoId: "loc-ficticia",
        nomePdf: "contrato-TESTE.pdf",
        modelo,
        gerado,
        hashAtual: hashDados(dados3000),
        dadosAtuais: dados3000,
        podeEditar: true,
        motivoLeitura: null,
        gerarPdf: async () => new Blob(["%PDF"]),
        onFechar: () => undefined,
        ...props,
      }),
    ),
  );
  return { r, aba: () => within(screen.getByTestId(nome)) };
}
const pronto = async (aba: () => ReturnType<typeof within>) =>
  waitFor(() => expect(aba().getByTestId("editor-falso")).toBeTruthy());
const textoDoBanco = () => docParaParagrafos(banco.rascunho()!.conteudo)[i];

beforeEach(() => {
  banco = new Banco();
  sessionStorage.clear();
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as never;
});
afterEach(() => cleanup());

describe("concorrência entre abas (devolução 1)", () => {
  it("A regenera; B (aberta antes) tenta guardar: B recebe conflito e o texto regenerado fica intacto", async () => {
    banco.salvar("x", {
      conteudo: comTroca("Cláusula 1º - Texto editado antes (fictício)."),
      revisaoBase: 0,
      modeloChave: "seguro_porto",
      hash: hashDados(dados3000),
      dados: dados3000,
    });
    const A = editor("A");
    const B = editor("B");
    await pronto(A.aba);
    await pronto(B.aba);
    // A: Voltar à versão gerada (com confirmação).
    fireEvent.click(A.aba().getByTestId("texto-voltar-gerada"));
    fireEvent.click(
      within(await screen.findByTestId("texto-confirmar-regerar")).getByText(
        "Voltar à versão gerada",
      ),
    );
    await waitFor(() => expect(banco.escritas).toContain("regerar"));
    expect(textoDoBanco()).toBe(caso.paragrafos[i]);
    // B (aba antiga) edita e manda guardar.
    fireEvent.change(B.aba().getByTestId("editor-falso"), {
      target: {
        value: docParaParagrafos(comTroca("Cláusula 1º - Texto velho da aba B (fictício).")).join(
          "\n",
        ),
      },
    });
    fireEvent.click(B.aba().getByTestId("texto-guardar"));
    await waitFor(() => expect(B.aba().getByRole("alert").textContent).toContain(MSG_CONCORRENCIA));
    expect(textoDoBanco()).toBe(caso.paragrafos[i]);
    expect(banco.minutas).toHaveLength(0);
    // Depois de recarregar, B volta a gravar normalmente (sobre o texto novo).
    fireEvent.click(B.aba().getByText("Recarregar"));
    await waitFor(() => expect(B.aba().queryByRole("alert")).toBeNull());
    expect((B.aba().getByTestId("editor-falso") as HTMLTextAreaElement).value).toContain(
      caso.paragrafos[i],
    );
  });

  it("A guarda (vira minuta) e B, aberta antes, não recria rascunho sobre a versão guardada", async () => {
    banco.salvar("x", {
      conteudo: gerado,
      revisaoBase: 0,
      modeloChave: "seguro_porto",
      hash: hashDados(dados3000),
      dados: dados3000,
    });
    const A = editor("A");
    const B = editor("B");
    await pronto(A.aba);
    await pronto(B.aba);
    fireEvent.click(A.aba().getByTestId("texto-guardar"));
    await waitFor(() => expect(banco.minutas).toHaveLength(1));
    fireEvent.click(B.aba().getByTestId("texto-guardar"));
    await waitFor(() => expect(B.aba().getByRole("alert").textContent).toContain(MSG_CONCORRENCIA));
    expect(banco.rascunho()).toBeUndefined();
    expect(banco.minutas).toHaveLength(1);
  });
});

describe("usar versão anterior como base leva os dados DELA (devolução 2)", () => {
  it("rascunho com aluguel 3000, v1 com 2800: usar a v1 mantém o texto antigo, mostra 2800→3000 e exige Conferi", async () => {
    const antigo = comTroca("Cláusula 1º - Texto da versão 1 (fictício).");
    banco.gerarEGuardar(antigo, hashDados(dados2800), dados2800);
    banco.salvar("x", {
      conteudo: comTroca("Cláusula 1º - Texto atual do rascunho (fictício)."),
      revisaoBase: banco.rev(),
      modeloChave: "seguro_porto",
      hash: hashDados(dados3000),
      dados: dados3000,
    });
    const A = editor("A");
    await pronto(A.aba);
    expect(A.aba().queryByTestId("texto-dados-mudaram")).toBeNull();
    const linhaV1 = A.aba()
      .getAllByTestId("texto-versao")
      .find((li) => li.textContent?.startsWith("v1"))!;
    fireEvent.click(within(linhaV1).getByText("Abrir"));
    fireEvent.click(await A.aba().findByText("Usar como base"));
    await waitFor(() =>
      expect(A.aba().getByTestId("texto-dados-mudaram").textContent).toContain(
        "R$ 2.800,00 → R$ 3.000,00",
      ),
    );
    expect((A.aba().getByTestId("editor-falso") as HTMLTextAreaElement).value).toContain(
      "Texto da versão 1",
    );
    // O banco guardou o texto antigo COM os dados dele, sem perder a revisão de concorrência.
    await waitFor(() => expect(banco.rascunho()!.dados.aluguel).toBe("2800"));
    expect(textoDoBanco()).toBe("Cláusula 1º - Texto da versão 1 (fictício).");
    const guardar = A.aba().getByTestId("texto-guardar") as HTMLButtonElement;
    expect(guardar.disabled).toBe(true);
    fireEvent.click(A.aba().getByTestId("texto-conferi"));
    expect(guardar.disabled).toBe(false);
    fireEvent.click(guardar);
    await waitFor(() => expect(banco.minutas).toHaveLength(2));
    expect(A.aba().queryByRole("alert")).toBeNull();
  });
});

describe("histórico real: Gerar e guardar → editar → guardar → reabrir (devolução 3)", () => {
  it("o painel lista v2 (editada) e v1 (gerada) com o texto de cada uma; minuta sem texto só abre o PDF", async () => {
    banco.minuta("anexo", null); // v1 anexada por fora (só PDF)
    banco.gerarEGuardar(gerado, hashDados(dados3000), dados3000); // v2 gerada pelo botão "Gerar e guardar"
    const A = editor("A");
    await pronto(A.aba);
    fireEvent.change(A.aba().getByTestId("editor-falso"), {
      target: {
        value: docParaParagrafos(comTroca("Cláusula 1º - Ajuste na tela (fictício).")).join("\n"),
      },
    });
    fireEvent.click(A.aba().getByTestId("texto-guardar"));
    await waitFor(() => expect(banco.minutas).toHaveLength(3));
    // Reabre o editor (painel novo, lido do banco).
    A.r.unmount();
    const B = editor("B");
    await pronto(B.aba);
    const linhas = B.aba()
      .getAllByTestId("texto-versao")
      .map((li) => li.textContent ?? "");
    expect(linhas[0]).toMatch(/^v3 \(editada\) · guardada como minuta · minuta v3/);
    expect(linhas[1]).toMatch(/^v2 \(gerada\) · guardada como minuta · minuta v2/);
    expect(linhas[2]).toMatch(/^v1 \(anexada\) · só o PDF · minuta v1/);
    expect(linhas[2]).toContain("Abrir PDF");
    expect(linhas[2]).not.toContain("Comparar");
    const linhaV2 = B.aba().getAllByTestId("texto-versao")[1];
    fireEvent.click(within(linhaV2).getByText("Abrir"));
    await waitFor(() =>
      expect(B.aba().getByTestId("texto-leitura").textContent).toContain(caso.paragrafos[i]),
    );
  });
});

describe("somente leitura alcançável depois da Minuta (devolução 4)", () => {
  it("quadro de leitura lista o histórico e não oferece nenhuma ação de escrita", async () => {
    banco.gerarEGuardar(gerado, hashDados(dados3000), dados3000);
    banco.escritas = [];
    render(
      React.createElement(LocacaoTextoLeitura, {
        locacaoId: "loc-ficticia",
        motivo: "Fora da etapa Minuta o texto é somente leitura.",
      }),
    );
    const painel = await screen.findByTestId("texto-versoes");
    expect(painel.textContent).toContain("v1 (gerada)");
    expect(screen.queryByTestId("texto-voltar-gerada")).toBeNull();
    expect(screen.queryByTestId("texto-guardar")).toBeNull();
    expect(screen.queryByText("Usar como base")).toBeNull();
    fireEvent.click(within(painel).getByText("Abrir"));
    await screen.findByTestId("texto-leitura");
    await act(async () => undefined);
    expect(banco.escritas).toEqual([]);
  });
  it("quadro de leitura: Comparar mostra as diferenças da v2 contra a v1 gerada do histórico; Abrir mostra o texto; nada é escrito", async () => {
    // Rodada 3 do revisor: no quadro de leitura "Comparar" abria o texto integral (mesma ação de "Abrir").
    banco.gerarEGuardar(gerado, hashDados(dados3000), dados3000);
    const editado = "Cláusula 1º - Texto editado e guardado (fictício).";
    banco.salvar("x", {
      conteudo: comTroca(editado),
      revisaoBase: banco.rev(),
      modeloChave: "seguro_porto",
      hash: hashDados(dados3000),
      dados: dados3000,
    });
    banco.guardar("x", new Blob(["%PDF"]), "c.pdf", {
      revisaoBase: banco.rev(),
      hashAtual: hashDados(dados3000),
      dadosAtuais: dados3000,
      conferiDados: false,
    });
    banco.escritas = [];
    render(
      React.createElement(LocacaoTextoLeitura, {
        locacaoId: "loc-ficticia",
        motivo: "Na assinatura o texto é somente leitura.",
      }),
    );
    const painel = await screen.findByTestId("texto-versoes");
    const [linhaV2, linhaV1] = within(painel).getAllByTestId("texto-versao");
    expect(linhaV2.textContent).toMatch(/^v2 \(editada\)/);
    // A v1 gerada é a própria referência: não há com o que compará-la.
    expect(within(linhaV1).queryByText("Comparar")).toBeNull();

    fireEvent.click(within(linhaV2).getByText("Comparar"));
    const cmp = await screen.findByTestId("texto-comparacao");
    expect(cmp.textContent).toContain("v2 × v1 (gerada)");
    expect(cmp.textContent).toContain("1 parágrafo(s) diferente(s)");
    expect(cmp.textContent).toContain(editado);
    expect(cmp.textContent).toContain(caso.paragrafos[i]); // o trecho original aparece como retirado
    expect(screen.queryByTestId("texto-leitura")).toBeNull();

    fireEvent.click(within(linhaV2).getByText("Abrir"));
    const leitura = await screen.findByTestId("texto-leitura");
    expect(leitura.textContent).toContain(editado);
    expect(screen.queryByTestId("texto-comparacao")).toBeNull();
    expect(screen.queryByText("Usar como base")).toBeNull();
    await act(async () => undefined);
    expect(banco.escritas).toEqual([]);
  });
  it("editor sem permissão de edição (celular/etapa): sem barra de edição, sem autosave nem guardar", async () => {
    banco.gerarEGuardar(gerado, hashDados(dados3000), dados3000);
    banco.escritas = [];
    const A = editor("A", {
      podeEditar: false,
      motivoLeitura: "No celular o editor é só leitura.",
    });
    await waitFor(() => expect(A.aba().getByTestId("texto-leitura")).toBeTruthy());
    expect(A.aba().queryByTestId("editor-falso")).toBeNull();
    expect(A.aba().queryByTestId("texto-guardar")).toBeNull();
    expect(A.aba().queryByTestId("texto-voltar-gerada")).toBeNull();
    expect(banco.escritas).toEqual([]);
  });
  it.each([
    [
      {
        contratos: true,
        admin: false,
        etapa: "assinatura",
        situacao: "ativa",
        vendoMinutaAtual: false,
      },
      true,
    ],
    [
      {
        contratos: false,
        admin: true,
        etapa: "pos_assinatura",
        situacao: "ativa",
        vendoMinutaAtual: false,
      },
      true,
    ],
    [
      {
        contratos: true,
        admin: false,
        etapa: "minuta",
        situacao: "encerrada",
        vendoMinutaAtual: true,
      },
      true,
    ],
    [
      { contratos: true, admin: false, etapa: "minuta", situacao: "ativa", vendoMinutaAtual: true },
      false,
    ],
    [
      {
        contratos: false,
        admin: false,
        etapa: "assinatura",
        situacao: "ativa",
        vendoMinutaAtual: false,
      },
      false,
    ],
  ])("quem vê o quadro de leitura: %o → %s", (x, esperado) =>
    expect(mostraTextoLeitura(x)).toBe(esperado),
  );
});
