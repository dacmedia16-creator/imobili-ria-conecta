import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { exclusiveEnabled } from "@/lib/exclusive-captures-db";
import { destinoForaDaCarreira } from "@/lib/minha-imobiliaria/acesso";
import type { RouterAuth } from "@/lib/route-access";

/**
 * beforeLoad de /minha-carreira (t_3fb22707, D1 de Denis 07/12/2026). Separado da rota para o teste executar.
 * - Sem login: /dashboard (como antes).
 * - Admin/super_admin PURO: /minha-imobiliaria. Quem acumula admin com corretor/gestor/TL fica (vê a Gestão Diária).
 * - Módulo de captação desligado: /dashboard (como antes).
 * O Meu Plano 2027 (/minha-carreira/plano, inclusive a visão da equipe) continua com a guarda dele.
 */
export async function guardaMinhaCarreira({ context }: { context: { auth: RouterAuth } }) {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw redirect({ to: "/dashboard" });
  const acesso = await context.auth.getAccess();
  const destino = acesso ? destinoForaDaCarreira(acesso.roles) : null;
  if (destino) throw redirect({ to: destino });
  if (!(await exclusiveEnabled())) throw redirect({ to: "/dashboard" });
}
