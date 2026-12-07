# Conecte seus portais: janela segura com leitura na hora (RASCUNHO, t_c149cd68)

**Não publicar, não aplicar a migration e não subir o serviço sem o "pode publicar" do Denis.**

## O que é
O admin da imobiliária entra no portal (Zap/Canal Pro, Imovelweb, Cliquei Mudei, Chaves na Mão) numa janela
isolada. Logo após o login, o ADM MAX lê **só os números por anúncio** (visualizações e contatos, e também aparições
e período quando o portal informa, como na coleta semanal) e grava os snapshots da própria imobiliária. Em seguida
a janela é encerrada e o navegador é apagado.

## Fluxo
1. `/conexoes-portais` (PR #497), no botão **Reconectar**, ou o link da véspera abre `/conectar-portal?portal=<portal>`
   (`connectPortalHref`). Somente o admin ativo da imobiliária, com o módulo Feedback ligado.
2. O admin marca o aceite e clica em **Abrir janela segura**. A RPC `portal_login_issue` cria um ticket aleatório,
   de uso único e válido por 10 minutos. O banco guarda apenas o SHA-256 do ticket.
3. O navegador envia um POST (fora da URL e do histórico) para a janela HTTPS com o ticket e o JWT do admin.
   `portal_login_claim` confere se o admin, a imobiliária e o ticket são os mesmos e se o ticket ainda é válido.
4. O serviço sobe um contêiner novo (Chromium + noVNC, perfil em tmpfs, sem rede para outros contêineres) já na
   página de login do portal. A pessoa digita a senha e resolve o código ou captcha na própria página do portal.
5. Ao clicar em **Já entrei**, a tela remota é cortada e o `coleta-portais.mjs` existente roda dentro desse contêiner.
   `metricPayload` descarta identificador interno, detalhe de contato e cookie. `portal_login_ingest` grava os
   dados pelo `portal_ingest` existente, só se o ticket continuar ativo.
6. A janela mostra **"Pronto, X anúncios atualizados"**, o contêiner é parado e o perfil é apagado.

## Segurança
- **Senha:** nunca passa pelo ADM MAX. A pessoa digita direto na página do portal, dentro do contêiner. Não há
  registro de teclado nem de tela, e nada vai para log (o serviço só imprime a linha de início).
- **Sessão do portal:** não é guardada. Ela morre com o contêiner, por isso a leitura é feita na hora.
  O pedido permitia guardar a sessão criptografada. A opção mais segura foi não guardar nada.
- **Revogar:** "Encerrar janela" em `/conectar-portal` (`portal_login_revoke`). O serviço consulta o banco a cada
  4 s e fecha a janela. Depois de revogada, `portal_login_ingest` recusa gravar.
- **Isolamento:** um contêiner por janela, uma janela por imobiliária por vez, sistema de arquivos somente leitura,
  sem capabilities, limite de 1,5 GB de RAM, 1 CPU e 256 processos.
- **RLS:** o admin só lê os tickets da própria imobiliária. Corretor, proprietário e outras imobiliárias não veem nada.
  Escrita só pelas RPCs. `finish` e `ingest` são exclusivas do `service_role`.
- **Piloto:** a RPC só emite link para a imobiliária `legacy_default` (Única). O serviço também tem a lista
  `PILOT_ORG_IDS`.
- **Só leitura no portal:** o coletor só faz GET (no Chaves na Mão, o POST de busca da própria listagem) e nada clica.

- **Navegador travado por política** (`chromium-policy.json`): sem gerenciador de senhas, sem autopreenchimento,
  downloads, `file://`, `chrome://` ou `devtools://`. **Não usar `DeveloperToolsAvailability: 2`**: esse valor também
  bloqueia o CDP interno do leitor (`403 Target is not inspectable`), e foi a causa da falha "Não foi possível ler os
  anúncios" de 04/12 (t_a7246c97). Com o valor 1, o `--kiosk` (sem menu e sem atalho) e `devtools://*` bloqueado, a
  pessoa continua sem DevTools.
- **Motivo da falha:** cada falha grava um código fixo em `portal_login_tickets.failure_reason` (ex.: `cdp_bloqueado`,
  `sessao_nao_encontrada`, `portal_recusou`, `dados_incompletos`, `prazo_login`) e escreve uma linha no journal
  (`journalctl -u max-portal-connector`): `janela falhou ticket=<8 caracteres> portal=<portal> motivo=<código>`.
  Nunca entram senha, cookie, ticket ou JWT. Migration `20261204060000`, rollback em `supabase/rollback/`.
- **Conectar de novo:** se o admin clicar em Conectar com uma janela ainda aberta, o banco revoga a anterior e o serviço
  a fecha na hora, em vez de recusar a nova com "Já existe uma janela aberta".
- **Sem janela órfã:** o contêiner se encerra sozinho em 50 min. Ao subir, o serviço encerra janelas que sobraram
  de uma queda, e erro inesperado não derruba o processo. Teto de 3 janelas simultâneas (`maxWindows`).
- **O serviço não sobe** se a rede das janelas não tiver `enable_icc=false`, para uma janela não alcançar o noVNC de outra.

### Endurecimento obrigatório antes de ativar
- Rede própria sem comunicação entre contêineres:
  `docker network create -o com.docker.network.bridge.enable_icc=false max-portal-egress`.
- Regra `DOCKER-USER` bloqueando dessa rede o acesso ao host e às faixas privadas (10/8, 172.16/12, 192.168/16,
  169.254/16), para o navegador não alcançar serviços internos da VPS.
- Publicar o serviço só por túnel HTTPS (cloudflared, já instalado), num subdomínio próprio, com CSP `frame-ancestors`.

## Como ativar o piloto na Única (só com autorização)
1. Aplicar `supabase/migrations/20261204010000_portal_login_tickets.sql`.
2. `docker build -t max-portal-browser:pilot services/portal-connector` e criar a rede acima.
3. Iniciar `node services/portal-connector/server.mjs` com `CONNECTOR_PUBLIC_ORIGIN`, `ADM_MAX_ORIGIN`,
   `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (variáveis de ambiente, nunca no repositório),
   `PILOT_ORG_IDS`, `PORTAL_EGRESS_NETWORK` e, opcionalmente, `PORTAL_CHAVESNAMAO_NETWORK` (ver abaixo). Sem ela, o
   Chaves na Mão fica indisponível na janela.
4. Túnel HTTPS e `VITE_PORTAL_CONNECTOR_ORIGIN` no build. Sem essa variável, a tela mostra "Janela segura ainda
   não ativada" e não abre nada.

## Chaves na Mão pelo proxy da coleta (t_57b1a6d2)
O Chaves na Mão bloqueia o IP da VPS. A janela dele sai pelo mesmo proxy residencial da coleta semanal
(`proxy-chavesnamao.mjs` em `127.0.0.1:8899`, Decodo, pago por volume e já contratado). Os outros portais continuam
saindo direto pela rede `max-portal-egress`, sem mudança.

Como o contêiner chega ao `127.0.0.1:8899` sem abrir nada para a internet:
1. **Rede própria sem internet:** `max-portal-cnm` é uma rede Docker `--internal` (`172.31.251.0/24`, sem ICC). O
   contêiner não tem rota para fora e não publica porta. O conector fala com o noVNC pelo IP interno do contêiner,
   que só o host alcança.
2. **Repassador no gateway:** o próprio serviço (`cnm-relay.mjs`) escuta só em `172.31.251.1:8898`. Ele aceita
   apenas `CONNECT <host>:443` para a mesma lista fechada do proxy (`chavesnamao.com.br`, `www`, `cdn`, `api`, `auth` e
   `*.challenges.cloudflare.com`) e entrega ao `127.0.0.1:8899`. Qualquer outro host recebe 403 e nada sai. Essa trava
   é necessária porque o 8899 manda direto pela VPS o que não é do Chaves na Mão.
3. **Firewall:** `firewall-chavesnamao.sh up` cria a rede e, no `INPUT`, libera dessa rede para o host só a porta 8898
   no gateway. O resto é descartado. Testado: sem essa regra, a janela alcançaria o SSH da VPS.
4. **Tetos somados:** quem conta os bytes e aplica os tetos (30 MB/dia e 15 MB/execução) é o próprio proxy 8899. A
   janela e a coleta semanal entram na mesma conta. A credencial da Decodo continua só no proxy; o contêiner recebe
   apenas `PORTAL_PROXY=http://172.31.251.1:8898`, sem usuário nem senha.

Ativar (só com "pode publicar"): `bash services/portal-connector/firewall-chavesnamao.sh up`, acrescentar
`PORTAL_CHAVESNAMAO_NETWORK=max-portal-cnm` ao `connector.env`, copiar `cnm-relay.mjs`, `window-args.mjs`,
`server.mjs` e `connector.mjs` para `/opt/max-portal-connector/app` e reiniciar `max-portal-connector`. Se a rede não
for `--internal`, não tiver ICC desligado ou não for uma `/24` privada, o serviço não sobe.

Desligar: tirar `PORTAL_CHAVESNAMAO_NETWORK` do `connector.env`, reiniciar o serviço e rodar
`firewall-chavesnamao.sh down`. O Chaves na Mão volta a aparecer como indisponível na janela.

Consumo medido em 04/12, abrindo a janela só até a tela de login, sem credencial: **1,73 MB** (1.810.493 bytes,
11 conexões liberadas). Ficou parada mais 1,5 min e não consumiu nada. O desafio do Cloudflare não apareceu.

A coleta semanal atual (Chrome 9224 do Denis, `coleta-semanal.sh`) **não foi alterada** e continua funcionando em
paralelo. Se as duas gravarem no mesmo dia, vale a última. O `portal_ingest` substitui o dia inteiro daquele portal.

## Instalar no servidor e endurecimento (t_5fae315f, t_ebb1d94d)
A fonte de `/opt/max-portal-connector` é `services/portal-connector/`: app, `firewall.sh`, `seccomp-chromium.json`
(gerado por `seccomp-gerar.py`) e as units em `systemd/`. Use sempre o instalador:
- `bash services/portal-connector/instalar.sh --conferir`: só compara o servidor com o repositório, sem mudar nada.
- `bash services/portal-connector/instalar.sh`: copia o que mudou (backup `.bak-<data>`), fixa o cloudflared em
  2026.12.0 (sha256 conferido) e faz `daemon-reload`. Não reinicia.
- `--reiniciar`: além disso, reconstrói `max-portal-browser:pilot` e reinicia os 3 serviços. Fecha as janelas abertas.

Travas do instalador: ele para se o `browser.sh` voltar a usar `--no-sandbox`, se o seccomp não for JSON válido ou se a
unit perder `ProtectSystem=strict`. Segredos (`connector.env` e o token do túnel) ficam só no servidor.

## Reversão
Parar o serviço, rodar `supabase/rollback/20261204010000_portal_login_tickets.sql` e reverter o PR. Os snapshots
já gravados não são apagados.

## Testes
- `src/lib/portal-connector-service.test.ts`: ticket de uso único, origem, imobiliária fora do piloto, uma janela por
  imobiliária, "Pronto, X", coleta parcial que não grava nada, revogação no login e durante a leitura, prazo, e
  nenhum segredo no log.
- `src/lib/portal-connector.test.ts`: rota, portal válido e origem HTTPS.
- `supabase/tests/portal_login_tickets_fixture.sql`: PostgreSQL isolado sem rede. Corretor e outra imobiliária
  recusados, link reutilizado ou vencido, revogação, coleta vazia e rollback.
- `e2e/portal-connector-prints/`: prints de desktop e celular com dados fictícios e sem portal real.
