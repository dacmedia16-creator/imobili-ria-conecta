// Adaptador do banco (PostgREST do Supabase) da janela "Conecte seus portais". Separado do server.mjs para ser testado
// com fetch falso (t_16345bf2; revisão t_a5e4ec7a item 5). Nenhum texto do banco é repassado: erro vira "banco <status>".
export function createDb({ api, anonKey, serviceKey, fetchImpl = fetch, timeoutMs = 15_000 }) {
  async function rest(path, { method = 'GET', body, bearer } = {}) {
    const headers = { 'content-type': 'application/json' };
    headers.apikey = bearer ? anonKey : serviceKey;
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    else if (!serviceKey.startsWith('sb_')) headers.authorization = `Bearer ${serviceKey}`; // chave antiga em formato JWT
    const r = await fetchImpl(`${api}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`banco ${r.status}`);
    return r.status === 204 ? null : r.json();
  }
  const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  return {
    claim: (token, jwt) => rest('/rest/v1/rpc/portal_login_claim', { method: 'POST', body: { _token: token }, bearer: jwt }),
    // _reason: código fixo (FAILURE_REASONS); o banco recusa qualquer outro texto.
    async finish(id, status, reason = null) {
      const call = withReason => rest('/rest/v1/rpc/portal_login_finish', { method: 'POST',
        body: { _id: id, _status: status, _updated: null, ...(withReason ? { _reason: reason } : {}) } });
      if (!reason) return call(false);
      // shortcut: banco ainda sem a migration 20261204060000 (função de 3 argumentos) -> fecha o ticket sem o motivo;
      // o motivo continua no journal. Remover quando a migration estiver em produção.
      return call(true).catch(e => (/^banco 404/.test(e.message) ? call(false) : Promise.reject(e)));
    },
    ingest: (id, window, items, total) => rest('/rest/v1/rpc/portal_login_ingest', { method: 'POST', body: { _id: id, _window: window, _items: items, _total: total } }),
    // Régua da trava de leitura cortada (mesma do gravar-coleta.py): MAIOR listings_ok com status 'ok' da org/portal nos
    // 30 dias civis ANTERIORES a `hoje` (dia de São Paulo, o mesmo em que portal_login_ingest grava), sem incluir hoje:
    // collected_on em [hoje − 30, hoje). Sem histórico = null (sem trava).
    async lastGood(org, portal, hoje) {
      if (!isoDate(hoje)) throw new Error('banco 400');
      const de = new Date(Date.parse(`${hoje}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
      const rows = await rest(`/rest/v1/portal_collection_runs?organization_id=eq.${encodeURIComponent(org)}` +
        `&portal=eq.${encodeURIComponent(portal)}&status=eq.ok&listings_ok=gt.0` +
        `&collected_on=gte.${de}&collected_on=lt.${hoje}` +
        '&select=listings_ok,collected_on&order=listings_ok.desc,collected_on.desc&limit=1');
      const n = Number(rows?.[0]?.listings_ok);
      return Number.isSafeInteger(n) && n > 0 ? { listings_ok: n, collected_on: String(rows[0].collected_on) } : null;
    },
    // Registra a leitura do dia como 'failed' com mensagem fixa (mesmo caminho do --falha da coleta semanal).
    // portal_mark_failed nunca sobrescreve um dia já gravado como 'ok'/'partial'.
    markFailed: (org, portal, on, message) => rest('/rest/v1/rpc/portal_mark_failed', { method: 'POST',
      body: { _org: org, _portal: portal, _on: on, _message: message } }),
    async ticketStatus(id) {
      const rows = await rest(`/rest/v1/portal_login_tickets?id=eq.${encodeURIComponent(id)}&select=status`);
      return rows.length === 1 ? rows[0].status : 'revoked';
    },
  };
}
