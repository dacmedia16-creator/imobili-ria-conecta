/**
 * Aviso de vencimento do prazo final do contrato do corretor (F3 da spec t_3fcef02a; cartão t_64a1823a).
 *
 * Mesma regra de public.contrato_aviso_prazo (migration 20270328160000), repetida aqui para a tela
 * recalcular na virada do dia sem nova leitura:
 *   - só 60% e 70% COM prazo final preenchido geram aviso (40/45, sem percentual e sem prazo: nunca);
 *   - prazo antes de hoje = "vencido" (vermelho);
 *   - de 0 a 30 dias = "aviso_30" (2º aviso);
 *   - de 31 a 60 dias = "aviso_60" (1º aviso);
 *   - mais de 60 dias = sem aviso.
 * "Hoje" é sempre o dia civil de São Paulo. Nenhum envio externo: é só aviso na tela.
 */
export type AvisoPrazo = "aviso_60" | "aviso_30" | "vencido";
export const PERCENTUAIS_COM_PRAZO = [60, 70] as const;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Data ISO (aaaa-mm-dd) que existe de verdade no calendário. */
export function isoValida(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = ISO.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}

/** Dia civil de São Paulo no instante dado (padrão: agora). */
export function hojeSaoPaulo(instante: Date = new Date()): string {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instante);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${v("year")}-${v("month")}-${v("day")}`;
}

/** Dias de calendário de `hoje` até `prazo` (negativo = já passou). */
export function diasAte(hoje: string, prazo: string): number {
  const ms = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(prazo) - ms(hoje)) / 86_400_000);
}

export function avisoDoPrazo(
  percentual: number | null | undefined,
  prazoFinal: string | null | undefined,
  hoje: string,
): AvisoPrazo | null {
  if (percentual !== 60 && percentual !== 70) return null;
  if (!isoValida(prazoFinal) || !isoValida(hoje)) return null;
  const dias = diasAte(hoje, prazoFinal);
  if (dias < 0) return "vencido";
  if (dias <= 30) return "aviso_30";
  if (dias <= 60) return "aviso_60";
  return null;
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const ddmmaaaa = (iso: string) => `${ddmm(iso)}/${iso.slice(0, 4)}`;

/** Texto curto do selo, em português simples. */
export function textoSelo(aviso: AvisoPrazo, prazoFinal: string, hoje: string): string {
  const dias = diasAte(hoje, prazoFinal);
  if (aviso === "vencido") return `Contrato vencido em ${ddmmaaaa(prazoFinal)}`;
  if (dias === 0) return "Contrato vence hoje";
  if (dias === 1) return `Contrato vence amanhã (${ddmm(prazoFinal)})`;
  return `Contrato vence em ${dias} dias (${ddmm(prazoFinal)})`;
}

export type LinhaPrazo = { user_id: string; percentual: 60 | 70; prazo_final: string };
export type ResumoAvisos = { aviso_60: number; aviso_30: number; vencido: number; total: number };

/** Conta os avisos de hoje entre as pessoas ainda elegíveis (ativas e com papel de contrato). */
export function resumirAvisos(
  linhas: LinhaPrazo[],
  hoje: string,
  elegivel: (userId: string) => boolean = () => true,
): ResumoAvisos {
  const r: ResumoAvisos = { aviso_60: 0, aviso_30: 0, vencido: 0, total: 0 };
  for (const l of linhas) {
    if (!elegivel(l.user_id)) continue;
    const a = avisoDoPrazo(l.percentual, l.prazo_final, hoje);
    if (!a) continue;
    r[a]++;
    r.total++;
  }
  return r;
}
