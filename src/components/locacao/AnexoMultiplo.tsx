// Botão de anexo de campo com vários arquivos (até MAX_ARQUIVOS_DOC): o primeiro arquivo por botão grande, depois
// "+ Incluir outro arquivo"; no limite o botão some e aparece o aviso. Usado na ficha do corretor e no link do cliente.
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { MAX_ARQUIVOS_DOC } from "@/lib/locacao";

export function AnexoMultiplo({
  total,
  onArquivo,
  disabled,
  titulo,
  testid,
  max = MAX_ARQUIVOS_DOC,
  rotuloPrimeiro = "Anexar PDF ou imagem",
  className = "text-xs text-muted-foreground",
}: {
  total: number;
  onArquivo: (arquivo: File) => void;
  disabled?: boolean;
  titulo?: string;
  testid: string;
  max?: number;
  rotuloPrimeiro?: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  if (total >= max) {
    return (
      <p className={className} data-testid={`${testid}-limite`}>
        Limite de {max} arquivos atingido.
      </p>
    );
  }
  return (
    <div>
      <input
        ref={ref}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid={`${testid}-input`}
        accept=".pdf,.jpg,.jpeg,.png,.webp"
        disabled={disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onArquivo(f);
        }}
      />
      <Button
        type="button"
        variant="outline"
        className="h-11 w-full justify-center text-base font-semibold sm:w-auto"
        data-testid={`${testid}-botao`}
        disabled={disabled}
        title={titulo}
        onClick={() => ref.current?.click()}
      >
        {total > 0 ? "+ Incluir outro arquivo" : rotuloPrimeiro}
      </Button>
    </div>
  );
}
