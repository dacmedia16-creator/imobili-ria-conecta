/** Contrato do corretor v2 (F1 20270328160000): percentual fechado e regra do prazo final. */
export const PERCENTUAIS = [40, 45, 60, 70] as const;
export type Percentual = (typeof PERCENTUAIS)[number];
/** Só 60% e 70% têm prazo final (40% e 45% nunca têm). */
export const temPrazoFinal = (p: number | null | undefined) => p === 60 || p === 70;
