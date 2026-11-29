import type { SyntheticEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Pill } from "@/components/visual/base";
import type { SeloVenda } from "@/lib/crm-venda-selo";

// O cartão do quadro abre o lead no clique e pega o arrasto no mousedown/touchstart/Espaço:
// o selo não deixa esses eventos subirem, então clicar nele só abre a venda.
const parar = (e: SyntheticEvent) => e.stopPropagation();

/** Selo da esteira de venda (t_0a1a69a3). Genérico = sem status e sem link. */
export function SeloVendaLead({ selo }: { selo: SeloVenda }) {
  if (selo.tipo === "generico") {
    return (
      <span className="inline-flex max-w-full" data-testid="crm-selo-venda" data-status="">
        <Pill tom="green">{selo.texto}</Pill>
      </span>
    );
  }
  return (
    <Link
      to="/vendas/$id"
      params={{ id: selo.saleId }}
      onClick={parar}
      onMouseDown={parar}
      onPointerDown={parar}
      onTouchStart={parar}
      onKeyDown={parar}
      title={`Abrir a venda — ${selo.texto}`}
      aria-label={`Abrir a venda: ${selo.texto}`}
      data-testid="crm-selo-venda"
      data-status={selo.status}
      className="inline-flex max-w-full rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Pill tom={selo.tom} className="max-w-full cursor-pointer hover:brightness-95">
        <span className="truncate">{selo.texto}</span>
      </Pill>
    </Link>
  );
}
