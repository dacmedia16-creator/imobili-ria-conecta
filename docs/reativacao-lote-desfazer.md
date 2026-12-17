# Reativação — desfazer uma importação (Fatia 2 do 6238)

Quando usar: o "Importar lote" gravou clientes que você não queria na fila, **e nenhum deles recebeu mensagem ainda**.

## Pela tela (o jeito normal)
1. Abra **Reativação**. Aparece o botão **Desfazer última importação** (só para o responsável pela reativação).
2. Toque e confirme. O sistema tira da fila só quem ainda não foi usado: sem aquecimento, sem conversa, sem ação de corretor, fora de lote e fora do histórico.
3. A mensagem mostra quantos saíram e quantos foram mantidos por já terem sido usados. **Quem já recebeu mensagem nunca é apagado.**

## O que acontece por baixo
- RPC `lead_reativo_importar_desfazer(_importacao)` (migration `20270507120000`): remove leads, coorte e prova da importação, e o modelo criado por ela.
- Antes de gravar, o sistema guarda um backup em `reativo_lote.importacao_backup` (rodada, canal, coorte e prova).
- Repetir o desfazer é seguro (devolve 0 removidos).

## Se o download travou no meio
- Toque em **Importar lote** de novo: ele continua da última página salva. Uma importação parada há mais de 24 h recomeça sozinha.
- Nada é gravado em `leads` até o passo "Gravando…".

## Rollback do banco
`docs/sql/rollback/20270507120000_reativo_importar_enviar.rollback.sql` (mantém dados e histórico).

## Limpeza por idade (sugestão do revisor)
`reativo_lote.baixa` guarda nome e telefone da cópia de trabalho da C2S só até gravar. Importação abandonada: apagar com
`DELETE FROM reativo_lote.importacao WHERE estado IN ('baixando','pronta') AND atualizada < now() - interval '7 days';`
(`baixa` sai junto por `ON DELETE CASCADE`). Rodar pelo MAX Tecnologia; não é automático nesta fatia.
