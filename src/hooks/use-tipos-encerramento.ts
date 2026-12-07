import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { buscarTiposEncerramento, type TipoEncerramento } from "@/lib/venda-distrato";

/**
 * Tipo de encerramento (distrato × cancelamento) das vendas CANCELADAS recebidas (PR4a, t_abacb0b6).
 * Só consulta as canceladas; a RLS decide o que quem está logado vê. Falha = mapa vazio = "Cancelada" (fail-closed).
 */
export function useTiposEncerramento(
  vendas: { id: string; status: string | null | undefined }[] | null | undefined,
): Record<string, TipoEncerramento> {
  const chave = useMemo(
    () =>
      (vendas ?? [])
        .filter((v) => v.status === "cancelada")
        .map((v) => v.id)
        .sort()
        .join(","),
    [vendas],
  );
  const [mapa, setMapa] = useState<Record<string, TipoEncerramento>>({});
  useEffect(() => {
    if (!chave) {
      setMapa({});
      return;
    }
    let cancelado = false;
    buscarTiposEncerramento(
      (fn, args) => supabase.rpc(fn, args),
      chave.split(",").map((id) => ({ id, status: "cancelada" })),
    )
      .then((m) => {
        if (!cancelado) setMapa(m);
      })
      .catch(() => {
        if (!cancelado) setMapa({});
      });
    return () => {
      cancelado = true;
    };
  }, [chave]);
  return mapa;
}
