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

/**
 * Contagem + volta. `voltar(automatico)` é a única porta (botão, prazo e item do menu da conta); chamadas
 * repetidas enquanto uma está em curso não disparam outra (o `voltarDoLider` do AuthProvider também junta).
 */
export function useEntradaLider(entrada: OperationalImpersonation | null) {
  const { voltarDoLider } = useAuth();
  const [agora, setAgora] = useState(() => Date.now());
  const [voltando, setVoltando] = useState(false);
  const venceuTentada = useRef<string | null>(null);
  const restante = entrada ? liderRestanteMs(entrada, agora) : 0;

  const voltar = useCallback(
    async (automatico: boolean) => {
      setVoltando(true);
      const r = await voltarDoLider();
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
      setVoltando(false);
      toast.error(r.mensagem);
    },
    [voltarDoLider],
  );

  // Relógio: só acorda quando o texto muda (1×/min) e ao voltar para a aba (timers de aba oculta atrasam).
  useEffect(() => {
    if (!entrada) return;
    const espera = proximaMudancaMs(liderRestanteMs(entrada, Date.now()));
    const t = espera === null ? null : window.setTimeout(() => setAgora(Date.now()), espera);
    const aoVoltar = () => setAgora(Date.now());
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    return () => {
      if (t !== null) window.clearTimeout(t);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [entrada, agora]);

  // Prazo: uma tentativa automática por entrada; se falhar, a faixa fica com o botão para tentar de novo.
  useEffect(() => {
    if (!entrada || restante > 0 || venceuTentada.current === entrada.auditId) return;
    venceuTentada.current = entrada.auditId;
    void voltar(true);
  }, [entrada, restante, voltar]);

  return { restante, voltando, voltar: () => void voltar(false) };
}

type Props = {
  entrada: OperationalImpersonation;
  restante: number;
  voltando: boolean;
  onVoltar: () => void;
};

const ROTULO = "Voltar para minha conta";

/** Faixa fixa do topo (computador e celular). No celular: 2 linhas, botão de largura toda (≥ 44 px). */
export function FaixaEntrarComo({ entrada, restante, voltando, onVoltar }: Props) {
  return (
    <div
      role="status"
      data-testid="faixa-entrar-como"
      className="fixed inset-x-0 top-0 z-[100] flex h-[calc(5.75rem+env(safe-area-inset-top))] flex-col justify-center gap-1.5 bg-[#7f1d1d] px-3 pt-[env(safe-area-inset-top)] text-sm font-semibold text-white shadow-lg md:h-[calc(3rem+env(safe-area-inset-top))] md:flex-row md:items-center md:gap-3 md:px-4 print:hidden"
    >
      {/* Computador (maquete): "Você está como [nome] — restam N min  [Voltar para minha conta]" numa linha.
          Celular: nome e tempo na 1ª linha, botão de largura toda na 2ª. */}
      <span className="flex min-w-0 items-center justify-center gap-2">
        <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" data-testid="faixa-entrar-como-texto">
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
        <span>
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
