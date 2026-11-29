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
export function linkPasse(app: string): string {
  // O cookie HttpOnly da Conta MAX emite um passe novo (45 s) ao clicar; não fica em storage.
  // via=adm: a Conta MAX assina no passe que a entrada veio da porta; só assim a trava do ADM vale.
  return `${contaMaxOriginPara()}/bridge/${app}?via=adm`;
}
