// @vitest-environment jsdom
// t_adc476cc — o editor TipTap de verdade (sem tela): extensões mínimas, cadeado nas cláusulas travadas
// (item 21: só edita depois da confirmação) e "cola do Word" reduzida a texto simples + negrito. Dados fictícios.
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { docParaEditor, editorParaDoc, paragrafosParaDoc, validarDoc } from "@/lib/locacao-texto";
import { modeloPadrao } from "@/lib/locacao-modelos";
import { casoContrato } from "@/lib/__fixtures__/locacao-contrato-casos";
import { META_CARREGAR, extensoesEditorTexto } from "./locacao-editor-extensoes";

let editores: Editor[] = [];
afterEach(() => {
  editores.forEach((e) => e.destroy());
  editores = [];
});

function criar(conteudo: unknown, liberado = false) {
  const aoBloquear = vi.fn();
  const estado = { liberado };
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: extensoesEditorTexto({ liberado: () => estado.liberado, aoBloquear }),
    content: conteudo as never,
  });
  editores.push(editor);
  return { editor, aoBloquear, estado };
}

/** Posição (dentro do texto) do parágrafo de índice `i`. */
function posParagrafo(editor: Editor, i: number) {
  let pos = -1;
  let n = 0;
  editor.state.doc.forEach((_no, offset) => {
    if (n++ === i) pos = offset + 1;
  });
  return pos;
}

describe("editor TipTap do texto do contrato", () => {
  const c = casoContrato("seguro_porto");
  const doc = paragrafosParaDoc(c.paragrafos, modeloPadrao("seguro_porto"));
  const iTrava = doc.paragrafos.findIndex((p) => p.trava);
  const iComum = doc.paragrafos.findIndex((p, i) => !p.trava && i > 3);

  it("carrega o texto gerado sem perder nada (ida e volta pelo editor real)", () => {
    const { editor } = criar(docParaEditor(doc));
    const volta = editorParaDoc(editor.getJSON());
    expect(volta.paragrafos.map((p) => p.trechos.map((x) => x.t).join(""))).toEqual(
      c.paragrafos.filter((p) => p.trim()),
    );
    expect(volta.paragrafos.filter((p) => p.trava).length).toBe(
      doc.paragrafos.filter((p) => p.trava).length,
    );
    expect(validarDoc(volta)).toEqual([]);
  });

  it("parágrafo comum: edita e negrita normalmente", () => {
    const { editor, aoBloquear } = criar(docParaEditor(doc));
    const p = posParagrafo(editor, iComum);
    editor
      .chain()
      .setTextSelection({ from: p, to: p + 5 })
      .toggleBold()
      .insertContentAt(p + 5, " (fictício)")
      .run();
    const d = editorParaDoc(editor.getJSON());
    expect(d.paragrafos[iComum].trechos.some((x) => x.n)).toBe(true);
    expect(d.paragrafos[iComum].trechos.map((x) => x.t).join("")).toContain("(fictício)");
    expect(aoBloquear).not.toHaveBeenCalled();
  });

  it("cláusula travada: digitar é bloqueado e pede confirmação; depois de liberar, edita", () => {
    const { editor, aoBloquear, estado } = criar(docParaEditor(doc));
    const antes = editor.getJSON();
    const p = posParagrafo(editor, iTrava);
    editor.commands.insertContentAt(p + 2, "MUDANÇA");
    expect(aoBloquear).toHaveBeenCalled();
    expect(editor.getJSON()).toEqual(antes);
    estado.liberado = true;
    editor.commands.insertContentAt(p + 2, "MUDANÇA");
    expect(JSON.stringify(editor.getJSON())).toContain("MUDANÇA");
  });

  it("carregar conteúdo de fora (voltar à gerada) não é bloqueado pela trava", () => {
    const { editor, aoBloquear } = criar(docParaEditor(doc));
    editor
      .chain()
      .setMeta(META_CARREGAR, true)
      .setContent(docParaEditor(paragrafosParaDoc(["Texto novo fictício."])) as never)
      .run();
    expect(aoBloquear).not.toHaveBeenCalled();
    expect(editor.getText()).toBe("Texto novo fictício.");
  });

  it("colar do Word: itálico, sublinhado, cor, lista, tabela, imagem e script viram texto simples + negrito", () => {
    // jsdom não tem ClipboardEvent (só o navegador); o ProseMirror só precisa criar o evento.
    if (typeof globalThis.ClipboardEvent === "undefined")
      (globalThis as Record<string, unknown>).ClipboardEvent = class extends Event {
        clipboardData = null;
      };
    const { editor } = criar(docParaEditor(paragrafosParaDoc(["Início."])));
    editor.commands.focus("end");
    editor.view.pasteHTML(
      '<p style="color:red"><b>Forte</b> <i>itálico</i> <u>sub</u> <a href="https://x">link</a></p>' +
        "<ul><li>item da lista</li></ul><table><tr><td>célula</td></tr></table>" +
        '<img src="x.png"><script>alert(1)</script><h1>Título grande</h1>',
    );
    const d = editorParaDoc(editor.getJSON());
    expect(validarDoc(d)).toEqual([]);
    const json = JSON.stringify(editor.getJSON());
    for (const proibido of [
      "italic",
      "underline",
      "link",
      "bulletList",
      "listItem",
      "table",
      "image",
      "script",
    ])
      expect(json, proibido).not.toContain(`"${proibido}"`);
    const todos = d.paragrafos.flatMap((p) => p.trechos);
    expect(todos.find((x) => x.t.includes("Forte"))?.n).toBe(true);
    const texto = d.paragrafos.map((p) => p.trechos.map((x) => x.t).join("")).join("\n");
    for (const t of ["itálico", "sub", "link", "item da lista", "célula", "Título grande"])
      expect(texto).toContain(t);
    expect(texto).not.toContain("alert(1)");
  });

  it("alinhamento e título pelo editor viram campos da lista branca", () => {
    const { editor } = criar(docParaEditor(paragrafosParaDoc(["Um.", "Dois."])));
    editor
      .chain()
      .setTextSelection(2)
      .setTextAlign("center")
      .setTextSelection(posParagrafo(editor, 1))
      .toggleHeading({ level: 2 })
      .run();
    const d = editorParaDoc(editor.getJSON());
    expect(d.paragrafos[0]).toMatchObject({ tipo: "p", al: "centro" });
    expect(d.paragrafos[1]).toMatchObject({ tipo: "titulo" });
  });
});
