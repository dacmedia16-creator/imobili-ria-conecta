// Extensões do editor do texto do contrato (t_adc476cc). Mínimas: documento, parágrafo, título, negrito, quebra de
// linha, alinhamento e desfazer/refazer. Itálico, listas, links, imagens, tabelas etc. ficam FORA do esquema, então
// colar do Word vira texto simples + negrito. A extensão "locacaoTrava" põe o cadeado nas cláusulas travadas
// (texto exigido pela seguradora/Loft) e bloqueia a edição delas até a confirmação na tela.
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { Plugin, PluginKey } from "@tiptap/pm/state";

const CHAVE_TRAVA = new PluginKey("locacao-trava");
/** Meta de transação que libera mudanças nas cláusulas travadas (carregar texto de fora). */
export const META_CARREGAR = "locacaoCarregar";

export function extensaoTrava(opcoes: { liberado: () => boolean; aoBloquear: () => void }) {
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
            const tam = state.doc.content.size;
            let toca = false;
            for (const step of tr.steps) {
              step.getMap().forEach((ini, fim) => {
                const a = Math.max(0, Math.min(ini, tam));
                const b = Math.max(a, Math.min(fim, tam));
                state.doc.nodesBetween(a, b === a ? Math.min(a + 1, tam) : b, (no) => {
                  if (no.attrs?.trava) toca = true;
                  return !toca;
                });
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

export function extensoesEditorTexto(opcoes: { liberado: () => boolean; aoBloquear: () => void }) {
  return [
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
    extensaoTrava(opcoes),
  ];
}
