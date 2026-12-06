# Trava do histórico de migrations (`check-migrations-historico.mjs`)

Lote B1 (A1-07, cartões t_89181a4f / t_4ad3bce7). Compara as versões gravadas em produção
(`supabase_migrations.schema_migrations`) com os arquivos de `supabase/migrations/` e **sai com
código diferente de 0** quando:

- há versão **só no repo** (arquivo que o `db push` tentaria aplicar de novo ou que nunca foi registrado);
- há versão **só em produção** (algo aplicado sem arquivo no repo);
- há versão com **name vazio/NULL** em produção;
- há **timestamp duplicado** no repo (dois arquivos com a mesma versão);
- a lista de produção tem versão repetida ou fora do formato de 14 dígitos.

Códigos de saída: `0` tudo bate; `1` divergência (o relatório diz qual); `2` lista ilegível ou vazia.

O script **não acessa banco nenhum**: ele só lê a lista que você passa. O CI não tem acesso a produção,
por isso o teste `src/lib/check-migrations-historico.test.ts` cobre os casos com fixtures.

## Quando rodar

**Antes de qualquer `supabase db push`** (e antes de pedir o "sim" de Denis para aplicar uma migration).
Se sair ≠ 0, não faça o push: primeiro entenda a divergência. Nunca use `migration repair` em lote para
"limpar" o aviso; a correção é por script manual revisado, uma linha por comando (modelo:
`docs/sql/manual/lote-b1-schema-migrations.sql`).

## Como rodar

1. Leia a lista de produção **só com SELECT**, no endpoint read-only da Management API ou com psql em
   sessão read-only:

   ```sql
   SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;
   ```

2. Salve o resultado num arquivo (fora do repo) e passe ao script. Formatos aceitos:
   - JSON da Management API (`[{"version": "...", "name": "..."}, ...]`);
   - `psql -tA` (`versão|name`), psql alinhado com cabeçalho, CSV ou tab.

   ```bash
   # arquivo
   node scripts/check-migrations-historico.mjs /caminho/lista-prod.json
   # stdin (psql read-only)
   PGOPTIONS="-c default_transaction_read_only=on" psql "$CONN" -tA \
     -c "select version, name from supabase_migrations.schema_migrations order by version" \
     | node scripts/check-migrations-historico.mjs -
   # outro diretório de migrations
   node scripts/check-migrations-historico.mjs --dir supabase/migrations lista.txt
   ```

3. Resultado esperado: `OK: as duas listas batem e nenhuma versão está sem name.`

## Estado em 06/12/2026 (antes do script manual do Lote B1)

Produção 554 × repo 554 (com o arquivo `20261021230000` trazido pelo Lote B1, repo 555). Divergências
conhecidas até o script manual ser aplicado com o "sim" de Denis:

- só no repo: `20261031200000_leads_ia_permuta_encaminha_cedo` (efeito já está no banco);
- name NULL: `20260910030000`, `20260923160000`.

Depois do script manual, a trava deve dar OK. As 4 versões de 18/08/2026 cujo `name` traz o prefixo de
outra versão (ex.: `20260818021625` com name `20260818000000_calcular_distribuicao_lancamento`) não são
barradas: a versão bate e o name não está vazio.
