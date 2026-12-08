#!/usr/bin/env bash
# Item 7 da B1 (t_2f8dfddf): simulação com dados REAIS numa CÓPIA da produção (banco local descartável, sem rede),
# em BEGIN…ROLLBACK. Imprime SÓ contagens. Recusa rodar em banco sem a marca max.banco_descartavel=sim.
# Uso: PSQL="docker exec -i b1-pg psql -X -U postgres -d postgres -q -At -v ON_ERROR_STOP=1" bash supabase/tests/run-captacao-assinado-papel-simulacao.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
MIG="$RAIZ/supabase/migrations/20270312120000_captacao_assinado_papel.sql"
MARCA=$(echo "SELECT coalesce(current_setting('max.banco_descartavel', true), '');" | $PSQL)
[ "$MARCA" = "sim" ] || { echo "ERRO: banco sem a marca max.banco_descartavel=sim (não é a cópia descartável)"; exit 1; }
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_assinado_papel_simulacao.sql"
  grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$MIG"
  echo "SELECT pg_temp.roda('depois');"
  echo "SELECT 'ALVO captacoes=' || count(*) || ' com_gestor_da_equipe=' || count(lider_id) FROM _sim_alvo;"
  echo "SELECT 'RES ' || fase || ' ' || quem || ': tentativas=' || count(*) || ' anexou_e_aprovou=' ||
    count(*) FILTER (WHERE erro IS NULL AND status_depois = 'aprovada' AND aprovar = 1) || ' recusadas=' ||
    count(*) FILTER (WHERE erro IS NOT NULL) FROM _sim GROUP BY fase, quem ORDER BY fase, quem;"
  echo "SELECT 'MOTIVO ' || fase || ' ' || quem || ': ' || left(erro, 60) || ' x' || count(*) FROM _sim WHERE erro IS NOT NULL
    GROUP BY fase, quem, left(erro, 60) ORDER BY 1;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT" | grep -E '^ERROR|^ERRO' | head; echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(ALVO|RES|MOTIVO) '
