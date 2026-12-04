// Ponto de entrada da janela segura. Escuta só no loopback; publicar apenas atrás de túnel HTTPS (ex.: Cloudflare
// Tunnel) e SOMENTE com "pode publicar" do Denis. Não registra teclado, tela, cookie, ticket nem JWT.
import { spawn } from 'node:child_process';
import { createConnector } from './connector.mjs';

const env = process.env;
const origin = env.CONNECTOR_PUBLIC_ORIGIN;
const appOrigin = env.ADM_MAX_ORIGIN;
const api = env.SUPABASE_URL;
const anonKey = env.SUPABASE_PUBLISHABLE_KEY;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const allowedOrgs = (env.PILOT_ORG_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
const network = env.PORTAL_EGRESS_NETWORK;
const image = env.PORTAL_BROWSER_IMAGE || 'max-portal-browser:pilot';
const port = Number(env.CONNECTOR_PORT || '8187');
const httpsOrigin = v => { try { const u = new URL(v); return u.protocol === 'https:' && u.pathname === '/' && !u.search; } catch { return false; } };
if (!httpsOrigin(origin) || !httpsOrigin(appOrigin) || !api?.startsWith('https://') || !anonKey || !serviceKey ||
    allowedOrgs.length < 1 || allowedOrgs.some(o => !/^[0-9a-f-]{36}$/i.test(o)) || !network ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Configuração incompleta: origens HTTPS, Supabase, imobiliárias piloto, rede e porta obrigatórias');
}
// Chaves na Mão bloqueia o IP da VPS: sem proxy BR configurado, o portal fica indisponível na janela (custo R$ 0).
const disabledPortals = env.PORTAL_CHAVESNAMAO_PROXY ? {} :
  { chavesnamao: 'Chaves na Mão ainda não está disponível nesta janela (o portal bloqueia o endereço do servidor).' };

function run(args, { limit = 2048, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...env, PORTAL_PROXY: env.PORTAL_CHAVESNAMAO_PROXY || '' };
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'ignore'], env: childEnv });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', c => { out += c; if (out.length > limit) child.kill('SIGKILL'); });
    child.on('error', reject);
    // Em erro, leva a última linha da saída (o coletor imprime "FALHA <portal>: <motivo>", sem segredo) para o
    // conector classificar e registrar o motivo; antes virava só "docker falhou" e o journal ficava mudo (t_a7246c97).
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0 && out.length <= limit) return resolve(out.trim());
      const last = out.length <= limit ? out.trim().split('\n').pop()?.slice(0, 300) : '';
      reject(new Error(`docker falhou (código ${code})${last ? `: ${last}` : ''}`));
    });
  });
}
const docker = {
  async start({ portal, loginUrl, sid }) {
    const name = `max-portal-${sid.slice(0, 24)}`;
    // "-e NOME" sem valor: o docker herda do ambiente, então usuário:senha do proxy não aparece no `ps` do host.
    const proxy = portal === 'chavesnamao' && env.PORTAL_CHAVESNAMAO_PROXY ? ['-e', 'PORTAL_PROXY'] : [];
    await run(['run', '-d', '--rm', '--name', name, '--label', 'max.portal.connector=1',
      '--network', network, '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--memory=1500m', '--memory-swap=1500m', '--pids-limit=256', '--cpus=1',
      '--tmpfs=/home/portal:rw,nosuid,nodev,size=256m,uid=10001,gid=10001',
      '--tmpfs=/tmp:rw,nosuid,nodev,size=64m,uid=10001,gid=10001', '-p', '127.0.0.1::6080',
      '-e', `PORTAL_LOGIN_URL=${loginUrl}`, ...proxy, image]);
    try {
      const mapped = await run(['port', name, '6080/tcp'], { limit: 200 });
      const portNum = Number(mapped.match(/^127\.0\.0\.1:(\d+)$/m)?.[1]);
      if (!portNum) throw new Error('porta');
      for (let until = Date.now() + 20_000; Date.now() < until;) {
        if (await fetch(`http://127.0.0.1:${portNum}/vnc.html`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false)) {
          return { name, port: portNum };
        }
        await new Promise(r => setTimeout(r, 400));
      }
      throw new Error('vnc');
    } catch (e) { await run(['stop', '--time', '2', name]).catch(() => {}); throw e; }
  },
  async collect(name, portal) {
    const out = '/tmp/portal-result.json';
    await run(['exec', name, 'node', '/opt/portal/coleta-portais.mjs', portal, out], { timeout: 34 * 60_000 });
    return JSON.parse(await run(['exec', name, 'cat', out], { limit: 12_000_000, timeout: 30_000 }));
  },
  stop: name => run(['stop', '--time', '2', name], { limit: 200, timeout: 20_000 }),
};

async function rest(path, { method = 'GET', body, bearer } = {}) {
  const headers = { 'content-type': 'application/json' };
  headers.apikey = bearer ? anonKey : serviceKey;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  else if (!serviceKey.startsWith('sb_')) headers.authorization = `Bearer ${serviceKey}`; // chave antiga em formato JWT
  const r = await fetch(`${api}${path}`, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`banco ${r.status}`);
  return r.status === 204 ? null : r.json();
}
const db = {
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
  async ticketStatus(id) {
    const rows = await rest(`/rest/v1/portal_login_tickets?id=eq.${encodeURIComponent(id)}&select=status`);
    return rows.length === 1 ? rows[0].status : 'revoked';
  },
};

// Erro inesperado não pode derrubar o serviço e deixar navegadores logados sem dono.
process.on('unhandledRejection', () => {});

// Trava de segurança na subida: a rede das janelas PRECISA isolar um contêiner do outro (sem ICC), senão o admin
// de uma imobiliária poderia abrir no navegador o noVNC da janela de outra. Sem isso, o serviço não sobe.
const iccOpt = await run(['network', 'inspect', network, '--format',
  '{{index .Options "com.docker.network.bridge.enable_icc"}}'], { limit: 200 }).catch(() => '');
if (iccOpt !== 'false') {
  throw new Error(`Rede ${network} sem isolamento entre contêineres (enable_icc=false). Veja docs/PORTAIS-CONECTAR-JANELA-SEGURA.md`);
}
// Janelas que sobraram de uma queda anterior: encerra todas (perfil temporário e sessão do portal somem juntos).
const orphans = (await run(['ps', '-q', '--filter', 'label=max.portal.connector=1'], { limit: 20_000 }).catch(() => ''))
  .split('\n').filter(Boolean);
for (const id of orphans) await run(['stop', '--time', '2', id], { limit: 200, timeout: 20_000 }).catch(() => {});

const { server } = createConnector({ origin: new URL(origin).origin, appOrigin: new URL(appOrigin).origin, allowedOrgs, disabledPortals }, { docker, db });
server.listen(port, '127.0.0.1', () => console.log(`Janela segura dos portais: escutando só em 127.0.0.1:${port}`));
