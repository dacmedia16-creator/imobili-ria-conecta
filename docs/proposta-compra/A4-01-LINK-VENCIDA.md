# A4-01 — Link público de proposta vencida não devolve dados

Cartão t_c15cf064 (dono t_62d49441; spec t_c47480d9). Decisão de Denis em 05/12/2026, tópico 6238.
**Nada disto está em produção.** Aplicar só com "sim" de Denis para o PR.

## O que muda
- Banco: `public.proposta_publica_ler` com situação calculada `vencida` devolve exatamente
  `{"ok": false, "erro": "vencida"}`. Nenhum imóvel, valor, termo, parte, imobiliária ou corretor.
- Decisões de Denis (05/12, as 4 perguntas da spec, todas "sim"):
  1. O texto novo vale também para o erro ao assinar (`MENSAGEM_ERRO_ASSINATURA.vencida`).
  2. Proposta aceita ou recusada com o prazo passado continua visível.
  3. Imobiliária inativa ou módulo desligado continua `indisponivel`, mesmo com a proposta vencida.
  4. O link antigo depois de uma contraproposta feita de uma vencida continua `vencida`. Como a contraproposta grava
     `situacao = 'contraproposta'` (e `proposta_situacao` não a calcula como vencida), a função também trata como
     vencida a `contraproposta` sem recusa (`recusada_em` vazio) e com o prazo passado. Contraproposta de proposta
     **recusada** continua visível (decisão 2).
- Tela (`/proposta/<token>`) e erro ao assinar: "Esta proposta expirou. Para continuar, procure o seu corretor ou a
  imobiliária." A tela de erro não mostra nenhum dado (nem imobiliária no cabeçalho, nem documento/versão).

## Arquivos
- Migration: `supabase/migrations/20261205210000_a4_01_proposta_link_vencida.sql` (só `CREATE OR REPLACE` da função;
  REVOKE/GRANT iguais).
- Rollback: `supabase/rollback/20261205210000_a4_01_proposta_link_vencida.sql` = DDL vigente de produção, verbatim
  (`md5` do bloco da função = `9f0d0bb11b75aac0107e852f05ba0a6b`, igual ao `pg_get_functiondef` lido em 05/12).
- Testes: `supabase/tests/proposta_compra.sql` (casos `A4-01 …`), `supabase/tests/run-proposta-compra.sh`,
  `src/lib/proposta-compra.test.ts`, `src/lib/proposta-compra-telas.test.ts`.

## Como testar (nunca produção)
```
PGCONN="<homologação>" PRE_SQL=supabase/tests/proposta_compra_pre_homolog.sql bash supabase/tests/run-proposta-compra.sh
# controle negativo (função antiga): os casos A4-01 b1, b4 e decisão 4 FALHAM e o runner sai com erro
PGCONN="<homologação>" PRE_SQL=supabase/tests/proposta_compra_pre_homolog.sql SEM_A4=1 bash supabase/tests/run-proposta-compra.sh
npx vitest run src/lib/proposta-compra.test.ts src/lib/proposta-compra-telas.test.ts
```
`PRE_SQL` tira da homologação, dentro da transação revertida, a versão antiga do módulo de proposta (a homologação
tem uma versão anterior da 20261109120000, sem termos/cadastro/endereço, e linhas de módulos de locação que a CHECK
da 20261109120000 não conhecia). O runner falha com erro de SQL, `FALHA`, TOTAL diferente do número de asserções ou
impressão digital diferente antes/depois do rollback da A4-01.

## Aplicar (só com "sim" de Denis)
1. Conferir que o corpo vigente em produção ainda é o do rollback: `md5(pg_get_functiondef(
   'public.proposta_publica_ler(text,text)'::regprocedure))` = `9f0d0bb11b75aac0107e852f05ba0a6b` (read-only).
2. Ensaio em `BEGIN … ROLLBACK`; depois aplicar o arquivo único em transação e registrar só a versão
   `20261205210000` em `supabase_migrations.schema_migrations` (sem `db push`/`migration repair`: drift A1-07).
3. Publicar o front (`deploy:safe`) depois. A ordem não afeta a segurança.

## Desfazer
Aplicar o rollback em transação, apagar a linha `20261205210000` de `schema_migrations` e reverter o PR do front.
Efeito: o link de proposta vencida volta a mostrar os dados.
