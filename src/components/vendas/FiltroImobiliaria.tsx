// Etiqueta (sigla) e filtro "Imobiliária" da lista de vendas multiunidade (E2b, tópico 6238).
// Só aparecem quando a lista unificada está ligada para a pessoa e ela tem 2+ imobiliárias.
// Texto na tela: sempre "imobiliária".
import { useMemo, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { maisUsadas, type ImobiliariaLista } from "@/lib/vendas-unificada";

/** Acima disso o menu ganha busca e o grupo "Mais usadas por você". */
export const LIMITE_MENU_SIMPLES = 8;

const PALETA = [
  "bg-sky-100 text-sky-800 border-sky-300",
  "bg-pink-100 text-pink-800 border-pink-300",
  "bg-lime-100 text-lime-800 border-lime-300",
  "bg-amber-100 text-amber-800 border-amber-300",
  "bg-violet-100 text-violet-800 border-violet-300",
  "bg-teal-100 text-teal-800 border-teal-300",
  "bg-rose-100 text-rose-800 border-rose-300",
  "bg-indigo-100 text-indigo-800 border-indigo-300",
];

function corDa(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETA[h % PALETA.length];
}

/** Sigla da imobiliária da venda, em cor discreta; o nome completo fica no title. */
export function EtiquetaImobiliaria({
  id,
  sigla,
  nome,
}: {
  id: string;
  sigla: string | null;
  nome?: string | null;
}) {
  return (
    <span
      data-testid="etiqueta-imobiliaria"
      title={nome ?? undefined}
      className={`mr-1.5 inline-flex items-center rounded border px-1.5 text-[10.5px] font-bold leading-[18px] tracking-wide ${corDa(id)}`}
    >
      {sigla || "—"}
    </span>
  );
}

export function FiltroImobiliaria({
  imobiliarias,
  valor,
  onChange,
  uso,
}: {
  imobiliarias: ImobiliariaLista[];
  /** "todas" ou o id da imobiliária. */
  valor: string;
  onChange: (id: string) => void;
  uso: Record<string, number>;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const grande = imobiliarias.length > LIMITE_MENU_SIMPLES;
  const atual = imobiliarias.find((i) => i.id === valor);
  const termo = busca.trim().toLowerCase();
  const filtradas = useMemo(
    () =>
      imobiliarias.filter((i) => !termo || `${i.sigla} ${i.nome}`.toLowerCase().includes(termo)),
    [imobiliarias, termo],
  );
  const recentes = grande && !termo ? maisUsadas(imobiliarias, uso) : [];

  const escolher = (id: string) => {
    onChange(id);
    setAberto(false);
    setBusca("");
  };
  const item = (i: ImobiliariaLista, chave: string) => (
    <button
      key={chave}
      type="button"
      role="option"
      aria-selected={i.id === valor}
      onClick={() => escolher(i.id)}
      className="flex min-h-11 w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent md:min-h-0"
    >
      <EtiquetaImobiliaria id={i.id} sigla={i.sigla} nome={i.nome} />
      <span className="min-w-0 flex-1 truncate">{i.nome}</span>
      {i.id === valor && <Check className="h-4 w-4 shrink-0" aria-hidden />}
    </button>
  );

  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label="Imobiliária"
          data-testid="filtro-imobiliaria"
          className={`justify-between md:w-56 ${atual ? "border-blue-300 bg-blue-50" : ""}`}
        >
          <span className="truncate">
            Imobiliária: <b className="font-semibold">{atual ? atual.sigla : "Todas"}</b>
          </span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] p-1.5">
        {grande && (
          <Input
            autoFocus
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar sigla ou nome da imobiliária…"
            aria-label="Buscar imobiliária"
            className="mb-1.5"
          />
        )}
        <div role="listbox" aria-label="Imobiliárias" className="max-h-64 overflow-auto">
          {!termo && (
            <button
              type="button"
              role="option"
              aria-selected={valor === "todas"}
              onClick={() => escolher("todas")}
              className="flex min-h-11 w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm font-semibold hover:bg-accent md:min-h-0"
            >
              Todas as imobiliárias
              {valor === "todas" && <Check className="h-4 w-4" aria-hidden />}
            </button>
          )}
          {recentes.length > 0 && (
            <>
              <div className="px-2 pb-0.5 pt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                Mais usadas por você
              </div>
              {recentes.map((i) => item(i, `r-${i.id}`))}
            </>
          )}
          {grande && (
            <div className="px-2 pb-0.5 pt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
              Todas ({filtradas.length})
            </div>
          )}
          {filtradas.map((i) => item(i, i.id))}
          {filtradas.length === 0 && (
            <div className="px-2 py-2 text-sm text-muted-foreground">
              Nenhuma imobiliária encontrada
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
