/**
 * F6 — aviso "Disponível só na sua conta. [Voltar para minha conta]" (SPEC t_00bd5f3c §5 item 4, §7, maquete).
 *
 * Mostrado no lugar de senha, e-mail e telefone quando a sessão é "como outro". A tela só orienta: o banco (F2) e
 * o servidor (F3) recusam a mudança mesmo se alguém chamar a API direto.
 *
 * "Voltar para minha conta" usa a MESMA volta da faixa:
 *  - líder (gestor/TL): `voltarDoLider` do AuthProvider (credencial HttpOnly, sem senha) → recarrega no Início;
 *  - plataforma: encerra a auditoria + restore (como o "Voltar à plataforma" da faixa) → Painel da plataforma.
 * Fora do AuthProvider (/trocar-senha, /redefinir-senha) chama as mesmas funções da tela diretamente.
 */
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Lock, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuthOpcional } from "@/lib/auth";
import {
  BLOQUEIO_BOTAO,
  BLOQUEIO_TEXTO,
  BLOQUEIO_TITULO,
  entradaComoOutro,
} from "@/lib/bloqueio-como-outro";
import { voltarDaEntradaLiderNaTela } from "@/lib/entrar-como-tela";
import { PLATFORM_PANEL_PATH } from "@/lib/platform-context";
import {
  IMPERSONATION_EVENT,
  writeOperationalImpersonation,
  type OperationalImpersonation,
} from "@/lib/user-impersonation";
import {
  endOperationalImpersonation,
  restoreOperationalImpersonation,
  voltarDaEntradaLider,
  MSG_LIDER,
} from "@/lib/user-impersonation.functions";
import { DESTINO_DEPOIS_DE_VOLTAR, navegacaoFaixa } from "@/components/FaixaEntrarComo";

const MSG_PLATAFORMA = "Não foi possível voltar à conta da plataforma.";

/** Volta para a conta de quem entrou. Nunca lança; em falha mostra o erro e libera o botão. */
export function useVoltarParaMinhaConta(entrada: OperationalImpersonation | null) {
  const auth = useAuthOpcional();
  const voltarLiderFn = useServerFn(voltarDaEntradaLider);
  const endFn = useServerFn(endOperationalImpersonation);
  const restoreFn = useServerFn(restoreOperationalImpersonation);
  const [voltando, setVoltando] = useState(false);

  const voltar = useCallback(async () => {
    if (!entrada || voltando) return;
    setVoltando(true);
    if (entrada.modo === "lider") {
      const r = auth
        ? await auth.voltarDoLider(entrada)
        : await voltarDaEntradaLiderNaTela(
            { auditId: entrada.auditId, actorUserId: entrada.actorUserId },
            { supabase, voltar: voltarLiderFn },
          ).catch(() => ({ ok: false as const, mensagem: MSG_LIDER.voltar }));
      if (r.ok) {
        navegacaoFaixa.recarregar(DESTINO_DEPOIS_DE_VOLTAR);
        return;
      }
      setVoltando(false);
      toast.error(r.mensagem);
      return;
    }
    // Plataforma: o mesmo caminho do "Voltar à plataforma" da faixa (encerra a auditoria e restaura).
    try {
      await endFn({ data: { auditId: entrada.auditId } });
    } catch {
      /* a auditoria também fecha no restore */
    }
    try {
      if (auth) await auth.restoreSuperAdmin();
      else {
        const r = (await restoreFn({ data: { auditId: entrada.auditId } })) as {
          tokenHash: string;
        };
        const { error } = await supabase.auth.verifyOtp({
          token_hash: r.tokenHash,
          type: "magiclink",
        });
        if (error) throw error;
        writeOperationalImpersonation(null);
      }
      navegacaoFaixa.recarregar(PLATFORM_PANEL_PATH);
    } catch {
      setVoltando(false);
      toast.error(MSG_PLATAFORMA);
    }
  }, [auth, entrada, voltando, voltarLiderFn, endFn, restoreFn]);

  return { voltar, voltando };
}

/**
 * Para páginas FORA do AuthProvider (/trocar-senha, /redefinir-senha): lê a sessão do navegador e diz se ela é
 * "como outro". `undefined` = ainda lendo (a página não mostra o formulário antes de saber).
 */
export function useComoOutroForaDoShell(): OperationalImpersonation | null | undefined {
  const [entrada, setEntrada] = useState<OperationalImpersonation | null | undefined>(undefined);
  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      const { data } = await supabase.auth.getSession();
      if (vivo) setEntrada(entradaComoOutro(data.session));
    };
    void ler();
    const { data: sub } = supabase.auth.onAuthStateChange(() => void ler());
    window.addEventListener(IMPERSONATION_EVENT, ler);
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
      window.removeEventListener(IMPERSONATION_EVENT, ler);
    };
  }, []);
  return entrada;
}

/** Na hora de gravar: a sessão atual é "como outro"? (reconfere, não confia no que a tela mostrou). */
export async function sessaoAtualComoOutro(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  return entradaComoOutro(data.session) !== null;
}

/** Caixa do bloqueio (maquete): título, orientação e o botão de volta (≥ 44 px, largura toda no celular). */
export function BloqueioComoOutro({
  entrada,
  id,
  className = "",
}: {
  entrada: OperationalImpersonation;
  /** id para o `aria-describedby` dos campos bloqueados. */
  id?: string;
  className?: string;
}) {
  const { voltar, voltando } = useVoltarParaMinhaConta(entrada);
  return (
    <div
      id={id}
      role="note"
      data-testid="bloqueio-como-outro"
      className={`flex flex-col gap-3 rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100 ${className}`}
    >
      <span className="flex items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          <b>{BLOQUEIO_TITULO}</b> {BLOQUEIO_TEXTO}
        </span>
      </span>
      <Button
        type="button"
        className="min-h-11 w-full shrink-0 touch-manipulation sm:w-auto"
        disabled={voltando}
        onClick={() => void voltar()}
        data-testid="bloqueio-como-outro-voltar"
      >
        <Undo2 className="h-4 w-4" aria-hidden />
        {voltando ? "Voltando…" : BLOQUEIO_BOTAO}
      </Button>
    </div>
  );
}
