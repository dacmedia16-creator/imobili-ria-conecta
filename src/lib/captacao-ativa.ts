/**
 * Regra única "captação ativa" (SPEC t_9394be96, PR2b, item 5 / D8; aprovada por Denis em 05/12/2026).
 * Espelho EXATO da função SQL public.captacao_ativa(exclusive_captures, date) — migration 20270219120000.
 * As duas implementações rodam as MESMAS fixtures (captacao-ativa.fixtures.json): o vitest confere o TS e a suíte
 * supabase/tests/run-captacao-ativa.sh confere o SQL contra o mesmo "esperado".
 *
 * Ativa = status 'aprovada' E não arquivada E não descartada E não finalizada E NÃO VENDIDA E NÃO VENCIDA.
 * - Vendida: venda ATIVA ligada com contrato assinado/ocorrência (exclusive_captacao_vendida no banco; no navegador,
 *   situação 'vendida' em exclusive_situacao_venda_lista). Venda cancelada/arquivada devolve a captação às ativas.
 * - Vencida: signed_on + prazo_dias_numero < hoje (data civil de São Paulo). Sem prazo numérico (1 a 4 dígitos) ou
 *   sem signed_on = NÃO vencida (pergunta 6 de Denis).
 */

export type CaptacaoAtivaInput = {
  status: string;
  archived_at?: string | null;
  discarded_at?: string | null;
  finalizada_at?: string | null;
  signed_on?: string | null;
  form_data?: { condicoes?: { prazo_dias_numero?: string | number | null } | null } | null;
  /** Obrigatório de propósito: quem chama precisa dizer se há venda assinada (ver idsVendidas). */
  vendida: boolean;
};

export const TOOLTIP_CAPTACAO_ATIVA = "aprovada, não vendida, não vencida";

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const PRAZO = /^[0-9]{1,4}$/; // mesmo teste do SQL: '^[0-9]{1,4}$'
const DIA_MS = 86_400_000;
const diaUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Vencida = signed_on + prazo < hoje. Sem prazo numérico ou sem signed_on: não vencida. */
export function captacaoVencida(
  c: Pick<CaptacaoAtivaInput, "signed_on" | "form_data">,
  hoje: string,
): boolean {
  const prazo = c.form_data?.condicoes?.prazo_dias_numero;
  const texto = prazo === null || prazo === undefined ? "" : String(prazo);
  if (!c.signed_on || !DATA.test(c.signed_on) || !PRAZO.test(texto)) return false;
  return diaUtc(c.signed_on) + Number(texto) * DIA_MS < diaUtc(hoje);
}

/** Captação ativa (regra única das 5 telas). `hoje` = data civil AAAA-MM-DD em São Paulo. */
export function captacaoAtiva(c: CaptacaoAtivaInput, hoje: string): boolean {
  return (
    c.status === "aprovada" &&
    !c.archived_at &&
    !c.discarded_at &&
    !c.finalizada_at &&
    !c.vendida &&
    !captacaoVencida(c, hoje)
  );
}

/** Ids das captações vendidas a partir da lista de situação de venda (qualquer linha 'vendida' basta). */
export function idsVendidas(
  linhas: Iterable<{ capture_id: string; situacao: string }>,
): ReadonlySet<string> {
  const out = new Set<string>();
  for (const l of linhas) if (l.situacao === "vendida") out.add(l.capture_id);
  return out;
}
