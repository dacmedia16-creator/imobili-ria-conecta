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
