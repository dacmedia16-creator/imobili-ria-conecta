import { useRef, useState } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Ícone "i" com texto de ajuda curto (Denis 29/11, t_4dff2cda). No computador abre ao passar o mouse;
 * no celular abre ao tocar e fecha ao tocar fora. Popover (e não Tooltip) porque tooltip não abre no toque.
 */
export function AjudaInfo({ texto, className }: { texto: string; className?: string }) {
  const [aberto, setAberto] = useState(false);
  // Aberto pelo mouse: o clique depois do hover mantém aberto em vez de fechar.
  const peloMouse = useRef(false);
  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="O que é isto?"
          data-testid="ajuda-info"
          className={cn(
            "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full align-middle text-muted-foreground/70 transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          onPointerEnter={(e) => {
            if (e.pointerType !== "mouse") return;
            peloMouse.current = true;
            setAberto(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "mouse") return;
            peloMouse.current = false;
            setAberto(false);
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setAberto((v) => (peloMouse.current ? true : !v));
          }}
        >
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        className="w-64 max-w-[calc(100vw-2rem)] p-2.5 text-xs leading-snug"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {texto}
      </PopoverContent>
    </Popover>
  );
}
