import { useCallback, useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { listContractDeadlineAlerts } from "@/lib/contrato-avisos.functions";
import {
  avisoDoPrazo,
  hojeSaoPaulo,
  textoSelo,
  type AvisoPrazo,
  type LinhaPrazo,
} from "@/lib/contrato-aviso-prazo";

/**
 * F3 do contrato do corretor (spec t_3fcef02a §9; cartão t_64a1823a): faixa e selo de vencimento do
 * prazo final na tela Usuários. Só 60%/70% com prazo final preenchido: 1º aviso 60 dias antes, 2º aviso
 * 30 dias antes e vermelho quando vencido. Dia de São Paulo, recalculado a cada minuto (virada do dia
 * sem recarregar). Só lê quando `habilitado` (quem tem a permissão de criar usuário); senão nem chama.
 * Nenhum envio externo.
 */
export function useAvisosPrazoContrato(habilitado: boolean) {
  const listar = useServerFn(listContractDeadlineAlerts);
  const [linhas, setLinhas] = useState<LinhaPrazo[]>([]);
  // "tentando" = nova tentativa após erro: o aviso de erro fica na tela com progresso até a resposta.
  const [status, setStatus] = useState<"carregando" | "ok" | "erro" | "tentando">("carregando");
  const [hoje, setHoje] = useState(() => hojeSaoPaulo());
  const seq = useRef(0);

  const recarregar = useCallback(async () => {
    if (!habilitado) return;
    const atual = ++seq.current;
    setStatus((s) => (s === "erro" || s === "tentando" ? "tentando" : s));
    try {
      const r = await listar();
      if (atual !== seq.current) return; // só a leitura mais recente vale
      setLinhas(r.linhas);
      setStatus("ok");
    } catch {
      if (atual !== seq.current) return;
      setLinhas([]);
      setStatus("erro");
    }
  }, [habilitado, listar]);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  useEffect(() => {
    if (!habilitado) return;
    const t = setInterval(() => setHoje(hojeSaoPaulo()), 60_000);
    return () => clearInterval(t);
  }, [habilitado]);

  const porPessoa = new Map(linhas.map((l) => [l.user_id, l]));
  const avisoDe = (userId: string): { aviso: AvisoPrazo; texto: string } | null => {
    if (!habilitado || status !== "ok") return null;
    const l = porPessoa.get(userId);
    if (!l) return null;
    const aviso = avisoDoPrazo(l.percentual, l.prazo_final, hoje);
    return aviso ? { aviso, texto: textoSelo(aviso, l.prazo_final, hoje) } : null;
  };
  return { habilitado, status, linhas, hoje, recarregar, avisoDe };
}

export type AvisosPrazoContrato = ReturnType<typeof useAvisosPrazoContrato>;
