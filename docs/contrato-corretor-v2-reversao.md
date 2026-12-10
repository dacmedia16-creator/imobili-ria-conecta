# Contrato do corretor v2 — F2 (PR #576): como reverter

Cartão t_070d6985. Migration `20270415120000_corretor_contratos_inicio_sem_meses` (aditiva).

## Reversão oficial: só a tela

A migration só **afrouxa** uma regra: a data de início pode ser gravada sem o prazo em meses. Nenhuma linha
existente muda. Por isso, **para desfazer a F2, reverta só a tela e mantenha a migration**:

1. Site: **só** `npx wrangler rollback <versão anterior ao deploy da F2>` (volta a versão anterior do Worker).
   **Não** reverta o merge do #576 no git: isso apagaria do repositório a migration `20270415120000` e o seu
   rollback, que continuam aplicados, e a trava de histórico (`check-migrations-historico.mjs`) passaria a
   falhar (versão aplicada sem arquivo), bloqueando a próxima publicação de banco.
2. Banco: **não mexa**. A migration, o arquivo de rollback e o registro em
   `supabase_migrations.schema_migrations` continuam como estão.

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
- Rodar sempre com parada no primeiro erro e dentro de uma transação, por exemplo:
  `psql -v ON_ERROR_STOP=1 --single-transaction -f supabase/rollback/20270415120000_corretor_contratos_inicio_sem_meses.sql`.
- Depois do SQL, e **só se ele terminar sem nenhum erro** (código de saída 0), numa etapa separada:
  `DELETE FROM supabase_migrations.schema_migrations WHERE version = '20270415120000';`
  Se houver qualquer erro (inclusive o P0001 acima), **nunca** remova esse registro do histórico: a migration
  continua aplicada e a reversão volta a ser só a do site.

Ordem operacional: **site primeiro**. O banco quase nunca precisa ser revertido. Se precisar, só sem início sem
meses gravado, e com backup antes.

## Ensaios (banco descartável, sem rede; nunca produção)

- `supabase/tests/run-corretor-contratos-ism-rollback-aborta.sh`: TOTAL=10. Cobre início sem meses com
  percentual, sem percentual e os dois juntos. Nos três casos o rollback aborta com mensagem, e as linhas, a regra
  e a função ficam intactas. Há também um controle: sem essas linhas, o mesmo SQL volta à v2.
- `supabase/tests/run-corretor-contratos-inicio-sem-meses.sh`: TOTAL=34. Cobre o caminho limpo (rollback →
  estado idêntico à v2 → reaplicar → idempotente) e a suíte da migration.
