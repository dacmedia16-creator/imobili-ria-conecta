#!/usr/bin/env bash
# Ensaio do rollback (t_e807de10) num banco LOCAL DESCARTÁVEL, com gravação real e CADA passo em conexão NOVA.
#
# ALVO: NÃO aceita string de conexão. Recebe só o id do cartão e fala com o contêiner pg-<cartão> por docker exec,
# depois de PROVAR, antes de qualquer escrita, que ele é o banco descartável do cartão:
#   a) existe e está rodando; rótulo max.cartao = <cartão>; rede "none"; imagem public.ecr.aws/supabase/postgres;
#   b) a consulta por rótulo (docker ps --filter label=max.cartao=<cartão>) enxerga exatamente esse ID;
#   c) dentro do banco: conexão por socket local (inet_server_addr() nulo) e banco VAZIO (0 linhas em organizations,
#      profiles e listing_paid_traffic_entries — o preparador restaura só a estrutura) e SEM a migration aplicada.
# Qualquer falha: "Recusado: alvo não comprovado" e rc=1, sem nenhum comando de escrita enviado.
# Toda exclusão é limitada à fixture do ensaio (organização e código de anúncio fictícios criados aqui).
#
# Passos:
#   0) fixture antiga (meta + outro sem qual) e impressão digital (fp) do catálogo ANTES;
#   1) ensaio "desfeito": CORPO da migration (BEGIN;/COMMIT; retirados, 1 de cada, conferido) em BEGIN … ROLLBACK
#      -> nova conexão: fp = ANTES;
#   2) aplica a migration (arquivo real) -> fp PÓS;
#   3) grava 1 lançamento de tipo novo -> rollback (arquivo real) RECUSA P0001 -> nova conexão: fp PÓS e a linha fica;
#   3b) CONCORRÊNCIA: sessão A abre transação e grava 'meta' com observação SEM commit; sessão B roda o arquivo de
#      rollback e fica ESPERANDO a trava (conferido em pg_locks); A faz COMMIT -> B tem de RECUSAR com P0001 e, em
#      nova conexão, a observação de A continua lá e o fp continua o PÓS;
#   4) apaga só a linha da fixture com observação -> rollback PASSA -> nova conexão: fp = ANTES, fixture antiga intacta;
#   5) aplica de novo -> nova conexão: fp = PÓS.
# Veredito único no fim (depois de apagar a fixture): "ENSAIO OK" e rc=0; senão "ENSAIO FALHOU" e rc=1.
# Uso: CARTAO=t_e807de10 bash supabase/tests/acoes-divulgacao.ensaio-rollback.sh
#      (RB=<arquivo> troca o rollback, só para o controle de mutante.)
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${CARTAO:?defina CARTAO (id do cartão; o contêiner é pg-<cartão>)}"
recusa() { echo "Recusado: alvo não comprovado ($1); nada foi escrito"; exit 1; }
[[ "$CARTAO" =~ ^t_[0-9a-f]{8}$ ]] || recusa "CARTAO inválido"
C="pg-$CARTAO"
MIG="$RAIZ/supabase/migrations/20270428130000_feedback_acoes_divulgacao.sql"
RB="${RB:-$RAIZ/supabase/rollback/20270428130000_feedback_acoes_divulgacao.sql}"
T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT

# ---- a) e b): contêiner do cartão (só leitura do docker)
rc=0; INFO=$(docker container inspect -f '{{.Id}}|{{.State.Running}}|{{index .Config.Labels "max.cartao"}}|{{.HostConfig.NetworkMode}}|{{.Config.Image}}' "$C" 2>"$T/i.err") || rc=$?
[ "$rc" = 0 ] && [ ! -s "$T/i.err" ] || recusa "contêiner inexistente"
IFS='|' read -r CID RUN LAB NET IMG <<<"$INFO"
[[ "$CID" =~ ^[0-9a-f]{64}$ ]] || recusa "id do contêiner"
[ "$RUN" = true ] || recusa "contêiner parado"
[ "$LAB" = "$CARTAO" ] || recusa "rótulo max.cartao diferente do cartão"
[ "$NET" = none ] || recusa "contêiner com rede"
[[ "$IMG" == public.ecr.aws/supabase/postgres:* ]] || recusa "imagem"
rc=0; IDS=$(docker ps -q --no-trunc --filter "label=max.cartao=$CARTAO" --filter "name=^/$C\$" 2>"$T/p.err") || rc=$?
[ "$rc" = 0 ] && [ ! -s "$T/p.err" ] && [ "$IDS" = "$CID" ] || recusa "consulta por rótulo não enxerga exatamente esse contêiner"

P="docker exec -i $CID psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate"
PB="docker exec -i -e PGAPPNAME=ensaio_rb_b $CID psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate"
# ---- c) dentro do banco (só SELECT)
rc=0; VAZIO=$(echo "SELECT (inet_server_addr() IS NULL)::text || '|' || (SELECT count(*) FROM public.organizations) || '|' || (SELECT count(*) FROM public.profiles) || '|' || (SELECT count(*) FROM public.listing_paid_traffic_entries) || '|' || (SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.listing_paid_traffic_entries'::regclass AND attname IN ('canal_descricao','observacao') AND NOT attisdropped)" | $P 2>"$T/v.err") || rc=$?
[ "$rc" = 0 ] && [ ! -s "$T/v.err" ] || recusa "consulta inicial falhou"
[ "$VAZIO" = "true|0|0|0|0" ] || recusa "banco não é o descartável vazio, sem a migration"
echo "alvo comprovado: contêiner do cartão (rótulo e ID conferidos), sem rede, socket local, banco vazio"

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
ORG=e0000000-0000-4000-8000-0000000000e0
COD=999000009-1
falhas=0
falha() { echo "  FALHOU: $1"; falhas=$((falhas + 1)); }
# SQLSTATE da 1ª linha "ERROR:  XXXXX" (psql -v VERBOSITY=sqlstate); nada mais do stderr é mostrado.
sqlst() { local l; l=$(grep -m1 -E '^ERROR: +[0-9A-Z]{5}$' "$1" || [ $? -eq 1 ]); if [ -n "$l" ]; then echo "${l##* }"; else echo '-'; fi; }
limpa_fixture() {
  printf '%s\n' "BEGIN;" "DELETE FROM public.listing_paid_traffic_entries WHERE organization_id = '$ORG' AND listing_code = '$COD';" \
    "SET LOCAL session_replication_role = replica;" "DELETE FROM public.organizations WHERE id = '$ORG';" "COMMIT;" | $P
}
# Daqui em diante o alvo está comprovado: qualquer saída (inclusive erro inesperado) limpa SÓ a fixture.
trap 'rc_saida=$?; limpa_fixture >/dev/null 2>&1 || echo "  limpeza da fixture falhou"; rm -r -f -- "$T"; exit $rc_saida' EXIT
fp() { echo "$FP" | $P; }
cont() { echo "SELECT count(*) || ' linha(s); tipo novo=' || count(*) FILTER (WHERE canal NOT IN ('meta','google','outro')) FROM public.listing_paid_traffic_entries;" | $P; }
ok() { if [ "$1" = "$2" ]; then echo "  fp confere com $3: SIM"; else echo "  fp confere com $3: NAO"; falhas=$((falhas + 1)); fi; }
fim() {
  limpa_fixture
  local resto; resto=$(echo "SELECT (SELECT count(*) FROM public.organizations) + (SELECT count(*) FROM public.listing_paid_traffic_entries)" | $P)
  [ "$resto" = 0 ] || falha "sobrou dado depois da limpeza da fixture"
  if [ "$falhas" = 0 ]; then echo "ENSAIO OK: aplica -> recusa (sequencial e concorrente) -> reverte sem dado novo -> reaplica"; exit 0; fi
  echo "ENSAIO FALHOU ($falhas item(ns))"; exit 1
}

# 0) fixture antiga
printf '%s\n' "BEGIN;" "SET LOCAL session_replication_role = replica;" \
  "INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria) VALUES ('$ORG', 'ensaio-acoes', 'Ensaio', 'ativa', '00000000000191', '#112233', '#445566');" \
  "INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos) VALUES ('$ORG', '$COD', '$COD', 'meta', '2026-11-01', '2026-11-30', 100, 1), ('$ORG', '$COD', '$COD', 'outro', '2026-11-02', '2026-11-02', 5, 0);" "COMMIT;" | $P
FP0=$(fp); echo "0) fixture antiga gravada: $(cont)"

# 1) corpo da migration em transação desfeita
nb=$(grep -c -E '^[[:space:]]*BEGIN[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
nc=$(grep -c -E '^[[:space:]]*COMMIT[[:space:]]*;[[:space:]]*$' "$MIG" || [ $? -eq 1 ])
[ "$nb" = 1 ] && [ "$nc" = 1 ] || { falha "migration fora do formato BEGIN/COMMIT"; fim; }
grep -v -E '^[[:space:]]*(BEGIN|COMMIT)[[:space:]]*;[[:space:]]*$' "$MIG" >"$T/corpo.sql"
if grep -q -i -E '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$T/corpo.sql"; then falha "sobrou comando de transação"; fim; fi
{ echo "BEGIN;"; cat "$T/corpo.sql"; echo "$FP"; echo "ROLLBACK;"; } | $P >"$T/fp_dentro"
echo "1) corpo (BEGIN;=1, COMMIT;=1 retirados) em BEGIN…ROLLBACK: fp dentro difere do antes: $([ "$(cat "$T/fp_dentro")" != "$FP0" ] && echo SIM || echo NAO)"
ok "$(fp)" "$FP0" "ANTES (nova conexão)"

# 2) aplica de verdade
$P <"$MIG"; echo "2) migration aplicada: rc=0"
FP1=$(fp); if [ "$FP1" != "$FP0" ]; then echo "  fp mudou (nova conexão): SIM"; else falha "fp não mudou"; fi

# 3) linha de tipo novo -> rollback recusa
echo "INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos) VALUES ('$ORG', '$COD', '$COD', 'panfletagem', '2026-12-01', '2026-12-07', 500, 2);" | $P
echo "3) gravado 1 lançamento de tipo novo: $(cont)"
rc=0; $P <"$RB" >"$T/rb.out" 2>"$T/rb.err" || rc=$?
echo "   rollback: rc=$rc; SQLSTATE $(sqlst "$T/rb.err")"
[ "$rc" -ne 0 ] && [ "$(sqlst "$T/rb.err")" = P0001 ] || falha "rollback deveria recusar com P0001"
ok "$(fp)" "$FP1" "PÓS (nova conexão; nada mudou)"; echo "   $(cont)"
echo "DELETE FROM public.listing_paid_traffic_entries WHERE organization_id = '$ORG' AND listing_code = '$COD' AND canal = 'panfletagem';" | $P
[ "$falhas" = 0 ] || fim

# 3b) concorrência: escritor A sem commit; rollback B espera; A comita; B tem de recusar e a nota de A fica.
mkfifo "$T/a.in"
$P <"$T/a.in" >"$T/a.out" 2>"$T/a.err" &
PID_A=$!
exec 3>"$T/a.in"
printf '%s\n' "BEGIN;" \
  "INSERT INTO public.listing_paid_traffic_entries (organization_id, listing_code, code_key, canal, inicio, fim, visualizacoes, contatos, observacao) VALUES ('$ORG', '$COD', '$COD', 'meta', '2026-12-08', '2026-12-09', 1, 0, 'nota concorrente do ensaio');" \
  "\\echo A_PRONTO" >&3
for _ in $(seq 1 100); do grep -q -x A_PRONTO "$T/a.out" && break; sleep 0.1; done
if ! grep -q -x A_PRONTO "$T/a.out"; then falha "sessão A não abriu"; exec 3>&-; wait "$PID_A" || true; fim; fi
rc_b=0; $PB <"$RB" >"$T/b.out" 2>"$T/b.err" &
PID_B=$!
esperando=0
for _ in $(seq 1 100); do
  n=$(echo "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity s ON s.pid = l.pid WHERE NOT l.granted AND s.application_name = 'ensaio_rb_b' AND l.relation = 'public.listing_paid_traffic_entries'::regclass" | $P)
  if [ "$n" -ge 1 ]; then esperando=1; break; fi; sleep 0.1
done
echo "3b) sessão A gravou meta com observação SEM commit; rollback B esperando a trava da tabela: $([ "$esperando" = 1 ] && echo SIM || echo NAO)"
[ "$esperando" = 1 ] || falha "B não ficou esperando a trava"
printf '%s\n' "COMMIT;" >&3; exec 3>&-
rc_a=0; wait "$PID_A" || rc_a=$?
wait "$PID_B" || rc_b=$?
echo "   A COMMIT: rc=$rc_a; rollback B: rc=$rc_b; SQLSTATE $(sqlst "$T/b.err")"
[ "$rc_a" = 0 ] && [ ! -s "$T/a.err" ] || falha "sessão A falhou"
[ "$rc_b" -ne 0 ] && [ "$(sqlst "$T/b.err")" = P0001 ] || falha "rollback concorrente deveria recusar com P0001"
rc=0; NOTA=$(echo "SELECT count(*) FROM public.listing_paid_traffic_entries WHERE organization_id = '$ORG' AND observacao = 'nota concorrente do ensaio'" | $P 2>"$T/n.err") || rc=$?
[ "$rc" = 0 ] || NOTA=erro
echo "   nova conexão: observação de A preservada: $([ "$NOTA" = 1 ] && echo SIM || echo NAO)"
[ "$NOTA" = 1 ] || falha "observação concorrente perdida"
ok "$(fp)" "$FP1" "PÓS (nova conexão; catálogo intacto)"
[ "$falhas" = 0 ] || fim

# 4) sem dado novo -> rollback passa (apaga só a linha da fixture que tem observação)
echo "DELETE FROM public.listing_paid_traffic_entries WHERE organization_id = '$ORG' AND listing_code = '$COD' AND observacao = 'nota concorrente do ensaio';" | $P
rc=0; $P <"$RB" || rc=$?; echo "4) sem dado novo, rollback: rc=$rc"
[ "$rc" = 0 ] || falha "rollback deveria passar"
ok "$(fp)" "$FP0" "ANTES (nova conexão)"; echo "   $(cont)"

# 5) reaplica
$P <"$MIG"; echo "5) migration reaplicada: rc=0"
ok "$(fp)" "$FP1" "PÓS (nova conexão)"; echo "   $(cont)"
fim
