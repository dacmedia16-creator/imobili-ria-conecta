#!/bin/sh
# Navegador isolado de UMA janela: perfil novo em tmpfs (apagado quando o contêiner para), sem senha salva,
# tela só via noVNC do próprio contêiner. Nunca montar o Chrome/VNC compartilhado da VPS (porta 9224 do Denis).
# Prazo rígido: o contêiner se encerra sozinho em 105 min (login 10 + leitura 90 + folga) mesmo se o serviço cair.
set -eu
umask 077
export DISPLAY=:1
Xvnc :1 -geometry 1280x800 -depth 24 -rfbport 5901 -localhost -SecurityTypes None >/dev/null 2>&1 &
PROXY_ARG=""
if [ -n "${PORTAL_PROXY:-}" ]; then PROXY_ARG="--proxy-server=${PORTAL_PROXY}"; fi
# shellcheck disable=SC2086
chromium --disable-dev-shm-usage --no-first-run --no-default-browser-check \
  --password-store=basic --disable-sync --disable-extensions --user-data-dir=/home/portal/chrome \
  --remote-debugging-address=127.0.0.1 --remote-debugging-port=9224 $PROXY_ARG \
  --kiosk "$PORTAL_LOGIN_URL" >/dev/null 2>&1 &
exec timeout 105m websockify --web=/usr/share/novnc 0.0.0.0:6080 127.0.0.1:5901 >/dev/null 2>&1
