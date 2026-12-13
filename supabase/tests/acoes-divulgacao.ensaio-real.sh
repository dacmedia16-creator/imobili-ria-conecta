#!/usr/bin/env bash
# Roteiro de ensaio no banco REAL (t_e807de10) — para o MAX Tecnologia rodar com autorização, ANTES de publicar.
# Tudo numa ÚNICA transação terminada em ROLLBACK: nada fica gravado. Usa o CORPO da migration (linhas BEGIN;/COMMIT;
# retiradas e conferidas = 1 de cada; APRENDIZADOS 11/12) e, depois, prova em NOVA conexão que o catálogo voltou.
# Imprime SÓ contagens por canal, SQLSTATE e SIM/NAO. Nenhum nome, telefone, código de anúncio ou ID real.
#   1) contagem de listing_paid_traffic_entries por canal ANTES;
#   2) aplica o corpo da migration;
#   3) insere 1 lançamento de cada tipo novo (panfletagem, placa, plantao, rede, outro com qual) num anúncio
#      fictício (código 999999999-9) da 1ª imobiliária por id (como dono, sem RLS) -> CADA UM tem de ser aceito;
#   4) canal inválido ('tiktok') e Outro sem qual -> CADA UM tem de ser recusado com 23514;
#   5) contagem por canal das linhas antigas (excluindo as do ensaio) = ANTES;
#   ROLLBACK; 6) nova conexão, SEMPRE (mesmo se algo acima falhou): colunas novas ausentes, 0 linhas do ensaio e
#      impressão digital do catálogo = a de antes.
# Veredito único no fim: "ENSAIO REAL OK" e rc=0 SÓ se cada um dos 7 casos teve exatamente o resultado esperado,
# a contagem antes = depois deu SIM, a transação chegou ao ROLLBACK sem erro nem stderr e a restauração foi
# confirmada em nova conexão. Qualquer outra coisa: "ENSAIO REAL FALHOU" e rc=1.
# Uso: PSQL_BASE="psql <conexão autorizada>" bash supabase/tests/acoes-divulgacao.ensaio-real.sh
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_BASE:?defina PSQL_BASE}"
MIG="${MIG:-$RAIZ/supabase/migrations/20270425120000_feedback_acoes_divulgacao.sql}"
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
    FROM pg_policy WHERE polrelid = 'public.listing_paid_traffic_entries'::regclass
  UNION ALL SELECT 'rel:' || coalesce(relacl::text, '') || ':' || relrowsecurity::text
    FROM pg_class WHERE oid = 'public.listing_paid_traffic_entries'::regclass) x;"
md5ok() { [[ "$1" =~ ^[0-9a-f]{32}$ ]]; }
numok() { [[ "$1" =~ ^[0-9]+$ ]]; }

nb=$(grep -c -E '^[[:space:]]*BEGIN[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
nc=$(grep -c -E '^[[:space:]]*COMMIT[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
[ "$nb" = 1 ] && [ "$nc" = 1 ] || { echo "migration fora do formato (BEGIN;=$nb COMMIT;=$nc)"; exit 1; }
grep -v -E '^[[:space:]]*(BEGIN|COMMIT)[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/corpo.sql"
if grep -q -i -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$T/corpo.sql"; then
  echo "sobrou comando de transação no corpo"; exit 1
fi

# Leitura ANTES (só leitura). Se falhar, nada foi escrito: para aqui.
FP0=$(echo "$FP" | $P)
md5ok "$FP0" || { echo "impressão digital inicial inválida"; exit 1; }

{
  echo "BEGIN;"
  echo "SET LOCAL client_min_messages = warning;"
  echo "CREATE TEMP TABLE antes ON COMMIT DROP AS SELECT canal, count(*) AS n FROM public.listing_paid_traffic_entries GROUP BY 1;"
  echo "SELECT 'antes ' || coalesce(string_agg(canal || '=' || n, ' ' ORDER BY canal), '(vazia)') FROM antes;"
  cat "$T/corpo.sql"
  echo "\\echo migration (corpo) aplicada na transação"
  cat <<'SQL'
CREATE TEMP TABLE ens(ord int, etapa text, res text) ON COMMIT DROP;
CREATE FUNCTION pg_temp.tenta(_canal text, _qual text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, canal, canal_descricao, inicio, fim, visualizacoes, contatos)
  VALUES ((SELECT id FROM public.organizations ORDER BY id LIMIT 1), '999999999-9', _canal, _qual, DATE '2026-12-01', DATE '2026-12-07', 1, 0);
  RETURN 'aceito';
EXCEPTION WHEN others THEN RETURN 'recusado ' || SQLSTATE;
END $f$;
INSERT INTO ens VALUES (1, 'panfletagem', pg_temp.tenta('panfletagem', NULL)),
                       (2, 'placa', pg_temp.tenta('placa', NULL)),
                       (3, 'plantao', pg_temp.tenta('plantao', NULL)),
                       (4, 'rede', pg_temp.tenta('rede', NULL)),
                       (5, 'outro com qual', pg_temp.tenta('outro', 'Ensaio')),
                       (6, 'tiktok (inválido)', pg_temp.tenta('tiktok', NULL)),
                       (7, 'outro sem qual', pg_temp.tenta('outro', NULL));
SELECT 'insert ' || etapa || ': ' || res FROM ens ORDER BY ord;
SELECT 'linhas antigas por canal antes = depois: ' || CASE WHEN NOT EXISTS (
  (SELECT canal, n FROM antes
   EXCEPT SELECT canal, count(*) FROM public.listing_paid_traffic_entries WHERE listing_code <> '999999999-9' GROUP BY 1)
  UNION ALL
  (SELECT canal, count(*) FROM public.listing_paid_traffic_entries WHERE listing_code <> '999999999-9' GROUP BY 1
   EXCEPT SELECT canal, n FROM antes)) THEN 'SIM' ELSE 'NAO' END;
SELECT 'Outro antigo sem qual (continua): ' || count(*) FROM public.listing_paid_traffic_entries
 WHERE canal = 'outro' AND canal_descricao IS NULL AND listing_code <> '999999999-9';
ROLLBACK;
\echo FIM_DA_TRANSACAO
SQL
} >"$T/ensaio.sql"

# A transação: o rc é GUARDADO (não aborta o script), para que a conferência em nova conexão rode sempre.
rc_tx=0
$P <"$T/ensaio.sql" >"$T/tx.out" 2>"$T/tx.err" || rc_tx=$?

# Publica só linhas bem formadas do protocolo; o resto é contado, nunca reimpresso.
PROTO='^(antes ([a-z]+=[0-9]+( [a-z]+=[0-9]+)*|\(vazia\))|migration \(corpo\) aplicada na transação|insert (panfletagem|placa|plantao|rede|outro com qual|tiktok \(inválido\)|outro sem qual): (aceito|recusado [0-9A-Z]{5})|linhas antigas por canal antes = depois: (SIM|NAO)|Outro antigo sem qual \(continua\): [0-9]+|FIM_DA_TRANSACAO)$'
fora=0
while IFS= read -r l || [ -n "$l" ]; do
  if [[ "$l" =~ $PROTO ]]; then [ "$l" = FIM_DA_TRANSACAO ] || echo "$l"; else fora=$((fora + 1)); fi
done <"$T/tx.out"
nerr=$(grep -c . "$T/tx.err" || [ $? -eq 1 ])
sqlst=$(grep -m1 -E '^ERROR: +[0-9A-Z]{5}$' "$T/tx.err" || [ $? -eq 1 ]); sqlst=${sqlst##* }
echo "transação: rc=$rc_tx; stderr=$nerr linha(s)${sqlst:+; SQLSTATE $sqlst}; linhas fora do protocolo=$fora"

falhas=0
confere() {  # confere <linha exata esperada> <descrição>: exige a linha UMA vez
  local n; n=$(grep -c -x -F -- "$1" "$T/tx.out" || [ $? -eq 1 ])
  if [ "$n" = 1 ]; then echo "  caso ok: $2"; else echo "  caso FALHOU: $2"; falhas=$((falhas + 1)); fi
}
confere 'insert panfletagem: aceito' 'panfletagem aceito'
confere 'insert placa: aceito' 'placa aceito'
confere 'insert plantao: aceito' 'plantao aceito'
confere 'insert rede: aceito' 'rede aceito'
confere 'insert outro com qual: aceito' 'outro com qual aceito'
confere 'insert tiktok (inválido): recusado 23514' 'canal inválido recusado 23514'
confere 'insert outro sem qual: recusado 23514' 'outro sem qual recusado 23514'
confere 'linhas antigas por canal antes = depois: SIM' 'contagem por canal antes = depois'
confere 'FIM_DA_TRANSACAO' 'transação chegou ao ROLLBACK'
[ "$rc_tx" = 0 ] || { echo "  transação terminou com erro (rc=$rc_tx); o Postgres desfaz tudo ao fechar a conexão"; falhas=$((falhas + 1)); }
[ "$nerr" = 0 ] || { echo "  stderr não vazio"; falhas=$((falhas + 1)); }
[ "$fora" = 0 ] || { echo "  saída fora do protocolo"; falhas=$((falhas + 1)); }

# 6) Nova conexão — SEMPRE. Restauração confirmada só por valores positivos e bem formados.
rc_fp=0; FP1=$(echo "$FP" | $P 2>"$T/e1") || rc_fp=$?
rc_col=0; COL=$(echo "SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.listing_paid_traffic_entries'::regclass AND attname IN ('canal_descricao','observacao') AND NOT attisdropped" | $P 2>"$T/e2") || rc_col=$?
rc_ens=0; ENS=$(echo "SELECT count(*) FROM public.listing_paid_traffic_entries WHERE listing_code = '999999999-9'" | $P 2>"$T/e3") || rc_ens=$?
if [ "$rc_fp$rc_col$rc_ens" = 000 ] && [ ! -s "$T/e1" ] && [ ! -s "$T/e2" ] && [ ! -s "$T/e3" ] \
   && md5ok "$FP1" && numok "$COL" && numok "$ENS" && [ "$FP0" = "$FP1" ] && [ "$COL" = 0 ] && [ "$ENS" = 0 ]; then
  echo "nova conexão: colunas novas presentes=0; linhas do ensaio=0; catálogo igual ao de antes: SIM"
else
  echo "nova conexão: restauração NÃO confirmada (rc=$rc_fp/$rc_col/$rc_ens)"; falhas=$((falhas + 1))
fi

if [ "$falhas" = 0 ]; then echo "ENSAIO REAL OK (7 casos + contagem + restauração)"; exit 0; fi
echo "ENSAIO REAL FALHOU ($falhas item(ns))"; exit 1
