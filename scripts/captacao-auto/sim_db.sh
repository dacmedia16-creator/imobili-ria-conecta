#!/usr/bin/env bash
# Banco ISOLADO para a simulação da F1 (t_5e4d5f24): container SEM REDE com a cópia de produção (schema public +
# dados), restaurada só aqui. Nada sai do container; remova no fim (docker rm -f sim-auto-pg).
# Restore FAIL-CLOSED. Única tolerância, verificada (não por texto livre): FK de public -> auth.users não recriada,
# porque a cópia traz só o schema public (sem usuários). O preparo exige que (1) toda linha de erro seja de criação
# de FK, (2) toda FK do dump ausente no banco aponte para auth.users e (3) nº de erros = nº de FKs ausentes.
# Qualquer outro erro (tabela, dado, índice, função, FK para outro schema) derruba o preparo com código 1.
# A saída mostra só contagens e códigos de erro, nunca dados.
# Uso: DUMP=/caminho/copia.dump bash scripts/captacao-auto/sim_db.sh
set -euo pipefail
DUMP=${DUMP:?defina DUMP (cópia pg_dump -Fc da produção)}
[ -r "$DUMP" ] || { echo "ERRO: DUMP ilegível"; exit 1; }
C=sim-auto-pg
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
PREP="$RAIZ/scripts/demo/ensaio/00_prep_auth.sql"
docker rm -f "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" --network none -e POSTGRES_PASSWORD=somente-local -v "$(dirname "$DUMP")":/b:ro "$IMG" >/dev/null
for _ in $(seq 1 60); do docker exec "$C" pg_isready -U supabase_admin -d postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 5
[ "$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$C")" = "none " ] \
  || { echo "ERRO: o container tem rede"; exit 1; }
P="docker exec -i $C psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q"
grep -v -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P
LOG=$(mktemp)
trap 'rm -f "$LOG"' EXIT
set +e
docker exec "$C" pg_restore -U supabase_admin -d postgres --no-owner --no-acl -n public "/b/$(basename "$DUMP")" > "$LOG" 2>&1
RC=$?
set -e
ERROS=$(grep -c '^pg_restore: error:' "$LOG" || [ $? -eq 1 ])
NAO_FK=$(grep '^pg_restore: error:' "$LOG" | grep -vc 'violates foreign key constraint' || [ $? -eq 1 ])
# FKs do dump que não existem no banco, por schema alvo (fk_alvos.sh lê o próprio dump; só estrutura).
ALVOS=$(bash "$DIR/fk_alvos.sh" "$C" "/b/$(basename "$DUMP")")
FK_AUTH=$(printf '%s\n' "$ALVOS" | awk '$2=="auth" && $3=="users" {n+=$1} END {print n+0}')
FK_OUTRAS=$(printf '%s\n' "$ALVOS" | awk 'NF && !($2=="auth" && $3=="users") {n+=$1} END {print n+0}')
echo "RESTORE rc=$RC erros=$ERROS erros_nao_fk=$NAO_FK fk_ausentes_auth_users=$FK_AUTH fk_ausentes_outras=$FK_OUTRAS"
if [ "$NAO_FK" != 0 ] || [ "$FK_OUTRAS" != 0 ] || [ "$ERROS" != "$FK_AUTH" ]; then
  # Só a classe do erro (sem nomes de objetos/dados).
  grep '^pg_restore: error:' "$LOG" | sed -E 's/"[^"]*"/"…"/g' | sort | uniq -c | head -20
  echo "ERRO: restore incompleto (fail-closed)"; exit 1
fi
# pg_restore sai 1 quando houve erro (mesmo o tolerado); qualquer outro código não-zero é fatal.
if [ "$ERROS" = 0 ]; then [ "$RC" = 0 ] || { echo "ERRO: pg_restore rc=$RC"; exit 1; }
else [ "$RC" = 1 ] || { echo "ERRO: pg_restore rc=$RC"; exit 1; }; fi
grep -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P
# Conferência mínima: as tabelas que a simulação usa vieram com dados.
N=$(echo "SELECT (SELECT count(*) FROM public.exclusive_captures) || ' ' || (SELECT count(*) FROM public.exclusive_documents)
  || ' ' || (SELECT count(*) FROM public.exclusive_history) || ' ' || (SELECT count(*) FROM public.organizations);" | $P -At)
read -r NC ND NH NO <<< "$N"
echo "COPIA captacoes=$NC documentos=$ND historico=$NH organizacoes=$NO"
[ "$NC" -gt 0 ] && [ "$ND" -gt 0 ] && [ "$NH" -gt 0 ] && [ "$NO" -gt 0 ] || { echo "ERRO: cópia vazia"; exit 1; }
echo "PREPARO OK"
