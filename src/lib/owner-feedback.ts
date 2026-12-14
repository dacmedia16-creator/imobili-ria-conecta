/**
 * Feedback ao Proprietário: junta os números dos portais por anúncio e monta o texto
 * que o corretor revisa e envia pelo próprio WhatsApp.
 * Regra: só vai para o proprietário número com período confirmado; erro de coleta fica sem número.
 */

import { paidActionLines, type PaidTrafficSummary } from "@/lib/paid-traffic";
import { visitasTexto, type VisitasResumo } from "@/lib/owner-feedback-visitas";

export type PortalKey = "zap" | "imovelweb" | "cliqueimudei" | "chavesnamao";
export type WindowKind = "cumulative" | "last30" | "unknown";

export interface Snapshot {
  portal: PortalKey;
  collected_on: string;
  listing_code: string;
  broker_id: string | null;
  window_kind: WindowKind;
  window_from: string | null;
  window_to: string | null;
  impressions: number | null;
  views: number | null;
  contacts: number | null;
  error: string | null;
  // Imovelweb, janelas próprias (migration 20270415130000, F1). Nulas = "sem dado"; cada uma tem o próprio erro.
  // Opcionais: os outros portais e as linhas antigas não têm.
  views_180d?: number | null;
  impressions_180d?: number | null;
  contacts_180d?: number | null;
  window_180_from?: string | null;
  window_180_to?: string | null;
  error_180d?: string | null;
  views_total?: number | null;
  impressions_total?: number | null;
  contacts_total?: number | null;
  error_total?: string | null;
}

/** Colunas do select do Feedback: as de 30 dias (texto/PDF/semelhantes) + as janelas do Imovelweb (só o cartão). */
export const SNAPSHOT_SELECT =
  "portal,collected_on,listing_code,broker_id,window_kind,window_from,window_to,impressions,views,contacts,error,views_180d,impressions_180d,contacts_180d,window_180_from,window_180_to,error_180d,views_total,impressions_total,contacts_total,error_total";

/**
 * Contatos dos 180 dias e do total do Imovelweb (cartão, PDF e mensagem). LIGADO por decisão de Denis em
 * 13/12/2026 (t_c67a68bf), revogando a de 11/12 que os deixava desligados.
 */
export const IMOVELWEB_CONTATOS_JANELAS = true;
/** Soma de códigos variantes coletados em dias diferentes só vale se a coleta mais antiga tiver até 8 dias
 * (coleta semanal + 1 dia de folga, SPEC D6). Acima disso a soma seria parcial → "—", sem texto de aviso. */
export const IMOVELWEB_DIAS_DESATUALIZADO = 8;

/** Um número do cartão do Imovelweb. `views` nulo = "sem dado" (coluna nula ou com erro). */
export interface JanelaImovelweb {
  views: number | null;
  contacts: number | null;
}

export interface ImovelwebJanelas {
  d180: JanelaImovelweb;
  total: JanelaImovelweb;
  /** Aparições em buscas e datas da janela de 180 dias (relatório ao proprietário, t_056d5a01). */
  d180Impressions?: number | null;
  d180From?: string | null;
  d180To?: string | null;
  /** Aparições em buscas do total no Imovelweb (relatório ao proprietário, t_c67a68bf). */
  totalImpressions?: number | null;
  /** Data do "Coletado em" (com variantes, a mais antiga das coletas somadas). */
  coletadoEm: string;
  /** Com variantes somadas: a coleta MAIS NOVA entre elas (≠ coletadoEm = soma de dias diferentes). */
  coletadoAte?: string;
  /** A coleta mais recente deu erro e não trouxe nenhum dos dois números. */
  falhou: boolean;
  /** Soma incompleta: uma variante do mesmo imóvel só tem leitura fora do recorte da tela. O número da outra
   * seria parcial, então o cartão mostra "—" (ajuste de Denis 12/12, t_19d86a81: sem texto de aviso). */
  incompleto?: boolean;
}

export const PORTAL_LABEL: Record<PortalKey, string> = {
  zap: "ZAP, OLX e VivaReal",
  imovelweb: "Imovelweb",
  cliqueimudei: "Cliquei Mudei",
  chavesnamao: "Chaves na Mão",
};

export interface PortalLine {
  portal: PortalKey;
  label: string;
  views: number | null;
  contacts: number | null;
  impressions: number | null;
  /** Variação desde a coleta anterior (só quando há duas coletas válidas). */
  viewsDelta: number | null;
  contactsDelta: number | null;
  periodText: string;
  /** Período confirmado: pode ir para o proprietário. */
  confirmed: boolean;
  error: string | null;
  collectedOn: string;
  /** Janela da coleta (só "últimos 30 dias" tem datas); usada como período padrão do relatório. */
  windowFrom?: string | null;
  windowTo?: string | null;
  /** Só Imovelweb: "Últimos 180 dias" e "Total no Imovelweb" do cartão. Nunca vem do número de 30 dias. */
  janelas?: ImovelwebJanelas;
}

export interface ListingFeedback {
  code: string;
  brokerId: string | null;
  lines: PortalLine[];
  lastCollectedOn: string;
  /** Imóvel de venda no XML RE/MAX (base oficial do Feedback, t_698be0d2). */
  noXml?: boolean;
  /** Nome do corretor no XML quando não está ligado a ninguém do ADM (só admin recebe). */
  corretorXml?: string | null;
  /** Só a tela: Imovelweb lido antes da janela de 22 dias (cartão com "—", sem número). Fora de `lines`. */
  imovelwebVencido?: ImovelwebJanelas;
}

/** Linha de feedback_xml_base(): anúncio de venda do XML com o corretor do ADM já resolvido. */
export interface XmlBaseRow {
  code: string;
  code_key: string;
  broker_id: string | null;
  corretor_xml: string | null;
}

const somaN = (a: number | null, b: number | null) =>
  a == null && b == null ? null : (a ?? 0) + (b ?? 0);

/** Duas linhas do MESMO portal para o mesmo imóvel (ex.: 630601201-93 e 630601201x93 no Zap) viram uma. */
function juntaLinha(a: PortalLine, b: PortalLine): PortalLine {
  // Cartão do Imovelweb: as janelas das variantes sempre se juntam (a falha ou o atraso de uma não some).
  const janelas = juntaJanelas(a.janelas, b.janelas);
  const comJanelas = (x: PortalLine) => (janelas ? { ...x, janelas } : x);
  // Só uma com número válido: fica ela (a outra deu erro de coleta).
  if (a.error && !b.error) return comJanelas(b);
  if (b.error && !a.error) return comJanelas(a);
  const confirmed = a.confirmed && b.confirmed;
  return {
    ...a,
    views: somaN(a.views, b.views),
    contacts: somaN(a.contacts, b.contacts),
    impressions: somaN(a.impressions, b.impressions),
    viewsDelta: a.viewsDelta == null || b.viewsDelta == null ? null : a.viewsDelta + b.viewsDelta,
    contactsDelta:
      a.contactsDelta == null || b.contactsDelta == null ? null : a.contactsDelta + b.contactsDelta,
    // Períodos diferentes não se somam para o proprietário: fica "a confirmar".
    periodText: a.periodText === b.periodText ? a.periodText : "período a confirmar",
    confirmed: confirmed && a.periodText === b.periodText,
    collectedOn: a.collectedOn > b.collectedOn ? a.collectedOn : b.collectedOn,
    ...(janelas ? { janelas } : {}),
  };
}

/** Soma só quando os dois têm número: um "sem dado" deixa a soma "sem dado" (nunca meio número). */
const soma2 = (a: number | null, b: number | null) => (a == null || b == null ? null : a + b);
function juntaJanelas(
  a: ImovelwebJanelas | undefined,
  b: ImovelwebJanelas | undefined,
): ImovelwebJanelas | undefined {
  if (!a || !b) return a ?? b;
  const j = (x: JanelaImovelweb, y: JanelaImovelweb): JanelaImovelweb => ({
    views: soma2(x.views, y.views),
    contacts: soma2(x.contacts, y.contacts),
  });
  const mesma = a.d180From === b.d180From && a.d180To === b.d180To;
  return {
    d180: j(a.d180, b.d180),
    total: j(a.total, b.total),
    d180Impressions: soma2(a.d180Impressions ?? null, b.d180Impressions ?? null),
    totalImpressions: soma2(a.totalImpressions ?? null, b.totalImpressions ?? null),
    // Janelas diferentes entre variantes: sem datas no rótulo (nunca uma data que não vale para a soma).
    d180From: mesma ? (a.d180From ?? null) : null,
    d180To: mesma ? (a.d180To ?? null) : null,
    coletadoEm: a.coletadoEm < b.coletadoEm ? a.coletadoEm : b.coletadoEm,
    // Uma variante sem número deixa o imóvel sem número confiável (nunca meio número).
    falhou: a.falhou || b.falhou,
    // Variantes coletadas em dias diferentes: a soma só vale se a mais antiga tiver até 8 dias (cartaoImovelweb
    // confere com a data de hoje). 4+7 soma (data mais antiga); 4+9 e 4+23 viram "—", sem aviso.
    coletadoAte: [a.coletadoAte ?? a.coletadoEm, b.coletadoAte ?? b.coletadoEm].sort().at(-1),
    incompleto: Boolean(a.incompleto || b.incompleto),
  };
}

/**
 * Junta anúncios do portal com a mesma chave (x/hífen/zeros): 1 imóvel = 1 item, 1 linha por portal.
 * O código mostrado prefere o formato com hífen (o da RE/MAX). Não conta o imóvel em dobro.
 */
export function dedupeByCodeKey(portal: ListingFeedback[]): ListingFeedback[] {
  const porChave = new Map<string, ListingFeedback>();
  for (const p of portal) {
    const k = codeKey(p.code);
    const prev = porChave.get(k);
    if (!prev) {
      porChave.set(k, p);
      continue;
    }
    const lines = [...prev.lines];
    for (const l of p.lines) {
      const i = lines.findIndex((x) => x.portal === l.portal);
      if (i < 0) lines.push(l);
      else lines[i] = juntaLinha(lines[i], l);
    }
    lines.sort(
      (a, b) =>
        Object.keys(PORTAL_LABEL).indexOf(a.portal) - Object.keys(PORTAL_LABEL).indexOf(b.portal),
    );
    const code = prev.code.includes("-") || !p.code.includes("-") ? prev.code : p.code;
    porChave.set(k, {
      ...prev,
      code,
      brokerId: prev.brokerId ?? p.brokerId,
      lines,
      lastCollectedOn:
        prev.lastCollectedOn > p.lastCollectedOn ? prev.lastCollectedOn : p.lastCollectedOn,
    });
  }
  return [...porChave.values()].sort(
    (a, b) => totalViews(b) - totalViews(a) || a.code.localeCompare(b.code),
  );
}

/**
 * Base do Feedback = venda do XML. Os números dos portais entram pela mesma chave de código
 * (x/hífen/zeros). Portal sem par no XML vai para "foraDaRemax" (anunciado no portal, fora da RE/MAX).
 * XML vazio (sem coleta boa ainda) = comportamento antigo: tudo vem dos portais, nada é escondido.
 * A última coleta boa do XML é escolhida no banco (feedback_xml_base); falha nunca chega vazia aqui.
 */
export function mergeXmlBase(
  base: XmlBaseRow[],
  portal: ListingFeedback[],
): { listings: ListingFeedback[]; foraDaRemax: ListingFeedback[] } {
  const unicos = dedupeByCodeKey(portal);
  if (!base.length) return { listings: unicos, foraDaRemax: [] };
  const porChave = new Map<string, ListingFeedback>();
  for (const p of unicos) porChave.set(codeKey(p.code), p);
  const usadas = new Set<string>();
  const listings: ListingFeedback[] = base.map((b) => {
    const k = b.code_key || codeKey(b.code);
    usadas.add(k);
    const p = porChave.get(k);
    return {
      code: b.code,
      brokerId: b.broker_id ?? p?.brokerId ?? null,
      lines: p?.lines ?? [],
      lastCollectedOn: p?.lastCollectedOn ?? "",
      noXml: true,
      corretorXml: b.broker_id ? null : b.corretor_xml,
    };
  });
  const foraDaRemax = [...porChave.entries()].filter(([k]) => !usadas.has(k)).map(([, p]) => p);
  const ord = (a: ListingFeedback, b: ListingFeedback) =>
    totalViews(b) - totalViews(a) || a.code.localeCompare(b.code);
  return { listings: listings.sort(ord), foraDaRemax: foraDaRemax.sort(ord) };
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function periodText(s: Pick<Snapshot, "window_kind" | "window_from" | "window_to">): string {
  if (s.window_kind === "last30")
    return s.window_from && s.window_to
      ? `últimos 30 dias (${fmtDate(s.window_from)} a ${fmtDate(s.window_to)})`
      : "últimos 30 dias";
  if (s.window_kind === "cumulative") return "desde a publicação";
  return "período a confirmar";
}

const diff = (a: number | null, b: number | null | undefined) =>
  a == null || b == null ? null : a - b;

/** Agrupa snapshots por anúncio; usa a coleta mais recente de cada portal e a anterior para a variação. */
export function groupByListing(rows: Snapshot[]): ListingFeedback[] {
  const byCode = new Map<string, Snapshot[]>();
  for (const r of rows) {
    const list = byCode.get(r.listing_code) ?? [];
    list.push(r);
    byCode.set(r.listing_code, list);
  }
  const out: ListingFeedback[] = [];
  for (const [code, list] of byCode) {
    const lines: PortalLine[] = [];
    const portals = [...new Set(list.map((r) => r.portal))].sort(
      (a, b) => Object.keys(PORTAL_LABEL).indexOf(a) - Object.keys(PORTAL_LABEL).indexOf(b),
    );
    for (const p of portals) {
      const hist = list
        .filter((r) => r.portal === p)
        .sort((a, b) => b.collected_on.localeCompare(a.collected_on));
      const cur = hist[0];
      const prev = hist.slice(1).find((r) => !r.error);
      // Variação só faz sentido para número acumulado (ou período desconhecido, a confirmar).
      const deltaOk = !cur.error && prev && cur.window_kind !== "last30";
      lines.push({
        portal: p,
        label: PORTAL_LABEL[p],
        views: cur.error ? null : cur.views,
        contacts: cur.error ? null : cur.contacts,
        impressions: cur.error ? null : cur.impressions,
        viewsDelta: deltaOk ? diff(cur.views, prev?.views) : null,
        contactsDelta: deltaOk ? diff(cur.contacts, prev?.contacts) : null,
        periodText: periodText(cur),
        confirmed: !cur.error && cur.window_kind !== "unknown",
        error: cur.error,
        collectedOn: cur.collected_on,
        windowFrom: cur.window_kind === "last30" ? cur.window_from : null,
        windowTo: cur.window_kind === "last30" ? cur.window_to : null,
        ...(p === "imovelweb" ? { janelas: janelasImovelweb(cur, hist) } : {}),
      });
    }
    out.push({
      code,
      brokerId: list[0].broker_id,
      lines,
      lastCollectedOn:
        lines
          .map((l) => l.collectedOn)
          .sort()
          .at(-1) ?? "",
    });
  }
  return out.sort((a, b) => totalViews(b) - totalViews(a) || a.code.localeCompare(b.code));
}

/** Cada janela vale sozinha: erro dela (ou coluna nula) = sem dado. O número de 30 dias nunca entra aqui. */
function janelasImovelweb(cur: Snapshot, hist: Snapshot[]): ImovelwebJanelas {
  const jan = (
    v: number | null | undefined,
    c: number | null | undefined,
    e: string | null | undefined,
  ): JanelaImovelweb =>
    e
      ? { views: null, contacts: null }
      : { views: v ?? null, contacts: v == null ? null : (c ?? null) };
  const d180 = jan(cur.views_180d, cur.contacts_180d, cur.error_180d);
  const total = jan(cur.views_total, cur.contacts_total, cur.error_total);
  const ok180 = d180.views != null;
  return {
    d180,
    total,
    d180Impressions: ok180 ? (cur.impressions_180d ?? null) : null,
    d180From: ok180 ? (cur.window_180_from ?? null) : null,
    d180To: ok180 ? (cur.window_180_to ?? null) : null,
    totalImpressions: total.views != null ? (cur.impressions_total ?? null) : null,
    coletadoEm: cur.collected_on,
    falhou: Boolean(cur.error) && d180.views == null && total.views == null,
  };
}

/** Colunas da leitura das coletas antigas do Imovelweb (antes da janela de 22 dias da tela). */
export const SNAPSHOT_SELECT_IMOVELWEB_ANTIGO =
  "portal,collected_on,listing_code,broker_id,error,views_180d,views_total";
/** Até onde a tela procura uma leitura antiga do Imovelweb (além disso o cartão some). */
export const IMOVELWEB_DIAS_BUSCA_ANTIGA = 90;

/**
 * Leituras do Imovelweb que ficaram fora da janela de 22 dias da tela (t_5b6cc20a; texto de aviso retirado a
 * pedido de Denis em 12/12, t_19d86a81). Nenhuma leitura antiga vira número:
 * - anúncio que segue na lista (ex.: ativo no XML) só com leitura antiga: o cartão aparece com "—" nos dois
 *   números (campo próprio `imovelwebVencido`, fora de `lines`: texto, PDF, semelhantes e histórico não mudam);
 * - variante vencida ao lado de uma recente (ex.: 630601001-12 lido há 4 dias e 630601001x12 só há 23): o
 *   número da recente seria parcial, então a linha do Imovelweb fica `incompleto` ("—"). Os números de 30 dias
 *   não mudam e nada antigo é somado.
 * Uma variante só é "vencida" se o código EXATO não tem leitura no recorte recente (`recentes`): leituras
 * antigas de um código que também foi lido agora são só histórico.
 * Ressalva do desenho: a busca vai até IMOVELWEB_DIAS_BUSCA_ANTIGA dias; uma variante lida pela última vez
 * antes disso deixa de ser vista (o teto não é regra aprovada na SPEC).
 */
export function aplicarImovelwebAntigo<T extends ListingFeedback>(
  listings: T[],
  antigas: Snapshot[],
  recentes: Pick<Snapshot, "portal" | "listing_code">[] = [],
): T[] {
  const lidosAgora = new Set(
    recentes.filter((r) => r.portal === "imovelweb").map((r) => r.listing_code),
  );
  // Imóveis (chave sem o separador da variante) com alguma variante só lida antes do recorte.
  const vencidos = new Map<string, string>();
  for (const r of antigas) {
    if (r.portal !== "imovelweb" || lidosAgora.has(r.listing_code)) continue;
    const k = codeKey(r.listing_code);
    const atual = vencidos.get(k);
    if (!atual || r.collected_on > atual) vencidos.set(k, r.collected_on);
  }
  if (!vencidos.size) return listings;
  return listings.map((l) => {
    const k = codeKey(l.code);
    if (!vencidos.has(k)) return l;
    if (l.lines.some((x) => x.portal === "imovelweb")) {
      return {
        ...l,
        lines: l.lines.map((x) =>
          x.portal === "imovelweb" && x.janelas
            ? { ...x, janelas: { ...x.janelas, incompleto: true } }
            : x,
        ),
      };
    }
    const vazio = { views: null, contacts: null };
    return {
      ...l,
      imovelwebVencido: {
        d180: vazio,
        total: vazio,
        coletadoEm: vencidos.get(k)!,
        falhou: false,
        incompleto: true,
      },
    };
  });
}

export interface CartaoImovelweb {
  colunas: { rotulo: string; valor: string; detalhe: string | null; semDado: boolean }[];
  /** "Coletado em dd/mm/aaaa ..."; null quando não há número confiável (só "—"). */
  rodape: string | null;
}

/**
 * O que o cartão do Imovelweb mostra (ajuste de Denis 12/12, t_19d86a81): os dois números e "Coletado em
 * dd/mm/aaaa" — a data já diz de quando é o dado, sem aviso de desatualização, falha de coleta ou conexão
 * para nenhum papel. Sem número confiável (variante vencida ao lado de uma recente, soma de variantes de dias
 * diferentes com a mais antiga acima de 8 dias, coleta com erro em tudo, nenhum dos dois números ou só leitura
 * antiga): "—" nos dois, sem texto. Nunca número parcial.
 */
export function cartaoImovelweb(
  j: ImovelwebJanelas,
  opts: { contatos?: boolean; coletadoEm?: string; hoje?: string } = {},
): CartaoImovelweb {
  const contatos = opts.contatos ?? IMOVELWEB_CONTATOS_JANELAS;
  const traco = (rotulo: string) => ({ rotulo, valor: "—", detalhe: null, semDado: true });
  const semNumero = {
    colunas: [traco("Últimos 180 dias"), traco("Total no Imovelweb")],
    rodape: null,
  };
  if (j.incompleto || j.falhou) return semNumero;
  // Soma de variantes de dias diferentes: só com a mais antiga em até 8 dias (sem `hoje` = não confia).
  if (j.coletadoAte && j.coletadoAte !== j.coletadoEm) {
    const dias = opts.hoje ? diasDesde(j.coletadoEm, opts.hoje) : null;
    if (dias == null || dias > IMOVELWEB_DIAS_DESATUALIZADO) return semNumero;
  }
  // Nenhum dos dois números (ex.: linha antiga, sem as colunas novas): "—", sem rodapé.
  if (j.d180.views == null && j.total.views == null) return semNumero;
  const col = (rotulo: string, x: JanelaImovelweb) => {
    if (x.views == null) return { rotulo, valor: "sem dado", detalhe: null, semDado: true };
    const c = contatos ? ` · ${x.contacts != null ? nBR(x.contacts) : "—"} contatos` : "";
    return { rotulo, valor: nBR(x.views), detalhe: `visualizações${c}`, semDado: false };
  };
  const colunas = [col("Últimos 180 dias", j.d180), col("Total no Imovelweb", j.total)];
  const rodape =
    `Coletado em ${fmtDate(opts.coletadoEm ?? j.coletadoEm)}` +
    (j.total.views != null ? " · o total é tudo o que o Imovelweb guarda deste anúncio" : "");
  return { colunas, rodape };
}

const nBR = (x: number) => x.toLocaleString("pt-BR");

/** Observação das linhas sem período confirmado pelo portal (sem prometer período, t_056d5a01). */
export const NOTA_NUMERO_PORTAL = "número informado pelo portal";
export const NOTA_CONTATOS_30D = "contatos: últimos 30 dias";
export const ROTULO_TOTAL_IMOVELWEB = "Imovelweb — total";
export const PERIODO_TOTAL_IMOVELWEB = "tudo o que o portal guarda deste anúncio";

/**
 * Aviso curto dos portais que só informam um número acumulado (PDF e tela, decisão de Denis 13/12/2026,
 * t_c67a68bf). Recebe os portais mostrados; sem nenhum além do Imovelweb, devolve null.
 */
export function notaPortaisSemPeriodo(portais: PortalKey[]): string | null {
  const nomes = [...new Set(portais)]
    .filter((p) => p !== "imovelweb")
    .sort((a, b) => Object.keys(PORTAL_LABEL).indexOf(a) - Object.keys(PORTAL_LABEL).indexOf(b))
    .map((p) => PORTAL_LABEL[p]);
  if (!nomes.length) return null;
  const lista = nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : nomes[0];
  return `${lista} só ${nomes.length > 1 ? "informam" : "informa"} um número acumulado, sem separar por período (180 dias / 30 dias).`;
}

/** Uma linha do quadro "Desempenho nos portais" (PDF e mensagem ao proprietário). */
export interface ReportLine {
  portal: PortalKey;
  label: string;
  views: number | null;
  contacts: number | null;
  impressions: number | null;
  viewsDelta: number | null;
  contactsDelta: number | null;
  /** Período da linha ou NOTA_NUMERO_PORTAL quando o portal não informa período. */
  periodText: string;
  /** Contatos de período diferente do das visualizações (Imovelweb 180 dias com a flag desligada). */
  contactsNote: string | null;
}

const fmtDM = (iso: string) => {
  const [, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}`;
};
const hojeSP = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 10);

/** Janela de 180 dias do Imovelweb utilizável no relatório (mesmas travas do cartão: nunca número parcial). */
function imovelwebConfiavel(j: ImovelwebJanelas | undefined, hoje: string): j is ImovelwebJanelas {
  if (!j || j.incompleto || j.falhou) return false;
  if (j.coletadoAte && j.coletadoAte !== j.coletadoEm) {
    const dias = diasDesde(j.coletadoEm, hoje);
    if (dias == null || dias > IMOVELWEB_DIAS_DESATUALIZADO) return false;
  }
  return true;
}

/**
 * Linhas do relatório ao proprietário (t_056d5a01, decisão de Denis 13/12): todos os portais com leitura válida,
 * cada um com o próprio número. Sem período confirmado = "número informado pelo portal". Imovelweb (t_c67a68bf):
 * uma linha dos últimos 180 dias (com as datas) e outra do total no Imovelweb, cada uma com as próprias
 * visualizações e contatos (contato nulo = "—", nunca o de 30 dias). Sem a janela de 180 dias, a linha volta a ser
 * a de 30 dias com o rótulo dela. Sem soma entre portais nem entre janelas: os períodos são diferentes.
 */
export function reportLines(
  l: ListingFeedback,
  opts: { hoje?: string; contatos?: boolean } = {},
): ReportLine[] {
  const contatos180 = opts.contatos ?? IMOVELWEB_CONTATOS_JANELAS;
  const hoje = opts.hoje ?? hojeSP();
  const out: ReportLine[] = [];
  for (const x of l.lines) {
    const j = x.portal === "imovelweb" && imovelwebConfiavel(x.janelas, hoje) ? x.janelas : null;
    if (j && j.d180.views != null) {
      const usa180c = contatos180;
      out.push({
        portal: x.portal,
        label: x.label,
        views: j.d180.views,
        contacts: usa180c ? j.d180.contacts : x.error ? null : x.contacts,
        impressions: j.d180Impressions ?? null,
        viewsDelta: null,
        contactsDelta: null,
        periodText:
          j.d180From && j.d180To
            ? `últimos 180 dias (${fmtDM(j.d180From)} a ${fmtDM(j.d180To)})`
            : "últimos 180 dias",
        contactsNote: usa180c ? null : NOTA_CONTATOS_30D,
      });
    } else if (!(x.error || (x.views == null && x.contacts == null))) {
      out.push(linhaPadrao(x));
    }
    if (j && j.total.views != null) {
      out.push({
        portal: x.portal,
        label: ROTULO_TOTAL_IMOVELWEB,
        views: j.total.views,
        contacts: contatos180 ? j.total.contacts : null,
        impressions: j.totalImpressions ?? null,
        viewsDelta: null,
        contactsDelta: null,
        periodText: PERIODO_TOTAL_IMOVELWEB,
        contactsNote: null,
      });
    }
  }
  return out;
}

function linhaPadrao(x: PortalLine): ReportLine {
  return {
    portal: x.portal,
    label: x.label,
    views: x.views,
    contacts: x.contacts,
    impressions: x.impressions,
    // Sem período conhecido, a variação "na semana" não tem base: não vai ao proprietário.
    viewsDelta: x.confirmed ? x.viewsDelta : null,
    contactsDelta: x.confirmed ? x.contactsDelta : null,
    periodText: x.confirmed ? x.periodText : NOTA_NUMERO_PORTAL,
    contactsNote: null,
  };
}

export function totalViews(l: ListingFeedback): number {
  return l.lines.reduce((s, x) => s + (x.views ?? 0), 0);
}
export function totalContacts(l: ListingFeedback): number {
  return l.lines.reduce((s, x) => s + (x.contacts ?? 0), 0);
}

/**
 * Diagnóstico simples (regra fixa; a IA entra depois). Usa só números confirmados dos portais
 * + as ações de divulgação lançadas dentro do período do relatório (t_f3f64be0/t_68259b16), quando houver.
 */
export function diagnosis(l: ListingFeedback, paid?: PaidTrafficSummary | null): string {
  const ok = l.lines.filter((x) => x.confirmed);
  // Exposição/conversão olham os PORTAIS: anúncio pago tem muita visualização e pouco contato por natureza e
  // distorceria a razão. As ações de divulgação entram como contatos extras (de todas) e como texto próprio.
  const v = ok.reduce((s, x) => s + (x.views ?? 0), 0);
  const c = ok.reduce((s, x) => s + (x.contacts ?? 0), 0) + (paid?.contacts ?? 0);
  if (!ok.length && !paid) return "";
  if (!ok.length && paid)
    return paid.contacts > 0
      ? "As ações de divulgação estão trazendo contatos. Seguimos acompanhando os interessados."
      : "As ações de divulgação estão em andamento. Seguimos acompanhando para transformar em contatos.";
  if (v < 20)
    return "O anúncio está com pouca exposição. Vale reforçar fotos, título e destaque nos portais.";
  if (c === 0 || c / v < 0.01)
    return "Muita gente está vendo o imóvel, mas poucos estão pedindo informações. Preço e primeiras fotos costumam ser o ponto de ajuste.";
  return "O imóvel está atraindo visitas e contatos. Seguimos acompanhando os interessados.";
}

const n = (x: number) => x.toLocaleString("pt-BR");
/** Valor nulo vai ao proprietário como "—", nunca como 0 (t_c67a68bf). */
const nOuTraco = (x: number | null) => (x == null ? "—" : n(x));

/** Texto curto para o WhatsApp. Só inclui portais com período confirmado. */
export function ownerMessage(opts: {
  ownerName?: string;
  brokerName?: string;
  /** Nome da imobiliária (organizations.nome) que assina junto com o corretor. */
  agencyName?: string;
  listing: ListingFeedback;
  recommendation: string;
  /** Bloco "O que já fizemos / Próximos passos" do Plano da captação ligada (opcional). */
  planText?: string;
  /** Ações de divulgação no período do relatório (sem valor investido nem observação, por construção). */
  paid?: PaidTrafficSummary | null;
  /** Visitas presenciais do Visita MAX no período (t_d3ea95ad). Sem visitas = mensagem igual à de antes. */
  visitas?: VisitasResumo | null;
  /** Hoje (ISO), para a trava de variantes do Imovelweb 180 dias (padrão: hoje em São Paulo). */
  hoje?: string;
}): string {
  const { listing, paid } = opts;
  // Mesmo quadro do PDF (t_056d5a01): todos os portais com leitura válida, cada um com o próprio período.
  // Sem linha "Total": os períodos são diferentes e não se somam.
  const linhas = reportLines(listing, { hoje: opts.hoje }).map(
    (x) =>
      `• ${x.label} (${x.periodText}): ${nOuTraco(x.views)} visualizações e ${nOuTraco(x.contacts)} contatos${x.contactsNote ? ` (${x.contactsNote})` : ""}`,
  );
  // Uma linha por ação (SPEC t_68259b16 §4), sem valor investido e sem observação.
  if (paid) for (const l of paidActionLines(paid)) linhas.push(`• ${l}`);
  const agency = opts.agencyName?.trim();
  const assinatura = opts.brokerName
    ? `\n${opts.brokerName.split(" ")[0]}${agency ? ` — ${agency}` : ""}`
    : "";
  const partes = [
    `Olá${opts.ownerName ? `, ${opts.ownerName.split(" ")[0]}` : ""}! Tudo bem?`,
    paid
      ? `Segue o acompanhamento do seu imóvel (código ${listing.code}) nos portais e nas ações de divulgação:`
      : `Segue o acompanhamento do seu imóvel (código ${listing.code}) nos portais:`,
    linhas.join("\n"),
    visitasTexto(opts.visitas ?? null),
    (opts.planText ?? "").trim(),
    opts.recommendation.trim(),
    `Qualquer dúvida, estou à disposição.${assinatura}`,
  ];
  return partes.filter(Boolean).join("\n\n");
}

export function whatsappLink(text: string, phone?: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  const to = digits ? (digits.length <= 11 ? `55${digits}` : digits) : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/** Mesma regra do banco (public.portal_code_key): "630601005-0114" e "630601005X114" viram "630601005-114". */
export function codeKey(code: string): string {
  const t = (code ?? "").trim().toUpperCase();
  const m = /^([0-9]{9})(?:-|X{1,2})([0-9]+)$/.exec(t);
  if (!m) return t;
  return `${m[1]}-${m[2].replace(/^0+/, "") || "0"}`;
}

/** Dados do imóvel (site RE/MAX) e comparação com a própria imobiliária. Sem dados pessoais. */
export interface ListingContext {
  tipo?: string | null;
  preco?: number | null;
  area?: number | null;
  quartos?: number | null;
  bairro?: string | null;
  cidade?: string | null;
  /** Data de publicação no site da RE/MAX (ISO). */
  publicadoEm?: string | null;
  /** Hoje (ISO), para calcular o tempo de anúncio de forma testável. */
  hoje?: string;
  comparacao?: {
    portal: PortalKey;
    periodText: string;
    /** Quantos imóveis parecidos entraram na média. */
    n: number;
    mediaViews: number;
    mediaContatos: number;
    criterio: string;
  } | null;
}

const MIN_COMPARACAO = 5;

export function diasDesde(iso: string, hoje: string): number | null {
  const a = Date.parse(iso.slice(0, 10));
  const b = Date.parse(hoje.slice(0, 10));
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000);
}

/**
 * Resumo só com números confirmados, para a IA escrever a recomendação. Sem dados pessoais.
 * Ações de divulgação (t_f3f64be0/t_68259b16): uma linha por ação, separadas dos portais, sem valor investido
 * nem observação, para a IA não confundir com portal nem inventar ação.
 */
export function aiFacts(
  l: ListingFeedback,
  ctx?: ListingContext,
  paid?: PaidTrafficSummary | null,
): string {
  const ok = l.lines.filter((x) => x.confirmed);
  const linhas = ok.map((x) => {
    const parts = [
      `${x.label} (${x.periodText}): ${x.views ?? 0} visualizações, ${x.contacts ?? 0} contatos`,
    ];
    if (x.impressions != null) parts.push(`${x.impressions} aparições em buscas`);
    if (x.viewsDelta != null)
      parts.push(
        `variação na semana: ${x.viewsDelta >= 0 ? "+" : ""}${x.viewsDelta} visualizações`,
      );
    if (x.contactsDelta != null)
      parts.push(`${x.contactsDelta >= 0 ? "+" : ""}${x.contactsDelta} contatos`);
    return `- ${parts.join("; ")}`;
  });
  const outros = l.lines.filter((x) => !x.confirmed && !x.error).map((x) => x.label);
  const imovel: string[] = [];
  if (ctx) {
    const desc = [
      ctx.tipo,
      ctx.quartos ? `${ctx.quartos} quartos` : "",
      ctx.area ? `${Math.round(ctx.area)} m²` : "",
      [ctx.bairro, ctx.cidade].filter(Boolean).join(", "),
    ].filter(Boolean);
    if (desc.length) imovel.push(`- Imóvel: ${desc.join(", ")}.`);
    if (ctx.preco != null && ctx.preco > 0)
      imovel.push(
        `- Preço anunciado: R$ ${n(Math.round(ctx.preco))} (só contexto; não citar nem sugerir valor).`,
      );
    const dias = ctx.publicadoEm && ctx.hoje ? diasDesde(ctx.publicadoEm, ctx.hoje) : null;
    if (dias != null) imovel.push(`- Tempo de anúncio no site da RE/MAX: ${dias} dias.`);
    const c = ctx.comparacao;
    if (c && c.n >= MIN_COMPARACAO)
      imovel.push(
        `- Média da imobiliária em ${PORTAL_LABEL[c.portal]} (${c.periodText}), ${c.criterio} (${c.n} imóveis): ${n(c.mediaViews)} visualizações e ${n(c.mediaContatos)} contatos por imóvel.`,
      );
  }
  const pago = paid
    ? [
        "Ações de divulgação lançadas pelo corretor (não são portal; cite só as ações listadas):",
        ...paidActionLines(paid).map((l) => `- ${l}`),
      ].join("\n")
    : "";
  return [
    linhas.length
      ? linhas.join("\n")
      : paid
        ? "- Nenhum número de portal com período confirmado."
        : "- Nenhum número com período confirmado.",
    pago,
    outros.length ? `Também anunciado em: ${outros.join(", ")} (sem números confirmados).` : "",
    imovel.length ? `Dados do imóvel:\n${imovel.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Média de imóveis parecidos (mesmo tipo e cidade, venda) da própria imobiliária no mesmo portal
 * e mesma coleta. Exclui o próprio imóvel. Devolve null se houver poucos para comparar.
 */
export function similarAverage(
  ownKey: string,
  snaps: Array<{ listing_code: string; views: number | null; contacts: number | null }>,
  similarKeys: Set<string>,
): { n: number; mediaViews: number; mediaContatos: number } | null {
  const seen = new Set<string>();
  let v = 0;
  let c = 0;
  for (const s of snaps) {
    const k = codeKey(s.listing_code);
    if (k === ownKey || seen.has(k) || !similarKeys.has(k) || s.views == null) continue;
    seen.add(k);
    v += s.views;
    c += s.contacts ?? 0;
  }
  if (seen.size < MIN_COMPARACAO) return null;
  return {
    n: seen.size,
    mediaViews: Math.round(v / seen.size),
    mediaContatos: Math.round((c / seen.size) * 10) / 10,
  };
}

export const AI_BAD_SUGGESTION = "A IA não trouxe uma boa sugestão. Tente de novo.";

const PT_WORDS = new Set(
  "o a os as de do da dos das em no na nos nas um uma que para com por se seu sua seus suas é está estão foi ser ter tem não mais muito bem imóvel anúncio visualizações contatos interessados vale sugiro sugerimos recomendo seguimos acompanhando proprietário portais semana fotos preço continuar manter boa bom ótimo já também isso esse essa este esta como quando ao aos pelo pela".split(
    " ",
  ),
);
const EN_WORDS = new Set(
  "the and of to is are was which that this with for we you it so have has had be on as at by from quite healthy highlight real estate listing views contacts our your".split(
    " ",
  ),
);

/** Confere se a sugestão parece português (mais palavras comuns do português que do inglês). */
export function looksPortuguese(t: string): boolean {
  const words = t.toLowerCase().match(/[a-zà-ú]+/g) ?? [];
  let pt = 0;
  let en = 0;
  for (const w of words) {
    if (PT_WORDS.has(w)) pt++;
    if (EN_WORDS.has(w)) en++;
  }
  return pt >= 3 && pt > en * 2;
}

type GeminiPart = { text?: string; thought?: boolean };
export interface GeminiReply {
  candidates?: Array<{ finishReason?: string; content?: { parts?: GeminiPart[] } }>;
}

/**
 * Extrai a recomendação da resposta do Gemini: ignora partes de raciocínio (thought),
 * exige finishReason STOP, português e frase terminada. Caso contrário, devolve erro.
 */
export function pickAiSuggestion(
  json: GeminiReply,
): { ok: true; text: string } | { ok: false; reason: string } {
  const cand = json.candidates?.[0];
  if (!cand) return { ok: false, reason: "sem candidato" };
  if (cand.finishReason !== "STOP")
    return { ok: false, reason: `finish ${cand.finishReason ?? "vazio"}` };
  const raw = (cand.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join(" ");
  const text = cleanAiText(raw);
  if (!text) return { ok: false, reason: "vazio" };
  if (text.length >= 600 || !/[.!?…]["”')]?$/.test(text)) return { ok: false, reason: "cortado" };
  if (!looksPortuguese(text)) return { ok: false, reason: "idioma" };
  return { ok: true, text };
}

/** Limpa a resposta da IA: texto simples, curto, sem markdown. */
export function cleanAiText(t: string): string {
  return t
    .replace(/[*_#`>]/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 600);
}
