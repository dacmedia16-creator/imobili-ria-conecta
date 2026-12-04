// Só números por anúncio (visualizações e contatos; aparições e período quando o portal informa).
// Nunca repassa identificador interno do portal, detalhe de contato, cookie ou cabeçalho. Valida antes de gravar.
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export function metricPayload(collected) {
  const input = collected?.items;
  if (!Array.isArray(input) || input.length < 1 || input.length > 5000) throw new Error('Dados incompletos');
  if (input.some(x => x.error || typeof x.code !== 'string' || x.code.length < 1 || x.code.length > 120 ||
      !count(x.views) || !count(x.contacts) || (x.impressions != null && !count(x.impressions)) ||
      (x.from != null && !isoDate(x.from)) || (x.to != null && !isoDate(x.to)))) {
    throw new Error('Dados incompletos');
  }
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
