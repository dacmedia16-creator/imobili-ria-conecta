// PR4b da SPEC t_9394be96 (item 6 / seção 6, ADR 5), cartão t_0d0024f6.
// Visitas COMPROVADAS (Visita Prova) × DECLARADAS (diário): duas fontes diferentes, mostradas lado a lado e NUNCA
// somadas. O contrato da RPC visitas_resumo_periodo não tem total geral, e este módulo também não calcula nenhum.
import type { AppRole } from "./auth";

export const TITULO_BLOCO_VISITAS = "Visitas";
export const TITULO_COMPROVADAS = "Visitas comprovadas (Visita Prova)";
export const TITULO_DECLARADAS = "Visitas declaradas (diário)";
export const AVISO_FONTES = "Fontes diferentes. Não se somam.";
export const ERRO_VISITAS =
  "Não foi possível carregar o resumo de visitas. Os números não foram exibidos para não mostrar valores errados.";

export const INFO_COMPROVADAS =
  "Fichas do Visita Prova ligadas a uma captação, pelo dia da visita (horário de São Paulo). Completas = pesquisa " +
  "respondida inteira; parciais = finalizadas parcialmente.";
export const INFO_DECLARADAS =
  'O que os corretores registraram no Diário de atividades (Minha carreira) no período. O tipo antigo "Visita" ' +
  "não entra.";

/** Quem vê o bloco (matriz SPEC 9.1): admin/super_admin/financeiro = imobiliária; gestor/TL = equipe que lidera. */
export const PAPEIS_BLOCO_VISITAS: readonly AppRole[] = [
  "admin",
  "super_admin",
  "financeiro",
  "gestor",
  "team_leader",
];

export const podeVerBlocoVisitas = (roles: readonly AppRole[]) =>
  roles.some((r) => PAPEIS_BLOCO_VISITAS.includes(r));

export type VisitasComprovadas = { total_fichas: number; completas: number; parciais: number };
export type VisitasDeclaradas = { v1: number; v2: number; visita_comprador: number };
/** Contrato da RPC (ADR 5): exatamente estas duas chaves, sem total geral. */
export type VisitasResumo = { comprovadas: VisitasComprovadas; declaradas: VisitasDeclaradas };

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Lê a resposta da RPC. Qualquer formato inesperado vira null (a tela mostra o erro, nunca zero inventado).
 * Só copia as chaves do contrato: se o banco um dia mandar um total, ele não chega à tela.
 */
export function lerVisitasResumo(dados: unknown): VisitasResumo | null {
  if (!dados || typeof dados !== "object") return null;
  const d = dados as Record<string, unknown>;
  const c = d.comprovadas as Record<string, unknown> | undefined;
  const e = d.declaradas as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object" || !e || typeof e !== "object") return null;
  const total_fichas = num(c.total_fichas);
  const completas = num(c.completas);
  const parciais = num(c.parciais);
  const v1 = num(e.v1);
  const v2 = num(e.v2);
  const visita_comprador = num(e.visita_comprador);
  if (
    total_fichas === null ||
    completas === null ||
    parciais === null ||
    v1 === null ||
    v2 === null ||
    visita_comprador === null
  ) {
    return null;
  }
  return {
    comprovadas: { total_fichas, completas, parciais },
    declaradas: { v1, v2, visita_comprador },
  };
}

/** Linhas de cada cartão (rótulo + número). Cada cartão só mostra a própria fonte. */
export const linhasComprovadas = (c: VisitasComprovadas) => [
  { rotulo: "Fichas", valor: c.total_fichas },
  { rotulo: "Completas", valor: c.completas },
  { rotulo: "Finalizadas parcialmente", valor: c.parciais },
];

export const linhasDeclaradas = (d: VisitasDeclaradas) => [
  { rotulo: "V1", valor: d.v1 },
  { rotulo: "V2", valor: d.v2 },
  { rotulo: "Visita com comprador", valor: d.visita_comprador },
];
