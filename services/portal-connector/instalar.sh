#!/usr/bin/env bash
# Instala/atualiza a janela "Conecte seus portais" na VPS a partir do repositório (t_ebb1d94d).
# Mantém o endurecimento da t_5fae315f: seccomp próprio do Chromium (sem --no-sandbox), unit systemd endurecida,
# firewall de saída e cloudflared fixo em 2026.12.0 (sha256 conferido).
#
# Uso (root, na raiz do repositório):
#   bash services/portal-connector/instalar.sh --conferir    # só mostra o que difere de /opt e /etc; não muda nada
#   bash services/portal-connector/instalar.sh               # copia arquivos + daemon-reload; NÃO reinicia nada
#   bash services/portal-connector/instalar.sh --reiniciar   # idem + reconstrói a imagem e reinicia (fecha janelas abertas)
#
# Não copia segredos: connector.env e /etc/cloudflared/max-portal-connector.token ficam só no servidor.
# Desfazer: cada arquivo trocado ganha backup <arquivo>.bak-<data> antes da troca.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
O=/opt/max-portal-connector
U=/etc/systemd/system
CF=/root/.local/bin/cloudflared
CF_VER=2026.12.0
CF_SHA=55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef  # cloudflared-linux-amd64, release oficial
MODO="${1:-instalar}"
STAMP=$(date +%Y%m%d%H%M%S)

# origem -> destino:modo
LISTA=(
  "browser.sh:$O/app/browser.sh:644"
  "chromium-policy.json:$O/app/chromium-policy.json:644"
  "cnm-relay.mjs:$O/app/cnm-relay.mjs:644"
  "coleta-portais.mjs:$O/app/coleta-portais.mjs:644"
  "connector.mjs:$O/app/connector.mjs:644"
  "db.mjs:$O/app/db.mjs:644"
  "Dockerfile:$O/app/Dockerfile:644"
  "metrics.mjs:$O/app/metrics.mjs:644"
  "server.mjs:$O/app/server.mjs:644"
  "window-args.mjs:$O/app/window-args.mjs:644"
  "firewall.sh:$O/firewall.sh:644"
  "seccomp-chromium.json:$O/seccomp-chromium.json:644"
  "seccomp-gerar.py:$O/seccomp-gerar.py:644"
  "systemd/max-portal-connector.service:$O/max-portal-connector.service:644"
  "systemd/max-portal-firewall.service:$O/max-portal-firewall.service:644"
  "systemd/max-portal-tunnel.service:$O/max-portal-tunnel.service:644"
  "systemd/max-portal-connector.service:$U/max-portal-connector.service:644"
  "systemd/max-portal-firewall.service:$U/max-portal-firewall.service:644"
  "systemd/max-portal-tunnel.service:$U/max-portal-tunnel.service:644"
)

# Travas: o seccomp tem que ser JSON válido e o navegador não pode voltar a usar --no-sandbox.
python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$SRC/seccomp-chromium.json"
if grep -q -- '--no-sandbox' "$SRC/browser.sh"; then echo "PARADO: browser.sh com --no-sandbox"; exit 1; fi
grep -q '^ProtectSystem=strict' "$SRC/systemd/max-portal-connector.service" || { echo "PARADO: unit sem ProtectSystem=strict"; exit 1; }

difere=0
for item in "${LISTA[@]}"; do
  IFS=: read -r rel dst _ <<<"$item"
  if ! cmp -s "$SRC/$rel" "$dst"; then echo "difere: $dst"; difere=1; fi
done
cf_atual=$("$CF" --version 2>/dev/null | awk '{print $3}' || true)
[ "$cf_atual" = "$CF_VER" ] || { echo "difere: cloudflared $cf_atual (esperado $CF_VER)"; difere=1; }
if [ "$MODO" = "--conferir" ]; then
  [ "$difere" = 0 ] && echo "OK: servidor igual ao repositório"
  exit "$difere"
fi

for item in "${LISTA[@]}"; do
  IFS=: read -r rel dst modo <<<"$item"
  cmp -s "$SRC/$rel" "$dst" && continue
  [ -e "$dst" ] && cp -a "$dst" "$dst.bak-$STAMP"
  install -D -m "$modo" "$SRC/$rel" "$dst"
  echo "instalado: $dst"
done

if [ "$cf_atual" != "$CF_VER" ]; then
  tmp=$(mktemp)
  curl -fsSL -o "$tmp" "https://github.com/cloudflare/cloudflared/releases/download/$CF_VER/cloudflared-linux-amd64"
  echo "$CF_SHA  $tmp" | sha256sum -c - >/dev/null || { rm -f "$tmp"; echo "PARADO: sha256 do cloudflared não confere"; exit 1; }
  [ -e "$CF" ] && cp -a "$CF" "$CF.bak-$STAMP"
  install -m 755 "$tmp" "$CF.new" && mv -f "$CF.new" "$CF" && rm -f "$tmp"
  echo "instalado: cloudflared $CF_VER"
fi

systemctl daemon-reload

if [ "$MODO" = "--reiniciar" ]; then
  abertas=$(docker ps -q --filter label=max.portal.connector=1 | wc -l)
  [ "$abertas" = 0 ] || { echo "PARADO: $abertas janela(s) aberta(s). Arquivos instalados; reinicie depois."; exit 1; }
  docker build --pull -t max-portal-browser:pilot "$O/app"
  systemctl restart max-portal-firewall max-portal-connector max-portal-tunnel
  sleep 5
  systemctl is-active max-portal-firewall max-portal-connector max-portal-tunnel
else
  echo "Arquivos no lugar. Nada foi reiniciado. Para valer: $0 --reiniciar (fecha janelas abertas)."
fi
