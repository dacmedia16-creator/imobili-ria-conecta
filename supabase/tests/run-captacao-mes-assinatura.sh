#!/usr/bin/env bash
# Suíte do PR3a (SPEC t_9394be96, item 3 só a data; cartão t_c9d3794a) na HOMOLOGAÇÃO, numa transação só, DESFEITA no
# fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO de 06/12/2026 (_prod.sql + arquivo de rollback) e confere o md5 de
#      pg_get_functiondef das 5 funções do PR (as 2 alteradas + meu_realizado, metas_equipe_realizado e
#      photo_captacoes_assinadas) contra o lido na produção;
#   1) dados fictícios (2 organizações) -> snapshot financeiro ANTES -> FASE=antes (as de comportamento novo precisam
#      FALHAR: "falhou antes");
#   2) migration -> atributos iguais aos de produção -> FASE=depois (todas passam) -> fotos iguais antes/depois ->
#      snapshot DEPOIS -> EXCEPT = 0 nos dois sentidos;
#   3) rollback SQL -> md5 volta ao de produção, atributos iguais e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-captacao-mes-assinatura.sh
#      MUTACAO=1 ... volta a ordem antiga do coalesce em exclusive_aprovada_em (linha ORDEM_ASSINATURA_PRIMEIRO):
#                    a suíte TEM de falhar.
#      MUTACAO=2 ... devolve o coalesce(signed_on, aprovada_em) ao farol (linha FAROL_SO_SIGNED_ON): a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270222120000
MIG="$RAIZ/supabase/migrations/${V}_captacao_mes_assinatura.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_mes_assinatura.rollback.sql"
ESPERADOS=69
FALHAS_ANTES_ESPERADAS=7
# md5(pg_get_functiondef) lido na PRODUÇÃO em 06/12/2026.
MD5_PROD="exclusive_aprovada_em:a0e4151b3967a1f5cd7afb9fb9131ca4,gestao_farol_dados:0e43ebbc2f0ad050d8d7c4d608ab2b6b,metas_equipe_realizado:0b23b6d6c75d7440e72a89aa080bf4ad,meu_realizado:e9dee59e6d24c350ddb4052490a7393f,photo_captacoes_assinadas:16970012634dd7bf9b969edcddc1b85d"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_aprovada_em', 'gestao_farol_dados',
  'metas_equipe_realizado', 'meu_realizado', 'photo_captacoes_assinadas')"
# Atributos de produção (dono, SECURITY DEFINER, volatilidade, search_path, ACL) das 2 funções alteradas.
ATRIB_PROD="exclusive_aprovada_em:postgres:true:s:{\"search_path=\\\"\\\"\"}:{postgres=X/postgres,service_role=X/postgres} gestao_farol_dados:postgres:true:s:{\"search_path=\\\"\\\"\"}:{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}"
ATRIB="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_aprovada_em', 'gestao_farol_dados')"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    # ordem antiga: o evento 'aprovar' volta a ser o primeiro argumento do coalesce
    1) sem_tx "$MIG" | awk '/-- ORDEM_ASSINATURA_PRIMEIRO/ {guarda=$0; next}
                            guarda && /WHERE h.capture_id = _id AND h.action = .aprovar.\)\)/ {
                              sub(/\)\)$/, "),"); print; sub(/,[[:space:]]+-- ORDEM_ASSINATURA_PRIMEIRO.*/, ")", guarda); print guarda; guarda=""; next}
                            {print}' ;;
    2) sem_tx "$MIG" | awk '/-- FAROL_SO_SIGNED_ON/ {
                              print "       AND (c.signed_on IS NULL OR c.signed_on BETWEEN _ini90 AND _hoje)";
                              print "       AND coalesce(c.signed_on, public.exclusive_aprovada_em(c.id)) BETWEEN _ini90 AND _hoje"; next}
                            {print}' ;;
    *) sem_tx "$MIG" ;;
  esac
}
# A mutação precisa de fato mudar o SQL (senão a "prova" não prova nada).
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: diff aplicado à migration:"; diff <(sem_tx "$MIG") <(mig) || [ $? -eq 1 ]
fi
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname||':'||coalesce(qual,'') FROM pg_policies WHERE schemaname='public'
  UNION ALL SELECT 'acl:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace) s),''))"
SNAP="SELECT s.organization_id, to_char(v.venda_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes,
       count(DISTINCT c.sale_id) AS vendas, sum(s.valor_negociado) AS vgv_cheio, sum(c.vgv_proprio) AS vgv_remax,
       sum(s.valor_total_comissao) AS comissao_bruta, sum(c.comissao_propria) AS comissao_propria
  FROM public.vendas_comerciais_canonicas() c
  JOIN public.vendas_comerciais_validas() v ON v.sale_id = c.sale_id
  JOIN public.sales s ON s.id = c.sale_id
 GROUP BY 1, 2"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_mes_assinatura_prod.sql"
  sem_tx "$RB"
  cat "$DIR/captacao_mes_assinatura_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao das 5 funcoes', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: atributos das 2 funcoes = producao (dono, DEFINER, STABLE, search_path, ACL)', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  echo "SELECT set_config('suite.fase', 'antes', true);"
  cat "$DIR/captacao_mes_assinatura.sql"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: atributos das 2 funcoes iguais aos de producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: consumidores intactos (meu_realizado, metas_equipe_realizado, fotos = md5 de producao)',
    (SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('metas_equipe_realizado', 'meu_realizado', 'photo_captacoes_assinadas'))
    = 'metas_equipe_realizado:0b23b6d6c75d7440e72a89aa080bf4ad,meu_realizado:e9dee59e6d24c350ddb4052490a7393f,photo_captacoes_assinadas:16970012634dd7bf9b969edcddc1b85d', 'ok';"
  echo "SELECT set_config('suite.fase', 'depois', true);"
  cat "$DIR/captacao_mes_assinatura.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'fotos: photo_captacoes_assinadas igual antes e depois (5 meses)', count(*) = 5 AND bool_and(a.n = d.n),
    string_agg(to_char(a.mes, 'YYYY-MM') || ' ' || a.n || '=' || d.n, ' ' ORDER BY a.mes)
    FROM _photo a JOIN _photo d ON d.mes = a.mes AND d.fase = 'depois' WHERE a.fase = 'antes';"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 5 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: atributos das 2 funcoes = producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
# Contagens com awk (sempre imprime um número): nenhum erro é mascarado, todos derrubam o runner.
FALHAS_ANTES=$(printf '%s\n' "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
OK_ANTES=$(printf '%s\n' "$OUT" | awk '/^OK   ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS_ANTES" = "$FALHAS_ANTES_ESPERADAS" ] && [ "$OK_ANTES" = 0 ] \
  || { echo "ERRO: na fase antes deviam falhar $FALHAS_ANTES_ESPERADAS (falharam $FALHAS_ANTES, passaram $OK_ANTES)"; exit 1; }
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) depois da migration"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / mesmo mês nas 3 telas / reserva sem signed_on / 2 organizações + RLS desligada / fotos iguais / invariante financeira / rollback = produção)"
