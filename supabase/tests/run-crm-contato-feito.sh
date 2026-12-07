#!/usr/bin/env bash
# Suíte do "✅ Feito" do CRM (t_32c9eb41, SPEC t_cdb7bcae S1–S10). Uma transação só, DESFEITA no fim (ROLLBACK):
# migration 20270305120000 -> test_crm_contato_feito.sql -> rollback SQL da migration (confere que tudo volta ao
# estado de produção). Nada fica gravado. Base: cópia isolada do public de produção (sem rede) ou homologação atual.
# Uso: PSQL="docker exec -i crm-feito-pg psql -U supabase_admin -h localhost -d postgres" bash supabase/tests/run-crm-contato-feito.sh
#      MODO=antes ... -> NÃO aplica a migration (prova que a suíte falha antes; sai != 0)
# Falha (sai != 0) em: erro SQL, qualquer FAIL, ou contagem de testes diferente de TOTAL_ESPERADO.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql lendo SQL do stdin)}"
TOTAL_ESPERADO=55
MIG="$RAIZ/supabase/migrations/20270305120000_crm_contato_feito.sql"
RB="$RAIZ/docs/sql/rollback/20270305120000_crm_contato_feito.rollback.sql"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
set +e
OUT=$({
  echo "\\set ON_ERROR_STOP 1"
  echo "BEGIN;"
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text) ON COMMIT DROP;"
  echo "GRANT ALL ON _t TO PUBLIC; GRANT ALL ON SEQUENCE _t_n_seq TO PUBLIC;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'base: CHECK de lead_eventos = producao antes da migration (md5)',"
  echo "  md5(pg_get_constraintdef(oid)) = 'ee13a34e163a9c2b6eaddd0a6023420b', md5(pg_get_constraintdef(oid))"
  echo "  FROM pg_constraint WHERE conname = 'lead_eventos_tipo_check';"
  [ "${MODO:-}" = "antes" ] || sem_tx "$MIG"
  cat "$DIR/test_crm_contato_feito.sql"
  if [ "${MODO:-}" != "antes" ]; then
    # Trava da migration (1º bloco DO literal do arquivo): com o CHECK já trocado, reaplicar TEM de abortar.
    TRAVA=$(sed -n '0,/^END \$\$;/{/^DO \$\$/,/^END \$\$;/p}' "$MIG")
    [ -n "$TRAVA" ] || { echo "ERRO: trava da migration não encontrada" >&2; exit 1; }
    echo "DO \$m\$ DECLARE _e text; BEGIN"
    echo "  BEGIN EXECUTE \$q\$${TRAVA%;}\$q\$; _e := 'nao abortou';"
    echo "  EXCEPTION WHEN raise_exception THEN _e := SQLERRM; END;"
    echo "  INSERT INTO _t (nome, ok, info) VALUES ('migration aborta se o CHECK nao for o de producao (md5)',"
    echo "    _e LIKE 'lead_eventos_tipo_check diferente%', _e);"
    echo "END \$m\$;"
  fi
  # Rollback da migration na mesma transação: com eventos contato_feito gravados pela suíte, ele TEM de abortar.
  # A trava do rollback (bloco DO literal do arquivo) roda via EXECUTE e tem de levantar a exceção.
  GUARDA=$(sed -n '/^DO \$\$/,/^END \$\$;/p' "$RB")
  [ -n "$GUARDA" ] || { echo "ERRO: trava do rollback não encontrada" >&2; exit 1; }
  echo "DO \$r\$ DECLARE _e text; BEGIN"
  echo "  BEGIN"
  echo "    EXECUTE \$q\$${GUARDA%;}\$q\$;"
  echo "    _e := 'nao abortou';"
  echo "  EXCEPTION WHEN raise_exception THEN _e := SQLERRM;"
  echo "  END;"
  echo "  INSERT INTO _t (nome, ok, info) VALUES ('rollback aborta quando ja existe evento contato_feito',"
  echo "    _e LIKE 'Existem eventos contato_feito%', _e);"
  echo "END \$r\$;"
  echo "DELETE FROM public.lead_eventos WHERE tipo = 'contato_feito' AND lead_id IN (SELECT id FROM _f);"
  sem_tx "$RB" | grep -v 'schema_migrations'
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: CHECK volta ao de producao (md5) e funcao some',"
  echo "  md5(pg_get_constraintdef(c.oid)) = 'ee13a34e163a9c2b6eaddd0a6023420b'"
  echo "  AND to_regprocedure('public.crm_contato_feito(uuid,text,text,date,text,date)') IS NULL,"
  echo "  md5(pg_get_constraintdef(c.oid)) FROM pg_constraint c WHERE c.conname = 'lead_eventos_tipo_check';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: crm_proximo_contato segue = producao (md5)',"
  echo "  md5(pg_get_functiondef('public.crm_proximo_contato(uuid,date,text)'::regprocedure)) = 'fe948123163fa67476f9f231d824bad8', 'ok';"
  # Assertiva NULL (não verdadeira) conta como FALHA: só "ok IS TRUE" é OK.
  echo "SELECT CASE WHEN ok IS TRUE THEN 'OK   ' ELSE 'FAIL ' END || n || ' ' || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'TOTAL ' || count(*) || ' OK ' || count(*) FILTER (WHERE ok IS TRUE) || ' FALHA ' || count(*) FILTER (WHERE ok IS NOT TRUE) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL -X -q -At 2>&1)
RC=$?
set -e
echo "$OUT"
[ "$RC" = 0 ] || { echo "ERRO: psql saiu com $RC"; exit 1; }
LINHA=$(echo "$OUT" | awk '/^TOTAL [0-9]+ OK [0-9]+ FALHA [0-9]+$/{l=$0} END{print l}')
[ -n "$LINHA" ] || { echo "ERRO: linha TOTAL ausente"; exit 1; }
TOTAL=$(echo "$LINHA" | awk '{print $2}'); OKS=$(echo "$LINHA" | awk '{print $4}'); FALHAS=$(echo "$LINHA" | awk '{print $6}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s)"; exit 1; }
[ "$TOTAL" = "$TOTAL_ESPERADO" ] || { echo "ERRO: TOTAL $TOTAL diferente do esperado $TOTAL_ESPERADO"; exit 1; }
[ "$OKS" = "$TOTAL_ESPERADO" ] || { echo "ERRO: OK $OKS diferente do esperado $TOTAL_ESPERADO"; exit 1; }
# Conferência independente da linha TOTAL: conta as linhas impressas (awk sempre imprime um número).
N_OK=$(echo "$OUT" | awk '/^OK   [0-9]+ /{c++} END{print c+0}')
N_FAIL=$(echo "$OUT" | awk '/^FAIL [0-9]+ /{c++} END{print c+0}')
[ "$N_FAIL" = 0 ] || { echo "ERRO: $N_FAIL linha(s) FAIL"; exit 1; }
[ "$N_OK" = "$TOTAL_ESPERADO" ] || { echo "ERRO: $N_OK linhas OK, esperado $TOTAL_ESPERADO"; exit 1; }
echo "SUITE OK: $OKS/$TOTAL_ESPERADO"
