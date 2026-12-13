#!/usr/bin/env bash
# Ensaio do rollback (t_e807de10) num banco LOCAL DESCARTÁVEL, com gravação real e CADA passo em conexão NOVA:
#   0) impressão digital (fp) do catálogo de listing_paid_traffic_entries ANTES;
#   1) ensaio "desfeito": CORPO da migration (BEGIN;/COMMIT; retirados, 1 de cada, conferido) dentro de
#      BEGIN … ROLLBACK -> em nova conexão o fp tem de ser o de ANTES;
#   2) aplica a migration (arquivo real, BEGIN/COMMIT) -> fp PÓS;
#   3) grava 1 lançamento de tipo novo (panfletagem) -> rollback (arquivo real) RECUSA (rc≠0) -> nova conexão: fp PÓS
#      e a linha continua;
#   4) apaga a linha -> rollback PASSA -> nova conexão: fp = ANTES e a linha antiga (meta) intacta;
#   5) aplica de novo -> nova conexão: fp = PÓS.
# Imprime só passos, códigos de saída, contagens e se o fp confere. Nunca produção.
# Uso: PSQL_BASE="docker exec -i pg-<cartão> psql -U supabase_admin -d postgres" bash supabase/tests/acoes-divulgacao.ensaio-rollback.sh
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_BASE:?defina PSQL_BASE (banco local descartável; nunca produção)}"
case "$PSQL_BASE" in *xvvymgurpchhlmbpjbgc*) echo "Recusado: produção" >&2; exit 1 ;; esac
MIG="$RAIZ/supabase/migrations/20270425120000_feedback_acoes_divulgacao.sql"
RB="$RAIZ/supabase/rollback/20270425120000_feedback_acoes_divulgacao.sql"
T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT
P="$PSQL_BASE -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate"
FP="SELECT md5(coalesce(string_agg(d, '|' ORDER BY d), '')) FROM (
  SELECT 'col:' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
         || ':' || coalesce(pg_get_expr(ad.adbin, ad.adrelid), '') || ':' || coalesce(col_description(a.attrelid, a.attnum), '') AS d
    FROM pg_attribute a LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
   WHERE a.attrelid = 'public.listing_paid_traffic_entries'::regclass AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'con:' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated::text
    FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'pol:' || polname || ':' || polcmd::text || ':' || polpermissive::text || ':' || coalesce(pg_get_expr(polqual, polrelid), '')
         || ':' || coalesce(pg_get_expr(polwithcheck, polrelid), '') || ':' || polroles::text
    FROM pg_policy WHERE polrelid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'rel:' || coalesce(relacl::text, '') || ':' || relrowsecurity::text || ':' || coalesce(obj_description(oid, 'pg_class'), '')
    FROM pg_class WHERE oid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'trg:' || pg_get_triggerdef(oid) FROM pg_trigger WHERE tgrelid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'idx:' || pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid = 'public.listing_paid_traffic_entries'::regclass) x;"
fp() { echo "$FP" | $P; }
cont() { echo "SELECT count(*) || ' linha(s); tipo novo=' || count(*) FILTER (WHERE canal NOT IN ('meta','google','outro')) FROM public.listing_paid_traffic_entries;" | $P; }
ok() { if [ "$1" = "$2" ]; then echo "  fp confere com $3: SIM"; else echo "  fp confere com $3: NAO"; exit 1; fi; }
ORG=e0000000-0000-4000-8000-0000000000e0

[ "$(echo "SELECT count(*) FROM public.listing_paid_traffic_entries" | $P)" = 0 ] || { echo "banco não está vazio" >&2; exit 1; }
echo "0) base: $(cont)"
printf '%s\n' "SET session_replication_role = replica;" \
  "INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES ('$ORG', 'ensaio-acoes', 'Ensaio', 'ativa', '00000000000191', '#112233', '#445566');" \
  "INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos) VALUES ('$ORG', '999000009-1', '999000009-1', 'meta', '2026-11-01', '2026-11-30', 100, 1), ('$ORG', '999000009-1', '999000009-1', 'outro', '2026-11-02', '2026-11-02', 5, 0);" | $P
FP0=$(fp); echo "   fixture antiga gravada: $(cont)"

# 1) corpo da migration em transação desfeita
grep -c -E '^[[:space:]]*BEGIN[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/nb" || [ $? -eq 1 ]
grep -c -E '^[[:space:]]*COMMIT[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/nc" || [ $? -eq 1 ]
[ "$(cat "$T/nb")" = 1 ] && [ "$(cat "$T/nc")" = 1 ] || { echo "migration fora do formato BEGIN/COMMIT"; exit 1; }
grep -v -E '^[[:space:]]*(BEGIN|COMMIT)[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/corpo.sql"
if grep -q -i -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$T/corpo.sql"; then echo "sobrou comando de transação"; exit 1; fi
{ echo "BEGIN;"; cat "$T/corpo.sql"; echo "$FP"; echo "ROLLBACK;"; } | $P >"$T/fp_dentro"
echo "1) corpo (BEGIN;=1, COMMIT;=1 retirados) em BEGIN…ROLLBACK: fp dentro difere do antes: $([ "$(cat "$T/fp_dentro")" != "$FP0" ] && echo SIM || echo NAO)"
ok "$(fp)" "$FP0" "ANTES (nova conexão)"

# 2) aplica de verdade
$P <"$MIG"; echo "2) migration aplicada: rc=0"
FP1=$(fp); [ "$FP1" != "$FP0" ] && echo "  fp mudou (nova conexão): SIM" || { echo "  fp mudou: NAO"; exit 1; }

# 3) linha de tipo novo -> rollback recusa
echo "INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos) VALUES ('$ORG', '999000009-1', '999000009-1', 'panfletagem', '2026-12-01', '2026-12-07', 500, 2);" | $P
echo "3) gravado 1 lançamento de tipo novo: $(cont)"
rc=0; $P <"$RB" >"$T/rb.out" 2>"$T/rb.err" || rc=$?
echo "   rollback: rc=$rc; SQLSTATE $(grep -o -E 'P0001' "$T/rb.err" | head -n 1)"
[ "$rc" -ne 0 ] || { echo "rollback deveria recusar"; exit 1; }
ok "$(fp)" "$FP1" "PÓS (nova conexão; nada mudou)"; echo "   $(cont)"

# 4) sem linha nova -> rollback passa
echo "DELETE FROM public.listing_paid_traffic_entries WHERE canal NOT IN ('meta','google','outro');" | $P
$P <"$RB"; echo "4) sem tipo novo, rollback: rc=0"
ok "$(fp)" "$FP0" "ANTES (nova conexão)"; echo "   $(cont)"

# 5) reaplica
$P <"$MIG"; echo "5) migration reaplicada: rc=0"
ok "$(fp)" "$FP1" "PÓS (nova conexão)"; echo "   $(cont)"

# limpeza da fixture do ensaio (o contêiner é descartado depois)
printf '%s\n' "DELETE FROM public.listing_paid_traffic_entries WHERE organization_id = '$ORG';" \
  "SET session_replication_role = replica;" "DELETE FROM public.organizations WHERE id = '$ORG';" | $P
echo "ENSAIO OK: aplica -> recusa com tipo novo -> reverte sem ele -> reaplica"
