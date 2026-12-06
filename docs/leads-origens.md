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

### Chaves na Mão — próxima etapa (PR2a)

Quando o receptor estiver no ar: gerar o link e **enviar por e-mail a atendimento@chavesnamao.com.br** pedindo a
"ativação do recebimento de leads no CRM" com a URL de leads (não é a URL do XML de anúncios). O portal é quem ativa;
aguarde a confirmação deles.

### Imovelweb — aguardando o portal

Central do Anunciante → Corretor/Imobiliária → Integração de leads → integrador + URL Callback. Só depois do cadastro
do ADM MAX como integrador (o formato do envio não é público). Até lá, continue recebendo pelo e-mail do portal.

### Cliquei Mudei — aguardando o portal

Sem documentação pública do envio de leads; depende da resposta do suporte do portal. Até lá, e-mail do portal.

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
PSQL="bash <dir>/hw.sh" PREREQ=1 bash scripts/leads-origens-test/run.sh
```

- `PREREQ=1` aplica dentro da transação as migrations de leads que a homologação ainda não tem (base = produção; o
  runner confere o md5 das 4 funções recriadas contra a produção de 06/12).
- Confere: reprodução "antes não existe" (falha esperada), regressão ZAP/C2S (mesmos 26 resultados antes e depois),
  negativos de papel (corretor, gestor, team leader, anon) e cross-org, token (gerar/validar/gerar de novo/desligar),
  contadores, destinatário e idempotência do aviso, dedupe entre origens (dentro/fora de 24 h), configuração inicial
  de Eleita/Volute desligada e os rollbacks (md5 de produção + catálogo igual).
- Esperado: `RESULTADO 115/116` (o 1 é a reprodução) e `SUITE: OK`.

Com dado real (opcional, cópia/transação desfeita): mesmo princípio — `BEGIN; <migration>; <cliente fictício>;
conferir lead, evento, aviso pendente; ROLLBACK;`. Nunca expor nome/telefone em print, PR ou log.

## Publicação (só com o "sim" de Denis)

1. `20270219120000_leads_origens_painel.sql` (painel, contadores, aviso `portal`, só administrador no link do ZAP).
2. `20270220120000_leads_origens_eleita_volute.sql` (Eleita e Volute com rodízio e **tudo desligado**).
3. Deploy do site. Nada é ligado: o administrador gera o link pelo painel; ligar o aviso é outro "sim".

Antes de ligar portais na Volute: desligar o C2S dela (senão chega duplicado) e cadastrar o celular do corretor que
falta (prontidão = 1).

## Desfazer

1. `docs/sql/rollback/20270220120000_leads_origens_eleita_volute.rollback.sql` (para se já houver lead ou link).
2. `docs/sql/rollback/20270219120000_leads_origens_painel.rollback.sql` (funções voltam ao corpo de produção de 06/12,
   conferido por md5; tabela e colunas novas somem; avisos `portal` na fila são apagados).
