# Contrato do corretor v2 — F2 (PR #576): como reverter

Cartão t_070d6985. Migration `20270415120000_corretor_contratos_inicio_sem_meses` (aditiva).

## Reversão oficial: só a tela

A migration só **afrouxa** uma regra: a data de início pode ser gravada sem o prazo em meses. Nenhuma linha
existente muda. Por isso, **para desfazer a F2, reverta só a tela e mantenha a migration**:

1. Site: `npx wrangler rollback <versão anterior ao deploy da F2>`, ou um PR que reverte o merge do #576 seguido
   de `npm run deploy:safe`.
2. Banco: **não mexa**. A migration continua aplicada.

A tela anterior funciona com a migration aplicada:

- Ela grava sempre data e meses juntos, o que a regra nova aceita. A função `contrato_corretor_salvar` tem a
  mesma assinatura.
- Um contrato com início e sem meses aparece com "Prazo —" e sem próxima renovação, como hoje.
- Em Usuários, editar só o telefone não reenvia o contrato. Se alguém editar o contrato, a tela antiga pede os
  meses, como sempre pediu.

## SQL de rollback do banco: só em caso excepcional e com guarda

Arquivo: `supabase/rollback/20270415120000_corretor_contratos_inicio_sem_meses.sql`.

- **Nunca apaga nem anula datas.** Se houver ao menos um contrato com data de início e sem meses, ele **aborta**
  com a mensagem `Rollback 20270415120000 abortado: N contrato(s) com data de inicio sem prazo em meses. Nada foi
alterado. Reversao oficial: reverter so a tela e manter esta migration (PR #576).` (SQLSTATE P0001), e nada é
  alterado.
- Sem essas linhas, ele volta a regra e a função ao estado da `20270328160000`, num único comando: ou aplica
  tudo, ou nada muda.
- Depois do SQL, e só se ele terminar sem erro:
  `DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270415120000';`

Ordem operacional: **site primeiro**. O banco quase nunca precisa ser revertido. Se precisar, só sem início sem
meses gravado, e com backup antes.

## Ensaios (banco descartável, sem rede; nunca produção)

- `supabase/tests/run-corretor-contratos-ism-rollback-aborta.sh`: TOTAL=10. Cobre início sem meses com
  percentual, sem percentual e os dois juntos. Nos três casos o rollback aborta com mensagem, e as linhas, a regra
  e a função ficam intactas. Há também um controle: sem essas linhas, o mesmo SQL volta à v2.
- `supabase/tests/run-corretor-contratos-inicio-sem-meses.sh`: TOTAL=34. Cobre o caminho limpo (rollback →
  estado idêntico à v2 → reaplicar → idempotente) e a suíte da migration.
