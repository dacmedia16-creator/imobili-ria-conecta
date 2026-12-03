import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import {
  carregarMinhasUnidades,
  mostrarSeletor,
  trocarUnidade,
  unidadeAtual,
  type TrocaDeps,
  type Unidade,
} from "@/lib/unidade-ativa";

/**
 * Seletor de unidade (Fase 3 multiunidade, t_bd292506). Não renderiza NADA para quem tem 1 unidade.
 * A troca é feita pelo banco (trocar_unidade, registrada) e a página recarrega na unidade nova.
 */
export function SeletorUnidade({
  userId,
  emContextoPlataforma,
  carregar = carregarMinhasUnidades,
  deps,
}: {
  userId: string | null;
  emContextoPlataforma: boolean;
  carregar?: () => Promise<Unidade[]>;
  deps?: TrocaDeps;
}) {
  const [unidades, setUnidades] = useState<Unidade[]>([]);
  const [trocando, setTrocando] = useState(false);

  useEffect(() => {
    let vivo = true;
    if (!userId || emContextoPlataforma) {
      setUnidades([]);
      return;
    }
    void carregar().then((u) => {
      if (vivo) setUnidades(u);
    });
    return () => {
      vivo = false;
    };
  }, [userId, emContextoPlataforma, carregar]);

  if (!userId || !mostrarSeletor(unidades, { emContextoPlataforma })) return null;
  const atual = unidadeAtual(unidades);

  const aoEscolher = async (orgId: string) => {
    if (!orgId || orgId === atual?.id || trocando) return;
    setTrocando(true);
    try {
      await trocarUnidade(userId, orgId, deps);
    } catch (e) {
      toast.error(errorMessage(e, "Não foi possível trocar de unidade."));
      setTrocando(false);
    }
  };

  return (
    <div data-testid="seletor-unidade" className="border-b border-white/10 px-5 py-3 text-white">
      <p className="flex items-center gap-1.5 text-xs text-white/80">
        <Building2 className="h-3.5 w-3.5" aria-hidden />
        Unidade atual
      </p>
      {/* Nome inteiro em texto (a caixa de escolha corta nomes longos). */}
      <p
        data-testid="unidade-atual-nome"
        className="mb-1.5 break-words text-sm font-semibold leading-snug"
      >
        {atual?.nome ?? "Nenhuma escolhida"}
      </p>
      <label htmlFor="seletor-unidade" className="sr-only">
        Trocar de unidade
      </label>
      <select
        id="seletor-unidade"
        aria-label="Trocar de unidade"
        className="w-full rounded-md border border-white/30 bg-[#0b1a44] px-2 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
        value={atual?.id ?? ""}
        disabled={trocando}
        onChange={(e) => void aoEscolher(e.target.value)}
      >
        {!atual && <option value="">Escolha a unidade</option>}
        {unidades.map((u) => (
          <option key={u.id} value={u.id}>
            {u.nome}
            {u.origem ? " (origem)" : ""}
          </option>
        ))}
      </select>
      {trocando && (
        <p role="status" className="mt-1 text-xs text-white/80">
          Trocando de unidade…
        </p>
      )}
    </div>
  );
}
