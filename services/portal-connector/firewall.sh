#!/usr/bin/env bash
# Isolamento das janelas "Conecte seus portais" (t_fe39de48). Idempotente.
# up: a rede br-maxportal só sai para a internet pública; não alcança o host nem faixas privadas.
# down: remove as regras. status: mostra.
set -euo pipefail
BR=br-maxportal
clean() {
  while iptables -C DOCKER-USER -i "$BR" -j MAX-PORTAL-DOCKER 2>/dev/null; do iptables -D DOCKER-USER -i "$BR" -j MAX-PORTAL-DOCKER; done
  while iptables -C INPUT -i "$BR" -j MAX-PORTAL-INPUT 2>/dev/null; do iptables -D INPUT -i "$BR" -j MAX-PORTAL-INPUT; done
  for ch in MAX-PORTAL-DOCKER MAX-PORTAL-INPUT; do iptables -F "$ch" 2>/dev/null || true; iptables -X "$ch" 2>/dev/null || true; done
}
case "${1:-up}" in
  down) clean; echo "firewall portal: removido";;
  up)
    clean
    iptables -N MAX-PORTAL-DOCKER
    iptables -A MAX-PORTAL-DOCKER -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
    for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 127.0.0.0/8 187.77.235.180/32; do
      iptables -A MAX-PORTAL-DOCKER -d "$net" -j DROP
    done
    # t_5fae315f (achado A2): sem SSH/Telnet/SMTP/SMB/RDP de saída, sem MAX 2, e teto de conexões novas por janela
    # (por IP do contêiner). 25/s com rajada de 300 cobre o login dos portais (dezenas de domínios ao carregar) e corta
    # varredura/spam em massa. Reversão: firewall.sh down + backup em /data/hermes-workspaces/max-tecnologia/t_5fae315f/bkp.
    iptables -A MAX-PORTAL-DOCKER -p tcp -m multiport --dports 22,23,25,445,465,587,3389 -j DROP
    iptables -A MAX-PORTAL-DOCKER -d 109.111.44.156/32 -j DROP
    iptables -A MAX-PORTAL-DOCKER -m conntrack --ctstate NEW -m hashlimit --hashlimit-name maxportal \
      --hashlimit-mode srcip --hashlimit-above 25/sec --hashlimit-burst 300 --hashlimit-htable-expire 60000 -j DROP
    iptables -A MAX-PORTAL-DOCKER -j RETURN
    iptables -I DOCKER-USER 1 -i "$BR" -j MAX-PORTAL-DOCKER
    iptables -N MAX-PORTAL-INPUT
    iptables -A MAX-PORTAL-INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    iptables -A MAX-PORTAL-INPUT -j DROP
    iptables -I INPUT 1 -i "$BR" -j MAX-PORTAL-INPUT
    echo "firewall portal: ativo";;
  status)
    iptables -S MAX-PORTAL-DOCKER; iptables -S MAX-PORTAL-INPUT
    iptables -S DOCKER-USER | grep -n MAX-PORTAL || true; iptables -S INPUT | grep -n MAX-PORTAL || true;;
esac
