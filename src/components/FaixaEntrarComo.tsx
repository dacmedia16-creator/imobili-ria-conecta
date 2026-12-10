/**
 * F5 — faixa fixa da entrada de LÍDER (gestor/TL) — SPEC t_00bd5f3c §5, §7 e maquete.
 *
 * "Você está como [nome] — Voltar para minha conta", com contagem regressiva dos 30 minutos fixos (Q5).
 *  - "Voltar para minha conta" chama a volta real (`voltarDoLider` → `voltarDaEntradaLider`, cookie HttpOnly),
 *    sem senha;
 *  - ao chegar a 30 min, volta sozinha e, já na conta do líder, mostra "Passou de 30 minutos. Você voltou
 *    para a sua conta." (o servidor já vence a entrada por conta própria: aqui é só a tela);
 *  - depois de voltar, recarrega a página: nenhum dado do corretor fica na memória da tela.
 * A plataforma não passa por aqui (a faixa dela continua a mesma no AppShell).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldAlert, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import {
  MSG_PASSOU_30_MIN,
  liderRestanteMs,
  proximaMudancaMs,
  textoRestante,
  type OperationalImpersonation,
} from "@/lib/user-impersonation";

/** Marca da aba (valor fixo "1", sem id, nome ou token) para mostrar o aviso depois da recarga. */
export const AVISO_30_MIN_KEY = "adm-max:entrar-como-voltou-30min";
export const DESTINO_DEPOIS_DE_VOLTAR = "/dashboard";

/** Navegação com recarga (objeto para os testes trocarem; no app, sempre `location.assign`). */
export const navegacaoFaixa = {
  recarregar: (url: string) => window.location.assign(url),
};

function sessaoDaAba(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Lê e apaga a marca do aviso (uma vez por volta automática). */
export function consumirAviso30Min(): boolean {
  const s = sessaoDaAba();
  try {
    if (s?.getItem(AVISO_30_MIN_KEY) !== "1") return false;
    s.removeItem(AVISO_30_MIN_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Temporizadores da faixa (objeto para os testes poderem conferir; no app, os do navegador). */
export const relogio = {
  agendar: (f: () => void, ms: number) => window.setTimeout(f, ms),
  cancelar: (t: number) => window.clearTimeout(t),
};

/**
 * Contagem + volta. `voltar(automatico)` é a única porta (botão, prazo e item do menu da conta) e leva a
 * ENTRADA DESTA ABA (a que a faixa mostra): nunca o slot compartilhado do localStorage. Chamadas repetidas
 * enquanto uma está em curso não disparam outra (o `voltarDoLider` do AuthProvider também junta).
 * Prazo = vencimento canônico do servidor (`expiresAt` da reserva): um temporizador próprio dispara a volta
 * no instante exato do vencimento, sem depender de foco; foco/visibilidade só reconferem (aba suspensa).
 */
export function useEntradaLider(entrada: OperationalImpersonation | null) {
  const { voltarDoLider } = useAuth();
  const [agora, setAgora] = useState(() => Date.now());
  const [voltando, setVoltando] = useState(false);
  const venceuTentada = useRef<string | null>(null);
  const restante = entrada ? liderRestanteMs(entrada, agora) : 0;

  const voltar = useCallback(
    async (alvo: OperationalImpersonation, automatico: boolean) => {
      setVoltando(true);
      const r = await voltarDoLider(alvo);
      if (r.ok) {
        if (automatico) {
          try {
            sessaoDaAba()?.setItem(AVISO_30_MIN_KEY, "1");
          } catch {
            /* sem armazenamento da aba: volta sem o aviso */
          }
        }
        navegacaoFaixa.recarregar(DESTINO_DEPOIS_DE_VOLTAR);
        return;
      }
      // Falha (rede/servidor): nada de sucesso; o botão volta a ficar disponível para tentar de novo.
      setVoltando(false);
      toast.error(r.mensagem);
    },
    [voltarDoLider],
  );

  // Prazo: uma tentativa automática por entrada; se falhar, a faixa fica com o botão para tentar de novo.
  const vencer = useCallback(
    (alvo: OperationalImpersonation) => {
      if (venceuTentada.current === alvo.auditId) return;
      venceuTentada.current = alvo.auditId;
      setAgora(Date.now());
      void voltar(alvo, true);
    },
    [voltar],
  );

  // Temporizador do vencimento (instante exato) + reconferência ao voltar para a aba.
  useEffect(() => {
    if (!entrada) return;
    // A hora da contagem é a de agora, não a de quando a casca montou (a entrada chega depois).
    setAgora(Date.now());
    const falta = liderRestanteMs(entrada, Date.now());
    if (falta <= 0) {
      vencer(entrada);
      return;
    }
    // Confere de novo ao disparar: se o temporizador acordar antes do vencimento, agenda o que falta.
    let t = 0;
    const conferir = () => {
      const f = liderRestanteMs(entrada, Date.now());
      if (f <= 0) vencer(entrada);
      else t = relogio.agendar(conferir, f);
    };
    t = relogio.agendar(conferir, falta);
    const aoVoltar = () => {
      if (liderRestanteMs(entrada, Date.now()) <= 0) vencer(entrada);
      else setAgora(Date.now());
    };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      relogio.cancelar(t);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [entrada, vencer]);

  // Contagem: só acorda quando o texto muda (1×/min).
  useEffect(() => {
    if (!entrada) return;
    const espera = proximaMudancaMs(liderRestanteMs(entrada, Date.now()));
    if (espera === null) return;
    const t = relogio.agendar(() => setAgora(Date.now()), espera);
    return () => relogio.cancelar(t);
  }, [entrada, agora]);

  return {
    restante,
    voltando,
    voltar: () => {
      if (entrada) void voltar(entrada, false);
    },
  };
}

/**
 * Altura real da faixa do topo (o nome inteiro pode quebrar em mais linhas no celular). Publicada em
 * `--faixa-lider-h` para o cabeçalho, a gaveta e o conteúdo descerem exatamente o mesmo tanto.
 */
function useAlturaFaixa() {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const raiz = document.documentElement;
    const medir = () => {
      // Sem layout (altura 0): fica o valor padrão do CSS.
      if (el.offsetHeight > 0) raiz.style.setProperty("--faixa-lider-h", `${el.offsetHeight}px`);
    };
    medir();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
    ro?.observe(el);
    window.addEventListener("resize", medir);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", medir);
      raiz.style.removeProperty("--faixa-lider-h");
    };
  }, []);
  return ref;
}

type Props = {
  entrada: OperationalImpersonation;
  restante: number;
  voltando: boolean;
  onVoltar: () => void;
};

const ROTULO = "Voltar para minha conta";

/**
 * Faixa fixa do topo (computador e celular). O nome aparece INTEIRO (quebra de linha, nunca reticências);
 * no celular o botão vem embaixo, com largura toda (≥ 44 px). A altura acompanha o conteúdo.
 */
export function FaixaEntrarComo({ entrada, restante, voltando, onVoltar }: Props) {
  const ref = useAlturaFaixa();
  return (
    <div
      ref={ref}
      role="status"
      data-testid="faixa-entrar-como"
      className="fixed inset-x-0 top-0 z-[100] flex min-h-[calc(5.75rem+env(safe-area-inset-top))] flex-col justify-center gap-1.5 bg-[#7f1d1d] px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-sm font-semibold text-white shadow-lg md:min-h-[calc(3rem+env(safe-area-inset-top))] md:flex-row md:items-center md:gap-3 md:px-4 md:py-0 md:pt-[env(safe-area-inset-top)] print:hidden"
    >
      {/* Computador (maquete): "Você está como [nome] — restam N min  [Voltar para minha conta]" numa linha.
          Celular: nome inteiro (quebra se precisar) e tempo em cima, botão de largura toda embaixo. */}
      <span className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center">
        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
        <span
          className="min-w-0 break-words [overflow-wrap:anywhere]"
          data-testid="faixa-entrar-como-texto"
        >
          Você está como <span className="underline">{entrada.targetName || "esta pessoa"}</span>
        </span>
        <span className="shrink-0 font-normal">—</span>
        <span
          className="shrink-0 text-xs font-normal opacity-90"
          data-testid="faixa-entrar-como-tempo"
        >
          {textoRestante(restante)}
        </span>
      </span>
      <Button
        size="sm"
        variant="secondary"
        className="min-h-11 w-full shrink-0 touch-manipulation bg-white text-[#7f1d1d] hover:bg-red-50 md:w-auto"
        disabled={voltando}
        onClick={onVoltar}
        data-testid="faixa-entrar-como-voltar"
      >
        <Undo2 className="h-4 w-4" aria-hidden />
        {voltando ? "Voltando…" : ROTULO}
      </Button>
    </div>
  );
}

/** A mesma faixa no topo da gaveta do celular. */
export function FaixaEntrarComoGaveta({ entrada, restante, voltando, onVoltar }: Props) {
  return (
    <div
      role="status"
      data-testid="faixa-entrar-como-gaveta"
      className="flex flex-col gap-2 bg-[#7f1d1d] px-4 py-3 pr-10 text-sm font-semibold text-white"
    >
      <span className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 break-words [overflow-wrap:anywhere]">
          Você está como {entrada.targetName || "esta pessoa"}
          <span className="block text-xs font-normal opacity-90">{textoRestante(restante)}</span>
        </span>
      </span>
      <Button
        size="sm"
        variant="secondary"
        className="min-h-11 w-full touch-manipulation bg-white text-[#7f1d1d] hover:bg-red-50"
        disabled={voltando}
        onClick={onVoltar}
        data-testid="faixa-entrar-como-gaveta-voltar"
      >
        <Undo2 className="h-4 w-4" aria-hidden />
        {voltando ? "Voltando…" : ROTULO}
      </Button>
    </div>
  );
}

/** Aviso depois da volta automática (já na conta do líder). */
export function AvisoVoltou30Min() {
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    if (consumirAviso30Min()) setAberto(true);
  }, []);
  if (!aberto) return null;
  return (
    <div
      role="alert"
      data-testid="aviso-voltou-30min"
      className="mb-4 flex flex-col gap-3 rounded-lg border border-orange-700 bg-orange-50 p-4 text-sm text-orange-950 sm:flex-row sm:items-center sm:justify-between print:hidden"
    >
      <span>
        <b>{MSG_PASSOU_30_MIN.split(". ")[0]}.</b> {MSG_PASSOU_30_MIN.split(". ")[1]}
      </span>
      <Button className="min-h-11 shrink-0" onClick={() => setAberto(false)}>
        Ok
      </Button>
    </div>
  );
}
