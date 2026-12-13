#!/usr/bin/env bash
# Roteiro de ensaio no banco REAL (t_e807de10) — para o MAX Tecnologia rodar com autorização, ANTES de publicar.
# Tudo numa ÚNICA transação terminada em ROLLBACK: nada fica gravado. Usa o CORPO da migration (linhas BEGIN;/COMMIT;
# retiradas e conferidas = 1 de cada; APRENDIZADOS 11/12) e, depois, prova em NOVA conexão que o catálogo voltou.
# Imprime SÓ contagens por canal, SQLSTATE e SIM/NAO. Nenhum nome, telefone, código de anúncio ou ID real.
#   1) contagem de listing_paid_traffic_entries por canal ANTES;
#   2) aplica o corpo da migration;
#   3) insere 1 lançamento de cada tipo novo (panfletagem, placa, plantao, rede, outro com qual) num anúncio
#      fictício (código 999999999-9) da 1ª imobiliária por id (como dono, sem RLS) -> cada um aceito;
#   4) canal inválido ('tiktok') e Outro sem qual -> recusados com 23514;
#   5) contagem por canal das linhas antigas (excluindo as do ensaio) = ANTES;
#   ROLLBACK; 6) nova conexão: a coluna canal_descricao não existe e o fp do catálogo = o de antes.
# Uso: PSQL_BASE="psql <conexão autorizada>" bash supabase/tests/acoes-divulgacao.ensaio-real.sh
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_BASE:?defina PSQL_BASE}"
MIG="$RAIZ/supabase/migrations/20270425120000_feedback_acoes_divulgacao.sql"
T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT
P="$PSQL_BASE -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate"
FP="SELECT md5(coalesce(string_agg(d, '|' ORDER BY d), '')) FROM (
  SELECT 'col:' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text
         || ':' || coalesce(col_description(a.attrelid, a.attnum), '') AS d
    FROM pg_attribute a WHERE a.attrelid = 'public.listing_paid_traffic_entries'::regclass AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL SELECT 'con:' || conname || ':' || pg_get_constraintdef(oid) || ':' || convalidated::text
    FROM pg_constraint WHERE conrelid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'pol:' || polname || ':' || polcmd::text || ':' || coalesce(pg_get_expr(polqual, polrelid), '')
         || ':' || coalesce(pg_get_expr(polwithcheck, polrelid), '')
    FROM pg_policy WHERE polrelid = 'public.listing_paid_traffic_entries'::regclass) x;"

nb=$(grep -c -E '^[[:space:]]*BEGIN[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
nc=$(grep -c -E '^[[:space:]]*COMMIT[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
[ "$nb" = 1 ] && [ "$nc" = 1 ] || { echo "migration fora do formato (BEGIN;=$nb COMMIT;=$nc)"; exit 1; }
grep -v -E '^[[:space:]]*(BEGIN|COMMIT)[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/corpo.sql"
if grep -q -i -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$T/corpo.sql"; then
  echo "sobrou comando de transação no corpo"; exit 1
fi

FP0=$(echo "$FP" | $P)
{
  echo "BEGIN;"
  echo "SET LOCAL client_min_messages = warning;"
  echo "CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT canal, count(*) AS n FROM public.listing_paid_traffic_entries GROUP BY 1;"
  echo "SELECT 'antes ' || coalesce(string_agg(canal || '=' || n, ' ' ORDER BY canal), '(vazia)') FROM antes;"
  cat "$T/corpo.sql"
  echo "\\echo migration (corpo) aplicada na transação"
  cat <<'SQL'
CREATE TEMP TABLE ens(etapa text, res text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.tenta(_canal text, _qual text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, canal, canal_descricao, inicio, fim, visualizacoes, contatos)
  VALUES ((SELECT id FROM public.organizations ORDER BY id LIMIT 1), '999999999-9', _canal, _qual, DATE '2026-12-01', DATE '2026-12-07', 1, 0);
  RETURN 'aceito';
EXCEPTION WHEN others THEN RETURN 'recusado ' || SQLSTATE;
END $f$;
INSERT INTO ens SELECT c, pg_temp.tenta(c, NULL) FROM unnest(ARRAY['panfletagem','placa','plantao','rede']) c;
INSERT INTO ens VALUES ('outro com qual', pg_temp.tenta('outro', 'Ensaio')),
                       ('tiktok (inválido)', pg_temp.tenta('tiktok', NULL)),
                       ('outro sem qual', pg_temp.tenta('outro', NULL));
SELECT 'insert ' || etapa || ': ' || res FROM ens;
SELECT 'esperado: 5 aceitos e 2 recusados 23514: ' || CASE WHEN
  (SELECT count(*) FROM ens WHERE res = 'aceito') = 5 AND (SELECT count(*) FROM ens WHERE res = 'recusado 23514') = 2
  THEN 'SIM' ELSE 'NAO' END;
SELECT 'linhas antigas por canal antes = depois: ' || CASE WHEN NOT EXISTS (
  (SELECT canal, n FROM antes
   EXCEPT SELECT canal, count(*) FROM public.listing_paid_traffic_entries WHERE listing_code <> '999999999-9' GROUP BY 1)
  UNION ALL
  (SELECT canal, count(*) FROM public.listing_paid_traffic_entries WHERE listing_code <> '999999999-9' GROUP BY 1
   EXCEPT SELECT canal, n FROM antes)) THEN 'SIM' ELSE 'NAO' END;
SELECT 'Outro antigo sem qual (continua): ' || count(*) FROM public.listing_paid_traffic_entries
 WHERE canal = 'outro' AND canal_descricao IS NULL AND listing_code <> '999999999-9';
ROLLBACK;
SQL
} >"$T/ensaio.sql"
$P <"$T/ensaio.sql"
echo "ROLLBACK feito"
FP1=$(echo "$FP" | $P)
COL=$(echo "SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.listing_paid_traffic_entries'::regclass AND attname IN ('canal_descricao','observacao') AND NOT attisdropped" | $P)
echo "nova conexão: colunas novas presentes=$COL; catálogo igual ao de antes: $([ "$FP0" = "$FP1" ] && echo SIM || echo NAO)"
[ "$FP0" = "$FP1" ] && [ "$COL" = 0 ]
