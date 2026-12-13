// Só números por anúncio (visualizações e contatos; aparições e período quando o portal informa).
// Nunca repassa identificador interno do portal, detalhe de contato, cookie ou cabeçalho. Valida antes de gravar.
const count = (v) => Number.isSafeInteger(v) && v >= 0;
// Data ISO que existe no calendário (2026-02-30 é recusada).
const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(Date.parse(v + 'T00:00:00Z')).toISOString().slice(0, 10) === v;
// Imovelweb, 180 dias e total (t_33a17369, mesma régua da coleta semanal): contagem inteira >= 0 ou null; erro da janela
// só nos 2 formatos curtos escritos pelo coletor, nunca texto do portal; erro junto com número da MESMA janela = recusa.
const W180 = ['views_180d', 'impressions_180d', 'contacts_180d'];
const WTOT = ['views_total', 'impressions_total', 'contacts_total'];
const WDATA = ['window_180_from', 'window_180_to'];
const EXTRA = [...W180, ...WDATA, 'error_180d', ...WTOT, 'error_total'];
const shortError = (v) => typeof v === 'string' && /^HTTP ([1-5]\d\d|falhou)$/.test(v);
function badWindows(x) {
  if ([...W180, ...WTOT].some((k) => x[k] != null && !count(x[k]))) return true;
  if (WDATA.some((k) => x[k] != null && !isoDate(x[k]))) return true;
  if (['error_180d', 'error_total'].some((k) => x[k] != null && !shortError(x[k]))) return true;
  if (x.error_180d != null && W180.some((k) => x[k] != null)) return true;
  if (x.error_total != null && WTOT.some((k) => x[k] != null)) return true;
  return false;
}

// O Imovelweb às vezes devolve o MESMO anúncio duas vezes na paginação (visto em 26/11: mesmo código, mesmo id e
// mesmos números). Cópia idêntica é descartada; mesmo código com números diferentes continua sendo recusado.
// A deduplicação só roda DEPOIS de validar todos os itens originais: uma cópia com erro derruba a leitura inteira.
// Chaves extras: "ausente" e "null explícito" NÃO são a mesma coisa no envio ao banco (ausente = o banco preserva a
// janela do mesmo dia, 20270415150000; null = a janela foi lida sem número). Por isso comparam também a PRESENÇA
// exatamente como metricPayload serializa (k in x e valor diferente de undefined); senão a ordem das cópias mudaria o payload.
const sent = (x, k) => k in x && x[k] !== undefined;
const sameRow = (a, b) => ['code', 'external_id', 'views', 'contacts', 'impressions', 'from', 'to', 'error'].every(k => (a[k] ?? null) === (b[k] ?? null)) &&
  EXTRA.every(k => sent(a, k) === sent(b, k) && (a[k] ?? null) === (b[k] ?? null));
function dropExactDuplicates(items) {
  const seen = new Map(); const out = [];
  for (const x of items) {
    const prev = seen.get(x?.code);
    if (prev && sameRow(prev, x)) continue;
    if (!prev) seen.set(x?.code, x);
    out.push(x);
  }
  return out;
}

// Leitura explicitamente vazia: o coletor terminou normalmente e não achou nenhum anúncio (lista [] e total 0).
// Não é página malformada (sem lista, lista que não é array, ou total > 0 com lista vazia). Serve só para a trava de
// leitura cortada comparar zero com o histórico; nunca é gravada (metricPayload continua recusando lista vazia).
export function isExplicitEmpty(collected) {
  return Array.isArray(collected?.items) && collected.items.length === 0 && collected.online === 0;
}

export function metricPayload(collected) {
  const raw = collected?.items;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 5000) throw new Error('Dados incompletos');
  if (raw.some(x => !x || typeof x !== 'object' || x.error || typeof x.code !== 'string' || x.code.length < 1 || x.code.length > 120 ||
      !count(x.views) || !count(x.contacts) || (x.impressions != null && !count(x.impressions)) ||
      (x.from != null && !isoDate(x.from)) || (x.to != null && !isoDate(x.to)) || badWindows(x))) {
    throw new Error('Dados incompletos');
  }
  const input = dropExactDuplicates(raw);
  const codes = new Set(input.map(x => x.code));
  if (codes.size !== input.length) throw new Error('Anúncios duplicados');
  const total = Number(collected.online ?? input.length);
  if (!Number.isSafeInteger(total) || total < input.length || total > 50000) throw new Error('Total inválido');
  const items = input.map(x => {
    const row = { code: x.code, views: x.views, contacts: x.contacts };
    if (x.impressions != null) row.impressions = x.impressions; // relatório igual ao da coleta semanal
    if (x.from != null) row.from = x.from;
    if (x.to != null) row.to = x.to;
    // Só as chaves que vieram: item sem nenhuma chave de uma janela deixa o banco preservar a do mesmo dia
    // (portal_ingest, 20270415150000). Valor null explícito vai como null (a janela foi lida sem esse número).
    for (const k of EXTRA) if (k in x && x[k] !== undefined) row[k] = x[k];
    return row;
  });
  return { items, total };
}
