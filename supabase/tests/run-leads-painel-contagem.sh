#!/usr/bin/env bash
# Suíte de leads_painel_contagem (t_2cffae73, PR1 da SPEC t_9394be96) na HOMOLOGAÇÃO, numa transação só, DESFEITA
# no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   1) invariante financeira: snapshot de vendas/VGV/comissão por organização e mês ANTES da migration;
#   2) ANTES da migration: a função não existe (reprodução: "cartões contam no banco" deve FALHAR);
#   3) migration -> dados fictícios (2 organizações) -> suíte por papel + negativo com 2 organizações;
#   4) snapshot DEPOIS -> EXCEPT nos dois sentidos com zero linhas;
#   5) rollback SQL -> função some e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-leads-painel-contagem.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations de leads que faltam)
# Sai com código 1 em qualquer erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270215120000
MIG="$RAIZ/supabase/migrations/${V}_leads_painel_contagem.sql"
RB="$RAIZ/docs/sql/rollback/${V}_leads_painel_contagem.rollback.sql"
ESPERADOS=45
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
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
  if [ "${PREREQ:-0}" = "1" ]; then
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
             20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
             20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo \
             20270115120000_leads_reativo_denis 20270116120000_leads_reativacao_pagina \
             20270118120000_leads_reativo_descartar 20270121120000_leads_arquivar; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);"
  echo "CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS \$c\$ BEGIN"
  echo "  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);"
  echo "  PERFORM set_config('request.jwt.claim.sub', _uid::text, true); PERFORM set_config('mt.ctx', '', true); END \$c\$;"
  echo "CREATE OR REPLACE FUNCTION pg_temp.cont(_uid uuid, _resp uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS \$c\$"
  echo "DECLARE _r jsonb; BEGIN PERFORM pg_temp.como(_uid); SET LOCAL ROLE authenticated;"
  echo "  BEGIN _r := public.leads_painel_contagem(_resp); EXCEPTION WHEN OTHERS THEN _r := jsonb_build_object('erro', SQLSTATE); END;"
  echo "  RESET ROLE; RETURN _r; END \$c\$;"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  # Reprodução ANTES da migration: a contagem no banco não existe (o painel só conta a lista de 500).
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES (esperado FALHAR) contagem no banco existe', to_regprocedure('public.leads_painel_contagem(uuid)') IS NOT NULL, 'ok';"
  sem_tx "$MIG"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: funcao criada', to_regprocedure('public.leads_painel_contagem(uuid)') IS NOT NULL, 'ok';"
  cat "$DIR/leads_painel_contagem_base.sql"
  cat "$DIR/leads_painel_contagem.sql"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: funcao some', to_regprocedure('public.leads_painel_contagem(uuid)') IS NULL, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
echo "$OUT" | grep -q '^FAIL ANTES (esperado FALHAR) contagem no banco existe' || { echo "ERRO: a reprodução deveria falhar antes da migration"; exit 1; }
# Contagens com awk (sai 0 e imprime número mesmo sem linhas): sem "|| true", erros continuam derrubando o runner.
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) depois da migration"; exit 1; }
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / invariante financeira / 2 organizações / rollback volta igual)"
