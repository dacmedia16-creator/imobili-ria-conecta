// Editor rico do texto do contrato (t_adc476cc). TipTap com extensões mínimas: documento, parágrafo, título,
// negrito, quebra de linha, alinhamento e desfazer/refazer. Tudo o mais (itálico, listas, links, imagens, tabelas…)
// fica fora do esquema, então colar do Word vira texto simples + negrito. Carregado só quando o editor abre (lazy).
// O conteúdo entra e sai como JSON do editor; a conversão por lista branca fica em src/lib/locacao-texto.ts.
import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState, Extension, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Button } from "@/components/ui/button";

const CHAVE_TRAVA = new PluginKey("locacao-trava");
/** Meta de transação que libera mudanças nas cláusulas travadas (carregar texto, ou depois da confirmação). */
export const META_CARREGAR = "locacaoCarregar";

/** Atributo "trava" (cadeado) nos parágrafos/títulos e bloqueio de edição até a confirmação. */
function extensaoTrava(opcoes: { liberado: () => boolean; aoBloquear: () => void }) {
  return Extension.create({
    name: "locacaoTrava",
    addGlobalAttributes() {
      return [
        {
          types: ["paragraph", "heading"],
          attributes: {
            trava: {
              default: false,
              parseHTML: (el) => el.getAttribute("data-trava") === "1",
              renderHTML: (attrs) =>
                attrs.trava
                  ? {
                      "data-trava": "1",
                      title: "Texto da seguradora/Loft: mudar pode invalidar a garantia",
                    }
                  : {},
            },
          },
        },
      ];
    },
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: CHAVE_TRAVA,
          filterTransaction(tr, state) {
            if (!tr.docChanged || tr.getMeta(META_CARREGAR) || opcoes.liberado()) return true;
            let toca = false;
            for (const step of tr.steps) {
              step.getMap().forEach((ini, fim) => {
                const a = Math.max(0, Math.min(ini, state.doc.content.size));
                const b = Math.max(a, Math.min(fim, state.doc.content.size));
                state.doc.nodesBetween(
                  a,
                  b === a ? Math.min(a + 1, state.doc.content.size) : b,
                  (no) => {
                    if (no.attrs?.trava) toca = true;
                    return !toca;
                  },
                );
              });
              if (toca) break;
            }
            if (toca) opcoes.aoBloquear();
            return !toca;
          },
        }),
      ];
    },
  });
}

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
    extensions: [
      StarterKit.configure({
        heading: { levels: [2] },
        blockquote: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        listKeymap: false,
        code: false,
        codeBlock: false,
        horizontalRule: false,
        italic: false,
        strike: false,
        underline: false,
        link: false,
      }),
      TextAlign.configure({
        types: ["heading", "paragraph"],
        alignments: ["left", "center", "justify"],
      }),
      extensaoTrava({ liberado: () => liberado.current, aoBloquear: () => bloquear.current() }),
    ],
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
