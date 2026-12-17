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
  "arquivadas",
  "encerradas",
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

/** O que decide quais abas a pessoa vê (mesmas condições dos `TabsTrigger` da tela). */
export type VisaoAbasLocacao = Pick<
  ContextoLocacao,
  "admin" | "papeis" | "gerencia" | "veComissao"
> & {
  soFinanceiro: boolean;
};

/**
 * A pessoa vê a aba na barra? Espelha as condições dos `TabsTrigger` de locacoes.index.tsx
 * (t_a130c38d, revisão: `?aba=` não pode abrir aba escondida).
 */
export function veAbaLocacao(aba: AbaLocacao, v: VisaoAbasLocacao): boolean {
  const vePapel = (p: "gestora" | "contratos" | "vistoria") => v.papeis.includes(p) || v.gerencia;
  switch (aba) {
    case "esteira":
    case "minhas":
    case "visao":
    case "arquivadas":
    case "encerradas":
      return !v.soFinanceiro;
    case "gestora":
      return vePapel("gestora");
    case "contratos":
      return vePapel("contratos");
    case "pos":
      return vePapel("vistoria");
    case "comissao":
      return v.veComissao;
    case "financeiro":
      return v.papeis.includes("financeiro");
    case "regras":
      return veAbaRegrasLocacao(v);
    case "modelos":
      return veAbaModelosLocacao(v);
  }
}

/** Aba mostrada: só-Financeiro sempre em Financeiro; `?aba=` só vale se a pessoa vê a aba; senão, aba inicial. */
export function abaAtualLocacao(aba: AbaLocacao | undefined, v: VisaoAbasLocacao): AbaLocacao {
  if (v.soFinanceiro) return "financeiro";
  return aba && veAbaLocacao(aba, v) ? aba : abaInicialLocacao(false);
}
