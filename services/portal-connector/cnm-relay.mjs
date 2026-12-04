// Repassador do Chaves na Mão (t_57b1a6d2). A janela do Chaves na Mão roda numa rede Docker --internal (sem internet)
// e só consegue falar com este repassador, que escuta no gateway dessa rede. Ele aceita SÓ "CONNECT <host>:443" para a
// lista fechada abaixo e entrega ao proxy local da coleta (127.0.0.1:8899, proxy-chavesnamao.mjs). Quem conta os bytes,
// aplica os tetos (30 MB/dia e 15 MB/execução, somados com a coleta semanal) e sai pela Decodo é aquele proxy.
// Por que a lista própria: o proxy 8899 manda DIRETO pela VPS tudo que não é do Chaves na Mão/Cloudflare; sem esta
// trava, a janela ganharia internet aberta pelo host. Aqui, qualquer outro host recebe 403 e nada sai.
// Nunca registra cookie, cabeçalho, URL completa ou conteúdo: só host e contagem.
import net from "node:net";

export const CNM_ALLOWED = Object.freeze([
  /^(www\.)?chavesnamao\.com\.br$/i,
  /^(cdn|api|auth)\.chavesnamao\.com\.br$/i,
  /^([a-z0-9-]+\.)?challenges\.cloudflare\.com$/i,
]);
export const cnmAllowed = (host, port) =>
  String(port) === "443" && CNM_ALLOWED.some((r) => r.test(host));

export function createCnmRelay({
  upstreamHost = "127.0.0.1",
  upstreamPort = 8899,
  allowFrom = () => true,
  log = () => {},
} = {}) {
  const stats = { bytes: 0, allowed: 0, refused: {} };
  const refuse = (client, host) => {
    const key = String(host || "invalido").slice(0, 80);
    stats.refused[key] = (stats.refused[key] || 0) + 1;
    client.end("HTTP/1.1 403 Forbidden\r\nX-Relay-Motivo: fora-da-lista\r\n\r\n");
  };
  const server = net.createServer((client) => {
    // Só aceita quem está na rede interna da janela (o firewall também barra; aqui é a segunda trava).
    if (!allowFrom(String(client.remoteAddress || "").replace(/^::ffff:/, ""))) {
      client.on("error", () => {});
      return client.destroy();
    }
    client.setTimeout(30_000, () => client.destroy()); // cabeçalho tem que chegar logo
    client.on("error", () => {});
    let head = Buffer.alloc(0);
    const onData = (d) => {
      head = Buffer.concat([head, d]);
      if (head.length > 4096) return refuse(client);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      client.off("data", onData);
      client.setTimeout(0);
      const m = head
        .subarray(0, end)
        .toString("latin1")
        .match(/^CONNECT ([a-z0-9.-]{1,253}):(\d{1,5}) HTTP\/1\.[01]\r\n/i);
      if (!m || !cnmAllowed(m[1], m[2])) return refuse(client, m?.[1]);
      const [, host, port] = m;
      stats.allowed += 1;
      const up = net.connect(upstreamPort, upstreamHost, () => {
        up.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
        const rest = head.subarray(end + 4);
        if (rest.length) {
          stats.bytes += rest.length;
          up.write(rest);
        }
        up.on("data", (c) => {
          stats.bytes += c.length;
        });
        client.on("data", (c) => {
          stats.bytes += c.length;
        });
        client.pipe(up);
        up.pipe(client);
      });
      up.on("error", () => client.destroy());
      client.on("close", () => up.destroy());
      up.on("close", () => client.destroy());
    };
    client.on("data", onData);
  });
  server.on("error", (e) => log(`repassador chavesnamao erro=${e.code || "desconhecido"}`));
  return { server, stats };
}
