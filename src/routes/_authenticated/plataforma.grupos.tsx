// Grupos de imobiliárias (multiunidade, t_f96ddf5a). Só o dono da plataforma: rota guardada por
// guardPlatformRoute, servidor com assertPlatformAdmin e banco conferindo auth.uid() de novo.
// Uma imobiliária fica em no máximo um grupo. Só imobiliárias do mesmo grupo podem ter a 2ª unidade
// liberada (Usuários da plataforma → Unidades). Retirar do grupo nunca apaga liberações: se alguém
// depende do grupo, a tela mostra quantos e o banco barra até Denis revogar a 2ª unidade dessas pessoas.
import { createFileRoute } from "@tanstack/react-router";
import { guardPlatformRoute } from "./plataforma.imobiliarias";
import { GruposImobiliarias } from "@/components/platform/GruposImobiliarias";

export const Route = createFileRoute("/_authenticated/plataforma/grupos")({
  head: () => ({ meta: [{ title: "Grupos de imobiliárias" }] }),
  beforeLoad: guardPlatformRoute,
  component: GruposImobiliarias,
});
