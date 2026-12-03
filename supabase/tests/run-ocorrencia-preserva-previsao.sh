#!/usr/bin/env bash
# Previsão da Ocorrência preservada na sincronização (migration 20270202120000, t_c0e1c558) numa ÚNICA
# transação revertida: hash -> migration -> suíte -> rollback -> hash igual ao de antes -> reaplica -> ROLLBACK.
# Nada fica gravado.
# Uso: PSQL="bash <hq.sh> -" bash supabase/tests/run-ocorrencia-preserva-previsao.sh  (descartável/homologação; nunca produção)
# Controle negativo: SEM_MIGRATION=1 roda a suíte sem a migration e TEM de dar FALHAS (a, b e extras).
# Sai com código 1 se houver FALHA (no modo normal).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
MIG="$ROOT/supabase/migrations/20270202120000_ocorrencia_preserva_previsao.sql"
RB="$ROOT/supabase/rollback/20270202120000_ocorrencia_preserva_previsao.rollback.sql"
SUITE="$HERE/ocorrencia_preserva_previsao.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
HASH="SELECT 'hash: ' || md5(p.prosrc) || '/' || pg_get_userbyid(p.proowner) || '/' || coalesce(array_to_string(p.proacl, ','), '') FROM pg_proc p WHERE p.oid = 'public.sincronizar_ocorrencia_antes_financeiro(uuid)'::regprocedure;"
OUT="$(
PRE="$ROOT/supabase/migrations/20261205120000_clicksign_venda_validadores_webhook.sql"
{
  echo "BEGIN;"
  # Homologação atrasada: sem a 20261205120000 (já em produção), os validadores de sales (dono mt_1b_definer)
  # não enxergam a venda e todo UPDATE dá "Venda não encontrada.". Aplica só nesta transação (com
  # eh_so_locacao, se faltar), antes do hash.
  echo "SELECT pg_get_userbyid(proowner) <> 'postgres' AS need_pre FROM pg_proc WHERE oid = 'public.validar_composicao_pagamento_venda(uuid)'::regprocedure \\gset"
  echo "\\if :need_pre"
  echo "SELECT to_regprocedure('public.eh_so_locacao(uuid)') IS NULL AS need_loc \\gset"
  echo "\\if :need_loc"
  echo "CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS \$f\$ SELECT _uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role = 'locacao') AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _uid AND r.role NOT IN ('locacao', 'fotografo')) \$f\$;"
  echo "\\endif"
  strip "$PRE"
  echo "\\echo [pre: 20261205120000 aplicada só nesta transação]"
  echo "\\endif"
  echo "$HASH"
  if [[ "${SEM_MIGRATION:-}" == "1" ]]; then
    echo "\\echo [CONTROLE NEGATIVO: sem a migration 20270202120000]"
  else
    strip "$MIG"
    echo "\\echo [migration ok]"
  fi
  echo "SAVEPOINT s1;"
  echo "\\echo [suite ocorrencia_preserva_previsao]"
  strip "$SUITE"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT s1;"
  if [[ "${SEM_MIGRATION:-}" != "1" ]]; then
    strip "$RB"
    echo "\\echo [rollback ok]"
    echo "$HASH"
    strip "$MIG"
    echo "\\echo [reaplicada ok]"
  fi
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[|^(ok|FALHA|TOTAL=|hash)|ERROR|LINE|DETAIL|CONTEXT|psql:" || true
)"
echo "$OUT"
echo "$OUT" | grep -q "^TOTAL=" || exit 1
if echo "$OUT" | grep -qE "ERROR|psql:"; then exit 1; fi
if [[ "${SEM_MIGRATION:-}" == "1" ]]; then exit 0; fi
if echo "$OUT" | grep -q "^FALHA"; then exit 1; fi
[[ "$(echo "$OUT" | grep -c '^hash: ')" == "2" ]] || { echo "FALHA hash nao apareceu 2x"; exit 1; }
[[ "$(echo "$OUT" | grep '^hash: ' | sort -u | wc -l)" == "1" ]] || { echo "FALHA rollback nao volta ao estado anterior"; exit 1; }
