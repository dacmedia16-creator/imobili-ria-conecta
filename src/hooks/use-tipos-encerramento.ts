import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { buscarTiposEncerramento, type TipoEncerramento } from "@/lib/venda-distrato";

type Vendas = { id: string; status: string | null | undefined }[] | null | undefined;
type Leitura = {
  chave: string;
  mapa: Record<string, TipoEncerramento>;
  erro: boolean;
  carregando: boolean;
};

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
  const [leitura, setLeitura] = useState<Leitura>({
    chave: "",
    mapa: {},
    erro: false,
    carregando: false,
  });
  const [tentativa, setTentativa] = useState(0);
  const repetindo = useRef(false);

  useEffect(() => {
    if (!chave) {
      setLeitura({ chave, mapa: {}, erro: false, carregando: false });
      repetindo.current = false;
      return;
    }
    let cancelado = false;
    let falhou = false;
    // Na retentativa, o aviso e os rótulos comprovados ficam até a resposta assentar.
    setLeitura((anterior) =>
      anterior.chave === chave && anterior.erro
        ? { ...anterior, carregando: true }
        : { chave, mapa: {}, erro: false, carregando: true },
    );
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
      if (!cancelado) {
        // O helper já descarta somente as vendas cujo RPC falhou. Não apague as outras.
        setLeitura({ chave, mapa, erro: falhou, carregando: false });
        repetindo.current = false;
      }
    });
    return () => {
      cancelado = true;
    };
  }, [chave, tentativa]);

  const atual =
    leitura.chave === chave ? leitura : { chave, mapa: {}, erro: false, carregando: false };
  return {
    tipos: atual.mapa,
    erro: atual.erro,
    carregando: atual.carregando,
    tentarDeNovo: () => {
      if (atual.erro && !repetindo.current && !atual.carregando) {
        repetindo.current = true;
        setTentativa((anterior) => anterior + 1);
      }
    },
  };
}

/** Compatibilidade com Financeiro, Relatórios e detalhe de venda: só o mapa. */
export function useTiposEncerramento(vendas: Vendas): Record<string, TipoEncerramento> {
  return useTiposEncerramentoEstado(vendas).tipos;
}
