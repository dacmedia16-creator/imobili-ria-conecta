// Argumentos do `docker run` de cada janela (t_57b1a6d2). Função pura, para testar sem Docker.
// - Zap, Imovelweb e Cliquei Mudei: rede de saída das janelas (max-portal-egress), saem DIRETO pela VPS, como antes.
// - Chaves na Mão (só quando `cnm` está configurado): rede Docker --internal, sem internet e sem porta publicada.
//   O navegador só alcança o repassador no gateway dessa rede (cnm-relay.mjs), que leva ao proxy 127.0.0.1:8899.
export const CNM_RELAY_PORT = 8898;

// seccomp (t_5fae315f, achado A1): perfil próprio = padrão do Docker + clone/unshare/setns/chroot sem capability, para o
// sandbox do Chromium (user namespace) funcionar sem --no-sandbox e sem cap-add. Sem ele o navegador não sobe.
export function windowRunArgs({ name, portal, loginUrl, image, network, cnm = null, seccomp = null }) {
  const viaProxy = portal === "chavesnamao" && !!cnm;
  const base = [
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "--label",
    "max.portal.connector=1",
    "--network",
    viaProxy ? cnm.network : network,
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    ...(seccomp ? [`--security-opt=seccomp=${seccomp}`] : []),
    "--memory=1500m",
    "--memory-swap=1500m",
    "--pids-limit=256",
    "--cpus=1",
    "--tmpfs=/home/portal:rw,nosuid,nodev,size=256m,uid=10001,gid=10001",
    "--tmpfs=/tmp:rw,nosuid,nodev,size=64m,uid=10001,gid=10001",
  ];
  // Rede --internal não publica porta no loopback: o conector fala direto com o IP do contêiner (só o host alcança).
  const port = viaProxy ? [] : ["-p", "127.0.0.1::6080"];
  // O endereço do repassador não é segredo (não tem usuário nem senha): a credencial da Decodo fica só no proxy 8899.
  const proxy = viaProxy ? ["-e", `PORTAL_PROXY=http://${cnm.gateway}:${CNM_RELAY_PORT}`] : [];
  return [...base, ...port, "-e", `PORTAL_LOGIN_URL=${loginUrl}`, ...proxy, image];
}

// Confere a rede do Chaves na Mão antes de usar: interna (sem rota para a internet), sem comunicação entre contêineres
// e com uma sub-rede IPv4 privada /24 ou menor. Devolve { gateway, subnet } ou lança erro (o serviço não sobe).
export function checkCnmNetwork(info) {
  const cfg = info?.IPAM?.Config?.[0] ?? {};
  const ok =
    info?.Internal === true &&
    info?.Options?.["com.docker.network.bridge.enable_icc"] === "false" &&
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.0\/24$/.test(cfg.Subnet || "") &&
    cfg.Gateway === cfg.Subnet.replace(/\.0\/24$/, ".1");
  if (!ok)
    throw new Error(
      "Rede do Chaves na Mão precisa ser --internal, enable_icc=false e sub-rede 172.16-31.x.0/24",
    );
  return { gateway: cfg.Gateway, subnet: cfg.Subnet };
}

export const inSubnet24 = (ip, subnet) => {
  const m = String(ip).match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/);
  return (
    !!m &&
    m[1] === subnet.split(".").slice(0, 3).join(".") &&
    Number(m[2]) >= 2 &&
    Number(m[2]) <= 254
  );
};
