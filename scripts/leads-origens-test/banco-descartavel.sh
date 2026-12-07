#!/usr/bin/env bash
# Banco DESCARTÁVEL para o teste de concorrência da Cliquei Mudei (S5, t_9da5244f): container Supabase Postgres local,
# SEM REDE, com só o SCHEMA de um backup de produção (pg_restore --schema-only: nenhuma linha de cliente é restaurada).
# Marca o banco com max.banco_descartavel=sim (o concorrencia.sh recusa qualquer banco sem essa marca).
# FALHA FECHADO: só aceita o pg_restore se ele terminou com 0 sem erro, ou com 1 tendo como ÚNICO erro o conflito
# conhecido abaixo (a imagem Supabase já traz o schema public) e a contagem "errors ignored" batendo. Qualquer outro
# erro, código, saída vazia com código != 0 ou objeto-chave ausente depois do restore => sai != 0 e NÃO imprime
# "banco descartável pronto". Teste do próprio setup (docker simulado):
#   bash scripts/leads-origens-test/test-banco-descartavel.sh
# Uso: DUMP=/caminho/backup-prod.dump bash scripts/leads-origens-test/banco-descartavel.sh
#      depois: PSQL_CONC="docker exec -i leads-conc-pg psql -U supabase_admin -d postgres" ...
# Remover no fim: docker rm -f leads-conc-pg
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${DUMP:?defina DUMP (backup de produção .dump com o PR2a aplicado)}"
C=${CONTAINER:-leads-conc-pg}
ESPERA=${ESPERA:-5}
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
# Únicos erros tolerados do pg_restore (linha exata). Acrescentar aqui só conflito verificado e explicado.
CONFLITOS_CONHECIDOS=(
  'pg_restore: error: could not execute query: ERROR:  schema "public" already exists'
)
falha() { echo "ERRO banco-descartavel: $*" >&2; exit 1; }
mostra_log() { sed 's/^/  | /' "$LOGR" >&2; }

docker rm -f "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" --network none -e POSTGRES_PASSWORD=somente-local \
  -v "$(dirname "$DUMP")":/b:ro "$IMG" >/dev/null
P="docker exec -i $C psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q"
PRONTO=0
for _ in $(seq 1 60); do
  if docker exec "$C" pg_isready -U supabase_admin -d postgres >/dev/null 2>&1; then PRONTO=1; break; fi
  sleep 1
done
[ "$PRONTO" = 1 ] || falha "Postgres do container não ficou pronto"
sleep "$ESPERA"
PREP="$RAIZ/scripts/demo/ensaio/00_prep_auth.sql"
grep -v -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P

LOGR=$(mktemp)
trap 'rm -f "$LOGR"' EXIT
set +e
docker exec "$C" pg_restore -U supabase_admin -d postgres --schema-only --no-owner --no-acl \
  "/b/$(basename "$DUMP")" > "$LOGR" 2>&1
RC=$?
set -e
# Toda linha de erro, em qualquer forma: "pg_restore: error:", "pg_restore: fatal:" ou qualquer linha com ERROR/FATAL.
N_ERROS=0; N_TOLERADOS=0
while IFS= read -r L; do
  [ -z "$L" ] && continue
  N_ERROS=$((N_ERROS + 1))
  T=0
  for K in "${CONFLITOS_CONHECIDOS[@]}"; do [ "$L" = "$K" ] && T=1; done
  [ "$T" = 1 ] || { mostra_log; falha "pg_restore teve erro não autorizado: $L"; }
  N_TOLERADOS=$((N_TOLERADOS + 1))
done < <(grep -E '^pg_restore: (error|fatal):|ERROR|FATAL' "$LOGR" || true)
IGNORADOS=$(sed -n 's/^pg_restore: warning: errors ignored on restore: \([0-9][0-9]*\)$/\1/p' "$LOGR")
case "$RC" in
  0) { [ "$N_ERROS" = 0 ] && [ -z "$IGNORADOS" ]; } || { mostra_log; falha "pg_restore saiu 0 mas registrou erro"; } ;;
  1) { [ "$N_TOLERADOS" -ge 1 ] && [ "$IGNORADOS" = "$N_TOLERADOS" ]; } \
       || { mostra_log; falha "pg_restore saiu 1 sem ser só conflito conhecido (lidos=$N_TOLERADOS, ignorados='$IGNORADOS')"; } ;;
  *) mostra_log; falha "pg_restore saiu com código inesperado $RC" ;;
esac
grep -E '^CREATE (CONSTRAINT )?TRIGGER' "$PREP" | $P
# Conferência positiva do schema restaurado: objetos de que o concorrencia.sh depende (PR2a incluso).
OK_SCHEMA=$(echo "SELECT (to_regclass('public.leads') IS NOT NULL
  AND to_regclass('public.organizations') IS NOT NULL
  AND to_regclass('public.lead_origens') IS NOT NULL
  AND to_regclass('public.lead_config') IS NOT NULL
  AND (SELECT count(DISTINCT proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('lead_inserir', 'lead_portal_juntar', 'lead_chavesnamao_receber', 'lead_origem_token')) = 4
  ) AS max_schema_ok;" | $P -At)
[ "$OK_SCHEMA" = "t" ] || falha "schema restaurado incompleto (objetos-chave ausentes)"
echo "ALTER DATABASE postgres SET max.banco_descartavel = 'sim';" | $P
echo "banco descartável pronto: $C (sem rede, só schema; pg_restore rc=$RC, conflitos conhecidos=$N_TOLERADOS)"
