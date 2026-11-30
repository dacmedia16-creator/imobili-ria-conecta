import { contaMaxLoginUrl, contaMaxOriginPara } from "@/lib/dominios";

// Destinos permitidos em código: nunca aceitar URL vinda do parâmetro da página.
export const SISTEMAS_PORTA = [
  { id: "adm", nome: "Sistema ADM MAX", icon: "/hub/app/adm.svg", path: "/dashboard" },
  {
    id: "estudo",
    nome: "Estudo de Mercado MAX",
    icon: "/hub/app/estudo.svg",
    app: "estudo-mercado-max",
    modulo: "estudo",
  },
  {
    id: "visita",
    nome: "Visita MAX",
    icon: "/hub/app/visita.svg",
    app: "visita-max",
    modulo: "visita",
  },
  { id: "salas", nome: "Reserva de salas", icon: "/hub/app/adm.svg", path: "/reservas-salas" },
  {
    id: "academia",
    nome: "Academia MAX",
    icon: "/hub/app/academia.svg",
    app: "academia-max",
    modulo: "academia",
  },
  {
    id: "sessenta",
    nome: "60 Dias MAX",
    icon: "/hub/app/60dias.svg",
    app: "sessenta-dias-max",
    modulo: "sessenta",
  },
  { id: "recruta", nome: "Recruta MAX", icon: "/hub/app/recruta.svg" },
  { id: "locacao", nome: "Locação MAX", icon: "/hub/app/locacao.svg" },
] as const;
export type DestinoPorta = "estudo" | "visita" | "salas";
export function destinoSeguro(value: unknown): DestinoPorta | null {
  return value === "estudo" || value === "visita" || value === "salas" ? value : null;
}
/** t_4d48d7b6: destino=... só destaca o cartão em "Meus sistemas"; nunca abre o sistema sozinho. */
export function cartaoEmDestaque(id: string, destino: unknown): boolean {
  const seguro = destinoSeguro(destino);
  return seguro !== null && seguro === id;
}
export function linkEntrada(destino?: DestinoPorta): string {
  const app = import.meta.env.VITE_HOMOLOG_ONLY === "true" ? "adm-max-homolog" : "adm-max";
  return contaMaxLoginUrl(app, destino ? `/meus-sistemas?destino=${destino}` : "/meus-sistemas");
}
type SistemaPorta = (typeof SISTEMAS_PORTA)[number];

/**
 * Regra ÚNICA de disponibilidade dos cartões de "Meus sistemas" (e dos atalhos do menu lateral).
 * Sistemas com módulo: só ligados na imobiliária (`ligados === null` = ainda não deu para saber →
 * indisponível). Reserva de salas: chave própria. ADM: sempre. Sem destino: nunca ("Em breve").
 */
export function sistemaDisponivel(
  s: SistemaPorta,
  ligados: ReadonlySet<string> | null,
  salas: boolean,
): boolean {
  if (s.id === "salas") return salas;
  if ("modulo" in s) return ligados?.has(s.modulo) === true;
  return Boolean("path" in s && s.path);
}

/** t_84e7b953 (Denis 30/11): atalhos do menu lateral logo abaixo de "Meus sistemas", nesta ordem. */
const ATALHOS_MENU = [
  { id: "estudo", label: "Estudo de Mercado" },
  { id: "visita", label: "Visita MAX" },
  { id: "academia", label: "Academia" },
] as const;
export type AtalhoSistema = { id: string; label: string; icon: string; href: string | null };

/** href = passe da Conta MAX (mesma aba, via=adm) quando disponível; null = desabilitado "em breve". */
export function atalhosSistemasMenu(ligados: ReadonlySet<string> | null): AtalhoSistema[] {
  return ATALHOS_MENU.map(({ id, label }) => {
    const s = SISTEMAS_PORTA.find((x) => x.id === id)!;
    const href = "app" in s && sistemaDisponivel(s, ligados, false) ? linkPasse(s.app) : null;
    return { id, label, icon: s.icon, href };
  });
}

export function linkPasse(app: string): string {
  // O cookie HttpOnly da Conta MAX emite um passe novo (45 s) ao clicar; não fica em storage.
  // via=adm: a Conta MAX assina no passe que a entrada veio da porta; só assim a trava do ADM vale.
  return `${contaMaxOriginPara()}/bridge/${app}?via=adm`;
}
