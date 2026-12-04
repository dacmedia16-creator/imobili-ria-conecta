#!/usr/bin/env bash
# Rede e firewall da janela do Chaves na Mão (t_57b1a6d2). Idempotente. Rodar como root, SÓ com "pode publicar".
# up:     cria a rede Docker --internal (sem rota para a internet, sem ICC) e libera, da rede para o host,
#         SÓ a porta do repassador (8898 no gateway). Todo o resto que a janela tentar no host é descartado
#         (sem esta regra, a janela alcançaria o SSH e outros serviços da VPS pelo gateway).
# down:   remove as regras e a rede. status: mostra.
set -euo pipefail
NET=${PORTAL_CHAVESNAMAO_NETWORK:-max-portal-cnm}
BR=br-max-cnm  # nome de interface Linux: no máximo 15 caracteres
SUBNET=172.31.251.0/24
GW=172.31.251.1
PORT=8898
clean() {
  while iptables -C INPUT -i "$BR" -j MAX-PORTAL-CNM-INPUT 2>/dev/null; do iptables -D INPUT -i "$BR" -j MAX-PORTAL-CNM-INPUT; done
  iptables -F MAX-PORTAL-CNM-INPUT 2>/dev/null || true; iptables -X MAX-PORTAL-CNM-INPUT 2>/dev/null || true
}
case "${1:-up}" in
  down) clean; docker network rm "$NET" >/dev/null 2>&1 || true; echo "chaves na mao: rede e firewall removidos";;
  up)
    docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal \
      -o com.docker.network.bridge.enable_icc=false -o com.docker.network.bridge.name="$BR" \
      --subnet "$SUBNET" --gateway "$GW" "$NET" >/dev/null
    clean
    iptables -N MAX-PORTAL-CNM-INPUT
    iptables -A MAX-PORTAL-CNM-INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    iptables -A MAX-PORTAL-CNM-INPUT -s "$SUBNET" -d "$GW" -p tcp --dport "$PORT" -m conntrack --ctstate NEW -j ACCEPT
    iptables -A MAX-PORTAL-CNM-INPUT -j DROP
    iptables -I INPUT 1 -i "$BR" -j MAX-PORTAL-CNM-INPUT
    echo "chaves na mao: rede $NET ($SUBNET) e firewall ativos";;
  status)
    docker network inspect "$NET" --format '{{.Name}} internal={{.Internal}} {{json .IPAM.Config}}' || true
    iptables -S MAX-PORTAL-CNM-INPUT || true; iptables -S INPUT | grep -n MAX-PORTAL-CNM || true;;
esac
