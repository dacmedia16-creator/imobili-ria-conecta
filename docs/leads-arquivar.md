# Leads — botão "Arquivar" (t_8be64394, Denis 01/12/2026)

## Pedido
- "só quero q tenha um botão no adm max que tb arquive, pq o reativa vai usar esse leads para reativar q estão marcados
  como arquivados pelo corretor"
- "motivo obrigatorio porem a victoria nao vai levar isso em conta para buscar e reativar"
- "sobre reativar os leads nao precisa de um prazo definido eu faço isso manualmente como ja faço hoje"

## O que faz
- No detalhe do lead (Painel, Meus leads e CRM), a seção **Arquivar** pede o **motivo** (obrigatório) e uma
  observação opcional.
- O lead arquivado **sai** da lista principal, das contagens, do CRM (quadro) e da **fila do dia**. Ele aparece na aba
  **Arquivados** de Meus leads e do Painel, com o motivo.
- A etapa do lead **não muda**. Um lead "Em atendimento" arquivado continua "Em atendimento", e os números do funil
  ficam iguais. Arquivar só tira o lead da lista de trabalho.
- A assistente (Victoria) para de responder sozinha naquele lead. **Nada é enviado** ao cliente nem ao corretor, e não
  há aviso no sino.
- O lead arquivado **não volta ao banco** nem ao rodízio por prazo.
- O lead arquivado **nunca fica escondido com atividade**. Ele sai do arquivo sozinho e volta para a lista quando:
  - o cliente responde e a conversa da assistente volta a ficar ativa;
  - alguém muda a etapa (CRM, ganho, perdido) ou o responsável do lead.
  Nos dois casos, só a marca muda e o evento fica registrado. Nada é enviado.
- Se o site for publicado antes do banco, a tela não quebra: Painel, Meus leads e CRM repetem a consulta antiga, e a
  aba Arquivados aparece vazia.

## Quem pode
- **Arquivar:** o corretor responsável, com o lead já aceito, ou gestor/administrador que vê o lead (a regra de
  visibilidade é a de hoje). Não arquiva lead ganho ou vendido, lead no banco da imobiliária nem lead ainda no Reativo.
- **Desarquivar:** só gestor ou administrador. O lead volta para a lista do mesmo responsável, com o relógio de prazos
  zerado, para não cair no banco logo em seguida.
- A trava fica no banco: `lead_arquivar` e `lead_desarquivar`.

## Motivo: por que a lista de motivos de perda
O botão reaproveita a lista **"motivos de perda"** da imobiliária (`lead_motivos_perda`), a mesma do "Perdido" e do
"Descartar" da Reativação. Os motivos padrão são: Sem resposta, Contato inválido, Fora do perfil / orçamento, Comprou
ou alugou com outro, Desistiu, Só pesquisando e Outro.
- O corretor já conhece essa lista, e o administrador edita uma lista só.
- Na prática, os motivos de "arquivar" são os mesmos de "perder" (o cliente sumiu, comprou com outro, desistiu).
- Como o motivo **não** é critério da reativação (decisão de Denis), uma lista própria não traria ganho.

## Reativação (Victoria)
- **Sem prazo de espera e sem disparo automático** (decisão de Denis). Não existe coluna de prazo.
- O aquecimento automático **nunca** escolhe sozinho um lead arquivado (`lead_aquecer_elegivel`). Também não sai
  lembrete para ele.
- A entrada na reativação continua **manual, pelo mesmo caminho de hoje**. Para isso, a função de servidor
  `lead_arquivados_reativacao(org)` (só `service_role`) lista os arquivados:
  - O motivo **não** entra no critério.
  - Quem pediu **SAIR**, em qualquer imobiliária, sai como `bloqueado: sair`, igual à regra atual.
  - Também ficam bloqueados lead ganho ou vendido e lead com telefone inválido.
  - A função não envia nada e não coloca ninguém na fila.
- Um lead arquivado com o mesmo telefone **não trava** a reativação desse contato. A trava "outro lead aberto com o
  mesmo telefone" ignora os arquivados.

## Desfazer
- Banco: `docs/sql/rollback/20270121120000_leads_arquivar.rollback.sql`. Ele volta as 3 funções aos corpos de produção
  de 01/12, tira as RPCs e as colunas, e transforma os eventos "arquivado/desarquivado" em anotações. Os leads
  arquivados **voltam para a lista** e a marca se perde.
- Site: revert do PR + `npx wrangler rollback` para a versão anterior.

## Testes
- `src/lib/leads-arquivar.test.ts` (regras da tela, telas, migration e rollback).
- `PSQL="bash <hq.sh> -" PREREQ=1 bash supabase/tests/run-leads-arquivar.sh` (homologação: falha antes / passa depois /
  rollback volta igual).
