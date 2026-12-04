FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium tigervnc-standalone-server websockify novnc ca-certificates fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 10001 -s /usr/sbin/nologin portal
# Política fixa do navegador: sem gerenciador de senhas, sem autopreenchimento, sem downloads, sem DevTools,
# sem file:// e chrome:// (a pessoa só usa a página do portal).
# DevTools: DeveloperToolsAvailability=1 (e não 2) porque o valor 2 também bloqueia o CDP interno que o leitor usa
# ("403 Target is not inspectable"; causa da falha de 04/12, t_a7246c97). A pessoa continua sem DevTools: o
# --kiosk não tem atalho/menu e devtools:// está na URLBlocklist (testado: página bloqueada pela organização).
COPY chromium-policy.json /etc/chromium/policies/managed/max-portal.json
COPY --chown=portal:portal coleta-portais.mjs /opt/portal/coleta-portais.mjs
COPY --chown=portal:portal browser.sh /opt/portal/browser.sh
USER 10001:10001
ENV HOME=/home/portal
EXPOSE 6080
CMD ["/bin/sh", "/opt/portal/browser.sh"]
