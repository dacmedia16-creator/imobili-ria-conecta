// Só números por anúncio (visualizações e contatos; aparições e período quando o portal informa).
// Nunca repassa identificador interno do portal, detalhe de contato, cookie ou cabeçalho. Valida antes de gravar.
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// O Imovelweb às vezes devolve o MESMO anúncio duas vezes na paginação (visto em 26/11: mesmo código, mesmo id e
// mesmos números). Cópia idêntica é descartada; mesmo código com números diferentes continua sendo recusado.
// A deduplicação só roda DEPOIS de validar todos os itens originais: uma cópia com erro derruba a leitura inteira.
const sameRow = (a, b) => ['code', 'external_id', 'views', 'contacts', 'impressions', 'from', 'to', 'error']
  .every(k => (a[k] ?? null) === (b[k] ?? null));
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
      (x.from != null && !isoDate(x.from)) || (x.to != null && !isoDate(x.to)))) {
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
    return row;
  });
  return { items, total };
}
