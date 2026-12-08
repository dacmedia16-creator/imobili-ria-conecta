#!/usr/bin/env bash
# Roda sim_auto.sql (F1, t_5e4d5f24) no banco ISOLADO preparado por sim_db.sh (cópia da produção num container sem
# rede, restore fail-closed), injetando a migration da F1 dentro da transação. Tudo termina em ROLLBACK.
# Exige: base = produção (exclusive_transition d1694227…); aprovar_auto preservada pela migration; elegíveis
# (legado ok) aprovam igual ao legado (status, data, histórico) com exatamente 1 registro; recusados recusam com o
# mesmo código e sem registro; nada fora do envio muda; estado ANTES = DEPOIS (contagens, max(updated_at/created_at),
# foto md5, nenhuma tabela nova).
# Saída: SÓ linhas com prefixo conhecido (contagens e códigos). Em erro do psql, só o SQLSTATE — nunca texto livre.
# Uso: PSQL_SIM="docker exec -i sim-auto-pg psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1" bash scripts/captacao-auto/sim_auto.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_SIM:?defina PSQL_SIM (psql do banco isolado)}"
case "$PSQL_SIM" in *"docker exec -i sim-auto-pg "*) ;; *) echo "ERRO: só roda no container isolado sim-auto-pg"; exit 9;; esac
[ "$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' sim-auto-pg)" = "none " ] \
  || { echo "ERRO: o container tem rede"; exit 9; }
MIG="$RAIZ/supabase/migrations/20270315120000_captacao_auto_medir.sql"
SQL=$(awk -v mig="$MIG" '/^-- @@MIGRATION@@$/ { while ((getline l < mig) > 0) if (l !~ /^(BEGIN|COMMIT);[[:space:]]*$/) print l; next } {print}' "$DIR/sim_auto.sql")
set +e
OUT=$(printf '%s\n' "$SQL" | $PSQL_SIM -v VERBOSITY=terse 2>&1)
RC=$?
set -e
PREF='^(ESTADO|CONTROLE|AMOSTRA|COBERTURA|LEGADO|DESTINO|DESTINO_POR_STATUS|CODIGO|NOVO|COMPARA|INVARIANTE) '
if [ "$RC" != 0 ]; then
  printf '%s\n' "$OUT" | grep -E "$PREF" || true
  # Só o código do erro (SQLSTATE), sem a mensagem.
  printf '%s\n' "$OUT" | sed -nE 's/^ERROR: +([0-9A-Z]{5}).*/ERRO sqlstate=\1/p; s/^ERROR: .*/ERRO sqlstate=?/p' | sort -u | head -3
  echo "ERRO: psql falhou (rc=$RC)"; exit 1
fi
printf '%s\n' "$OUT" | grep -E "$PREF"
EST=$(printf '%s\n' "$OUT" | grep '^ESTADO ' || true)
[ "$(printf '%s\n' "$EST" | wc -l)" = 2 ] || { echo "ERRO: esperava 2 linhas ESTADO"; exit 1; }
A=$(printf '%s\n' "$EST" | sed -n 1p); D=$(printf '%s\n' "$EST" | sed -n 2p)
[ "$A" = "$D" ] || { echo "ERRO: estado antes != depois do ROLLBACK"; exit 1; }
printf '%s\n' "$A" | grep -q ' tabelas_auto=0$' || { echo "ERRO: tabelas novas antes/depois"; exit 1; }
exige() { printf '%s\n' "$OUT" | grep -qxF "$1" || { echo "ERRO: falhou: $1"; exit 1; }; }
printf '%s\n' "$OUT" | grep -qE '^CONTROLE base exclusive_transition_producao=true aprovar_auto_md5_8=[0-9a-f]{8}$' \
  || { echo "ERRO: base-alvo não é a de produção"; exit 1; }
exige 'CONTROLE migration: aprovar_auto preservada (md5 igual ao da base)=true'
exige 'CONTROLE legado desfeito (nenhuma captacao mudou): true'
exige 'INVARIANTE avaliar nao grava registro: true'
exige 'INVARIANTE elegiveis aprovam como o legado (status, data, historico) e ganham 1 registro: true'
exige 'INVARIANTE recusados recusam com o mesmo codigo e sem registro: true'
exige 'INVARIANTE fora do envio nenhuma captacao mudou: true'
exige 'INVARIANTE registros so dos envios aceitos: true'
printf '%s\n' "$OUT" | grep -q '^LEGADO recusado codigo=outro_' && { echo "ERRO: recusa legada fora dos códigos conhecidos"; exit 1; }
echo "ROLLBACK OK ($(printf '%s\n' "$A" | sed -E 's/ foto=[0-9a-f]+//'))"
