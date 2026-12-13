// Janela segura "Conecte seus portais" (t_c149cd68). Lógica pura do servidor, com dependências injetadas
// (docker e banco), para testar sem navegador real nem Supabase.
// Garantias: nenhum log de teclado, VNC, cookie, ticket ou JWT; perfil de navegador novo por janela
// (tmpfs, apagado ao fechar); uma janela por imobiliária; leitura disparada na hora e só leitura no portal.
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { isExplicitEmpty, metricPayload } from './metrics.mjs';

export const PORTAL_LOGIN_URLS = Object.freeze({
  zap: 'https://canalpro.grupozap.com/',
  imovelweb: 'https://www.imovelweb.com.br/panel/avisos',
  cliqueimudei: 'https://app.leads4sales.com.br/admin',
  chavesnamao: 'https://www.chavesnamao.com.br/minhaconta/meusanuncios/',
});
const LABELS = { zap: 'Zap / Canal Pro', imovelweb: 'Imovelweb', cliqueimudei: 'Cliquei Mudei', chavesnamao: 'Chaves na Mão' };
// Mesmo período usado pela coleta semanal (gravar-coleta.py): só Imovelweb tem janela confirmada.
const WINDOW = { imovelweb: 'last30', zap: 'unknown', cliqueimudei: 'unknown', chavesnamao: 'unknown' };
const FINAL = new Set(['done', 'failed', 'revoked']);
// Queda máxima aceita no número de anúncios em relação à melhor leitura boa recente (mesma regra do gravar-coleta.py).
export const COLLECT_DROP_LIMIT = 0.2;
// Prazo da leitura (t_33a17369): o Imovelweb faz 3 GET por anúncio de venda (30d, 180d, total) com 800 ms de pausa.
// Pior medição real do 30d: 1418 s para 715 anúncios = 1,98 s/chamada (latência ~1,18 s + 0,8 s). Com 3 chamadas:
// 716 × 3 × 1,98 s ≈ 71 min. Prazo de 90 min (margem de ~27%). O docker exec do coletor (server.mjs) para antes
// (88 min) e o contêiner da janela (browser.sh) vive 105 min = login (10) + leitura (90) + folga.
export const COLLECT_TIMEOUT_MS = 90 * 60_000;
// Mensagem gravada em portal_collection_runs no corte: só números e data, igual à do gravar-coleta.py. Não bate no
// regex de "sessão caída" do gatilho portal_connection_from_run (a conexão não é marcada como desconectada).
export const collectCutMessage = (n, prev) => `Coleta cortada: ${n} anúncios contra ${prev.listings_ok} da última boa ` +
  `(${prev.collected_on}); queda acima de ${Math.round(COLLECT_DROP_LIMIT * 100)}%. Leitura anterior mantida.`;

const PAGE_CSP = "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; " +
  "img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
// noVNC precisa de CSS, imagens, módulos e WebSocket do próprio endereço; nada externo.
const VNC_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
  "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const BASE_HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
const VNC_PATH = /^\/(vnc\.html|package\.json|app\/[\w./-]+|core\/[\w./-]+|vendor\/[\w./-]+)$/;

// Motivo da falha em vocabulário fixo: é o que vai para o ticket (coluna failure_reason) e para o journal.
// Nunca texto livre do portal no banco; no log só a mensagem curta, com sequências longas mascaradas (t_a7246c97).
export const FAILURE_REASONS = Object.freeze(['cdp_bloqueado', 'sessao_nao_encontrada', 'portal_recusou',
  'dados_incompletos', 'anuncios_duplicados', 'total_invalido', 'gravacao_recusada', 'coletor_sem_resposta',
  'prazo_login', 'prazo_leitura', 'janela_nao_abriu', 'fora_do_piloto', 'portal_indisponivel', 'janela_ocupada',
  'limite_de_janelas', 'erro_inesperado', 'limite_diario_proxy', 'limite_execucao_proxy']);

// Teto do proxy do Chaves na Mão (t_57203a51). Quem conta e aplica os tetos é o proxy 8899 (proxy-chavesnamao.mjs);
// aqui só LEMOS o estado que ele grava, para avisar antes de abrir a janela em vez de mostrar página quebrada.
// Os tetos (30 MB/dia, 15 MB/execução) não mudam. Estado ilegível = não bloqueia (o proxy continua sendo a trava).
export const CNM_DAILY_LIMIT_MSG = 'Limite diário do Chaves na Mão atingido. Tente amanhã.';
// O teto por execução só zera na próxima leitura automática (véspera/coleta de segunda e quinta), não à meia-noite.
export const CNM_EXEC_LIMIT_MSG = 'Limite de uso do Chaves na Mão atingido por agora. Tente de novo depois da próxima ' +
  'leitura automática (segunda ou quinta).';
// Dia civil de São Paulo (UTC−3, sem horário de verão desde 2019): o mesmo em que portal_login_ingest grava.
export const diaBR = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
export function cnmQuota(state, nowMs = Date.now()) {
  if (!state || typeof state !== 'object') return null;
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : NaN);
  const daily = state.dia === diaBR(nowMs) && n(state.bytes_dia) >= n(state.teto_dia);
  if (daily) return { reason: 'limite_diario_proxy', message: CNM_DAILY_LIMIT_MSG };
  if (n(state.bytes_exec) >= n(state.teto_exec)) return { reason: 'limite_execucao_proxy', message: CNM_EXEC_LIMIT_MSG };
  return null;
}
export function failureReason(err) {
  const m = String(err?.message ?? err ?? '');
  if (/CDP_BLOQUEADO/.test(m)) return 'cdp_bloqueado';
  if (/sess[aã]o n[aã]o encontrada|login expirado/i.test(m)) return 'sessao_nao_encontrada';
  if (/lista (HTTP )?\d{3}|lista sem dados|HTTP \d{3}/i.test(m)) return 'portal_recusou';
  if (/Dados incompletos|Coleta cortada/.test(m)) return 'dados_incompletos';
  if (/duplicados/.test(m)) return 'anuncios_duplicados';
  if (/Total inv[aá]lido/.test(m)) return 'total_invalido';
  if (/^banco \d{3}/.test(m)) return 'gravacao_recusada';
  if (/docker falhou|coletor/.test(m)) return 'coletor_sem_resposta';
  return 'erro_inesperado';
}
// Para o journal: NUNCA texto livre (o coletor pode repassar mensagens do portal). Só campos de uma lista fechada,
// cada um validado por formato estrito: código de saída do coletor (1–3 dígitos) e status HTTP do portal/banco (3 dígitos).
// Revisão t_a7246c97: a máscara de sequências longas deixava passar cookie, senha e token curtos.
export function safeDetails(err) {
  const m = String(err?.message ?? err ?? '');
  const out = [];
  const exit = m.match(/docker falhou \(c[oó]digo (\d{1,3})\)/)?.[1];
  if (exit) out.push(`saida=${exit}`);
  const http = m.match(/(?:\blista (?:HTTP )?|\bHTTP |^banco )([1-5]\d\d)\b/)?.[1];
  if (http) out.push(`http=${http}`);
  return out.join(' ');
}

export function createConnector(config, deps) {
  const { origin, appOrigin, allowedOrgs, loginTimeoutMs = 10 * 60_000, collectTimeoutMs = COLLECT_TIMEOUT_MS,
    pollMs = 4000, disabledPortals = {}, maxWindows = 3, openPerIp = 10, openPerOrg = 6, rateWindowMs = 10 * 60_000 } = config;
  const { docker, db, now = () => Date.now(), log = (line) => console.log(line), cnmState = async () => null } = deps;
  // '*' = todas as imobiliárias (t_57203a51). A org vem do ticket, que o banco só emite para o admin ativo da própria
  // org (current_org_id) com o módulo Feedback ligado; aqui não há como escolher outra org.
  const orgAllowed = (org) => allowedOrgs.includes('*') || allowedOrgs.includes(org);
  const jobs = new Map();
  // Uma linha por falha, só com campos permitidos: ticket (8 primeiros caracteres), portal, motivo fixo e, quando houver,
  // código de saída e status HTTP. Nenhum texto vindo do portal, do coletor ou do banco.
  const logFailure = (ticket, reason, err) => {
    try {
      const reasonOk = FAILURE_REASONS.includes(reason) ? reason : 'erro_inesperado';
      const extra = err ? safeDetails(err) : '';
      log(`janela falhou ticket=${String(ticket.id).slice(0, 8)} portal=${ticket.portal} motivo=${reasonOk}` +
        (extra ? ` ${extra}` : ''));
    } catch { /* log nunca derruba o fluxo */ }
  };
  const failTicket = async (ticket, reason, err) => {
    logFailure(ticket, reason, err);
    await db.finish(ticket.id, 'failed', reason).catch((e) => logFailure(ticket, 'gravacao_recusada', e));
  };

  const send = (res, code, body, type = 'text/html; charset=utf-8', extra = {}) => {
    res.writeHead(code, { ...BASE_HEADERS, 'content-security-policy': PAGE_CSP, 'x-frame-options': 'DENY',
      'content-type': type, ...extra });
    res.end(body);
  };
  const fail = (res, code = 403, msg = 'Acesso negado') => send(res, code, `<!doctype html><meta charset="utf-8"><h1>${msg}</h1>`);
  const readForm = (req, max = 6000) => new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', c => { body += c; if (body.length > max) { reject(new Error('grande')); req.destroy(); } });
    req.on('end', () => resolve(new URLSearchParams(body)));
    req.on('error', reject);
  });
  const session = req => {
    const sid = req.headers.cookie?.match(/(?:^|;\s*)__Host-portal_sid=([a-f0-9]{64})(?:;|$)/)?.[1];
    return sid ? jobs.get(sid) : null;
  };
  // Limite de /open (t_5fae315f, achado A4): por IP ANTES de chamar o banco (cada tentativa custa uma chamada ao
  // Supabase) e por imobiliária depois do ticket validado. Janela deslizante em memória; zera no restart.
  // IP: o conector só escuta no loopback e o único caminho público é o túnel Cloudflare, que grava CF-Connecting-IP.
  const hits = { ip: new Map(), org: new Map() };
  const overLimit = (kind, key, max) => {
    const t = now(); const m = hits[kind];
    const list = (m.get(key) || []).filter(x => t - x < rateWindowMs);
    if (list.length >= max) { m.set(key, list); return true; }
    list.push(t); m.delete(key); m.set(key, list);
    if (m.size > 5000) m.delete(m.keys().next().value); // teto de memória: descarta a chave mais antiga
    return false;
  };
  const clientIp = req => {
    const cf = req.headers['cf-connecting-ip'];
    return typeof cf === 'string' && /^[0-9a-f.:]{3,45}$/i.test(cf) ? cf.toLowerCase() : (req.socket.remoteAddress || '?');
  };
  const busyOrg = org => [...jobs.values()].some(j => j.organization_id === org && !FINAL.has(j.state));
  const openCount = () => [...jobs.values()].filter(j => !FINAL.has(j.state)).length;

  async function stopContainer(job) {
    if (job.timer) { clearInterval(job.timer); job.timer = null; }
    const name = job.container; job.container = null; job.localPort = null; job.localHost = null;
    if (name) await docker.stop(name).catch(() => {});
  }
  function forget(job, ms = 5 * 60_000) { setTimeout(() => jobs.delete(job.sid), ms).unref?.(); }

  async function watch(job) {
    // Revogação pelo admin ou prazo esgotado fecham a janela (o banco é a fonte da verdade).
    try {
      const status = await db.ticketStatus(job.id);
      const expired = now() > job.deadline;
      if (status === 'revoked' || (job.state === 'login' && (status !== 'claimed' || expired)) || (job.state === 'collecting' && expired)) {
        const reason = job.state === 'collecting' ? 'prazo_leitura' : 'prazo_login';
        job.state = status === 'revoked' ? 'revoked' : 'failed';
        await stopContainer(job);
        if (status === 'revoked') log(`janela encerrada ticket=${String(job.id).slice(0, 8)} portal=${job.portal} motivo=revogada`);
        else await failTicket(job, reason);
        forget(job);
      }
    } catch { /* rede instável: tenta de novo no próximo ciclo; o prazo continua valendo */ }
  }
  // Clicar em "Conectar" de novo revoga a janela anterior no banco (portal_login_issue). Antes, a janela antiga só
  // era fechada no próximo ciclo do vigia (até 4 s) e a nova era recusada com 409 "janela aberta" (ticket 6bbd318a,
  // 04/12). Agora, antes de recusar, confere no banco e fecha na hora as janelas que já não estão ativas.
  async function reapOrg(org) {
    for (const job of [...jobs.values()]) {
      if (job.organization_id !== org || FINAL.has(job.state)) continue;
      const status = await db.ticketStatus(job.id).catch(() => null);
      if (status && !['claimed', 'collecting'].includes(status)) {
        job.state = status === 'revoked' ? 'revoked' : 'failed';
        await stopContainer(job);
        log(`janela encerrada ticket=${String(job.id).slice(0, 8)} portal=${job.portal} motivo=substituida`);
        forget(job);
      }
    }
  }

  async function open(ticket) {
    const sid = randomBytes(32).toString('hex');
    const job = { sid, id: ticket.id, portal: ticket.portal, organization_id: ticket.organization_id,
      state: 'opening', updated: 0, deadline: now() + loginTimeoutMs, container: null, localPort: null, timer: null };
    jobs.set(sid, job);
    try {
      const started = await docker.start({ portal: job.portal, loginUrl: PORTAL_LOGIN_URLS[job.portal], sid });
      // host: só o Chaves na Mão usa o IP do contêiner na rede interna (rede --internal não publica porta no loopback).
      job.container = started.name; job.localPort = started.port; job.localHost = started.host || '127.0.0.1';
      job.state = 'login';
      job.timer = setInterval(() => void watch(job), pollMs); job.timer.unref?.();
      return job;
    } catch (e) {
      job.state = 'failed';
      await stopContainer(job);
      await failTicket(job, 'janela_nao_abriu', e);
      jobs.delete(sid);
      throw e;
    }
  }

  async function collect(job) {
    job.state = 'collecting';
    job.deadline = now() + collectTimeoutMs; // Imovelweb: ~71 min para 716 anúncios (3 chamadas por anúncio).
    // Corta a tela remota: durante a leitura ninguém mexe no navegador (só leitura, nada é clicado no portal).
    for (const s of job.sockets ?? []) s.destroy();
    try {
      await db.finish(job.id, 'collecting');
      const collected = await docker.collect(job.container, job.portal);
      // Zero explícito (t_39366509): passa pela trava como qualquer leitura; depois dela, continua sem ingest.
      const vazio = isExplicitEmpty(collected);
      const { items, total } = vazio ? { items: [], total: 0 } : metricPayload(collected);
      // Trava (t_ef55495a/t_16345bf2): leitura com mais de 20% menos anúncios que a melhor leitura boa ('ok') dos 30
      // dias civis anteriores (dia de SP, sem hoje) é tratada como cortada (ex.: paginação parou no meio): não grava,
      // registra o dia como 'failed' (portal_mark_failed, que não sobrescreve dia já gravado como ok/partial) e fecha a
      // janela com motivo fixo. A leitura anterior continua valendo. Só Imovelweb (mesma regra do gravar-coleta.py).
      if (job.portal === 'imovelweb') {
        const hoje = diaBR(now());
        const prev = await db.lastGood(job.organization_id, job.portal, hoje);
        if (prev && total < prev.listings_ok * (1 - COLLECT_DROP_LIMIT)) {
          await db.markFailed(job.organization_id, job.portal, hoje, collectCutMessage(total, prev))
            .catch((e) => logFailure(job, 'gravacao_recusada', e));
          throw new Error('Coleta cortada');
        }
      }
      if (vazio) throw new Error('Dados incompletos'); // leitura vazia nunca é gravada (todos os portais)
      const result = await db.ingest(job.id, WINDOW[job.portal], items, total);
      if (job.state !== 'collecting') return; // revogado no meio: o banco já recusou ou o vigia encerrou
      job.updated = Number(result?.ok) || 0;
      job.state = 'done';
      log(`janela concluida ticket=${String(job.id).slice(0, 8)} portal=${job.portal} anuncios=${job.updated}`);
    } catch (e) {
      if (job.state === 'collecting') {
        job.state = 'failed';
        await failTicket(job, failureReason(e), e);
      }
    } finally {
      await stopContainer(job); // fecha navegador e apaga o perfil temporário (sessão do portal some junto)
      forget(job);
    }
  }

  function page(job) {
    const label = LABELS[job.portal];
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Conectar ${label} — ADM MAX</title><style>
*{box-sizing:border-box}body{font:16px system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f5f7fc;color:#1c2738}
header{background:#0b3d91;color:#fff;padding:14px 16px;font-weight:700}main{max-width:1040px;margin:16px auto;padding:0 12px}
.card{background:#fff;border:1px solid #dce3ef;border-radius:14px;padding:16px;margin:12px 0}h1{font-size:1.3rem;margin:.2rem 0 .6rem}
.steps{display:flex;gap:6px;flex-wrap:wrap;margin:0;padding:0;list-style:none;font-size:.85rem}.steps li{padding:6px 9px;background:#e5eeff;border-radius:999px}
.steps li.on{background:#0b3d91;color:#fff}iframe{border:1px solid #b9c8e0;width:100%;height:min(68vh,760px);border-radius:10px;background:#111}
button{border:0;border-radius:10px;background:#0b3d91;color:#fff;padding:14px 18px;font-weight:700;font-size:1rem;cursor:pointer;width:100%;max-width:460px}
button:disabled{opacity:.55;cursor:default}.hint{color:#53657c;font-size:.92rem}#result{font-weight:700;min-height:1.4em}
.ok{color:#0a6b2d}.err{color:#a11a1a}.lock{display:inline-block;padding:2px 8px;border-radius:6px;background:#e8f6ec;color:#0a6b2d;font-size:.8rem;font-weight:700}
</style></head><body><header>ADM MAX · Conexões dos portais</header><main>
<ol class="steps"><li>1. Confirmar conta</li><li class="on" id="s2">2. Entrar no portal</li><li id="s3">3. Ler anúncios</li><li id="s4">4. Pronto</li></ol>
<div class="card"><h1>Conectar ${label} <span class="lock">janela isolada</span></h1>
<p>Digite seu usuário e senha <strong>direto na página do portal abaixo</strong>. O ADM MAX não salva nem vê sua senha; a janela é temporária e é apagada ao terminar.</p>
<p class="hint">Se o portal pedir código por SMS/e-mail ou captcha, resolva aqui mesmo. Use só a conta da sua imobiliária.</p>
<iframe id="vnc" title="Janela isolada do portal" src="/vnc.html?autoconnect=true&amp;resize=scale&amp;reconnect=false&amp;show_dot=true&amp;path=websockify"></iframe>
<p><button id="collect" type="button">Já entrei · ler visualizações e contatos agora</button></p>
<p id="result" role="status" class="hint">Aguardando seu login. A janela fecha sozinha em até ${Math.round(loginTimeoutMs / 60000)} minutos.</p></div></main>
<script src="/app.js" defer></script></body></html>`;
  }
  const appJs = `(()=>{const b=document.getElementById('collect'),r=document.getElementById('result');
const step=n=>{for(const i of [2,3,4]){const e=document.getElementById('s'+i);if(e)e.className=i===n?'on':''}};
const end=(ok,msg)=>{r.textContent=msg;r.className=ok?'ok':'err';const f=document.getElementById('vnc');if(f)f.remove();};
let t=null;const poll=()=>{t=setInterval(async()=>{try{const s=await (await fetch('/status',{cache:'no-store'})).json();
if(s.state==='done'){clearInterval(t);step(4);end(true,'Pronto, '+s.updated+' anúncios atualizados. Esta janela será fechada.');b.remove();setTimeout(()=>window.close(),6000)}
else if(s.state==='failed'||s.state==='revoked'||s.state==='gone'){clearInterval(t);end(false,s.state==='revoked'?'Janela encerrada pelo administrador.':'Não foi possível ler os anúncios. Nenhum número anterior foi apagado. Abra uma nova janela em Conexões dos portais.');b.remove()}
}catch{}},3000)};
b.onclick=async()=>{b.disabled=true;step(3);r.className='hint';r.textContent='Lendo visualizações e contatos agora. Não feche esta página. No Imovelweb leva cerca de 1 hora; nos outros portais, alguns minutos.';
try{const x=await fetch('/collect',{method:'POST'});if(!x.ok)throw 0;const f=document.getElementById('vnc');if(f)f.style.display='none';poll()}
catch{step(2);r.className='err';r.textContent='Não foi possível iniciar a leitura. Confira se o login terminou e tente de novo.';b.disabled=false}};
poll();})();`;

  async function proxyAsset(job, url, res) {
    const upstream = await fetch(`http://${job.localHost}:${job.localPort}${url.pathname}${url.search}`, { signal: AbortSignal.timeout(5000) });
    if (!upstream.ok) return fail(res, 502, 'Janela indisponível');
    const type = upstream.headers.get('content-type') || 'application/octet-stream';
    res.writeHead(200, { ...BASE_HEADERS, 'content-type': type, 'content-security-policy': VNC_CSP, 'x-frame-options': 'SAMEORIGIN' });
    res.end(Buffer.from(await upstream.arrayBuffer()));
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      if (req.method === 'POST' && url.pathname === '/open') {
        if (req.headers.origin !== appOrigin || req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return fail(res);
        if (overLimit('ip', clientIp(req), openPerIp)) {
          log(`janela recusada motivo=limite_por_ip`);
          return fail(res, 429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
        }
        const form = await readForm(req);
        const token = form.get('ticket'); const jwt = form.get('jwt');
        if (!/^[0-9a-f]{64}$/.test(token || '') || !jwt || jwt.length > 5000) return fail(res);
        // O banco confere: JWT do mesmo admin, organização atual, ticket válido, não usado e dentro de 10 min.
        const ticket = await db.claim(token, jwt).catch(() => null);
        if (!ticket) return fail(res, 403, 'Link expirado ou já usado. Volte ao ADM MAX e clique em Conectar de novo.');
        if (!orgAllowed(ticket.organization_id) || !Object.hasOwn(PORTAL_LOGIN_URLS, ticket.portal)) {
          await failTicket(ticket, 'fora_do_piloto');
          return fail(res, 403, 'Imobiliária fora do piloto');
        }
        if (disabledPortals[ticket.portal]) {
          await failTicket(ticket, 'portal_indisponivel');
          return fail(res, 503, disabledPortals[ticket.portal]);
        }
        if (ticket.portal === 'chavesnamao') {
          const quota = cnmQuota(await Promise.resolve().then(cnmState).catch(() => null), now());
          if (quota) {
            await failTicket(ticket, quota.reason);
            return fail(res, 429, quota.message);
          }
        }
        if (overLimit('org', ticket.organization_id, openPerOrg)) {
          await failTicket(ticket, 'limite_de_janelas');
          return fail(res, 429, 'Muitas janelas abertas por esta imobiliária agora. Aguarde alguns minutos e tente de novo.');
        }
        if (busyOrg(ticket.organization_id)) await reapOrg(ticket.organization_id); // janela substituída fecha já
        if (busyOrg(ticket.organization_id)) {
          await failTicket(ticket, 'janela_ocupada');
          return fail(res, 409, 'Já existe uma janela aberta nesta imobiliária. Termine ou encerre a anterior.');
        }
        if (openCount() >= maxWindows) { // teto de memória do servidor (cada janela reserva até 1,5 GB)
          await failTicket(ticket, 'limite_de_janelas');
          return fail(res, 503, 'Muitas janelas abertas agora. Tente de novo em alguns minutos.');
        }
        let job;
        try { job = await open(ticket); } catch { return fail(res, 503, 'Janela indisponível no momento. Tente de novo em alguns minutos.'); }
        res.writeHead(303, { ...BASE_HEADERS, location: '/session',
          'set-cookie': `__Host-portal_sid=${job.sid}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${Math.ceil((loginTimeoutMs + collectTimeoutMs) / 1000)}` });
        return res.end();
      }
      const job = session(req);
      if (url.pathname === '/status' && req.method === 'GET') {
        return send(res, 200, JSON.stringify(job ? { state: job.state, updated: job.updated } : { state: 'gone', updated: 0 }), 'application/json');
      }
      if (!job) return fail(res);
      if (url.pathname === '/session' && req.method === 'GET') return send(res, 200, page(job));
      if (url.pathname === '/app.js' && req.method === 'GET') return send(res, 200, appJs, 'application/javascript; charset=utf-8');
      if (url.pathname === '/collect' && req.method === 'POST') {
        if (req.headers.origin !== origin || job.state !== 'login' || now() > job.deadline) return fail(res);
        if (await db.ticketStatus(job.id).catch(() => null) !== 'claimed') return fail(res);
        void collect(job);
        return send(res, 202, JSON.stringify({ state: 'collecting' }), 'application/json');
      }
      if (req.method === 'GET' && job.state === 'login' && job.localPort && VNC_PATH.test(url.pathname) && !url.pathname.includes('..')) {
        return await proxyAsset(job, url, res); // await: erro de rede cai no catch, nunca derruba o serviço
      }
      return fail(res, 404, 'Não encontrado');
    } catch { if (!res.headersSent) fail(res); else res.destroy(); }
  });

  server.on('upgrade', (req, socket, head) => {
    const job = session(req);
    if (!job || job.state !== 'login' || !job.localPort || req.headers.origin !== origin || req.url !== '/websockify') return socket.destroy();
    const target = net.connect(job.localPort, job.localHost, () => {
      const lines = ['GET /websockify HTTP/1.1', `Host: ${job.localHost}:${job.localPort}`,
        ...Object.entries(req.headers).filter(([k]) => k !== 'cookie' && k !== 'host').map(([k, v]) => `${k}: ${v}`), '', ''];
      target.write(lines.join('\r\n'));
      if (head.length) target.write(head);
      socket.pipe(target).pipe(socket);
    });
    target.on('error', () => socket.destroy()); socket.on('error', () => target.destroy());
    job.sockets ??= new Set(); job.sockets.add(socket);
    socket.on('close', () => job.sockets?.delete(socket));
  });

  return { server, jobs };
}
