// Aviso discreto no Início para o ADMIN da imobiliária sem código RE/MAX (Denis 29/11, tópico 6238, t_7faf9125).
// Fecha no X só nesta sessão do navegador; volta na próxima enquanto a imobiliária continuar sem código.
// Corretor (sem papel admin) nem chega a consultar: a RPC remax_site_offices_get também é só para admin.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Building2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { loadRemaxOffices } from "@/lib/remax-offices";
import {
  AVISO_REMAX_TEXTO,
  avisoRemaxKey,
  deveMostrarAvisoRemax,
} from "@/lib/remax-offices-cadastro";

const db = supabase as unknown as SupabaseClient;

function lerFechado(userId: string): boolean {
  try {
    return window.sessionStorage.getItem(avisoRemaxKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function AvisoRemaxOffices({
  isAdmin,
  userId,
}: {
  isAdmin: boolean;
  userId: string | null;
}) {
  const [codes, setCodes] = useState<number[] | null>(null);
  const [fechado, setFechado] = useState(true);

  useEffect(() => {
    if (!isAdmin || !userId) return;
    let vivo = true;
    setFechado(lerFechado(userId));
    // Falha de leitura = não mostra (aviso não pode atrapalhar o Início).
    loadRemaxOffices(db)
      .then((c) => vivo && setCodes(c))
      .catch(() => vivo && setCodes(null));
    return () => {
      vivo = false;
    };
  }, [isAdmin, userId]);

  if (!userId || !deveMostrarAvisoRemax({ isAdmin, codes, fechado })) return null;

  const fechar = () => {
    try {
      window.sessionStorage.setItem(avisoRemaxKey(userId), "1");
    } catch {
      /* sem storage: só some até recarregar */
    }
    setFechado(true);
  };

  return (
    <div
      role="status"
      data-testid="aviso-remax-offices"
      className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100"
    >
      <Building2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        {AVISO_REMAX_TEXTO}{" "}
        <Link to="/admin/dados-imobiliaria" className="font-medium underline underline-offset-2">
          Ir para Dados da imobiliária
        </Link>
      </p>
      <button
        type="button"
        onClick={fechar}
        aria-label="Fechar aviso"
        className="-m-1 shrink-0 rounded-md p-1 text-amber-900/70 hover:bg-amber-100 hover:text-amber-900 dark:text-amber-100/70 dark:hover:bg-amber-900/40"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
