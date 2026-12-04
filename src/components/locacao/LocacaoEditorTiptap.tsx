// Editor rico do texto do contrato (t_adc476cc). TipTap com extensões mínimas: documento, parágrafo, título,
// negrito, quebra de linha, alinhamento e desfazer/refazer. Tudo o mais (itálico, listas, links, imagens, tabelas…)
// fica fora do esquema, então colar do Word vira texto simples + negrito. Carregado só quando o editor abre (lazy).
// O conteúdo entra e sai como JSON do editor; a conversão por lista branca fica em src/lib/locacao-texto.ts.
import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { Button } from "@/components/ui/button";
import { META_CARREGAR, extensoesEditorTexto } from "./locacao-editor-extensoes";

export function EditorTextoTiptap({
  conteudo,
  versaoConteudo,
  editavel,
  travaLiberada,
  aoMudar,
  aoBloquearTrava,
}: {
  /** JSON do editor (docParaEditor). */
  conteudo: unknown;
  /** Muda quando o conteúdo deve ser recarregado de fora (abrir, voltar à gerada, usar versão como base). */
  versaoConteudo: number;
  editavel: boolean;
  travaLiberada: boolean;
  aoMudar: (json: unknown) => void;
  aoBloquearTrava: () => void;
}) {
  const liberado = useRef(travaLiberada);
  liberado.current = travaLiberada;
  const bloquear = useRef(aoBloquearTrava);
  bloquear.current = aoBloquearTrava;
  const mudar = useRef(aoMudar);
  mudar.current = aoMudar;
  const editor = useEditor({
    immediatelyRender: false,
    editable: editavel,
    extensions: extensoesEditorTexto({
      liberado: () => liberado.current,
      aoBloquear: () => bloquear.current(),
    }),
    content: conteudo as never,
    editorProps: {
      attributes: {
        class:
          "min-h-[420px] max-h-[70vh] overflow-y-auto rounded-md border bg-background p-4 text-sm leading-relaxed outline-none " +
          "[&_p]:my-2 [&_h2]:my-3 [&_h2]:font-bold [&_h2]:underline [&_[data-trava]]:rounded [&_[data-trava]]:bg-amber-50 " +
          "[&_[data-trava]]:px-1 [&_[data-trava]]:before:content-['🔒_'] dark:[&_[data-trava]]:bg-amber-950/40",
        "aria-label": "Texto do contrato",
        "data-testid": "editor-texto-contrato",
      },
    },
    onUpdate: ({ editor: e }) => mudar.current(e.getJSON()),
  });
  // Conteúdo novo vindo de fora: troca sem passar pela trava e sem entrar no desfazer.
  useEffect(() => {
    if (!editor) return;
    editor
      .chain()
      .setMeta(META_CARREGAR, true)
      .setMeta("addToHistory", false)
      .setContent(conteudo as never, { emitUpdate: false })
      .run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, versaoConteudo]);
  useEffect(() => {
    editor?.setEditable(editavel, false);
  }, [editor, editavel]);
  if (!editor) return <p className="text-sm">Carregando editor…</p>;
  return (
    <div className="space-y-2">
      {editavel && <BarraFerramentas editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function BarraFerramentas({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      negrito: e.isActive("bold"),
      titulo: e.isActive("heading"),
      esquerda: e.isActive({ textAlign: "left" }),
      centro: e.isActive({ textAlign: "center" }),
      justificado: e.isActive({ textAlign: "justify" }),
      desfazer: e.can().undo(),
      refazer: e.can().redo(),
    }),
  });
  const b = (
    rotulo: string,
    ativo: boolean,
    acao: () => void,
    desabilitado = false,
    title?: string,
  ) => (
    <Button
      type="button"
      size="sm"
      variant={ativo ? "default" : "outline"}
      aria-pressed={ativo}
      disabled={desabilitado}
      title={title ?? rotulo}
      onClick={acao}
    >
      {rotulo}
    </Button>
  );
  return (
    // Rola na horizontal em tela estreita.
    <div role="toolbar" aria-label="Formatação" className="flex gap-1 overflow-x-auto pb-1">
      {b(
        "Negrito",
        s.negrito,
        () => editor.chain().focus().toggleBold().run(),
        false,
        "Negrito (Ctrl+B)",
      )}
      {b("Título", s.titulo, () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
      {b("Esquerda", s.esquerda, () => editor.chain().focus().toggleTextAlign("left").run())}
      {b("Centro", s.centro, () => editor.chain().focus().toggleTextAlign("center").run())}
      {b("Justificado", s.justificado, () =>
        editor.chain().focus().toggleTextAlign("justify").run(),
      )}
      {b(
        "Desfazer",
        false,
        () => editor.chain().focus().undo().run(),
        !s.desfazer,
        "Desfazer (Ctrl+Z)",
      )}
      {b(
        "Refazer",
        false,
        () => editor.chain().focus().redo().run(),
        !s.refazer,
        "Refazer (Ctrl+Shift+Z)",
      )}
      <span className="self-center whitespace-nowrap pl-2 text-xs text-muted-foreground">
        Quebra de linha: Shift+Enter · Localizar: Ctrl+F
      </span>
    </div>
  );
}

export default EditorTextoTiptap;
