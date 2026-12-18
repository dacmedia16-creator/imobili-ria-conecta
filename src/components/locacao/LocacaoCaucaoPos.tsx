// Pós-assinatura da caução (t_1700b91e): comprovante do depósito e termo de caução assinado.
// Esses 2 itens saíram da Documentação; aqui o corretor anexa/remove (mesmo fluxo de documentos de antes).
import { Paperclip, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { abrirDocumento, anexarDocumento, removerDocumento } from "@/lib/locacao-db";
import { ITENS_CAUCAO_POS, type LocacaoDetalhe as Detalhe } from "@/lib/locacao";

export function LocacaoCaucaoPos({
  d,
  busy,
  rodar,
  editavel,
}: {
  d: Detalhe;
  busy: boolean;
  rodar: (fn: () => Promise<unknown>, ok: string) => Promise<void>;
  editavel: boolean;
}) {
  if (d.garantia !== "caucao") return null;
  return (
    <Card data-testid="locacao-caucao-pos">
      <CardHeader className="pb-1">
        <CardTitle className="text-sm">Caução — documentos do depósito</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {ITENS_CAUCAO_POS.map((item) => {
          const anexos = d.documentos.filter((x) => x.item === item);
          return (
            <div
              key={item}
              className="rounded-md border p-2 text-sm"
              data-testid="locacao-caucao-pos-item"
            >
              <div className="flex items-start gap-2">
                <span aria-hidden>{anexos.length ? "✅" : "⬜"}</span>
                <span className="min-w-0 flex-1">{item}</span>
                {editavel && (
                  <label className="inline-flex h-11 cursor-pointer items-center gap-1 text-primary">
                    <Paperclip className="h-4 w-4" />
                    <span>anexar</span>
                    <input
                      type="file"
                      className="sr-only"
                      aria-label={`Anexar ${item}`}
                      accept=".pdf,image/*"
                      disabled={busy}
                      onChange={(e) => {
                        const arq = e.target.files?.[0];
                        e.target.value = "";
                        if (!arq) return;
                        void rodar(() => anexarDocumento(d.id, item, arq), `Anexado: ${item}`);
                      }}
                    />
                  </label>
                )}
              </div>
              {anexos.map((a) => (
                <div key={a.id} className="mt-1 flex items-center gap-2 pl-6 text-xs">
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left underline"
                    onClick={() => void abrirDocumento(a.id)}
                  >
                    {a.nomeArquivo}
                  </button>
                  {editavel && (
                    <button
                      type="button"
                      aria-label={`Remover ${a.nomeArquivo}`}
                      className="p-2 text-destructive"
                      disabled={busy}
                      onClick={() =>
                        void rodar(() => removerDocumento(a.id, d.id), "Documento removido")
                      }
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
