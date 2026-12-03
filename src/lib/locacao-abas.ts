import type { ContextoLocacao } from "./locacao";

type Ctx = Pick<ContextoLocacao, "admin" | "papeis">;

/**
 * t_5cf46658 (Denis 03/12): "Regras e papéis" só para o administrador (admin/super_admin = ctx.admin).
 * A gerência que não é admin (staff) deixa de ver. Só visibilidade da aba: a RPC continua decidindo quem grava.
 */
export const veAbaRegrasLocacao = (ctx: Ctx) => ctx.admin;

/** "Modelos de contrato": administrador ou quem tem o papel contratos ("contratos pode ver"). */
export const veAbaModelosLocacao = (ctx: Ctx) => ctx.admin || ctx.papeis.includes("contratos");

/**
 * Aba inicial da tela de Locação (Denis 03/12: "abrir a tela de Locação já na Esteira"), inclusive para gestora,
 * contratos e vistoria. Quem é só Financeiro não vê a Esteira e continua abrindo em Financeiro.
 */
export const abaInicialLocacao = (soFinanceiro: boolean) =>
  soFinanceiro ? "financeiro" : "esteira";

/** Abas da tela de Locação (valores aceitos em `?aba=`). */
export const ABAS_LOCACAO = [
  "minhas",
  "gestora",
  "contratos",
  "pos",
  "comissao",
  "financeiro",
  "esteira",
  "visao",
  "regras",
  "modelos",
] as const;
export type AbaLocacao = (typeof ABAS_LOCACAO)[number];

/**
 * t_a130c38d (Denis 03/12): a aba fica no endereço (`/locacoes?aba=…`). O menu lateral leva para `/locacoes`
 * sem `?aba=`, então clicar em "Locação" sempre volta para a aba inicial (Esteira; Financeiro p/ só-Financeiro).
 * Valor desconhecido vira `undefined` (aba inicial).
 */
export function abaLocacao(v: unknown): AbaLocacao | undefined {
  return (ABAS_LOCACAO as readonly unknown[]).includes(v) ? (v as AbaLocacao) : undefined;
}
