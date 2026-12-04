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
   `PILOT_ORG_IDS`, `PORTAL_EGRESS_NETWORK` e, opcionalmente, `PORTAL_CHAVESNAMAO_PROXY`. Sem proxy, o Chaves na Mão
   fica indisponível na janela.
4. Túnel HTTPS e `VITE_PORTAL_CONNECTOR_ORIGIN` no build. Sem essa variável, a tela mostra "Janela segura ainda
   não ativada" e não abre nada.

A coleta semanal atual (Chrome 9224 do Denis, `coleta-semanal.sh`) **não foi alterada** e continua funcionando em
paralelo. Se as duas gravarem no mesmo dia, vale a última. O `portal_ingest` substitui o dia inteiro daquele portal.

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
