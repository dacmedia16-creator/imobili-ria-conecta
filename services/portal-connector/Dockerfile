FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium tigervnc-standalone-server websockify novnc ca-certificates fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 10001 -s /usr/sbin/nologin portal
COPY --chown=portal:portal coleta-portais.mjs /opt/portal/coleta-portais.mjs
COPY --chown=portal:portal browser.sh /opt/portal/browser.sh
USER 10001:10001
ENV HOME=/home/portal
EXPOSE 6080
CMD ["/bin/sh", "/opt/portal/browser.sh"]
