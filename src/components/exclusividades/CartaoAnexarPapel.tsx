// B1 (cartão t_2f8dfddf, Denis 08/12/2026): captação normal que foi para a assinatura no PAPEL. O captador ou o gestor
// anexa o contrato assinado (PDF) com a data de assinatura e a captação é aprovada na hora. Pensado para o celular:
// um campo de data, um botão grande para escolher o PDF e um botão grande para enviar. Se der erro, mostra a saída.
import { useState } from "react";
import { FileCheck2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  bloqueioAnexoPapel,
  mensagemErroPapel,
  type SaidasPapel,
} from "@/lib/captacao-assinado-papel";

export function CartaoAnexarPapel({
  hoje,
  saidas = { podeTrocarClicksign: false, gestor: false },
  onEnviar,
}: {
  /** Hoje em São Paulo (YYYY-MM-DD): limite do campo de data. */
  hoje: string;
  /** O que a pessoa pode usar como saída de um erro (nunca um botão que ela não vê). */
  saidas?: SaidasPapel;
  /** Sobe o PDF e anexa com a data (o banco aprova na mesma transação). Lança em caso de erro. */
  onEnviar: (arquivo: File, data: string) => Promise<void>;
}) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [data, setData] = useState("");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<{ texto: string; saida: string | null } | null>(null);
  const bloqueio = bloqueioAnexoPapel({ arquivo, data, hoje });

  const enviar = async () => {
    if (bloqueio || !arquivo) return;
    setBusy(true);
    setErro(null);
    try {
      await onEnviar(arquivo, data);
    } catch (e: unknown) {
      setErro(mensagemErroPapel(e instanceof Error ? e.message : String(e ?? ""), saidas));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-emerald-300" data-testid="cartao-anexar-papel">
      <CardHeader>
        <CardTitle>Anexar contrato assinado</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          O contrato foi assinado no papel? Envie o PDF com todas as assinaturas e informe a data. A
          captação é aprovada na hora e o gestor é avisado.
        </p>
        <div className="space-y-1">
          <Label htmlFor="papel-data">Data em que o contrato foi assinado *</Label>
          <Input
            id="papel-data"
            type="date"
            required
            max={hoje}
            min="2000-01-01"
            value={data}
            disabled={busy}
            className="h-12 text-base"
            onChange={(e) => setData(e.target.value)}
          />
        </div>
        <label
          className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-md border-2 border-dashed px-4 py-3 text-base font-medium ${busy ? "opacity-50" : "hover:bg-muted"}`}
        >
          {arquivo ? (
            <>
              <FileCheck2 className="h-5 w-5 text-emerald-600" aria-hidden />
              <span className="truncate">{arquivo.name}</span>
            </>
          ) : (
            <>
              <Upload className="h-5 w-5" aria-hidden /> Escolher o PDF assinado
            </>
          )}
          <input
            type="file"
            accept=".pdf,application/pdf"
            aria-label="Escolher o PDF do contrato assinado"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              setArquivo(e.target.files?.[0] ?? null);
              setErro(null);
              e.target.value = "";
            }}
          />
        </label>
        <Button
          className="h-12 w-full text-base"
          disabled={busy || !!bloqueio}
          onClick={() => void enviar()}
          data-testid="enviar-assinado-papel"
        >
          {busy ? "Enviando…" : "Enviar contrato assinado"}
        </Button>
        {bloqueio && !busy && (arquivo || data) && (
          <p className="text-sm text-amber-900" role="status">
            {bloqueio}
          </p>
        )}
        {erro && (
          <div
            role="alert"
            className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <p className="font-medium text-destructive">{erro.texto}</p>
            {erro.saida && <p>{erro.saida}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
