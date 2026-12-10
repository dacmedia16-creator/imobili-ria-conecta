import { createFileRoute, redirect } from "@tanstack/react-router";

// Antigo "Metas 2027 · Imobiliária" (cartão t_69d29df6). Decisão de Denis P2 (10/12/2026, F5 do cartão t_dee500c4;
// SPEC t_b487d1eb §3 decisão 1): o item saiu do menu e o link antigo cai na aba Acompanhar do menu único "Metas 2027".
// O layout _authenticated confere o login antes; a guarda de /painel-metas confere o papel depois do redirecionamento.
// O componente PainelMetasImobiliaria NÃO foi apagado (continua no repositório e compilando).
export const Route = createFileRoute("/_authenticated/painel-metas-imobiliaria")({
  beforeLoad: () => {
    throw redirect({ to: "/painel-metas", search: { v: "acompanhar" } });
  },
});
