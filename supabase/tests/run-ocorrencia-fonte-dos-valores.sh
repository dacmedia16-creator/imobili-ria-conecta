#!/usr/bin/env bash
# Ocorrência é a fonte dos valores (migration 20270204120000, t_25ae4815) numa ÚNICA transação revertida:
#   pré-requisitos (20261205120000 se faltar, 20270202120000) -> impressão digital A -> migration ->
#   suíte nova + suítes antigas atualizadas (ocorrencia_preserva_previsao, comissao_analise_financeiro) ->
#   rollback -> impressão digital == A -> reaplica -> ROLLBACK. Nada fica gravado.
# Uso: PSQL="bash <hq.sh> -" bash supabase/tests/run-ocorrencia-fonte-dos-valores.sh  (homologação/descartável; nunca produção)
# Controle negativo: SEM_MIGRATION=1 roda só a suíte nova sem a migration e TEM de dar FALHAS.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
PRE="$ROOT/supabase/migrations/20261205120000_clicksign_venda_validadores_webhook.sql"
P481="$ROOT/supabase/migrations/20270202120000_ocorrencia_preserva_previsao.sql"
MIG="$ROOT/supabase/migrations/20270204120000_ocorrencia_fonte_dos_valores.sql"
RB="$ROOT/supabase/rollback/20270204120000_ocorrencia_fonte_dos_valores.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
# Impressão digital: funções tocadas (texto, dono, permissões) + gatilhos de sales/sale_payment/extras.
FP="SELECT 'FP: ' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:' || p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' ||
         coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), '') || ':' || md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('sincronizar_ocorrencia_antes_financeiro',
      'sincronizar_previsao_ocorrencia_pendente', 'trg_sincronizar_previsao_ocorrencia_pendente', 'sincronizar_base_financeira_ocorrencia')
  UNION ALL
  SELECT 'tg:' || t.tgrelid::regclass::text || ':' || t.tgname || ':' || t.tgfoid::regprocedure::text || ':' || t.tgtype
    FROM pg_trigger t WHERE t.tgrelid IN ('public.sales'::regclass, 'public.sale_payment'::regclass, 'public.sale_commission_extras'::regclass)
     AND NOT t.tgisinternal) s), ''));"
OUT="$(
{
  echo "BEGIN;"
  # Homologação atrasada: sem a 20261205120000 (já em produção) os validadores de sales não enxergam a venda.
  echo "SELECT pg_get_userbyid(proowner) <> 'postgres' AS need_pre FROM pg_proc WHERE oid = 'public.validar_composicao_pagamento_venda(uuid)'::regprocedure \\gset"
  echo "\\if :need_pre"
  echo "SELECT to_regprocedure('public.eh_so_locacao(uuid)') IS NULL AS need_loc \\gset"
  echo "\\if :need_loc"
  echo "CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS \$f\$ SELECT _uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'locacao') AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo')) \$f\$;"
  echo "\\endif"
  strip "$PRE"
  echo "\\echo [pre: 20261205120000 aplicada só nesta transação]"
  echo "\\endif"
  # Estado de produção em 03/12: PR #481 aplicado. Funções sem chamador recriadas se a homologação não as tiver.
  strip "$P481"
  echo "\\echo [pre: 20270202120000 (PR #481)]"
  # Homologação: trg_sincronizar_previsao_ocorrencia_pendente ainda tem EXECUTE para PUBLIC/anon (revogado em
  # produção pela 20261223120000). Alinha com produção, que é o estado que o rollback recria.
  echo "REVOKE ALL ON FUNCTION public.trg_sincronizar_previsao_ocorrencia_pendente() FROM PUBLIC, anon;"
  echo "$FP"
  if [[ "${SEM_MIGRATION:-}" == "1" ]]; then
    echo "\\echo [CONTROLE NEGATIVO: sem a migration 20270204120000]"
    echo "SAVEPOINT s1;"
    strip "$HERE/ocorrencia_fonte_dos_valores.sql"
    echo "RESET ROLE;"
    echo "ROLLBACK TO SAVEPOINT s1;"
  else
    strip "$MIG"
    echo "\\echo [migration ok]"
    for SUITE in ocorrencia_fonte_dos_valores ocorrencia_preserva_previsao comissao_analise_financeiro; do
      echo "SAVEPOINT s1;"
      echo "\\echo [suite $SUITE]"
      strip "$HERE/$SUITE.sql"
      echo "RESET ROLE;"
      echo "ROLLBACK TO SAVEPOINT s1;"
    done
    strip "$RB"
    echo "\\echo [rollback ok]"
    echo "$FP"
    strip "$MIG"
    echo "\\echo [reaplicada ok]"
  fi
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[|^(ok|FALHA|TOTAL=|FP:)|ERROR|LINE|DETAIL|CONTEXT|psql:" || true
)"
echo "$OUT"
echo "$OUT" | grep -q "^TOTAL=" || exit 1
if echo "$OUT" | grep -qE "ERROR|psql:"; then exit 1; fi
if [[ "${SEM_MIGRATION:-}" == "1" ]]; then exit 0; fi
if echo "$OUT" | grep -qE "^FALHA|falhas=[1-9]"; then exit 1; fi
[[ "$(echo "$OUT" | grep -c '^FP: ')" == "2" ]] || { echo "FALHA impressão digital não apareceu 2x"; exit 1; }
[[ "$(echo "$OUT" | grep '^FP: ' | sort -u | wc -l)" == "1" ]] || { echo "FALHA rollback não volta ao estado anterior"; exit 1; }
