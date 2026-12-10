/**
 * Metas 2027 · Acompanhar — lista "Todos os corretores" (fatia F4, cartão t_6bad9a1f; SPEC t_b487d1eb §5, §8, §10 F4;
 * maquete aprovada por Denis em 10/12/2026). Uma lista só, do mais atrasado ao mais adiantado pela comissão, com busca
 * por nome. Nenhuma conta aqui: ordem e busca vêm de acompanhar.ts (F2: ordenarTodos / buscarPorNome) e os números de
 * acompanharGrupo. Quem aparece é o que o banco devolveu para quem olha (diretoria: todos; gestor/TL: só a equipe).
 * A busca mora no componente pai (Acompanhar.tsx) para continuar igual quando a pessoa volta do corretor.
 */
import { useId, type ReactNode } from "react";
import { Search, Users } from "lucide-react";
import { buscarPorNome, ordenarTodos, type AcompanharPessoa } from "@/lib/metas-2027/acompanhar";
import { EmptyState } from "@/components/visual/base";

/** Uma linha da lista: a pessoa (números de acompanharGrupo), o nome e o id do grupo (equipe ou "Sem equipe"). */
export type LinhaTodos = { pessoa: AcompanharPessoa; equipe: string; grupoId: string };

/** Texto do item: equipe + se a meta foi ajustada (mesmas frases da maquete). */
function marcaTodos(p: AcompanharPessoa, equipe: string): string {
  const meta = p.semMeta
    ? "sem meta"
    : p.ajustado
      ? "meta ajustada pela imobiliária"
      : "sem ajuste: usa a meta dele";
  return `${equipe} · ${meta}`;
}

export function ListaTodos({
  linhas,
  busca,
  setBusca,
  renderItem,
}: {
  linhas: readonly LinhaTodos[];
  busca: string;
  setBusca: (t: string) => void;
  /** Desenha o item; `marca` = "Equipe · sem ajuste: usa a meta dele" / "… · meta ajustada pela imobiliária". */
  renderItem: (l: LinhaTodos, marca: string) => ReactNode;
}) {
  const idBusca = useId();
  const ordenadas = ordenarTodos(
    linhas.map((l) => ({ ...l, nome: l.pessoa.nome, cartoes: l.pessoa.cartoes })),
  );
  const achadas = buscarPorNome(ordenadas, busca);
  return (
    <div className="space-y-2" data-testid="acomp-todos">
      <label htmlFor={idBusca} className="sr-only">
        Buscar corretor pelo nome
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          id={idBusca}
          type="search"
          inputMode="search"
          autoComplete="off"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar corretor pelo nome"
          data-testid="acomp-todos-busca"
          className="min-h-11 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-base shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <p className="px-1 text-xs text-muted-foreground" data-testid="acomp-todos-ordem">
        Ordem: do mais atrasado para o mais adiantado (pela comissão). Quem não tem meta de comissão
        fica no fim.
      </p>
      {linhas.length === 0 ? (
        <div data-testid="acomp-todos-vazio">
          <EmptyState icon={Users}>Nenhum corretor para mostrar.</EmptyState>
        </div>
      ) : achadas.length === 0 ? (
        <div data-testid="acomp-todos-nenhum">
          <EmptyState
            icon={Search}
            action={
              <button
                type="button"
                className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-primary hover:bg-muted"
                data-testid="acomp-todos-limpar"
                onClick={() => setBusca("")}
              >
                Limpar busca
              </button>
            }
          >
            Nenhum corretor encontrado.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2" role="list" aria-label="Todos os corretores">
          {achadas.map((l) => (
            <div role="listitem" key={l.pessoa.userId}>
              {renderItem(l, marcaTodos(l.pessoa, l.equipe))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
