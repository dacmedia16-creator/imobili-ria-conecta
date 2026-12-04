# Portais — entrega em rascunho (sem publicação)

## Aviso de 30/11: o que os registros mostram (só leitura)

- Fato: a véspera rodou em 29/11 às 18h (`vespera-portais.log`) e detectou Zap, Imovelweb e Cliquei Mudei caídos (`pendencias=3`). O script gerou a mensagem, gravada na saída do job `40c134504722`.
- Fato: esse job entrega em `telegram:124740981`, a conversa privada do Denis, e não no tópico nem na imobiliária. O aviso pós-coleta de 30/11 às 07h30 (`4fee29f4a870`) foi para o tópico 6238, também só para a equipe MAX.
- Fato: o registro de entrega (`cron/deliveries.db`) marca `delivered`, mas não guarda o conteúdo (0 caracteres em todas as 841 entregas). Por isso a VPS não consegue provar que a mensagem chegou.
- Fato: desde 15/11, todas as vésperas repetiram o mesmo pedido, com 3 ou 4 portais caídos. Hipótese: virou ruído e passou despercebido.
- Causa corrigida aqui: o aviso dependia de um único canal (saída do cron → Telegram do Denis), sem destinatário na imobiliária e sem registro próprio. Agora a queda vira uma linha no banco por imobiliária e portal, e cada admin tem uma tentativa registrada (`accepted`, `rejected`, `unknown` ou `skipped`). A falta de conteúdo no registro de entrega do Hermes é outro sistema e fica como pendência separada.

## Fluxo

Checagem real da véspera e/ou resultado da coleta → `portal_connection_report` → estado por imobiliária e portal → fila por incidente → task Nitro de 5 em 5 minutos → ZionTalk para os admins ativos com WhatsApp habilitado. O status aparece só para administradores com o módulo Feedback ligado; corretor e proprietário não têm SELECT. O botão **Reconectar** só abre orientações, sem login remoto; o cartão separado "Conecte seus portais" (t_c149cd68) poderá reutilizar esse botão quando for aprovado.

Mensagens reais reconhecidas como sessão caída: "sessão ... caiu" (Zap), "HTTP 401" (Imovelweb), "sessão não encontrada / login expirado" (Cliquei Mudei). Timeout, rede e proxy **não** marcam desconectado. Qualquer erro no gatilho vira WARNING e não impede a coleta de ser gravada.

## Testes

- Vitest: `src/lib/portal-connections*.test.ts(x)`. A regressão `portal-connections-migration.test.ts` falhou antes da correção (2 de 4) e passa depois.
- SQL em PostgreSQL 17 isolado e sem rede, com os 76 registros reais da coleta e 190 papéis (só UUID e papel, sem nome nem telefone), migration dentro de `BEGIN … ROLLBACK`: 4 portais, 3 incidentes na fila, 13 admins ativos como destinatários, admin vê 4 linhas, corretor 0, admin de outra imobiliária 0, nenhum usuário lê a fila. Depois do ROLLBACK: 0 tabelas novas e 76 registros.
- Prints: `e2e/portal-conexoes-prints` (mock local, dados fictícios), 14/14 PASS no desktop e no celular.

## Não rodar antes da autorização de publicação

Aplicar migration, instalar ou alterar o cron da VPS, habilitar `PORTAL_ALERTS_WHATSAPP=on` ou enviar WhatsApp de teste. Por padrão a task roda em dry-run: não consome a fila e não chama o ZionTalk. Depois da autorização: migration; deploy seguro; copiar `scripts/portal-monitor/*` para `/data/hermes-workspaces/max/coleta-portais/` sem mexer nos scripts de coleta; conferir `ADM_PORTAL_ORG_ID` (piloto: Única Escolha); validar consentimento, número e canal ZionTalk antes de ligar a flag. Sem coletor próprio, as outras imobiliárias ficam como "Aguardando verificação": **não** afirmar suporte de leitura ou aviso de queda para as outras 99. A validade só aparece quando a sessão informa esse dado.

## Reversão

Desligar `PORTAL_ALERTS_WHATSAPP`; restaurar o cron original da VPS; reverter o PR com um PR separado; depois de confirmar que não há dependências, executar `supabase/rollback/20261204120000_portal_connections.sql`. Não usar a Management API para simular `BEGIN/ROLLBACK`: num teste em 04/12 ela persistiu os comandos; isso foi revertido e conferido.
