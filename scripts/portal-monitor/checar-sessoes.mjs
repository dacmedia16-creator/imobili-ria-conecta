// Checagem SOMENTE LEITURA das sessões que não relogam sozinhas (Chrome PORTAIS_CDP, padrão 9224 desde 15/10/2026): imovelweb e cliqueimudei.
// Uso: node checar-sessoes.mjs <ate_iso>   (ate_iso = horário da próxima coleta; Cliquei Mudei precisa valer até lá + 1 h)
// Saída: uma linha por portal "OK <portal> ..." ou "CAIU <portal> <motivo>". Nunca imprime token, cookie ou e-mail.
const CDP = process.env.PORTAIS_CDP || 'http://127.0.0.1:9224'; // 15/10/2026: Chrome onde Denis loga
const PORTA = CDP.split(':').pop();
const ATE = new Date(process.argv[2] || Date.now() + 36 * 3600e3);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const brt = d => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const alive = await fetch(`${CDP}/json/version`).then(r => r.ok).catch(() => false);
if (!alive) { console.log(`CAIU imovelweb Chrome ${PORTA} não responde`); console.log(`CAIU cliqueimudei Chrome ${PORTA} não responde`); process.exit(0); }
async function aba() {
  const t = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = {}; const ls = [];
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) return pend[m.id](m); ls.forEach(f => f(m)); };
  await new Promise(r => (ws.onopen = r));
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const close = async () => { try { ws.close(); } catch {} await fetch(`${CDP}/json/close/${t.id}`).catch(() => {}); };
  return { send, ev, close, on: f => ls.push(f) };
}
// Imovelweb: mesmo critério da coleta (a tela /panel/avisos dispara /avisos-api/ com cabeçalho sessionId).
try {
  const a = await aba(); let ok = false;
  // Sem login o site também manda o cabeçalho sessionId, só que VAZIO, e a API responde 401.
  // Vale só cabeçalho não vazio + resposta 2xx (o valor nunca é guardado nem impresso).
  const com = new Set();
  a.on(m => {
    if (m.method === 'Network.requestWillBeSent' && m.params.request.url.includes('/avisos-api/')) {
      const h = m.params.request.headers || {}; const k = Object.keys(h).find(x => x.toLowerCase() === 'sessionid');
      if (k && String(h[k]).trim()) com.add(m.params.requestId);
    }
    if (m.method === 'Network.responseReceived' && com.has(m.params.requestId) && m.params.response.status >= 200 && m.params.response.status < 300) ok = true;
  });
  await a.send('Network.enable');
  await a.send('Page.navigate', { url: 'https://www.imovelweb.com.br/panel/avisos' });
  for (let i = 0; i < 60 && !ok; i++) await sleep(500);
  await a.close();
  console.log(ok ? 'OK imovelweb sessão ativa' : 'CAIU imovelweb sessão não encontrada (login expirado)');
} catch (e) { console.log('CAIU imovelweb erro ao checar: ' + String(e.message).slice(0, 80)); }
// Cliquei Mudei: token @Auth.token precisa existir, responder 200 em /api/user/me e não vencer antes da coleta.
try {
  const a = await aba();
  await a.send('Page.navigate', { url: 'https://app.leads4sales.com.br/admin' });
  await sleep(8000);
  const r = JSON.parse(await a.ev(`(async()=>{const m=(localStorage.getItem('@Auth.token')||'').match(/eyJ[\\w-]+\\.([\\w-]+)\\.[\\w-]+/);if(!m)return JSON.stringify({sem:true});
    let exp=null;try{exp=JSON.parse(atob(m[1].replace(/-/g,'+').replace(/_/g,'/'))).exp*1000}catch{}
    const r=await fetch('https://api.leads4sales.com.br/api/user/me',{headers:{Authorization:'Bearer '+m[0]}});return JSON.stringify({st:r.status,exp})})()`));
  await a.close();
  if (r.sem) console.log('CAIU cliqueimudei sem sessão (login expirado)');
  else if (r.st !== 200) console.log(`CAIU cliqueimudei sessão recusada (HTTP ${r.st})`);
  else if (r.exp && r.exp < ATE.getTime() + 3600e3) console.log(`VENCE cliqueimudei exp=${new Date(r.exp).toISOString()} login vence ${brt(new Date(r.exp))}, antes da coleta de ${brt(ATE)}`);
  else console.log(`OK cliqueimudei exp=${r.exp ? new Date(r.exp).toISOString() : '-'} vale até ${r.exp ? brt(new Date(r.exp)) : '?'}`);
} catch (e) { console.log('CAIU cliqueimudei erro ao checar: ' + String(e.message).slice(0, 80)); }
process.exit(0);
