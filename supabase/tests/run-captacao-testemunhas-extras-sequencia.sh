#!/usr/bin/env bash
# Sequência da fila (t_e0053841, revisão 2): #543 (20270315120000) -> #544 (20270316120000) -> este PR
# (20270318120000 + 20270319120000) -> suíte nova -> rollback 319 e 318 -> o banco tem de voltar EXATAMENTE ao
# predecessor (estado depois do #544): mesmas funções (md5 do corpo + ACL) e mesmos gatilhos em todo o schema
# public, sem a tabela nova, com a trava do B1 (clicksign_envelope_captacao_reserva) intacta. Depois reaplica.
# Tudo numa ÚNICA transação revertida: nada fica gravado. Nunca usar com produção.
# Imprime só códigos e contagens. Falha (exit 1) em erro SQL, diferença ou se não chegar ao fim.
# Uso: PSQL="docker exec -i t22-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras-sequencia.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco local descartável ou homologação; nunca produção)}"
M="$ROOT/supabase/migrations"
R="$ROOT/supabase/rollback"
TOTAL_NOVA=91
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
FP="SELECT 'f' k, p.oid::regprocedure::text n, md5(pg_get_functiondef(p.oid)) || '|' || coalesce(p.proacl::text, '') v
  FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND p.prokind = 'f'
  UNION ALL SELECT 't', t.tgrelid::regclass::text || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)) FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace s ON s.oid = c.relnamespace WHERE s.nspname = 'public' AND NOT t.tgisinternal
  UNION ALL SELECT 'r', c.oid::regclass::text, '' FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
  WHERE s.nspname = 'public' AND c.relkind IN ('r', 'i')"
OUT="$(mktemp "${TMPDIR:-/tmp}/seq-tx.XXXXXX")"
PRE="$(mktemp "${TMPDIR:-/tmp}/seq-pre.XXXXXX")"
trap 'rm -f "$OUT" "$PRE"' EXIT
# Consulta preliminar (#543 já no banco?): stdout e stderr vão para arquivo; nunca para a tela. Falha ou
# resposta fora de t/f interrompe ANTES da sequência, só com código fixo (revisão focada, comentário 3178).
echo "SELECT to_regclass('public.exclusive_auto_config') IS NULL;" | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$PRE" 2>&1 \
  && rc_pre=0 || rc_pre=$?
[ "$rc_pre" = 0 ] || { echo "RESULTADO: erro_sql_preliminar rc=$rc_pre (sem saída do banco)"; exit 1; }
SEM_543="$(cat "$PRE")"
case "$SEM_543" in t|f) ;; *) echo "RESULTADO: erro_sql_preliminar resposta_invalida (sem saída do banco)"; exit 1 ;; esac
{
  echo "BEGIN;"
  echo "DO \$\$ BEGIN IF to_regrole('mt_1b_definer') IS NOT NULL THEN GRANT USAGE ON SCHEMA auth TO mt_1b_definer; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mt_1b_definer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO mt_1b_definer; END IF; END \$\$;"
  echo "SET client_min_messages = warning;"
  if [ "$SEM_543" = "t" ]; then
    strip "$M/20270315120000_captacao_auto_medir.sql"; echo "\\echo [#543 aplicada]"
  else echo "\\echo [#543 já no banco]"; fi
  strip "$M/20270316120000_captacao_assinado_papel.sql"; echo "\\echo [#544 aplicada]"
  echo "CREATE TEMP TABLE fp_pred ON COMMIT DROP AS $FP;"
  strip "$M/20270318120000_captacao_testemunhas_extras.sql"; echo "\\echo [318 aplicada]"
  strip "$M/20270319120000_captacao_testemunhas_digitadas_sem_cpf.sql"; echo "\\echo [319 aplicada]"
  echo "SELECT 'seq: gatilhos_reserva=' || string_agg(tgname, ',' ORDER BY tgname) FROM pg_trigger
    WHERE tgrelid = 'public.clicksign_envelopes'::regclass AND tgname IN ('clicksign_envelope_captacao_reserva', 'exclusive_capture_witnesses_envelope_ck');"
  echo "SAVEPOINT s;"; echo "\\echo [nova]"; strip "$HERE/captacao_testemunhas_extras.sql"; echo "RESET ROLE;"; echo "ROLLBACK TO SAVEPOINT s;"
  strip "$R/20270319120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql"
  strip "$R/20270318120000_captacao_testemunhas_extras.rollback.sql"
  echo "\\echo [rollback ok]"
  echo "SELECT 'rollback: diferentes=' || count(*) FROM (($FP) EXCEPT SELECT * FROM fp_pred) x;"
  echo "SELECT 'rollback: faltando=' || count(*) FROM (SELECT * FROM fp_pred EXCEPT ($FP)) x;"
  echo "SELECT 'rollback: trava_b1=' || count(*) FROM pg_trigger WHERE tgname = 'clicksign_envelope_captacao_reserva';"
  echo "SELECT 'rollback: tabela=' || count(*) FROM pg_class WHERE relname = 'exclusive_capture_witnesses';"
  strip "$M/20270318120000_captacao_testemunhas_extras.sql"
  strip "$M/20270319120000_captacao_testemunhas_digitadas_sem_cpf.sql"
  echo "\\echo [reaplicada ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?
# Erro do PostgreSQL pode trazer dado pessoal (ERROR/DETAIL/CONTEXT/LINE). Nunca imprimir texto do banco:
# na falha, só o código de saída e a contagem de linhas de erro; no sucesso, só linhas de uma lista branca
# (marcadores fixos deste runner e contagens numéricas).
nerros="$(awk '/ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
[ "$rc" = 0 ] || { echo "RESULTADO: erro_sql rc=$rc linhas_erro=$nerros (sem saída do banco)"; exit 1; }
[ "$nerros" = 0 ] || { echo "RESULTADO: erro_sql rc=0 linhas_erro=$nerros (sem saída do banco)"; exit 1; }
grep -qx '\[reaplicada ok\]' "$OUT" || { echo "RESULTADO: não chegou ao fim"; exit 1; }
# Regex EXATA da linha inteira: toda linha que começa como saída deste runner ([marca], TOTAL=, rollback:,
# seq:) tem de casar inteira com um formato permitido e aparecer uma vez só; senão, código fixo e saída != 0.
# Só se imprime a linha RECONSTRUÍDA (nomes fixos + números), nunca a linha lida.
MARCA_RE='^\[(#543 aplicada|#543 já no banco|#544 aplicada|318 aplicada|319 aplicada|nova|rollback ok|reaplicada ok)\]$'
TOTAL_RE='^TOTAL=([0-9]+) ok=([0-9]+) falhas=([0-9]+)$'
RB_RE='^rollback: (diferentes|faltando|trava_b1|tabela)=([0-9]+)$'
SEQ_OK='seq: gatilhos_reserva=clicksign_envelope_captacao_reserva,exclusive_capture_witnesses_envelope_ck'
declare -A VISTA=()
RECON=()
while IFS= read -r l; do
  case "$l" in '['*|TOTAL=*|rollback:*|seq:*) ;; *) continue ;; esac
  # k = CHAVE do resultado (comentário 3210): a unicidade é por chave, não pela linha inteira; assim
  # "rollback: diferentes=0" seguido de "rollback: diferentes=1" é repetição (contradição), não duas linhas.
  if [[ "$l" =~ $MARCA_RE ]]; then r="[${BASH_REMATCH[1]}]"; k="$r"
  elif [[ "$l" =~ $TOTAL_RE ]]; then
    r="TOTAL=$((10#${BASH_REMATCH[1]})) ok=$((10#${BASH_REMATCH[2]})) falhas=$((10#${BASH_REMATCH[3]}))"; k="TOTAL"
  elif [[ "$l" =~ $RB_RE ]]; then r="rollback: ${BASH_REMATCH[1]}=$((10#${BASH_REMATCH[2]}))"; k="rollback:${BASH_REMATCH[1]}"
  elif [ "$l" = "$SEQ_OK" ]; then r="$SEQ_OK"; k="seq:gatilhos_reserva"
  # seq: fora do valor EXATO esperado é rejeitado NA HORA (não vira "diferente" para ser conferido depois).
  elif [[ "$l" == seq:* ]]; then echo "RESULTADO: erro_formato seq_diferente (sem saída do banco)"; exit 1
  else echo "RESULTADO: erro_formato linha_fora_do_formato (sem saída do banco)"; exit 1; fi
  [ -z "${VISTA[$k]+x}" ] || { echo "RESULTADO: erro_formato chave_repetida (sem saída do banco)"; exit 1; }
  VISTA[$k]=1
  RECON+=("$r")
done < "$OUT"
printf '%s\n' "${RECON[@]}"
# Daqui em diante as conferências leem só as linhas reconstruídas.
printf '%s\n' "${RECON[@]}" > "$OUT"
e=0
grep -qx "TOTAL=$TOTAL_NOVA ok=$TOTAL_NOVA falhas=0" "$OUT" || { echo "ERRO: suíte nova diferente de $TOTAL_NOVA/$TOTAL_NOVA"; e=1; }
grep -qx 'seq: gatilhos_reserva=clicksign_envelope_captacao_reserva,exclusive_capture_witnesses_envelope_ck' "$OUT" \
  || { echo "ERRO: as duas travas da reserva não estão presentes juntas"; e=1; }
for l in 'rollback: diferentes=0' 'rollback: faltando=0' 'rollback: trava_b1=1' 'rollback: tabela=0'; do
  grep -qx "$l" "$OUT" || { echo "ERRO: esperado '$l'"; e=1; }
done
[ "$e" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO (#543 -> #544 -> 318/319; nova $TOTAL_NOVA/$TOTAL_NOVA; rollback = predecessor #544; reaplicada)"
