# Origens dos leads (painel do administrador)

Cartão t_badc5082 (PR1 da SPEC t_96df44f9, Denis 06/12/2026). Tela: **Leads → Configurar → Origens dos leads**.
Só o **administrador** da imobiliária vê e mexe (gestor, team leader e corretor não veem; o banco recusa com 42501).

## O que o painel faz

- Um cartão por origem: **Grupo ZAP**, **Chaves na Mão**, **Imovelweb**, **Cliquei Mudei** e **C2S**.
- Estado: _Desligado_, _Ligado_ ou _Aguardando o portal_ (portais sem formato público: sem botão de gerar).
- **Gerar link**: o link completo aparece **uma única vez**, logo depois de gerar. Copie e cole no portal.
  O banco guarda só o hash; ninguém (nem o administrador) consegue ver o link depois.
- **Gerar link novo**: o link anterior para de funcionar **na hora**. Cole o novo no portal.
- **Desligar**: apaga o link. O portal passa a receber recusa (401) e nenhum lead entra por ele.
- Contadores (sem dado pessoal): total de leads recebidos (criados + juntados), último lead, último erro (só o tipo:
  módulo desligado, envio sem o formato, limite de 600/h, lead sem contato, corretor do C2S sem cadastro).
- Chave **Avisar o corretor no WhatsApp (pelo número da Única)** e a **prontidão**: quantos corretores aptos e quantos
  estão sem celular cadastrado (só números, sem nomes). Nasce **desligada**.
- Alerta **"pode chegar lead duplicado"** quando o C2S e algum portal estão ligados ao mesmo tempo.

## Passo a passo por portal

### Grupo ZAP (ZAP Imóveis, Viva Real e OLX) — disponível

1. No painel, no cartão _Grupo ZAP_, clique em **Gerar link** e em **Copiar**.
2. No **Canal Pro**: Integrações → **"Receber leads no CRM"** → cole o link → salve.
3. Volte ao painel: o contador sobe com o primeiro lead.
   Fonte: https://developers.grupozap.com/webhooks/integration_leads.html

### C2S — disponível

1. No painel, no cartão _C2S_, clique em **Gerar link** e em **Copiar**.
2. No C2S, cole o link na configuração de webhook, evento `on_create_lead` (como em `20270102120000_leads_c2s.sql`).
3. Só entram leads **criados depois** de gerar o link (`c2s_desde = agora`). O lead vai para o **mesmo corretor do
   C2S** (sem rodízio), como já funciona hoje. Desligar pelo painel também desliga o aviso do C2S.

### Chaves na Mão — disponível

Cartão t_11a77c19 (PR2a). Doc oficial: https://chavesnamao.github.io/lead-documentation/ (ativação:
https://help.chavesnamao.com.br/support/solutions/articles/72000663334-como-ativar-o-recebimento-de-leads-no-crm-).

1. No painel, no cartão _Chaves na Mão_, clique em **Gerar link** e em **Copiar** (ou em **Abrir e-mail…**, que já
   monta a mensagem com a URL).
2. **Envie por e-mail a atendimento@chavesnamao.com.br** pedindo a **"ativação do recebimento de leads no CRM"** com
   essa URL de leads. Atenção: **não é a URL do XML** de anúncios. Quem ativa é o atendimento do portal; aguarde a
   confirmação deles (o admin não consegue ativar sozinho). Ao pedir, confirme se a conta precisa de plano ativo.
3. Volte ao painel: o contador sobe com o primeiro lead.

Como funciona a recepção (`/api/leads/chavesnamao/<token>`, `lead_chavesnamao_receber`):

- `POST` JSON, 1 lead por envio. Resposta **2xx = recebido**; **4xx/5xx = o portal reenvia** (número de tentativas e
  intervalo não documentados pelo portal). Por isso o reenvio do mesmo lead volta 200 `duplicado` e erro nosso volta 503.
- A imobiliária é identificada pelo **token da URL** (o banco guarda só o hash em `lead_origens`). O portal também manda
  `Authorization: Basic base64(email:token)` com o e-mail/token **da conta do cliente no portal**: não é lido, guardado,
  repassado ao banco nem registrado em log.
- Códigos: `ok`/`duplicado`/`juntado`/`sem_contato`/`ignorado` (lead de **veículo**, `segment` = `VEHICLE`) → 200;
  sem token ou token errado/desligado → 401; módulo de leads desligado → 404; sem `id`, corpo inválido ou `segment` desconhecido → 400 (o portal reenvia; lead de imóvel nunca some em silêncio); corpo
  acima de 20 KB → 413; 600 leads/h **do Chaves** → 429; erro do banco → 503.
- Campos: `id`→id externo; `name`, `email`, `phone` (com DDD; o 55 do país é retirado); `message` (pode ser nula);
  `ad.reference`→código do anúncio; `ad.id`→anúncio no portal; `ad.purpose` Venda→venda, Locação→aluguel (Funil de
  Locação), Venda/Locação→sem transação (Funil de Venda); `proposeTypeName`→tipo (ex.: `FORMULARIO_WHATSAPP`).
- Distribuição pela regra da imobiliária (`lead_distribuir`) e aviso `portal` igual ao do Grupo ZAP (mesma chave).

### Imovelweb — aguardando o portal

Central do Anunciante → Corretor/Imobiliária → Integração de leads → integrador + URL Callback. Só depois do cadastro
do ADM MAX como integrador (o formato do envio não é público). Até lá, continue recebendo pelo e-mail do portal.

### Cliquei Mudei — disponível

Cartão t_9da5244f (SPEC t_44f532fc). Plataforma **Leads4Sales**, manual "Integração de Leads JSON". Sem custo: a
Leads4Sales cadastra a URL que enviarmos.

1. No painel, no cartão _Cliquei Mudei_, clique em **Gerar link** e em **Copiar** (ou em **Abrir e-mail…**, que já
   monta a mensagem com a URL).
2. **Envie por e-mail a contato@leads4sales.com.br** pedindo a ativação do webhook de leads para essa URL e **1 lead de
   teste no nome da atendente**. O lead de teste entra como lead **real** (é distribuído; pode gerar o aviso no
   WhatsApp e a 1ª mensagem da IA, conforme o que estiver ligado): depois, descarte-o no CRM.
3. Volte ao painel: o contador sobe com o primeiro lead.

Como funciona a recepção (`/api/leads/cliqueimudei/<token>`, `lead_cliqueimudei_receber`):

- `POST` JSON, 1 lead por envio. **Só o código HTTP vale** (o corpo da resposta é ignorado). **2xx = recebido**; o
  resto = falha: a Leads4Sales tenta 3 vezes e guarda até 14 dias. Reenvio do mesmo lead volta 200 `duplicado`;
  erro nosso volta 503.
- A imobiliária é identificada **só pelo token da URL** (hash em `lead_origens`). Qualquer cabeçalho que chegue
  (`Authorization` etc.) é ignorado: não é lido, guardado, repassado ao banco nem registrado em log.
- Códigos: `ok`/`duplicado`/`juntado`/`sem_contato` → 200; token ausente/errado/desligado → 401; módulo de leads
  desligado ou imobiliária inativa → 404; sem `originLeadId` ou corpo que não é objeto JSON → 400; corpo acima de
  20 KB → 413; 600 leads/h **da Cliquei Mudei** → 429; erro do banco → 503.
- Campos: `originLeadId`→id externo (texto ou número); `name`; `ddd`+`phone` (se inválido, `phoneNumber`; o 55 do
  país é retirado); `email`; `message`; `clientListingId`→código do anúncio; `originListingId`→anúncio no portal.
  `timestamp`, `leadOrigin` e `phoneNumber` não viram coluna (o lead usa a hora de recebimento). Lead **sem
  `clientListingId` é aceito** (decisão D1, diferente do manual: recusar faria o contato sumir depois de 14 dias); o
  vínculo com a captação tenta `clientListingId` e depois `originListingId`; sem captação = rodízio.
- Distribuição pela regra da imobiliária (`lead_distribuir`), aviso `portal` igual ao do Grupo ZAP (mesma chave) e
  dedupe entre portais por `lead_portal_juntar`.

## Mesmo cliente por mais de um portal (`lead_portal_juntar`)

- Função compartilhada pelos receptores de portal (Grupo ZAP, Chaves na Mão e Cliquei Mudei). Mesmo telefone, lead **aberto** (fora de
  ganho/perdido), não simulado, criado dentro da janela da imobiliária (`leads_juntar_horas`, padrão **24 h**, 0 =
  desligado) → **não cria lead novo**: grava o aviso juntado (com a origem), a nota "aviso juntado" no lead (com o
  portal e o código do anúncio) e responde `juntado` (200).
- Vale **entre origens**: lead do Chaves junta ao lead aberto do ZAP (e vice-versa) e ao lead aberto do C2S. A origem
  do lead continua a da **primeira** entrada; a secundária só aparece na nota.
- Juntado **não reavisa** o corretor (ele já foi avisado).
- O **C2S não passa** por aqui (decisão fechada): lead do C2S que chega depois de um lead de portal entra como hoje.
- O id externo de aviso juntado é único **por origem** (o mesmo número em portais diferentes não vira "duplicado").

## Aviso ao corretor no WhatsApp (evento `portal`)

- Chave por imobiliária `lead_config.portal_aviso_whats` (nasce `false`), independente da IA ligada.
- Destinatário: o **corretor da vez** = `leads.responsavel_id` definido pela distribuição da imobiliária.
- Um aviso por lead. Reenvio do mesmo lead (duplicado) e outro aviso do mesmo cliente em 24 h (juntado) **não**
  reavisam. Se o aceite vencer e o lead passar ao próximo corretor, o **novo** corretor é avisado e o anterior não
  recebe mais nada. Mesmo corretor reatribuído: sem reenvio.
- Corretor sem celular válido: o aviso fica `sem_telefone` (o sino do sistema continua).
- Envio: rodada do pg_cron a cada 5 min (`/api/leads/reengajar` → `enviarAvisosCorretor`).

### Por qual número sai (prova pedida no cartão)

O envio é **global**, não por imobiliária:

- `enviarAvisosCorretor` (`src/lib/leads-ia-retorno.server.ts`) chama `escolherCanal(deps.env, deps.fetchFn)`
  (`src/lib/leads-ia-canal.ts`), que só lê variáveis do servidor: `LEADS_IA_ENVIO_REAL=on` + `ZIONTALK_LEADS_IA_API_KEY`
  (o chip da IA da Única). Não lê `organization_id`, `ia_canal` nem `ia_canal_numero` do aviso.
- A reserva (`lead_avisos_corretor_reservar`) devolve só `aviso_id`, `telefone` do corretor e `texto`; o ramo
  `portal` exige só `portal_aviso_whats` (não exige `ia_ativa` nem `ia_canal='ziontalk'`).
- Teste: `src/lib/leads-origens.test.ts` → "aviso sai pelo número da Única (canal global)": avisos de duas
  imobiliárias saem com a mesma chave e o mesmo endpoint.
- Leitura em produção (06/12, só leitura): nos últimos 30 dias saíram avisos `c2s`/`reativacao` por esse caminho
  (Única: 678 enviados; outra org: 8) — o canal global está em uso.
- Portanto **Eleita e Volute não precisam de canal próprio**: com `portal_aviso_whats=true`, o aviso sai pelo mesmo
  número dos avisos da Única. Nada a corrigir no PR1.
- Atenção: o PR #422 (aberto, não publicado) troca o canal **de todos** os avisos ao corretor para a chave dos avisos
  de venda (`ZIONTALK_API_KEY`). Continua global; se for publicado, o aviso `portal` sai pelo número dos avisos de
  venda, não pelo chip da IA. Decidir antes de ligar o aviso.

## Roteiro de homologação (sem publicar)

Tudo numa transação desfeita (nada fica gravado; nenhum WhatsApp sai):

```bash
DUMP=<backup-de-produção.dump> bash scripts/leads-origens-test/banco-descartavel.sh
PSQL="bash <dir>/hw.sh" PSQL_CONC="docker exec -i leads-conc-pg psql -U supabase_admin -d postgres" PREREQ=1 \
  bash scripts/leads-origens-test/run.sh
docker rm -f leads-conc-pg
```

- `banco-descartavel.sh` falha fechado: só aceita o `pg_restore` com código 0 e sem erro, ou com código 1 cujo único
  erro seja o conflito conhecido `schema "public" already exists`, com a contagem "errors ignored" batendo. Depois do
  restore, confere que os objetos-chave existem. Em qualquer outro caso sai com código diferente de 0 e não imprime
  "banco descartável pronto". `test-banco-descartavel.sh` (12 casos, com docker simulado e saída vazia inclusa) prova
  isso e roda dentro do `run.sh`.
- Concorrência real da Cliquei Mudei (S5c, `concorrencia.sh`, 14 testes): duas sessões simultâneas com o mesmo
  `originLeadId` → 1 lead, 1 `ok` + 1 `duplicado`, 1 aviso. Precisa de dados gravados, então roda num container
  descartável sem rede com só o **schema** do backup (nenhum dado de cliente); recusa banco sem a marca
  `max.banco_descartavel=sim`.

- `PREREQ=1` aplica dentro da transação as migrations de leads que a homologação ainda não tem (base = produção; o
  runner confere o md5 das 4 funções recriadas contra a produção de 06/12).
- Confere: reprodução "antes não existe" (falha esperada), regressão ZAP/C2S (mesmos 26 resultados antes e depois),
  negativos de papel (corretor, gestor, team leader, anon) e cross-org, token (gerar/validar/gerar de novo/desligar),
  contadores, destinatário e idempotência do aviso, dedupe entre origens (dentro/fora de 24 h), configuração inicial
  de Eleita/Volute desligada e os rollbacks (md5 de produção + catálogo igual).
- PR2a (Chaves na Mão): reprodução "antes não existe" (falha esperada), regressão ZAP/C2S igual antes/depois da
  migration `20270223120000`, negativos de papel, token (gerar/validar/gerar de novo/desligar, cross-org), campos da
  doc, códigos, veículos `ignorado` (segmento desconhecido = `invalido`), limite por origem, aviso `portal`, dedupe entre origens dentro/fora da janela,
  matriz de acesso do lead/nota, trava do rollback com lead gravado e rollback (md5 de produção/PR1).
- Cliquei Mudei (t_9da5244f): reprodução S1 "antes não existe / lead_inserir recusa" (falhas esperadas), base = md5 de
  produção pós-PR2a, regressão ZAP/C2S (26) e Chaves (11) iguais antes/depois de `20270303120000`, S3–S19 (campos do
  manual, D1 sem `clientListingId`, captação e negativo cross-org, contatos, `originLeadId`, dedupe entre portais,
  limite por origem, módulo/imobiliária inativa, aviso `portal`, matriz de papéis, painel, RLS, cadastro manual
  recusado, atributos) e S20 rollback (para com lead gravado; preserva ZAP/Chaves/C2S; md5 pós-PR2a; catálogo igual).
- Esperado: `RESULTADO 355/359` (os 4 são as reproduções) e `SUITE: OK`.

Com dado real (opcional, cópia/transação desfeita): mesmo princípio — `BEGIN; <migration>; <cliente fictício>;
conferir lead, evento, aviso pendente; ROLLBACK;`. Nunca expor nome/telefone em print, PR ou log.

## Publicação (só com o "sim" de Denis)

1. `20270219120000_leads_origens_painel.sql` (painel, contadores, aviso `portal`, só administrador no link do ZAP).
2. `20270220120000_leads_origens_eleita_volute.sql` (Eleita e Volute com rodízio e **tudo desligado**).
3. Deploy do site. Nada é ligado: o administrador gera o link pelo painel; ligar o aviso é outro "sim".
4. PR2a (depois do PR1): `20270223120000_leads_chavesnamao.sql` (`chavesnamao` no CHECK de origem e em `lead_inserir`,
   `lead_portal_juntar`, receptor do Chaves) + deploy. Nenhuma imobiliária fica com o Chaves ligado: o admin gera o
   link e manda ao atendimento do portal.
5. Cliquei Mudei (depois do PR2a, já em produção): `20270303120000_leads_cliqueimudei.sql` (`cliqueimudei` no CHECK
   de origem e em `lead_inserir`, ramo em `lead_origem_token`, receptor `lead_cliqueimudei_receber`) + deploy. Nasce
   desligado em todas as imobiliárias; o admin gera o link e manda a contato@leads4sales.com.br.

Antes de ligar portais na Volute: desligar o C2S dela (senão chega duplicado) e cadastrar o celular do corretor que
falta (prontidão = 1).

## Desfazer

00. `docs/sql/rollback/20270303120000_leads_cliqueimudei.rollback.sql` (Cliquei Mudei; antes de todos). Derruba o
    receptor, **para com erro** se já houver lead `cliqueimudei` (o CHECK antigo não os aceita), apaga só avisos e
    recebimentos técnicos `origem = 'cliqueimudei'`, zera o link e volta CHECK, `lead_inserir` e `lead_origem_token` ao
    md5 pós-PR2a. Reverter o código junto (senão o painel mostra o cartão ativo e "Gerar" falha).
0. `docs/sql/rollback/20270223120000_leads_chavesnamao.rollback.sql` (PR2a; primeiro). Volta `lead_inserir` e o CHECK
   ao estado de produção e o ZAP/link ao corpo do PR1 (md5 conferido) e apaga o link do Chaves. **Para com erro** se já
   houver lead do Chaves na Mão (o CHECK antigo não os aceita): decidir antes de desfazer. Apaga somente os avisos e
   recebimentos do Chaves na Mão (`origem = 'chavesnamao'`, registro técnico); os de C2S, Grupo ZAP e das outras
   origens são preservados. Reverter o código junto (senão o painel mostra o Chaves ativo).
1. `docs/sql/rollback/20270220120000_leads_origens_eleita_volute.rollback.sql` (para se já houver lead ou link).
2. `docs/sql/rollback/20270219120000_leads_origens_painel.rollback.sql` (funções voltam ao corpo de produção de 06/12,
   conferido por md5; tabela e colunas novas somem; avisos `portal` na fila são apagados).
