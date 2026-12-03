/**
 * Histórico das leituras dos portais (t_b91e4bf0): números de um período maior que 30 dias.
 *
 * Regras (nunca contar em dobro):
 * - "últimos 30 dias" (last30): só soma janelas que se emendam dia a dia, sem sobrepor. O período
 *   confirmado é a maior sequência assim. Trechos cobertos só por leituras sobrepostas ficam
 *   "a confirmar" (sem número) e dias sem nenhuma leitura ficam "não coberto".
 * - "desde a publicação" (cumulative): não se soma; vale a leitura mais recente.
 * - período desconhecido (unknown) ou erro de coleta: não entra em conta nenhuma.
 * Só para a tela: o texto e o PDF do proprietário continuam com o número de 30 dias.
 */
import { PORTAL_LABEL, type PortalKey, type Snapshot } from "@/lib/owner-feedback";

export interface Leitura {
  collectedOn: string;
  from: string;
  to: string;
  views: number | null;
  contacts: number | null;
}

export interface Trecho {
  from: string;
  to: string;
  dias: number;
}

export interface HistoricoPortal {
  portal: PortalKey;
  label: string;
  tipo: "last30" | "cumulative" | "unknown";
  /** Soma confirmada (last30) ou valor mais recente (cumulative). null = nada confirmado. */
  confirmado: {
    from: string | null;
    to: string;
    dias: number | null;
    leituras: number;
    views: number | null;
    contacts: number | null;
  } | null;
  /** Dias cobertos só por leituras que se sobrepõem: não somam. */
  aConfirmar: Trecho[];
  /** Dias sem nenhuma leitura entre a primeira janela e hoje. */
  naoCoberto: Trecho[];
  /** Todas as leituras válidas guardadas, da mais recente para a mais antiga. */
  leituras: Leitura[];
}

const DIA = 86_400_000;
const t = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const diaAntes = (d: string) => iso(t(d) - DIA);
const diaDepois = (d: string) => iso(t(d) + DIA);
const dias = (from: string, to: string) => Math.round((t(to) - t(from)) / DIA) + 1;
const soma = (a: number | null, b: number | null) =>
  a == null && b == null ? null : (a ?? 0) + (b ?? 0);

/** Uma leitura por janela (mesma data de/até). Duas linhas da mesma janela vêm de códigos
 * equivalentes (x/hífen) do mesmo imóvel e se somam, como no número de 30 dias da tela. */
function leiturasPorJanela(rows: Snapshot[]): Leitura[] {
  const m = new Map<string, Leitura>();
  for (const r of rows) {
    if (r.error || !r.window_from || !r.window_to || r.window_from > r.window_to) continue;
    const k = `${r.window_from}|${r.window_to}`;
    const prev = m.get(k);
    m.set(
      k,
      prev
        ? {
            ...prev,
            views: soma(prev.views, r.views),
            contacts: soma(prev.contacts, r.contacts),
            collectedOn: prev.collectedOn > r.collected_on ? prev.collectedOn : r.collected_on,
          }
        : {
            collectedOn: r.collected_on,
            from: r.window_from,
            to: r.window_to,
            views: r.views,
            contacts: r.contacts,
          },
    );
  }
  return [...m.values()].sort((a, b) => b.to.localeCompare(a.to) || b.from.localeCompare(a.from));
}

/** Maior sequência de janelas que se emendam (fim + 1 dia = início da próxima), sem sobrepor.
 * Empate: a que termina mais perto de hoje. */
export function maiorCadeia(leituras: Leitura[]): Leitura[] {
  const ord = [...leituras].sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
  const best = new Map<Leitura, Leitura[]>();
  let melhor: Leitura[] = [];
  const total = (c: Leitura[]) => (c.length ? dias(c[0].from, c[c.length - 1].to) : 0);
  for (const w of ord) {
    const antes = diaAntes(w.from);
    let base: Leitura[] = [];
    for (const p of ord) {
      if (p.to !== antes) continue;
      const c = best.get(p) ?? [];
      if (total(c) > total(base)) base = c;
    }
    const cadeia = [...base, w];
    best.set(w, cadeia);
    const fim = cadeia[cadeia.length - 1].to;
    if (
      total(cadeia) > total(melhor) ||
      (total(cadeia) === total(melhor) && fim > melhor[melhor.length - 1].to)
    )
      melhor = cadeia;
  }
  return melhor;
}

/** Junta intervalos de dias em trechos contínuos. */
function trechos(diasSet: Set<string>): Trecho[] {
  const ord = [...diasSet].sort();
  const out: Trecho[] = [];
  for (const d of ord) {
    const ult = out[out.length - 1];
    if (ult && diaDepois(ult.to) === d) {
      ult.to = d;
      ult.dias += 1;
    } else out.push({ from: d, to: d, dias: 1 });
  }
  return out;
}

function historicoLast30(
  rows: Snapshot[],
  hoje: string,
): Omit<HistoricoPortal, "portal" | "label" | "tipo"> {
  const leituras = leiturasPorJanela(rows);
  if (!leituras.length) return { confirmado: null, aConfirmar: [], naoCoberto: [], leituras };
  const cadeia = maiorCadeia(leituras);
  const daCadeia = new Set<string>();
  for (const w of cadeia) for (let d = w.from; d <= w.to; d = diaDepois(d)) daCadeia.add(d);
  const cobertos = new Set<string>();
  for (const w of leituras) for (let d = w.from; d <= w.to; d = diaDepois(d)) cobertos.add(d);
  const inicio = leituras.reduce((m, w) => (w.from < m ? w.from : m), leituras[0].from);
  const sobra = new Set<string>();
  const buraco = new Set<string>();
  for (let d = inicio; d <= hoje; d = diaDepois(d)) {
    if (daCadeia.has(d)) continue;
    if (cobertos.has(d)) sobra.add(d);
    else buraco.add(d);
  }
  return {
    confirmado: {
      from: cadeia[0].from,
      to: cadeia[cadeia.length - 1].to,
      dias: dias(cadeia[0].from, cadeia[cadeia.length - 1].to),
      leituras: cadeia.length,
      views: cadeia.reduce<number | null>((s, w) => soma(s, w.views), null),
      contacts: cadeia.reduce<number | null>((s, w) => soma(s, w.contacts), null),
    },
    aConfirmar: trechos(sobra),
    naoCoberto: trechos(buraco),
    leituras,
  };
}

/**
 * Histórico por portal de UM imóvel (passe só as leituras dele, de todos os códigos equivalentes).
 * `hoje` (YYYY-MM-DD, horário de SP) marca até onde contar os dias sem leitura.
 */
export function historicoLeituras(rows: Snapshot[], hoje: string): HistoricoPortal[] {
  const out: HistoricoPortal[] = [];
  for (const portal of Object.keys(PORTAL_LABEL) as PortalKey[]) {
    const doPortal = rows.filter((r) => r.portal === portal);
    if (!doPortal.length) continue;
    const label = PORTAL_LABEL[portal];
    const last30 = doPortal.filter((r) => r.window_kind === "last30");
    const cumul = doPortal
      .filter((r) => r.window_kind === "cumulative" && !r.error)
      .sort((a, b) => b.collected_on.localeCompare(a.collected_on));
    if (last30.length) {
      out.push({ portal, label, tipo: "last30", ...historicoLast30(last30, hoje) });
    } else if (cumul.length) {
      // Acumulado: o mais recente já contém os anteriores. Somar contaria em dobro.
      const c = cumul[0];
      const mesmoDia = cumul.filter((r) => r.collected_on === c.collected_on);
      out.push({
        portal,
        label,
        tipo: "cumulative",
        confirmado: {
          from: null,
          to: c.collected_on,
          dias: null,
          leituras: 1,
          views: mesmoDia.reduce<number | null>((s, r) => soma(s, r.views), null),
          contacts: mesmoDia.reduce<number | null>((s, r) => soma(s, r.contacts), null),
        },
        aConfirmar: [],
        naoCoberto: [],
        leituras: [],
      });
    } else {
      out.push({
        portal,
        label,
        tipo: "unknown",
        confirmado: null,
        aConfirmar: [],
        naoCoberto: [],
        leituras: [],
      });
    }
  }
  return out;
}

export function fmtData(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function trechoTexto(x: Trecho): string {
  return x.from === x.to
    ? `${fmtData(x.from)} (1 dia)`
    : `${fmtData(x.from)} a ${fmtData(x.to)} (${x.dias} dias)`;
}
