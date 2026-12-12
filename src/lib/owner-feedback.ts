/**
 * Feedback ao Proprietário: junta os números dos portais por anúncio e monta o texto
 * que o corretor revisa e envia pelo próprio WhatsApp.
 * Regra: só vai para o proprietário número com período confirmado; erro de coleta fica sem número.
 */

import {
  paidChannelsText,
  paidOwnerLabel,
  paidPeriodText,
  type PaidTrafficSummary,
} from "@/lib/paid-traffic";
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
 * Contatos dos 180 dias e do total no cartão do Imovelweb. DESLIGADO até a conferência C7 da coleta (F2)
 * confirmar que "contato" do endpoint novo é o mesmo do atual (decisão de Denis, 11/12/2026).
 */
export const IMOVELWEB_CONTATOS_JANELAS = false;
/** Coleta semanal + 1 dia de folga: mais que isso, o número antigo é ocultado (SPEC D6). */
export const IMOVELWEB_DIAS_DESATUALIZADO = 8;

/** Um número do cartão do Imovelweb. `views` nulo = "sem dado" (coluna nula ou com erro). */
export interface JanelaImovelweb {
  views: number | null;
  contacts: number | null;
}

export interface ImovelwebJanelas {
  d180: JanelaImovelweb;
  total: JanelaImovelweb;
  /** Última coleta sem erro deste anúncio (data da faixa "Sem atualização desde"). Com códigos variantes
   * juntos, vale a MAIS ANTIGA: um número vencido não fica escondido atrás de outro recente. */
  ultimaColetaBoa: string | null;
  /** Data do "Coletado em" (com variantes, a mais antiga das coletas somadas). */
  coletadoEm: string;
  /** A coleta mais recente deu erro e não trouxe nenhum dos dois números. */
  falhou: boolean;
  /** Erro da linha (curto, ex.: "HTTP 401"); só a administração vê. */
  erro: string | null;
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
  /** Só a tela: Imovelweb lido antes da janela de 22 dias (cartão em faixa, sem número). Fora de `lines`. */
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
  return {
    d180: j(a.d180, b.d180),
    total: j(a.total, b.total),
    // A mais antiga: se uma variante está vencida (> 8 dias) ou sem coleta boa, o cartão inteiro vira faixa.
    ultimaColetaBoa: maisAntiga(a.ultimaColetaBoa, b.ultimaColetaBoa),
    coletadoEm: a.coletadoEm < b.coletadoEm ? a.coletadoEm : b.coletadoEm,
    falhou: a.falhou || b.falhou,
    erro: a.erro ?? b.erro,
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
  return {
    d180,
    total,
    ultimaColetaBoa: hist.find(coletaBoa)?.collected_on ?? null,
    coletadoEm: cur.collected_on,
    falhou: Boolean(cur.error) && d180.views == null && total.views == null,
    erro: cur.error,
  };
}

/** Coleta "boa" = trouxe algum número (30 dias, 180 dias ou total); a do dia com erro em tudo não conta. */
const coletaBoa = (r: Pick<Snapshot, "error" | "views_180d" | "views_total">) =>
  !r.error || r.views_180d != null || r.views_total != null;
/** Sem data (nunca teve coleta boa) vence qualquer data: o cartão fica em faixa. */
const maisAntiga = (a: string | null, b: string | null) => (!a || !b ? null : a < b ? a : b);

/** Colunas da leitura das coletas antigas do Imovelweb (antes da janela de 22 dias da tela). */
export const SNAPSHOT_SELECT_IMOVELWEB_ANTIGO =
  "portal,collected_on,listing_code,broker_id,error,views_180d,views_total";
/** Até onde a tela procura uma leitura antiga do Imovelweb para mostrar a faixa (além disso o cartão some). */
export const IMOVELWEB_DIAS_BUSCA_ANTIGA = 90;

/**
 * Anúncio que segue na lista (ex.: ativo no XML) mas cuja última leitura do Imovelweb ficou fora da janela de
 * 22 dias da tela: o cartão aparece como faixa "Sem atualização desde dd/mm", sem número, em vez de sumir
 * (devolução 1, t_5b6cc20a). Vai num campo próprio (`imovelwebVencido`), fora de `lines`: texto, PDF,
 * semelhantes e histórico (30 dias) não mudam. Leitura antiga nunca vira número na tela.
 *
 * Variante vencida ao lado de uma recente (ex.: 630601001-12 lido há 4 dias e 630601001x12 só há 23):
 * a data antiga continua governando o cartão (devolução 2, t_5b6cc20a). Só o frescor (`ultimaColetaBoa`)
 * da linha do Imovelweb muda; os números (inclusive os de 30 dias) não mudam e nada antigo é somado.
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
  // Por código exato (variante) vencido: a última coleta boa dele (null = nenhuma).
  const porVariante = new Map<string, string | null>();
  for (const r of antigas) {
    if (r.portal !== "imovelweb" || lidosAgora.has(r.listing_code)) continue;
    const atual = porVariante.get(r.listing_code) ?? null;
    const boa = coletaBoa(r) ? r.collected_on : null;
    porVariante.set(r.listing_code, atual && (!boa || atual > boa) ? atual : boa);
  }
  // Por imóvel: a variante vencida mais antiga manda (sem data = nunca teve coleta boa = vence tudo).
  const ultimaBoa = new Map<string, string | null>();
  for (const [codigo, data] of porVariante) {
    const k = codeKey(codigo);
    ultimaBoa.set(k, ultimaBoa.has(k) ? maisAntiga(ultimaBoa.get(k) ?? null, data) : data);
  }
  if (!ultimaBoa.size) return listings;
  return listings.map((l) => {
    const k = codeKey(l.code);
    if (!ultimaBoa.has(k)) return l;
    const data = ultimaBoa.get(k) ?? null;
    if (l.lines.some((x) => x.portal === "imovelweb")) {
      return {
        ...l,
        lines: l.lines.map((x) =>
          x.portal === "imovelweb" && x.janelas
            ? {
                ...x,
                janelas: {
                  ...x.janelas,
                  ultimaColetaBoa: maisAntiga(x.janelas.ultimaColetaBoa, data),
                },
              }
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
        ultimaColetaBoa: data,
        coletadoEm: data ?? "",
        falhou: false,
        erro: null,
      },
    };
  });
}

/** Situação da última coleta do Imovelweb da imobiliária, para todos os papéis que veem o cartão.
 * Sem a mensagem: o motivo técnico vem só de portal_collection_runs, que só a administração lê. */
export interface SinalColetaImovelweb {
  collected_on: string;
  falhou: boolean;
}

/** Última coleta do Imovelweb na imobiliária (portal_collection_runs: só a administração lê). */
export interface ColetaImovelweb {
  collected_on: string;
  status: string;
  message: string | null;
}

export type CartaoImovelweb =
  | { tipo: "faixa"; aviso: string; motivoAdmin: string | null }
  | {
      tipo: "numeros";
      colunas: { rotulo: string; valor: string; detalhe: string | null; semDado: boolean }[];
      rodape: string;
    };

/** Texto do corretor quando a informação está velha: sem jargão técnico e sem culpar ninguém. */
export const AVISO_IMOVELWEB_CORRETOR =
  "Estamos resolvendo a conexão com o Imovelweb; os números antigos foram ocultados para não enganar.";

/**
 * O que o cartão do Imovelweb mostra. Faixa âmbar (sem número) quando a coleta falhou ou a última coleta boa
 * tem mais de 8 dias; o motivo técnico (mensagem da coleta) só vai para a administração.
 */
export function cartaoImovelweb(
  j: ImovelwebJanelas,
  opts: {
    hoje: string;
    admin: boolean;
    /** Só administração: última coleta com a mensagem (portal_collection_runs pela RLS). */
    coleta?: ColetaImovelweb | null;
    /** Todos os papéis: data e se a última coleta da imobiliária falhou (servidor, sem a mensagem). */
    sinal?: SinalColetaImovelweb | null;
    contatos?: boolean;
    coletadoEm?: string;
  },
): CartaoImovelweb {
  const contatos = opts.contatos ?? IMOVELWEB_CONTATOS_JANELAS;
  const base = j.ultimaColetaBoa;
  const dias = base ? diasDesde(base, opts.hoje) : null;
  const velha = !base || (dias != null && dias > IMOVELWEB_DIAS_DESATUALIZADO);
  // Coleta da imobiliária que falhou depois da última coleta boa (portal_mark_failed não grava snapshot).
  // O sinal (sem mensagem) vale para todos os papéis; a mensagem só chega à administração.
  const run = opts.admin ? opts.coleta : null;
  const depoisDaBoa = (d: string) => !base || d > base;
  const runFalhou =
    (run?.status === "failed" && depoisDaBoa(run.collected_on)) ||
    (opts.sinal?.falhou === true && depoisDaBoa(opts.sinal.collected_on));
  if (j.falhou || velha || runFalhou) {
    const desde = base ? `Sem atualização desde ${fmtDate(base)}.` : "Sem atualização recente.";
    let motivo: string | null = null;
    if (opts.admin) {
      motivo =
        runFalhou && run?.message
          ? run.message
          : runFalhou
            ? "A última coleta do Imovelweb falhou."
            : j.falhou
              ? `A coleta deste anúncio deu erro${j.erro ? ` (${j.erro})` : ""}.`
              : `A última coleta boa do Imovelweb tem mais de ${IMOVELWEB_DIAS_DESATUALIZADO} dias.`;
    }
    return {
      tipo: "faixa",
      aviso: opts.admin ? desde : `${desde} ${AVISO_IMOVELWEB_CORRETOR}`,
      motivoAdmin: motivo,
    };
  }
  const col = (rotulo: string, x: JanelaImovelweb) => {
    if (x.views == null) return { rotulo, valor: "sem dado", detalhe: null, semDado: true };
    const c = contatos && x.contacts != null ? ` · ${nBR(x.contacts)} contatos` : "";
    return { rotulo, valor: nBR(x.views), detalhe: `visualizações${c}`, semDado: false };
  };
  const colunas = [col("Últimos 180 dias", j.d180), col("Total no Imovelweb", j.total)];
  const nenhum = colunas.every((c) => c.semDado);
  const rodape =
    `Coletado em ${fmtDate(opts.coletadoEm ?? j.coletadoEm)}` +
    (nenhum
      ? " · ainda sem números neste formato (não mostramos o número de 30 dias no lugar)"
      : j.total.views != null
        ? " · o total é tudo o que o Imovelweb guarda deste anúncio"
        : "");
  return { tipo: "numeros", colunas, rodape };
}

const nBR = (x: number) => x.toLocaleString("pt-BR");

export function totalViews(l: ListingFeedback): number {
  return l.lines.reduce((s, x) => s + (x.views ?? 0), 0);
}
export function totalContacts(l: ListingFeedback): number {
  return l.lines.reduce((s, x) => s + (x.contacts ?? 0), 0);
}

/**
 * Diagnóstico simples (regra fixa; a IA entra depois). Usa só números confirmados dos portais
 * + o tráfego pago lançado dentro do período do relatório (t_f3f64be0), quando houver.
 */
export function diagnosis(l: ListingFeedback, paid?: PaidTrafficSummary | null): string {
  const ok = l.lines.filter((x) => x.confirmed);
  // Exposição/conversão olham os PORTAIS: anúncio pago tem muita visualização e pouco contato por natureza e
  // distorceria a razão. O tráfego pago entra como contatos extras e como texto próprio.
  const v = ok.reduce((s, x) => s + (x.views ?? 0), 0);
  const c = ok.reduce((s, x) => s + (x.contacts ?? 0), 0) + (paid?.contacts ?? 0);
  if (!ok.length && !paid) return "";
  if (!ok.length && paid)
    return paid.contacts > 0
      ? "O tráfego pago está trazendo contatos. Seguimos acompanhando os interessados."
      : "O tráfego pago está gerando visualizações. Seguimos acompanhando para transformar em contatos.";
  if (v < 20)
    return "O anúncio está com pouca exposição. Vale reforçar fotos, título e destaque nos portais.";
  if (c === 0 || c / v < 0.01)
    return "Muita gente está vendo o imóvel, mas poucos estão pedindo informações. Preço e primeiras fotos costumam ser o ponto de ajuste.";
  return "O imóvel está atraindo visitas e contatos. Seguimos acompanhando os interessados.";
}

const n = (x: number) => x.toLocaleString("pt-BR");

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
  /** Tráfego pago lançado no período do relatório (sem valor investido, por construção). */
  paid?: PaidTrafficSummary | null;
  /** Visitas presenciais do Visita MAX no período (t_d3ea95ad). Sem visitas = mensagem igual à de antes. */
  visitas?: VisitasResumo | null;
}): string {
  const { listing, paid } = opts;
  const ok = listing.lines.filter((x) => x.confirmed);
  const linhas = ok.map(
    (x) =>
      `• ${x.label} (${x.periodText}): ${n(x.views ?? 0)} visualizações e ${n(x.contacts ?? 0)} contatos`,
  );
  if (paid)
    linhas.push(
      `• ${paidOwnerLabel(paid)} (${paidPeriodText(paid)}): ${n(paid.views)} visualizações e ${n(paid.contacts)} contatos`,
    );
  // Linha "Total" só quando há tráfego pago junto (sem ele, a mensagem fica igual à de antes).
  if (paid && linhas.length > 1) {
    const tv = ok.reduce((s, x) => s + (x.views ?? 0), 0) + (paid?.views ?? 0);
    const tc = ok.reduce((s, x) => s + (x.contacts ?? 0), 0) + (paid?.contacts ?? 0);
    linhas.push(`Total: ${n(tv)} visualizações e ${n(tc)} contatos`);
  }
  const outros = listing.lines.filter((x) => !x.confirmed && !x.error).map((x) => x.label);
  const agency = opts.agencyName?.trim();
  const assinatura = opts.brokerName
    ? `\n${opts.brokerName.split(" ")[0]}${agency ? ` — ${agency}` : ""}`
    : "";
  const partes = [
    `Olá${opts.ownerName ? `, ${opts.ownerName.split(" ")[0]}` : ""}! Tudo bem?`,
    paid
      ? `Segue o acompanhamento do seu imóvel (código ${listing.code}) nos portais e no tráfego pago:`
      : `Segue o acompanhamento do seu imóvel (código ${listing.code}) nos portais:`,
    linhas.join("\n"),
    outros.length ? `Ele também está anunciado em: ${outros.join(", ")}.` : "",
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
 * Tráfego pago (t_f3f64be0): entra separado e com o canal lançado, sem valor investido, para a IA não
 * confundir com portal nem inventar origem.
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
    ? `- Tráfego pago lançado pelo corretor (${paidChannelsText(paid) || "canal não informado"}, ${paidPeriodText(paid)}): ${paid.views} visualizações, ${paid.contacts} contatos. Não é portal; cite só como "tráfego pago" e só esses canais.`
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
