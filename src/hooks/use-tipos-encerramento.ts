import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { buscarTiposEncerramento, type TipoEncerramento } from "@/lib/venda-distrato";

type Vendas = { id: string; status: string | null | undefined }[] | null | undefined;
type Leitura = { chave: string; mapa: Record<string, TipoEncerramento>; erro: boolean };

/** Consulta somente as vendas canceladas. O helper mantém a regra existente; aqui observamos
 * o erro da RPC antes de ele ser convertido em mapa vazio (uma resposta null da RLS NÃO é erro). */
export function useTiposEncerramentoEstado(vendas: Vendas) {
  const chave = useMemo(
    () =>
      (vendas ?? [])
        .filter((v) => v.status === "cancelada")
        .map((v) => v.id)
        .sort()
        .join(","),
    [vendas],
  );
  const [leitura, setLeitura] = useState<Leitura>({ chave: "", mapa: {}, erro: false });
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    if (!chave) {
      setLeitura({ chave, mapa: {}, erro: false });
      return;
    }
    let cancelado = false;
    let falhou = false;
    setLeitura({ chave, mapa: {}, erro: false });
    buscarTiposEncerramento(
      async (fn, args) => {
        try {
          const resposta = await supabase.rpc(fn, args);
          if (resposta.error) falhou = true;
          return resposta;
        } catch (erro) {
          falhou = true;
          throw erro;
        }
      },
      chave.split(",").map((id) => ({ id, status: "cancelada" })),
    ).then((mapa) => {
      if (!cancelado) setLeitura({ chave, mapa: falhou ? {} : mapa, erro: falhou });
    });
    return () => {
      cancelado = true;
    };
  }, [chave, tentativa]);

  const atual = leitura.chave === chave ? leitura : { chave, mapa: {}, erro: false };
  return {
    tipos: atual.mapa,
    erro: atual.erro,
    tentarDeNovo: () => setTentativa((anterior) => anterior + 1),
  };
}

/** Compatibilidade com Financeiro, Relatórios e detalhe de venda: só o mapa. */
export function useTiposEncerramento(vendas: Vendas): Record<string, TipoEncerramento> {
  return useTiposEncerramentoEstado(vendas).tipos;
}
