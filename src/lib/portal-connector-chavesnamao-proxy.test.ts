// Chaves na Mão pela janela segura (t_57b1a6d2): só ele sai pelo proxy da coleta (127.0.0.1:8899), numa rede sem
// internet; os outros portais continuam saindo direto. O repassador só deixa passar a lista fechada.
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  CNM_ALLOWED,
  cnmAllowed,
  createCnmRelay,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/cnm-relay.mjs";
import {
  checkCnmNetwork,
  inSubnet24,
  windowRunArgs,
  // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
} from "../../services/portal-connector/window-args.mjs";

const CNM = { network: "max-portal-cnm", gateway: "172.31.251.1", subnet: "172.31.251.0/24" };
const base = {
  name: "max-portal-x",
  loginUrl: "https://exemplo.test/",
  image: "img:pilot",
  network: "max-portal-egress",
};
const envOf = (args: string[]) => args.flatMap((a, i) => (args[i - 1] === "-e" ? [a] : []));

describe("docker run: só o Chaves na Mão usa a rede interna e o proxy", () => {
  it("Zap, Imovelweb e Cliquei Mudei continuam na rede de saída, sem proxy e com porta no loopback", () => {
    for (const portal of ["zap", "imovelweb", "cliqueimudei"]) {
      const args = windowRunArgs({ ...base, portal, cnm: CNM });
      expect(args[args.indexOf("--network") + 1]).toBe("max-portal-egress");
      expect(envOf(args).some((e) => e.startsWith("PORTAL_PROXY"))).toBe(false);
      expect(args).toContain("127.0.0.1::6080");
    }
  });
  it("Chaves na Mão: rede interna, proxy no gateway (sem usuário/senha) e nenhuma porta publicada", () => {
    const args = windowRunArgs({ ...base, portal: "chavesnamao", cnm: CNM });
    expect(args[args.indexOf("--network") + 1]).toBe("max-portal-cnm");
    expect(envOf(args)).toContain("PORTAL_PROXY=http://172.31.251.1:8898");
    expect(args.join(" ")).not.toMatch(/@|DECODO|-p /);
    expect(args).toEqual(
      expect.arrayContaining(["--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges"]),
    );
  });
  it("sem rede do Chaves na Mão configurada, nada muda (portal segue desligado no servidor)", () => {
    const args = windowRunArgs({ ...base, portal: "chavesnamao", cnm: null });
    expect(args[args.indexOf("--network") + 1]).toBe("max-portal-egress");
    expect(envOf(args).some((e) => e.startsWith("PORTAL_PROXY"))).toBe(false);
  });
});

describe("rede do Chaves na Mão: o serviço só sobe com rede sem internet", () => {
  const ok = {
    Internal: true,
    Options: { "com.docker.network.bridge.enable_icc": "false" },
    IPAM: { Config: [{ Subnet: "172.31.251.0/24", Gateway: "172.31.251.1" }] },
  };
  it("aceita rede --internal, sem ICC, /24 privada", () => {
    expect(checkCnmNetwork(ok)).toEqual({ gateway: "172.31.251.1", subnet: "172.31.251.0/24" });
  });
  it("recusa rede com internet, com ICC, pública ou ausente", () => {
    expect(() => checkCnmNetwork({ ...ok, Internal: false })).toThrow();
    expect(() => checkCnmNetwork({ ...ok, Options: {} })).toThrow();
    expect(() =>
      checkCnmNetwork({ ...ok, IPAM: { Config: [{ Subnet: "8.8.8.0/24", Gateway: "8.8.8.1" }] } }),
    ).toThrow();
    expect(() =>
      checkCnmNetwork({
        ...ok,
        IPAM: { Config: [{ Subnet: "172.31.251.0/24", Gateway: "172.31.251.9" }] },
      }),
    ).toThrow();
    expect(() => checkCnmNetwork({})).toThrow();
  });
  it("IP do contêiner tem que ser da própria rede (nunca gateway, broadcast ou outra faixa)", () => {
    expect(inSubnet24("172.31.251.2", CNM.subnet)).toBe(true);
    for (const ip of [
      "172.31.251.1",
      "172.31.251.255",
      "172.31.250.2",
      "127.0.0.1",
      "",
      "172.31.251.2x",
    ]) {
      expect(inSubnet24(ip, CNM.subnet)).toBe(false);
    }
  });
});

describe("repassador: lista fechada igual à do proxy da coleta", () => {
  it("só Chaves na Mão (www, cdn, api, auth) e o desafio do Cloudflare, só na porta 443", () => {
    for (const h of [
      "www.chavesnamao.com.br",
      "chavesnamao.com.br",
      "cdn.chavesnamao.com.br",
      "auth.chavesnamao.com.br",
      "challenges.cloudflare.com",
      "brunhild.challenges.cloudflare.com",
    ]) {
      expect(cnmAllowed(h, 443)).toBe(true);
    }
    for (const [h, p] of [
      ["www.chavesnamao.com.br", 80],
      ["observability.chavesnamao.com.br", 443],
      ["api.useinsider.com", 443],
      ["static.cloudflareinsights.com", 443],
      ["google.com", 443],
      ["chavesnamao.com.br.evil.test", 443],
      ["127.0.0.1", 443],
      ["evilchavesnamao.com.br", 443],
    ] as const) {
      expect(cnmAllowed(h, p)).toBe(false);
    }
    expect(CNM_ALLOWED).toHaveLength(3);
  });

  let servers: net.Server[] = [];
  afterEach(() => {
    servers.forEach((s) => s.close());
    servers = [];
  });
  const listen = (s: net.Server) =>
    new Promise<number>((r) => {
      servers.push(s);
      s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port));
    });
  // Proxy falso no lugar do 8899: registra o CONNECT recebido e responde 200 + um eco.
  async function fakeUpstream() {
    const seen: string[] = [];
    const port = await listen(
      net.createServer((c) =>
        c.once("data", (d) => {
          seen.push(d.toString("latin1").split("\r\n")[0]);
          c.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          c.on("data", (x) => c.write(Buffer.concat([Buffer.from("eco:"), x])));
        }),
      ),
    );
    return { port, seen };
  }
  const talk = (port: number, req: string, after?: string) =>
    new Promise<string>((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => s.write(req));
      let out = "";
      s.on("data", (d) => {
        out += d.toString("latin1");
        if (after && out.includes("200 Connection") && !out.includes("eco:")) s.write(after);
        if (out.includes("eco:") || out.includes("403")) s.end();
      });
      s.on("close", () => resolve(out));
      s.on("error", () => resolve(out));
      setTimeout(() => s.destroy(), 1500);
    });

  it("host liberado: entrega o CONNECT ao proxy local e conta os bytes", async () => {
    const up = await fakeUpstream();
    const { server, stats } = createCnmRelay({ upstreamPort: up.port });
    const port = await listen(server);
    const out = await talk(
      port,
      "CONNECT www.chavesnamao.com.br:443 HTTP/1.1\r\nHost: www.chavesnamao.com.br:443\r\n\r\n",
      "ola",
    );
    expect(out).toContain("200 Connection Established");
    expect(out).toContain("eco:ola");
    expect(up.seen).toEqual(["CONNECT www.chavesnamao.com.br:443 HTTP/1.1"]);
    expect(stats.allowed).toBe(1);
    expect(stats.bytes).toBeGreaterThan(0);
  });

  it("qualquer outro host, GET comum ou porta 80 é recusado e NADA chega ao proxy (sem internet pelo host)", async () => {
    const up = await fakeUpstream();
    const { server, stats } = createCnmRelay({ upstreamPort: up.port });
    const port = await listen(server);
    for (const req of [
      "CONNECT google.com:443 HTTP/1.1\r\n\r\n",
      "CONNECT www.chavesnamao.com.br:80 HTTP/1.1\r\n\r\n",
      "GET http://www.chavesnamao.com.br/ HTTP/1.1\r\nHost: www.chavesnamao.com.br\r\n\r\n",
      "CONNECT 169.254.169.254:443 HTTP/1.1\r\n\r\n",
      "CONNECT observability.chavesnamao.com.br:443 HTTP/1.1\r\n\r\n",
    ]) {
      expect(await talk(port, req)).toMatch(/^HTTP\/1\.1 403/);
    }
    expect(up.seen).toEqual([]);
    expect(stats.allowed).toBe(0);
    expect(Object.values(stats.refused).reduce((a: number, b) => a + (b as number), 0)).toBe(5);
  });

  it("origem fora da rede da janela é desligada sem resposta", async () => {
    const up = await fakeUpstream();
    const { server } = createCnmRelay({ upstreamPort: up.port, allowFrom: () => false });
    const port = await listen(server);
    expect(await talk(port, "CONNECT www.chavesnamao.com.br:443 HTTP/1.1\r\n\r\n")).toBe("");
    expect(up.seen).toEqual([]);
  });

  it("cabeçalho gigante não segura memória: recusa", async () => {
    const { server } = createCnmRelay({ upstreamPort: 1 });
    const port = await listen(server);
    expect(await talk(port, "CONNECT " + "a".repeat(5000))).toMatch(/403/);
  });
});

describe("conector: a tela remota do Chaves na Mão vem do IP interno do contêiner", () => {
  let running: http.Server | null = null;
  afterEach(() => {
    running?.close();
    running = null;
  });
  it("usa o host devolvido pelo docker.start para servir o noVNC", async () => {
    // @ts-expect-error módulo JS do serviço da VPS (sem tipos)
    const { createConnector } = await import("../../services/portal-connector/connector.mjs");
    const vnc = http.createServer((_q, r) => {
      r.writeHead(200, { "content-type": "text/html" });
      r.end("vnc-interno");
    });
    await new Promise<void>((r) => vnc.listen(0, "127.0.0.2", () => r()));
    const vncPort = (vnc.address() as AddressInfo).port;
    const ORG = "00000000-0000-4000-8000-000000000001";
    const db = {
      claim: async () => ({ id: "t1", organization_id: ORG, portal: "chavesnamao" }),
      finish: async () => null,
      ingest: async () => ({ ok: 0 }),
      ticketStatus: async () => "claimed",
    };
    const docker = {
      start: async () => ({ name: "c1", port: vncPort, host: "127.0.0.2" }),
      collect: async () => ({}),
      stop: async () => {},
    };
    const { server } = createConnector(
      {
        origin: "https://janela.example.test",
        appOrigin: "https://adm.example.test",
        allowedOrgs: [ORG],
        pollMs: 1000,
      },
      { docker, db },
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    running = server;
    const b = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const open = await fetch(`${b}/open`, {
      method: "POST",
      redirect: "manual",
      headers: {
        origin: "https://adm.example.test",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ ticket: "a".repeat(64), jwt: "j" }),
    });
    expect(open.status).toBe(303);
    const cookie = (open.headers.get("set-cookie") ?? "").split(";")[0];
    const page = await fetch(`${b}/vnc.html`, { headers: { cookie } });
    expect(await page.text()).toBe("vnc-interno");
    vnc.close();
  });
});
