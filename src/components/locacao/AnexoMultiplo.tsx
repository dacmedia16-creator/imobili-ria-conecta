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
  jaAnexados = 0,
  rotuloPrimeiro = "Anexar PDF ou imagem",
  className = "text-xs text-muted-foreground",
}: {
  total: number;
  /** Arquivos ativos que o corretor já tem no item (só o link do cliente usa); entram no mesmo limite. */
  jaAnexados?: number;
  onArquivo: (arquivo: File) => void;
  disabled?: boolean;
  titulo?: string;
  testid: string;
  max?: number;
  rotuloPrimeiro?: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // t_97233feb: no link do cliente, o que o corretor já anexou na ficha ocupa vagas do mesmo limite.
  const ja = Math.max(0, Math.floor(jaAnexados));
  const vagas = Math.max(0, max - ja - total);
  if (ja >= max) {
    return (
      <p
        role="status"
        className="rounded-lg bg-slate-100 p-3 text-sm font-medium text-slate-700"
        data-testid={`${testid}-corretor-completo`}
      >
        O corretor já anexou os {max} arquivos permitidos. Não é preciso enviar mais.
      </p>
    );
  }
  if (vagas <= 0) {
    return (
      <p className={className} data-testid={`${testid}-limite`}>
        Limite de {max} arquivos atingido.
      </p>
    );
  }
  return (
    <div>
      {ja > 0 && (
        <p className="mb-2 text-sm text-slate-700" data-testid={`${testid}-ja-anexados`}>
          O corretor já anexou {ja} {ja === 1 ? "arquivo" : "arquivos"}. Você ainda pode enviar{" "}
          {vagas}.
        </p>
      )}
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
