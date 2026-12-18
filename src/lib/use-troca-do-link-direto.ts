/**
 * Lista multiunidade, E3 (tópico 6238): link direto /vendas/$id de venda de OUTRA imobiliária da pessoa.
 * Com a chave ligada, o banco deixa LER a venda (E1b), mas agir exige a sessão na imobiliária dona. Este hook faz a
 * mesma troca da lista (abrirVendaDeOutraImobiliaria) uma vez só e recarrega na venda. Chave desligada, 1 imobiliária,
 * sem vínculo ou imobiliária atual não confirmada: não faz nada (tela e erro de hoje).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { carregarMinhasUnidades, unidadeAtual } from "@/lib/unidade-ativa";
import { carregarEstadoUnificada } from "@/lib/vendas-unificada";
import {
  abrirVendaDeOutraImobiliaria,
  jaTentou,
  lerEApagarAviso,
  limparTentativa,
  podeTrocarParaVenda,
  textoFalhaAbrir,
} from "@/lib/abrir-venda-outra-imobiliaria";

/** Devolve true enquanto a troca está em andamento (a tela não deve mostrar nem agir na venda nesse intervalo). */
export function useTrocaDoLinkDireto(
  venda: { id: string; organization_id?: string | null } | null,
): boolean {
  const { user } = useAuth();
  const [trocando, setTrocando] = useState(false);
  const avisoLido = useRef(false);
  const uid = user?.id ?? null;
  const vendaId = venda?.id ?? null;
  const org = venda?.organization_id ?? null;

  useEffect(() => {
    if (avisoLido.current || typeof window === "undefined") return;
    avisoLido.current = true;
    let sessao: Storage | null = null;
    try {
      sessao = window.sessionStorage;
    } catch {
      sessao = null;
    }
    const aviso = lerEApagarAviso(sessao);
    if (aviso) toast.success(aviso);
  }, []);

  useEffect(() => {
    if (!uid || !vendaId || !org) return;
    let cancelado = false;
    void (async () => {
      const estado = await carregarEstadoUnificada();
      if (cancelado || !estado.ativa) return;
      const unidades = await carregarMinhasUnidades();
      if (cancelado) return;
      let sessao: Storage | null = null;
      try {
        sessao = window.sessionStorage;
      } catch {
        sessao = null;
      }
      const atual = unidadeAtual(unidades);
      if (atual && atual.id === org) {
        limparTentativa(sessao);
        return;
      }
      if (!podeTrocarParaVenda(unidades, org)) return; // sem vínculo/atual desconhecida: tela de hoje
      const nome =
        estado.imobiliarias.find((i) => i.id === org)?.nome ??
        unidades.find((u) => u.id === org)?.nome ??
        "imobiliária";
      if (jaTentou(sessao, vendaId, org)) {
        // Já trocamos uma vez e a sessão continua em outra imobiliária: não repete (sem loop de recarga).
        limparTentativa(sessao);
        toast.error(textoFalhaAbrir(nome));
        return;
      }
      setTrocando(true);
      const r = await abrirVendaDeOutraImobiliaria({
        uid,
        vendaId,
        orgDestino: org,
        nomeDestino: nome,
        unidades,
      });
      if (!r.ok) {
        setTrocando(false);
        toast.error(r.mensagem);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [uid, vendaId, org]);

  return trocando;
}
