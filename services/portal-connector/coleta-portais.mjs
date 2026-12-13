// Coleta SOMENTE LEITURA das métricas por anúncio de venda; CDP definido pela sessão isolada.
// Uso: node coleta-portais.mjs imovelweb|cliqueimudei|zap|chavesnamao [saida.json] [--max N]
// Nunca imprime cabeçalhos de sessão nem tokens. Só leitura (GET; no Chaves na Mão, POST de busca da listagem).
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , portal, out = `/tmp/${process.argv[2]}-${new Date().toISOString().slice(0, 10)}.json`] = process.argv;
const maxIdx = process.argv.indexOf('--max'); const MAX = maxIdx > 0 ? Number(process.argv[maxIdx + 1]) : Infinity;
const CDP = process.env.PORTAIS_CDP || 'http://127.0.0.1:9224';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Prefixo fixo lido pelo conector (CDP_BLOQUEADO): o navegador recusou o leitor. Sem isso o processo saía mudo
// (código 13, \"unsettled top-level await\") e a falha da janela ficava sem motivo (t_a7246c97).
const CDP_REFUSED = 'CDP_BLOQUEADO';
async function openTab(url, cdp = CDP, { openTimeoutMs = 10_000 } = {}) {
  const r0 = await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT' }).catch(() => null);
  if (!r0?.ok) throw new FalhaIw(`${CDP_REFUSED}: navegador não respondeu ao leitor (HTTP ${Number.isInteger(r0?.status) ? r0.status : 'sem resposta'})`);
  const t = await r0.json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = {}; const listeners = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) return pend[m.id](m); listeners.forEach(f => f(m)); };
  // Chromium com DevTools bloqueado por política responde 403 \"Target is not inspectable\" no WebSocket.
  const opened = await new Promise(r => {
    const timer = setTimeout(() => r(false), openTimeoutMs);
    ws.onopen = () => { clearTimeout(timer); r(true); };
    ws.onerror = ws.onclose = () => { clearTimeout(timer); r(false); };
  });
  if (!opened) {
    try { ws.close(); } catch {}
    await fetch(`${cdp}/json/close/${t.id}`).catch(() => {});
    throw new FalhaIw(`${CDP_REFUSED}: o navegador recusou a conexão do leitor (política de DevTools?)`);
  }
  ws.onerror = ws.onclose = null;
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error('js: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result?.result?.value; };
  const close = async () => { try { ws.close(); } catch {} await fetch(`${cdp}/json/close/${t.id}`).catch(() => {}); };
  return { send, evalJs, close, on: f => listeners.push(f), url };
}

// ---- Imovelweb: núcleo sem CDP (testável com fetch falso). t_33a17369: MESMA lógica aprovada da coleta semanal
// (F2 t_ef55495a, SPEC t_0bc8ce51 §4 regras 3, 6 e 8; revisão t_a5e4ec7a), portada de
// max-tecnologia/t_16345bf2/cand/coleta-portais.mjs: por anúncio de venda, 30d + 180d + total.
// get1(url) faz UMA chamada GET e devolve {ok: json} (HTTP 200) ou {err: status}. Nada aqui vê cabeçalho de sessão.
// Sessão caída usa o texto que o conector já reconhece (failureReason -> 'sessao_nao_encontrada').
export const IW_SESSAO_CAIU = 'Imovelweb: sessão não encontrada (login expirado?)';
export class SessaoCaiu extends Error { constructor() { super(IW_SESSAO_CAIU); this.name = 'SessaoCaiu'; } }
// Falha com texto FIXO escrito por nós (só números já validados entram). No Imovelweb é a ÚNICA mensagem de erro que
// chega ao stdout; qualquer outra exceção (CDP, JSON, rede, exceptionDetails da página) sai como IW_ERRO_INESPERADO,
// sem o texto original (devolução 1 do t_33a17369, mesma regra da semanal t_16345bf2).
export class FalhaIw extends Error { constructor(msg) { super(msg); this.name = 'FalhaIw'; } }
export const IW_ERRO_INESPERADO = 'Imovelweb: erro inesperado na coleta';
export const IW_SAIDA_COM_SESSAO = 'Imovelweb: saida recusada (dado da sessao na resposta)';
// Erro curto de janela escrito por nós (nunca texto do portal): 'HTTP nnn' ou 'HTTP falhou' (rede/CDP/JSON/sem número).
const httpCurto = s => (Number.isInteger(s) && s >= 100 && s <= 599 ? 'HTTP ' + s : 'HTTP falhou');
const IW_LISTA = page => `/avisos-api/panel/api/v2/postings?page=${page}&limit=50&searchParameters=sort:modifiedNewer&onlineFirst=true`;
const IW_30D = id => `/avisos-api/panel/api/v2/postings/getpostingviewsstats?postingId=${encodeURIComponent(id)}`;
export const IW_STAT = (id, de, ate) => `/avisos-api/panel/api/v1/statistic/posting/${encodeURIComponent(id)}?days=0&startPeriod=${de}&endPeriod=${ate}`;
export const IW_TOTAL_DESDE = '2000-01-01'; // "total" = o que o portal guarda (não informa data de publicação)
// Formatos aceitos na SAÍDA (fronteira do sigilo, igual à semanal): código RE/MAX (letras, dígitos, ponto, hífen,
// barra baixa), id numérico e data ISO. Nada fora disso vai para o JSON, o stdout ou o banco.
const CODIGO_OK = /^[0-9A-Za-z][0-9A-Za-z._-]{0,59}$/;
const ID_OK = /^[1-9][0-9]{0,19}$/;
const DATA_OK = /^\d{4}-\d{2}-\d{2}$/;
const idTexto = v => (Number.isSafeInteger(v) && v > 0 ? String(v) : typeof v === 'string' && ID_OK.test(v) ? v : null);

// Repetição: só 403 e 5xx repetem (espera 20/40/60 s e renova a sessão). 401 = sessão caída: volta na hora, sem esperar.
export function iwGetJson(get1, { sleep, refresh, esperaMs = 20000 }) {
  return async url => {
    for (let a = 0; ; a++) {
      const r = await get1(url);
      if (r && 'ok' in r) return r;
      const repete = r?.err === 403 || (r?.err >= 500 && r?.err <= 599);
      if (!repete || a >= 3) return r;
      await sleep(esperaMs * (a + 1)); await refresh();
    }
  };
}

// Dia em São Paulo (UTC−3, sem horário de verão desde 2019) e soma de dias em data ISO.
export const diaBR = (ms = Date.now()) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
export const somaDias = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

const contagem = v => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const data = v => (typeof v === 'string' && DATA_OK.test(v) ? v : null);
// statistic/posting -> {views, impressions, contacts} ou {erro}. Sem visitas numéricas = sem dado (nunca copia o 30d).
export function lerStat(g) {
  if (!g || g.falhou || g.err || !('ok' in g)) return { erro: g?.falhou ? 'HTTP falhou' : httpCurto(g?.err) };
  const s = g.ok || {};
  const views = contagem(s.visit?.total);
  if (views === null) return { erro: 'HTTP falhou' };
  return { views, impressions: contagem(s.impression?.total), contacts: contagem(s.leads?.total) };
}

// Lê TODOS os ONLINE (t_481bbe28/t_ef55495a): filtra ONLINE em todas as páginas e só para em página vazia ou página
// inteira sem ONLINE; repetido por postingId (a lista desliza entre páginas) entra uma vez só.
export async function iwListarOnline(getJson, { max = Infinity, sleep }) {
  const items = []; const vistos = new Set(); let page = 1; let descartados = 0;
  while (true) {
    // shortcut: 200 páginas × 50 = 10 mil anúncios; acima disso falha em vez de girar sem fim.
    if (page > 200) throw new FalhaIw('Imovelweb lista passou de 200 paginas');
    let g;
    // exceção da página (exceptionDetails, JSON, CDP) nunca tem o texto repassado.
    try { g = await getJson(IW_LISTA(page)); } catch { throw new FalhaIw('Imovelweb lista HTTP falhou na pagina ' + page + ' (ja lidos ' + items.length + ')'); }
    if (g?.err === 401) throw new SessaoCaiu();
    if (!g || g.err || !('ok' in g)) throw new FalhaIw('Imovelweb lista ' + httpCurto(g?.err) + ' na pagina ' + page + ' (ja lidos ' + items.length + ')');
    // HTTP 200 sem a lista é FALHA, não fim da paginação (t_16345bf2).
    if (!Array.isArray(g.ok?.postings)) throw new FalhaIw('Imovelweb lista sem dados na pagina ' + page + ' (ja lidos ' + items.length + ')');
    const p = g.ok.postings.map(x => ({ id: idTexto(x?.postingId), code: x?.internalCode, st: x?.stateAndDates?.[0]?.status,
      ops: (Array.isArray(x?.pricesOperationTypes) ? x.pricesOperationTypes : []).map(o => String(o?.operationType)) }));
    const on = p.filter(x => x.st === 'ONLINE');
    for (const x of on) {
      // id ou código fora do formato não entra (não dá para consultar nem gravar com segurança); conta em descartados.
      if (!x.id || typeof x.code !== 'string' || !CODIGO_OK.test(x.code)) { descartados++; continue; }
      if (vistos.has(x.id)) continue; vistos.add(x.id); items.push(x);
    }
    if (p.length === 0 || on.length === 0 || items.length >= max) break;
    page++; await sleep(600);
  }
  items.descartados = descartados;
  return items;
}

// Coleta: lista + por anúncio de venda 3 GET (30d; 180d; total), com pausa de 800 ms após cada chamada.
// Janelas ISOLADAS: a falha de uma (401, HTTP, rede, JSON) só deixa aquela janela sem número (error / error_180d /
// error_total); as outras seguem. O 30d nunca é copiado. Parada global (sem gravar) em 401 na lista ou em 401 em
// 3 anúncios seguidos (SPEC regra 6).
export async function iwColetar(getJson, { max = Infinity, sleep, hoje = diaBR(), pausaMs = 800 }) {
  const items = await iwListarOnline(getJson, { max, sleep });
  const opsCount = {}; items.forEach(p => p.ops.forEach(o => (opsCount[o] = (opsCount[o] || 0) + 1)));
  const sale = items.filter(p => p.ops.includes('1')); // 1 = venda (2 = aluguel)
  const de180 = somaDias(hoje, -180);
  const janela = async url => {
    let g;
    try { g = await getJson(url); } catch { g = { falhou: true }; }
    await sleep(pausaMs);
    return g && typeof g === 'object' ? g : { falhou: true };
  };
  const res = []; let seguidos401 = 0;
  for (const p of sale.slice(0, max)) {
    const g30 = await janela(IW_30D(p.id));
    const g180 = await janela(IW_STAT(p.id, de180, hoje));
    const gTot = await janela(IW_STAT(p.id, IW_TOTAL_DESDE, hoje));
    if ([g30, g180, gTot].some(g => g.err === 401)) { if (++seguidos401 >= 3) throw new SessaoCaiu(); } else seguidos401 = 0;
    const s = g30.ok;
    const r30 = g30.falhou || g30.err || !('ok' in g30) ? { error: g30.falhou ? 'HTTP falhou' : httpCurto(g30.err) }
      : { impressions: contagem(s?.impressions), views: contagem(s?.views), contacts: contagem(s?.leadUsers), from: data(s?.from), to: data(s?.to) };
    const s180 = lerStat(g180); const sTot = lerStat(gTot);
    res.push({ code: p.code, external_id: p.id, ...r30,
      ...(s180.erro ? { error_180d: s180.erro } : { views_180d: s180.views, impressions_180d: s180.impressions, contacts_180d: s180.contacts, window_180_from: de180, window_180_to: hoje }),
      ...(sTot.erro ? { error_total: sTot.erro } : { views_total: sTot.views, impressions_total: sTot.impressions, contacts_total: sTot.contacts }) });
  }
  return { portal: 'imovelweb', window: 'last_30d', scope: 'venda', online_all: items.length, descartados: items.descartados ?? 0, ops_count: opsCount,
    online: sale.length, window_180: { from: de180, to: hoje }, total_from: IW_TOTAL_DESDE, items: res };
}

// ---- Fronteira de saída do Imovelweb (portada da semanal t_16345bf2; devolução 1 do t_33a17369). O JSON é REMONTADO
// só com chaves conhecidas e valores validados (contagem inteira, data ISO, código/id no formato acima, erro curto da
// janela). Anúncio com campo fora do formato ou com texto que contenha um valor de sessão visto nesta execução
// (comparação por campo, qualquer tamanho, inclusive sessões renovadas) NÃO sai: é descartado e contado em
// `descartados`. Na conferência final, se qualquer chave ou valor (inclusive número como texto) ainda contiver a sessão,
// a saída inteira é recusada com mensagem fixa e nada é gravado (falha fechada).
const ERROS_OK = /^HTTP ([1-5]\d\d|falhou)$/; // D2: só os 2 formatos curtos
const NUM_ITEM = ['impressions', 'views', 'contacts', 'views_180d', 'impressions_180d', 'contacts_180d', 'views_total', 'impressions_total', 'contacts_total'];
const DATA_ITEM = ['from', 'to', 'window_180_from', 'window_180_to'];
const ERRO_ITEM = ['error', 'error_180d', 'error_total'];
export function saidaIw(r, segredos = []) {
  class Fora extends Error {}
  const recusa = () => { throw new FalhaIw('Imovelweb: saida recusada (formato inesperado)'); };
  const fora = () => { throw new Fora(); };
  const sec = [...segredos].filter(v => typeof v === 'string' && v.length > 0);
  const txt = (v, re, falha = recusa) => {
    if (typeof v === 'string' && sec.some(s => v.includes(s))) { if (falha === fora) fora(); throw new FalhaIw(IW_SAIDA_COM_SESSAO); }
    if (typeof v !== 'string' || !re.test(v)) falha();
    return v;
  };
  const num = v => { if (v !== null && contagem(v) === null) recusa(); return v; };
  if (!r || !Array.isArray(r.items)) recusa();
  const ops = {};
  for (const [k, v] of Object.entries(r.ops_count || {})) if (/^\d{1,2}$/.test(k)) ops[k] = num(v);
  const items = []; let descartados = num(r.descartados ?? 0);
  for (const x of r.items) {
    try {
      if (!x || typeof x !== 'object') fora();
      const y = { code: txt(x.code, CODIGO_OK, fora), external_id: txt(x.external_id, ID_OK, fora) };
      for (const k of NUM_ITEM) if (k in x) { const v = x[k] ?? null; if (v !== null && contagem(v) === null) fora(); y[k] = v; }
      for (const k of DATA_ITEM) if (k in x) y[k] = x[k] == null ? null : txt(x[k], DATA_OK, fora);
      for (const k of ERRO_ITEM) if (k in x) y[k] = txt(x[k], ERROS_OK, fora);
      for (const k of Object.keys(x)) if (!(k in y)) fora(); // chave desconhecida = não passa adiante
      items.push(y);
    } catch (e) { if (!(e instanceof Fora)) throw e; descartados++; }
  }
  const saida = { portal: 'imovelweb', window: 'last_30d', scope: 'venda', online_all: num(r.online_all), descartados,
    ops_count: ops, online: num(r.online), window_180: { from: txt(r.window_180?.from, DATA_OK), to: txt(r.window_180?.to, DATA_OK) },
    total_from: txt(r.total_from, DATA_OK), items };
  const folhas = v => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...folhas(x)]) : [String(v)]);
  if (sec.length && folhas(saida).some(t => sec.some(s => t.includes(s)))) throw new FalhaIw(IW_SAIDA_COM_SESSAO);
  return saida;
}
// Valores de cabeçalho de sessão vistos nesta execução (qualquer tamanho, todas as renovações). Ficam na memória do
// processo até o fim (inclusive na hora de imprimir), só para a checagem de saidaIw e da linha final do stdout.
const SEGREDOS = new Set();
export const lembrarSegredo = v => { if (typeof v === 'string' && v.length > 0) SEGREDOS.add(v); };
// Mensagem de erro do Imovelweb para o stdout: só FalhaIw/SessaoCaiu (texto nosso); o resto vira texto fixo. Se ainda
// assim o texto contiver um valor de sessão, sai o texto fixo.
export const mensagemIw = (e, segredos = SEGREDOS) => {
  const m = e instanceof SessaoCaiu ? IW_SESSAO_CAIU : e instanceof FalhaIw ? e.message : IW_ERRO_INESPERADO;
  return [...segredos].some(s => typeof s === 'string' && s.length > 0 && m.includes(s)) ? IW_ERRO_INESPERADO : m;
};

async function imovelweb() {
  const tab = await openTab();
  let hdr = null;
  tab.on(m => {
    if (hdr) return;
    const isReq = m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/avisos-api/');
    const isExtra = m.method === 'Network.requestWillBeSentExtraInfo';
    if (!isReq && !isExtra) return;
    const h0 = isReq ? m.params.request.headers : m.params.headers;
    const h = Object.fromEntries(Object.entries(h0 || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (h.sessionid && (isReq || h['x-panel-portal'])) {
      const skip = new Set(['cookie', 'host', 'content-length', 'connection', 'accept-encoding', 'origin', 'referer', 'user-agent']);
      hdr = Object.fromEntries(Object.entries(h).filter(([k]) => !k.startsWith(':') && !k.startsWith('sec-') && !skip.has(k)));
      hdr.accept = 'application/json';
      lembrarSegredo(hdr.sessionid); // toda sessão vista (inclusive após renovação) entra na checagem de saída
    }
  });
  await tab.send('Network.enable');
  const refresh = async () => {
    hdr = null;
    await tab.send('Page.navigate', { url: 'https://www.imovelweb.com.br/panel/avisos' });
    for (let i = 0; i < 60 && !hdr; i++) await sleep(500);
    if (!hdr) return false;
    await sleep(3000);
    await tab.evalJs(`window.__H=${JSON.stringify(hdr)};1`); hdr = null; // cabeçalho fica só dentro da página
    return true;
  };
  if (!(await refresh())) { await tab.close(); throw new FalhaIw('Imovelweb: sessão não encontrada (login expirado?)'); }
  // Uma chamada GET; a página devolve só {ok: json} ou {err: status} (o cabeçalho nunca sai da página).
  const get1 = async url => JSON.parse(await tab.evalJs(`(async()=>{const r=await fetch(${JSON.stringify(url)},{headers:window.__H});
        return JSON.stringify(r.status===200?{ok:await r.json()}:{err:r.status});})()`));
  try {
    // A saída passa pela fronteira (saidaIw): só campos validados e nenhum valor de sessão visto nesta execução.
    return saidaIw(await iwColetar(iwGetJson(get1, { sleep, refresh }), { max: MAX, sleep }), SEGREDOS);
  } finally {
    await tab.evalJs('delete window.__H;1').catch(() => {}); await tab.close();
  }
}

async function cliqueimudei() {
  const tab = await openTab();
  await tab.send('Page.navigate', { url: 'https://app.leads4sales.com.br/admin' });
  await sleep(8000);
  const ok = await tab.evalJs(`(()=>{for(const k of Object.keys(localStorage)){const v=localStorage.getItem(k);const m=v&&v.match(/eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+/);if(m){window.__T=m[0];return true}}return false})()`);
  if (!ok) { await tab.close(); throw new Error('Cliquei Mudei: sessão não encontrada (login expirado?)'); }
  const res = []; let page = 1; let online = 0; let allCount = 0;
  while (res.length < MAX) {
    const r = JSON.parse(await tab.evalJs(`(async()=>{const r=await fetch('https://api.leads4sales.com.br/api/realty/list?limit=100&page=${page}&q=&status=online&order=createdAt&transaction=all',{headers:{Authorization:'Bearer '+window.__T}});
      if(r.status!==200) return JSON.stringify({err:r.status});const j=await r.json();
      return JSON.stringify({pt:j.page_total,count:j.count,p:(j.list||[]).map(x=>({id:x.id,code:x.code,hits:x.hits,leads:x.leads_count,sale:x.is_for_sale===true||x.is_for_sale==='true'||x.is_for_sale===1}))});})()`));
    if (r.err) { await tab.close(); throw new Error('Cliquei Mudei lista HTTP ' + r.err); }
    online = r.count ?? online;
    for (const x of r.p) { allCount++; if (x.sale) res.push({ code: x.code, external_id: String(x.id), views: x.hits ?? null, contacts: x.leads ?? null }); }
    if (!r.p.length || (r.pt && page >= r.pt)) break;
    page++; await sleep(600);
  }
  // A lista vem com hits/leads vazios: buscar os números no count-leads, em blocos de 50.
  for (let i = 0; i < res.length; i += 50) {
    const chunk = res.slice(i, i + 50);
    const q = chunk.map(x => 'ids=' + encodeURIComponent(x.external_id)).join('&');
    const r = JSON.parse(await tab.evalJs(`(async()=>{const r=await fetch('https://api.leads4sales.com.br/api/realty/count-leads?${q}',{headers:{Authorization:'Bearer '+window.__T}});
      return JSON.stringify(r.status===200?await r.json():{err:r.status});})()`));
    if (r.err) { chunk.forEach(x => { x.views = null; x.contacts = null; x.error = 'HTTP ' + r.err; }); continue; }
    const by = new Map(Object.values(r).map(v => [String(v.id), v]));
    for (const x of chunk) {
      const v = by.get(x.external_id);
      if (!v) { x.views = null; x.contacts = null; x.error = 'sem dado'; continue; }
      const num = z => (z === '' || z == null || isNaN(Number(z)) ? null : Number(z));
      x.views = num(v.hits); x.contacts = num(v.leads_count);
    }
    await sleep(600);
  }
  await tab.evalJs('delete window.__T;1'); await tab.close();
  return { portal: 'cliqueimudei', window: 'unknown', scope: 'venda', online_all: online, online: res.length, items: res.slice(0, MAX) };
}


async function zap() {
  const tab = await openTab();
  let cap = null;
  tab.on(m => {
    if (cap || m.method !== 'Network.requestWillBeSent') return;
    const q = m.params.request;
    if (q.method !== 'POST' || !q.url.startsWith('https://gandalf-api.grupozap.com/')) return;
    try {
      const b = JSON.parse(q.postData || '{}');
      if (b.operationName === 'listings' && b.variables?.pageSize) {
        const skip = new Set(['cookie', 'host', 'content-length', 'connection', 'accept-encoding', 'origin', 'referer', 'user-agent']);
        const h = Object.fromEntries(Object.entries(q.headers).filter(([k]) => !k.startsWith(':') && !k.toLowerCase().startsWith('sec-') && !skip.has(k.toLowerCase())));
        cap = { h, body: b };
      }
    } catch {}
  });
  await tab.send('Network.enable');
  await tab.send('Page.navigate', { url: 'https://canalpro.grupozap.com/ZAP_OLX/0/listings' });
  for (let i = 0; i < 60 && !cap; i++) await sleep(500);
  if (!cap) { await tab.close(); throw new Error('Grupo ZAP: sessão não encontrada (login expirado?)'); }
  await sleep(3000);
  await tab.evalJs(`window.__H=${JSON.stringify(cap.h)};window.__B=${JSON.stringify(cap.body)};1`); cap = null; // cabeçalho fica só dentro da página
  const res = []; let page = 1; let totalPages = 1; let total = null;
  do {
    let r;
    for (let a = 0; a < 4; a++) {
      r = JSON.parse(await tab.evalJs(`(async()=>{const b=Object.assign({},window.__B,{variables:Object.assign({},window.__B.variables,{pageSize:100,pageNumber:${page}})});
        const r=await fetch('https://gandalf-api.grupozap.com/',{method:'POST',headers:window.__H,body:JSON.stringify(b)});
        if(r.status!==200) return JSON.stringify({err:r.status});const j=await r.json();const L=j?.data?.listings;
        if(!L) return JSON.stringify({err:'sem dados '+JSON.stringify(j?.errors||'').slice(0,120)});
        return JSON.stringify({tp:L.totalPages,tr:L.totalResults,p:L.listListing.map(x=>({code:x.externalId,id:x.id,st:x.status,l:x.leads,bt:(x.pricingInfos||[]).map(i=>i.businessType)}))});})()`));
      if (!r.err) break;
      await sleep(20000 * (a + 1));
    }
    if (r.err) { await tab.close(); throw new Error('Grupo ZAP lista ' + r.err + ' na pagina ' + page + ' (ja lidos ' + res.length + ')'); }
    totalPages = r.tp || 1; total = r.tr ?? total;
    for (const x of r.p) {
      const l = x.l || {};
      const n = v => (v == null || isNaN(Number(v)) ? null : Number(v));
      const contacts = ['contactForm', 'phoneView', 'clickWhatsapp', 'clickSchedule', 'clickProposal'].map(k => n(l[k]));
      res.push({ code: x.code, external_id: String(x.id), status: x.st, business: x.bt, views: n(l.views),
        contacts: contacts.every(v => v === null) ? null : contacts.reduce((a, b) => a + (b || 0), 0),
        contacts_detail: { form: n(l.contactForm), phone: n(l.phoneView), whatsapp: n(l.clickWhatsapp), schedule: n(l.clickSchedule), proposal: n(l.clickProposal) } });
    }
    page++; await sleep(800);
  } while (page <= totalPages && res.length < MAX);
  await tab.evalJs('delete window.__H;delete window.__B;1'); await tab.close();
  const activeAll = res.filter(x => x.status === 'ACTIVE');
  const active = activeAll.filter(x => (x.business || []).includes('SALE'));
  const bt = {}; activeAll.forEach(x => (x.business || []).forEach(b => (bt[b] = (bt[b] || 0) + 1)));
  return { portal: 'zap', window: 'cumulative', scope: 'venda', total, online_all: activeAll.length, business_count: bt, online: active.length, items: active.slice(0, MAX) };
}

// Chaves na Mão: usa o Chrome SEPARADO com proxy BR (CDP 9224, perfil chrome-chavesnamao), porque o Cloudflare bloqueia o IP da VPS.
// O painel não tem API JSON: a listagem vem do mesmo POST de busca que a própria página faz (HTML dos cartões dentro de um JSON).
// Só leitura: nenhum clique; nenhum formulário de ação é enviado.
// Métricas por cartão (sem período informado -> window 'unknown'):
//   impressions = Exibições (aparições na busca), views = Cliques (aberturas do anúncio),
//   contacts = Propostas + Perguntas + Lead Telefone + Visita + Simular Finan. + Lead WhatsApp
//   (essa soma bate com "Contatos gerados" da página Estatísticas).
const CDP_CNM = CDP; // mesmo navegador ISOLADO da sessão; nunca o Chrome compartilhado da VPS.
async function chavesnamao() {
  const alive = await fetch(`${CDP_CNM}/json/version`).then(r => r.ok).catch(() => false);
  if (!alive) throw new Error('Chaves na Mão: Chrome do CDP 9224 não responde (reabrir o Chrome com proxy BR)');
  const tab = await openTab(undefined, CDP_CNM);
  const loginErr = 'Chaves na Mão: sessão não encontrada (login expirado?) - Denis precisa entrar no Chrome 9224 pelo noVNC';
  await tab.send('Page.navigate', { url: 'https://www.chavesnamao.com.br/minhaconta/meusanuncios/' });
  await sleep(10000);
  const st = JSON.parse(await tab.evalJs(`JSON.stringify({p:location.pathname,out:/Sair da Conta/.test(document.body.innerText),f:!!document.getElementById('frm_meus_anuncios_busca'),pw:!!document.querySelector('input[type=password]')})`));
  if (st.pw || /entrar|login/i.test(st.p) || !st.out) { await tab.close(); throw new Error(loginErr); }
  if (!st.f) { await tab.close(); throw new Error('Chaves na Mão: tela de anúncios mudou (formulário de busca não encontrado)'); }
  const res = []; let page = 1; let totalSale = null; let qtdAtivo = null;
  while (res.length < MAX) {
    let r;
    for (let a = 0; a < 3; a++) {
      r = JSON.parse(await tab.evalJs(`(async()=>{
        const b=new URLSearchParams({status:'ativo',exportar:'0',txt:'',finalidade:'V',ordem:'',data_inicial:'',data_final:''});
        const r=await fetch('/minhaconta/meusanuncios/index/${page}',{method:'POST',body:b,headers:{'X-Requested-With':'XMLHttpRequest'}});
        if(r.status!==200) return JSON.stringify({err:r.status});
        let j; try{ j=await r.json(); }catch(e){ return JSON.stringify({login:/entrar|senha/i.test(r.url)||true}); }
        const d=new DOMParser().parseFromString(j.listaAnuncios||'','text/html');
        const num=s=>{const n=Number(String(s||'').replace(/\\D/g,''));return s==null||String(s).trim()===''?null:n;};
        const p=[...d.querySelectorAll('.galeria-moderna[data-anuncio-id]')].map(g=>{
          const c=g.closest('li.row')||g.parentElement; const s={};
          c.querySelectorAll('.stat-card').forEach(k=>{const l=k.querySelector('.stat-label'),v=k.querySelector('.stat-value');if(l&&v)s[l.textContent.trim().toLowerCase()]=num(v.textContent);});
          const ref=(c.querySelector('.referencia-info')?.textContent||'').match(/Ref\\.\\s*(\\S+)/);
          const at=(c.querySelector('.status-badge')?.textContent||'').trim();
          return {id:g.dataset.anuncioId,code:ref?ref[1]:null,st:at,s};});
        return JSON.stringify({tf:j.totalByFilter??null,qa:j.qtdAtivo??null,p});})()`));
      if (!r.err) break;
      await sleep(15000 * (a + 1));
    }
    if (r.login) { await tab.close(); throw new Error(loginErr); }
    if (r.err) { await tab.close(); throw new Error('Chaves na Mão lista HTTP ' + r.err + ' na pagina ' + page + ' (ja lidos ' + res.length + ')'); }
    totalSale ??= r.tf != null ? Number(r.tf) : null; qtdAtivo ??= r.qa != null ? Number(r.qa) : null;
    for (const x of r.p) {
      const s = x.s; const g = k => (k in s ? s[k] : null);
      const det = { proposal: g('propostas'), question: g('perguntas'), phone: g('lead telefone'), schedule: g('visita'), financing: g('simular finan.'), whatsapp: g('lead whatsapp') };
      const vals = Object.values(det);
      res.push({ code: x.code, external_id: String(x.id), status: x.st, impressions: g('exibições'), views: g('cliques'),
        contacts: vals.every(v => v === null) ? null : vals.reduce((a, b) => a + (b || 0), 0), contacts_detail: det,
        ...(x.code ? {} : { error: 'sem código de referência' }) });
    }
    if (!r.p.length || (totalSale != null && res.length >= totalSale)) break;
    page++; await sleep(1500);
  }
  await tab.close();
  return { portal: 'chavesnamao', window: 'unknown', scope: 'venda', online_all: qtdAtivo, online: totalSale ?? res.length, items: res.slice(0, MAX) };
}

// Só roda a coleta quando chamado direto (node coleta-portais.mjs ...); importar o arquivo (testes) não executa nada.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fn = { imovelweb, cliqueimudei, zap, chavesnamao }[portal];
  if (!fn) { console.error('portal inválido'); process.exit(2); }
  const t0 = Date.now();
  try {
    const r = await fn();
    r.collected_at = new Date().toISOString();
    writeFileSync(out, JSON.stringify(r), { mode: 0o600 });
    const err = r.items.filter(x => x.error).length;
    // Imovelweb: só contagens na linha OK (nada vindo do portal nem da sessão).
    const extra = portal === 'imovelweb'
      ? ` erros_180d=${r.items.filter(x => x.error_180d).length} erros_total=${r.items.filter(x => x.error_total).length} descartados=${r.descartados}` : '';
    console.log(`OK ${portal} ativos_todos=${r.online_all ?? '?'} venda=${r.online} coletados=${r.items.length} erros=${err}${extra} tempo=${Math.round((Date.now() - t0) / 1000)}s -> ${out}`);
    process.exit(0);
  } catch (e) {
    // Imovelweb: só diagnóstico fixo (mensagemIw); exceção de CDP/JSON/rede nunca tem o texto repassado.
    console.log(portal === 'imovelweb' ? `FALHA imovelweb: ${mensagemIw(e)}` : `FALHA ${portal}: ${e.message}`); process.exit(1);
  }
}
