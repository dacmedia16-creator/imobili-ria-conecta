#!/usr/bin/env bash
# Texto do contrato editável na tela (migration 20270211120000, t_adc476cc) numa ÚNICA transação revertida
# (homologação ou clone, NUNCA produção). Aplica as bases da Locação que faltarem; roda a regressão dos modelos SEM a
# migration (controle); tira a impressão digital; aplica a migration; roda a suíte nova e a mesma regressão; desfaz a
# migration com o rollback e confere que o esquema voltou EXATAMENTE ao anterior. Por fim ROLLBACK: nada fica gravado.
#
# Sai com código diferente de zero (e diz por quê) se: erro de SQL, qualquer assertiva falsa da suíte nova, total da
# suíte abaixo do mínimo, impressão digital diferente depois do rollback, marcador de etapa ausente ou falha NOVA na
# regressão (falha que não existe no controle sem a migration). Falhas da regressão que já existem no controle
# (pré-requisito ausente na homologação) são listadas à parte como PRÉ-EXISTENTES e não contam como sucesso da suíte.
#
# Uso: bash supabase/tests/run-locacao-texto-contrato.sh            (conexão protegida da homologação)
#      PGCONN="<conninfo da homologação>" bash supabase/tests/run-locacao-texto-contrato.sh
# Controles negativos (o runner TEM de sair com erro):
#      INJETAR=assertiva  -> acrescenta uma assertiva falsa à suíte
#      INJETAR=erro_sql   -> acrescenta um comando SQL inválido
#      INJETAR=fp         -> não roda o script de rollback (impressão digital diferente)
#      MIG=<outra migration> -> a suíte nova tem de falhar
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
if [ -z "${PGCONN:-}" ]; then
  CONN_DIR="${ADM_HOMOLOG_PG_DIR:-$HOME/.config/max/adm-max-homolog-pg}"
  PGCONN="$(cat "$CONN_DIR/conn")"
  export PGPASSFILE="$CONN_DIR/pgpass"
  case "$PGCONN" in *qvhyepwduhlgqwpgmpvh*) ;; *) echo "Recusado: conexão não é a homologação." >&2; exit 1 ;; esac
fi
case "$PGCONN" in *xvvymgurpchhlmbpjbgc*) echo "PRODUCAO RECUSADA"; exit 1;; esac
V=20270211120000
MIG="${MIG:-$ROOT/supabase/migrations/${V}_locacao_texto_contrato.sql}"
RB="$ROOT/docs/sql/rollback/${V}_locacao_texto_contrato.rollback.sql"
INJETAR="${INJETAR:-}"
MIN_SUITE="${MIN_SUITE:-75}"
LOG="$(mktemp "${TMPDIR:-/tmp}/run-locacao-texto.XXXXXX")"
trap 'rm -f "$LOG"' EXIT
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'')||':'||coalesce(p.proconfig::text,'')||':'||md5(pg_get_functiondef(p.oid)) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind = 'f'
  UNION ALL SELECT 'rel:'||c.relname||':'||c.relrowsecurity::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(c.relacl) a),'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'trg:'||tgrelid::regclass::text||'.'||tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'locacao%'
  UNION ALL SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) FROM pg_policies
  UNION ALL SELECT 'loc:'||id||':'||md5(row(l.*)::text) FROM public.locacoes l
  UNION ALL SELECT 'min:'||id||':'||md5(row(m.*)::text) FROM public.locacao_minutas m
  UNION ALL SELECT 'mod:'||id||':'||md5(row(m.*)::text) FROM public.locacao_modelos m) s),''));"
# Base da Locação (a homologação pode estar atrás da produção): aplica na transação só o que faltar.
BASES=(
  "fn:public.so_locacao_ativo(uuid)|20261122120100_papel_locacao"
  "public.locacao_pre_links|20261124120000_locacao_cliente_preenche 20261124130000_locacao_pre_aprovacao"
  "public.locacao_config_sf_backup|20261129120000_locacao_seguro_fianca_sem_docs"
  "public.locacao_minutas|20261130120000_locacao_minuta_anexada"
  "public.locacao_anexos|20261201120000_locacao_modelos_contrato"
  "public.locacao_lancamentos|20261201150000_locacao_reuniao_16_11"
  "fn:public.locacao_tem_gas(public.locacoes)|20261211120000_locacao_boletos_condominio_gas"
  "fn:public.locacao_consultar_imovel(text)|20261211130000_locacao_consultar_imovel"
  "fn:public.locacao_contas_condominio(public.locacoes)|20261211150000_locacao_agua_gas_condominio"
  "public.locacao_docs_finais|20261214130000_locacao_documentos_finais"
  "public.locacao_parceiro_pagamento|20261214140000_locacao_parceiro_pagamento"
  "public.locacao_moradores|20261216120000_locacao_moradores_pacote"
  "col:locacoes.sem_administracao|20261217120000_locacao_sem_administracao"
  "public.locacao_intermediacoes|20261217130000_locacao_intermediacao_financeiro"
  "fn:public.locacao_codigo(bigint,jsonb)|20270206120000_locacao_codigo_imovel"
  "fn:public.locacao_papel_decisao(public.locacoes)|20270207120000_locacao_conferencia_contratos"
  "col:locacoes.pre_renda_tipo|20270208120000_locacao_caucao_comprovante_renda"
)
# Regressão dos modelos (minuta gerada pelo modelo, anexo manual, apólice) com um prefixo nas linhas.
regressao() {
  echo "SAVEPOINT $1;"
  strip "$HERE/locacao-minuta-seed.sql"
  strip "$HERE/locacao-modelos.sql" | sed -e "s/^SELECT 'TOTAL=' || /SELECT 'TOTAL-$2=' || /" \
    -e "s/^SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA ' END || msg FROM r;/SELECT 'FALHA-$2 ' || msg FROM r WHERE NOT ok;/"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT $1;"
}
set +e
{
  echo "BEGIN;"
  for b in "${BASES[@]}"; do
    rel="${b%%|*}"; migs="${b#*|}"
    case "$rel" in
      fn:*) q="SELECT to_regprocedure('${rel#fn:}') IS NOT NULL";;
      col:*) c="${rel#col:}"; q="SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='${c%%.*}' AND column_name='${c#*.}')";;
      *) q="SELECT to_regclass('$rel') IS NOT NULL";;
    esac
    tem=$(psql "$PGCONN" -X -At -c "$q")
    if [ "$tem" != "t" ]; then for m in $migs; do strip "$ROOT/supabase/migrations/$m.sql"; echo "\\echo [base $m]"; done; fi
  done
  [ "${SEM_REGRESSAO:-}" = "1" ] || regressao ctl CONTROLE
  echo "$FP"
  strip "$MIG"
  echo "\\echo [migration ok]"
  if [ "${SO_REGRESSAO:-}" != "1" ]; then
    echo "SAVEPOINT suite;"
    strip "$HERE/locacao-minuta-seed.sql"
    strip "$HERE/locacao-texto-contrato.sql" | grep -v -E "^SELECT 'TOTAL=' \|\| "
    [ "$INJETAR" = "assertiva" ] && echo "INSERT INTO r VALUES (false, 'controle negativo: assertiva falsa injetada');"
    [ "$INJETAR" = "assertiva" ] && echo "SELECT 'FALHA ' || msg FROM r WHERE msg LIKE 'controle negativo%';"
    [ "$INJETAR" = "erro_sql" ] && echo "SELECT public.funcao_que_nao_existe_controle_negativo();"
    echo "SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;"
    echo "RESET ROLE;"
    echo "ROLLBACK TO SAVEPOINT suite;"
  fi
  [ "${SEM_REGRESSAO:-}" = "1" ] || regressao regr REGRESSAO
  [ "$INJETAR" = "fp" ] || strip "$RB"
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "ROLLBACK;"
} | psql "$PGCONN" -X -q -At -b -v ON_ERROR_STOP=1 >"$LOG" 2>&1
RC=$?
set -e

grep -E "^\[(base|migration|rollback)|^(ok|FALHA)|^TOTAL|^FP=|ERROR|LINE|DETAIL|CONTEXT|psql:|WARNING" "$LOG" || true
echo "------------------------------------------------------------------"
FALHOU=()
[ "$RC" -eq 0 ] || FALHOU+=("psql saiu com código $RC (erro de SQL; a transação foi desfeita)")
grep -q '^\[migration ok\]' "$LOG" || FALHOU+=("migration não chegou ao fim")
grep -q '^\[rollback ok\]' "$LOG" || FALHOU+=("rollback não chegou ao fim")
mapfile -t FPS < <(grep -E '^FP=' "$LOG")
if [ "${#FPS[@]}" -ne 2 ]; then FALHOU+=("esperava 2 impressões digitais, veio ${#FPS[@]}")
elif [ "${FPS[0]}" != "${FPS[1]}" ]; then FALHOU+=("impressão digital diferente depois do rollback (${FPS[0]} x ${FPS[1]})"); fi
if [ "${SO_REGRESSAO:-}" != "1" ]; then
  T="$(grep -E '^TOTAL=' "$LOG" | tail -1 || true)"
  if [ -z "$T" ]; then FALHOU+=("suíte nova sem total (não rodou até o fim)")
  else
    n="$(sed -E 's/^TOTAL=([0-9]+) .*/\1/' <<<"$T")"; f="$(sed -E 's/.*falhas=([0-9]+).*/\1/' <<<"$T")"
    [ "$f" = "0" ] || FALHOU+=("suíte nova com $f assertiva(s) falsa(s)")
    [ "$n" -ge "$MIN_SUITE" ] || FALHOU+=("suíte nova com só $n assertivas (mínimo $MIN_SUITE)")
    echo "SUITE NOVA: $T"
  fi
fi
if [ "${SEM_REGRESSAO:-}" != "1" ]; then
  TR="$(grep -E '^TOTAL-REGRESSAO=' "$LOG" || true)"; TC="$(grep -E '^TOTAL-CONTROLE=' "$LOG" || true)"
  [ -n "$TR" ] || FALHOU+=("regressão dos modelos não rodou até o fim")
  [ -n "$TC" ] || FALHOU+=("controle da regressão (sem a migration) não rodou até o fim")
  NOVAS="$(comm -23 <(grep -E '^FALHA-REGRESSAO ' "$LOG" | sed 's/^FALHA-REGRESSAO //' | sort -u) \
                    <(grep -E '^FALHA-CONTROLE ' "$LOG" | sed 's/^FALHA-CONTROLE //' | sort -u))"
  PRE="$(grep -E '^FALHA-CONTROLE ' "$LOG" | sed 's/^FALHA-CONTROLE //' | sort -u)"
  echo "REGRESSAO MODELOS: com a migration ${TR#TOTAL-REGRESSAO=} | controle sem a migration ${TC#TOTAL-CONTROLE=}"
  if [ -n "$PRE" ]; then
    echo "PRÉ-EXISTENTES (falham também SEM a migration; pré-requisito ausente nesta base, não contam como sucesso):"
    sed 's/^/  - /' <<<"$PRE"
  fi
  [ -z "$NOVAS" ] || FALHOU+=("regressão com falha NOVA (não existe sem a migration): $(tr '\n' ';' <<<"$NOVAS")")
fi
if [ "${#FALHOU[@]}" -gt 0 ]; then
  echo "RESULTADO: FALHOU"; printf '  - %s\n' "${FALHOU[@]}"; exit 1
fi
echo "RESULTADO: OK (suíte nova sem falhas; rollback devolveu o esquema idêntico; regressão sem falha nova)"
