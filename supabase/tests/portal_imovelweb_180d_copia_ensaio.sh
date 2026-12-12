#!/usr/bin/env bash
# t_dc641893 (spec t_0bc8ce51 §12 F1): suíte do kit + ensaio com dado real numa CÓPIA DESCARTÁVEL do backup. NUNCA produção.
# Uso: DUMP=<backup .dump> bash supabase/tests/portal_imovelweb_180d_copia_ensaio.sh
# Cria o próprio contêiner (--network none, --memory 1g, rótulo max.cartao + token aleatório, sem volume nem porta),
# restaura com bootstrap Auth e reconciliação (copia_restaurar.sh), confere que portal_ingest/portal_mark_failed da cópia
# são os de produção (md5 do baseline), roda a suíte (31) e os dois controles pelo kit, grava o fingerprint inicial
# (portal_ingest + portal_mark_failed + políticas + colunas/constraints da tabela), roda o ensaio com dado real numa ÚNICA
# transação desfeita (CORPOS da migration/rollback sem BEGIN;/COMMIT;) e confere em NOVA conexão que o fingerprint voltou.
# Depois aplica a migration e o rollback de verdade NA CÓPIA (arquivos inteiros) e confere o fingerprint de novo.
#
# Veredito ÚNICO: só o trap de saída imprime a linha "ENSAIO: ...", uma vez. "ENSAIO: OK" exige rc=0 de todas as
# etapas E descarte confirmado do contêiner (docker rm + consulta do token vazia). Qualquer falha => "ENSAIO: FALHOU etapa=<x>".
# Controles com oráculo exato: sem migration = rc 1, TOTAL=31 ok=2 falhas=29 e os 29 rótulos esperados; sem rollback =
# rc 1 e só a linha do runner com SQLSTATE P0001.
# Saída: SÓ códigos e contagens validadas por padrão; texto de psql/pg_restore nunca é exibido.
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
M=supabase/migrations/20270415130000_portal_imovelweb_180d_total.sql
R=supabase/rollback/20270415130000_portal_imovelweb_180d_total.sql
S=supabase/tests/portal_imovelweb_180d
CARTAO=t_dc641893
TOKEN=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
[ "${#TOKEN}" = 16 ] || { echo "ENSAIO: FALHOU etapa=token"; exit 1; }
W=$(mktemp -d)
C=""
ETAPA=""
DESCARTADO=""
# Remove o contêiner desta execução e CONFIRMA (consulta pelo token vazia). Só marca DESCARTADO após a confirmação.
remover() {
  if [ -n "$C" ]; then docker rm -f "$C" > /dev/null 2>&1 || return 1; fi
  local resto; resto=$(docker ps -aq --filter "label=max.token=$TOKEN" 2> /dev/null) || return 1
  [ -z "$resto" ] || return 1
  C=""; DESCARTADO=1; }
# Único ponto que imprime o veredito.
finalizar() { local rc=$?; trap - EXIT
  set +e
  if [ -z "$DESCARTADO" ] && ! remover; then
    [ -n "$ETAPA" ] || ETAPA=limpeza
    [ "$rc" != 0 ] || rc=1
  fi
  rm -rf "$W"
  if [ "$rc" = 0 ] && [ -z "$ETAPA" ] && [ -n "$DESCARTADO" ]; then
    echo "limpeza=ok conteineres_do_token=0"
    echo "ENSAIO: OK"; exit 0
  fi
  echo "ENSAIO: FALHOU etapa=${ETAPA:-desconhecida}"; exit 1; }
trap finalizar EXIT
falha() { ETAPA=$1; exit 1; }
publicar() { local arq=$1 pad=$2 etapa=$3
  # Devolução 2: arquivo inteiro — sem NUL/CR e, se não vazio, terminado em newline (fragmento final reprova).
  if [ -s "$arq" ] && [ "$(tail -c 1 "$arq" | od -An -tx1 | tr -d ' \n')" != 0a ]; then falha "$etapa.saida_fragmento"; fi
  if tr -d '\000\r' < "$arq" | cmp -s - "$arq"; then :; else falha "$etapa.saida_fora_do_padrao"; fi
  if grep -v -E "^($pad)?$" "$arq" > /dev/null; then falha "$etapa.saida_fora_do_padrao"; fi
  awk -v p="^($pad)$" '$0 ~ p' "$arq"; }
q() { docker exec -i "$C" psql -X -qAt -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }
# Consulta auxiliar com validação dos DOIS canais antes de qualquer uso/publicação (devolução 1 do revisor):
# rc 0, stderr VAZIO (NOTICE/WARNING reprovam) e stdout = exatamente 1 linha casando com o padrão. Senão falha fechada
# sem ecoar nada do que veio. Uso: qv <var> <padrão ERE da linha inteira> <etapa> <sql>.
qv() { local _var=$1 _pad=$2 _etapa=$3 _sql=$4 _rc=0
  q -c "$_sql" > "$W/qv.out" 2> "$W/qv.err" || _rc=$?
  [ "$_rc" = 0 ] || falha "$_etapa"
  [ ! -s "$W/qv.err" ] || falha "$_etapa.stderr"
  # Devolução 2: valida o stdout INTEIRO, byte a byte. Sem NUL; termina em exatamente 1 newline; nenhum outro newline
  # (um fragmento final sem newline reprova); a linha casa com o padrão; e "linha+\n" reconstrói o arquivo idêntico.
  tr -d '\000' < "$W/qv.out" | cmp -s - "$W/qv.out" || falha "$_etapa.linhas"
  local _raw; _raw=$(cat "$W/qv.out"; printf .); _raw=${_raw%.}
  [[ $_raw == *$'\n' ]] || falha "$_etapa.linhas"
  local _l=${_raw%$'\n'}
  [[ $_l != *$'\n'* && $_l != *$'\r'* ]] || falha "$_etapa.linhas"
  printf '%s\n' "$_l" | cmp -s - "$W/qv.out" || falha "$_etapa.linhas"
  printf '%s\n' "$_l" | grep -qxE "$_pad" || falha "$_etapa.fora_do_padrao"
  printf -v "$_var" '%s' "$_l"; }

C=$(docker run -d --rm --pull never --network none --memory 1g --label "max.cartao=$CARTAO" --label "max.token=$TOKEN" \
      --name "pg-$CARTAO-$TOKEN" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_PASSWORD=apenas-lab \
      public.ecr.aws/supabase/postgres:17.6.1.165 2> "$W/e") || falha conteiner
for _ in $(seq 1 90); do docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 && break; sleep 1; done
sleep 3
docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 || falha conteiner_pronto

# 1. Restauração (guarda do alvo, bootstrap Auth, pg_restore, ACLs, reconciliação dump × cópia)
C=$C TOKEN=$TOKEN DUMP=$DUMP bash "$S"_copia_restaurar.sh > "$W/rest" 2> "$W/rest.err" || { publicar "$W/rest" 'restaurar=FALHOU etapa=[a-z_]+( rc=[0-9]+)?|[a-z_]+=[a-z0-9_]+( [a-z_]+=[0-9]+)*|reconciliar [a-z_]+ dump=[0-9]+ copia=[0-9]+' restaurar; falha restaurar; }
[ ! -s "$W/rest.err" ] || falha restaurar_stderr
publicar "$W/rest" 'guarda_alvo=ok|bootstrap_auth=ok|fks_auth_excluidas=[0-9]+ toc_total=[0-9]+ toc_usado=[0-9]+|pg_restore_rc=0 stderr_linhas=0|acl_rc=0 acl_entradas=[0-9]+ stderr_linhas=0|reconciliar [a-z_]+ dump=[0-9]+ copia=[0-9]+|restaurar=ok' restaurar
grep -qx 'restaurar=ok' "$W/rest" || falha restaurar_incompleto

# 2. Fidelidade: funções da cópia (backup) = md5 do baseline de produção = o que o rollback recria.
BASE=supabase/multiempresa/baseline/md5-funcoes-prod-2026-12-06.txt
for f in 'portal_ingest(uuid,text,date,text,jsonb,integer,timestamp with time zone)' 'portal_mark_failed(uuid,text,date,text)'; do
  MD5_PROD=$(awk -F'\t' -v f="$f" '$2==f {print $4}' "$BASE")
  qv MD5_COPIA '[0-9a-f]{32}' md5_copia "select md5(pg_get_functiondef('public.$f'::regprocedure))"
  [ -n "$MD5_PROD" ] && [ "$MD5_PROD" = "$MD5_COPIA" ] || falha md5_prod
done
echo "funcoes_md5_copia_igual_baseline_prod=sim (portal_ingest, portal_mark_failed)"

FP="select md5(pg_get_functiondef('public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure)) || '/' || 'public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure::oid || '/' || (select coalesce(proacl::text,'') || coalesce(proconfig::text,'') || prosecdef from pg_proc where oid='public.portal_ingest(uuid,text,date,text,jsonb,integer,timestamptz)'::regprocedure) || '/' || md5(pg_get_functiondef('public.portal_mark_failed(uuid,text,date,text)'::regprocedure)) || '/' || (select md5(string_agg(c.relname||'.'||p.polname||'|'||p.polcmd::text||'|'||p.polpermissive||'|'||p.polroles::text||'|'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''), E'\n' order by c.relname, p.polname)) from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid in ('public.portal_listing_snapshots'::regclass,'public.portal_collection_runs'::regclass)) || '/' || (select md5(string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull, ',' order by a.attnum)) from pg_attribute a where a.attrelid='public.portal_listing_snapshots'::regclass and a.attnum>0 and not a.attisdropped) || '/' || (select md5(string_agg(conname||':'||pg_get_constraintdef(oid), ',' order by conname)) from pg_constraint where conrelid='public.portal_listing_snapshots'::regclass) || '/' || (select count(*) from public.portal_listing_snapshots)"
FPPAD='[0-9a-f]{32}/[0-9]+/[^[:cntrl:]]+/[0-9a-f]{32}/[0-9a-f]{32}/[0-9a-f]{32}/[0-9a-f]{32}/[0-9]+'
qv FP0 "$FPPAD" fingerprint_inicial "$FP"
echo "fingerprint_inicial=$(printf %s "$FP0" | md5sum | cut -c1-12)"

# 3. Suíte do kit (31) e controles, cada um com ORÁCULO EXATO (não basta "saiu não zero").
export PSQL="docker exec -i $C psql -h localhost -U supabase_admin -d postgres"
kit() { local nome=$1 rc=0; shift; env "$@" bash supabase/tests/run-portal-imovelweb-180d.sh > "$W/kit-$nome" 2>&1 || rc=$?
  local tot; tot=$(grep -E '^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$' "$W/kit-$nome" | head -1 || true)
  echo "suite_$nome rc=$rc ${tot:-TOTAL=- (sem relatório)}"
  echo "$rc" > "$W/rc-$nome"; }
# Sem a migration, só os 2 rótulos que já valem hoje passam (rollback vazio = estado original; EXECUTE já negado).
grep -vE '^(#|$)' "$S.catalogo.txt" | grep -vxE 'rollback devolve tabela e função ao original|regra: EXECUTE negado a authenticated e anon' > "$W/falhas-esperadas"
[ "$(wc -l < "$W/falhas-esperadas")" = 29 ] || falha controle_oraculo
kit principal MODO=depois
[ "$(cat "$W/rc-principal")" = 0 ] || falha suite_principal
[ "$(grep -cE '^TOTAL=' "$W/kit-principal")" = 1 ] && grep -qx 'TOTAL=31 ok=31 falhas=0' "$W/kit-principal" \
  && grep -qx 'RESULTADO: OK (31/31)' "$W/kit-principal" && ! grep -q '^FALHA ' "$W/kit-principal" || falha suite_total

kit controle_sem_migration MODO=antes
[ "$(cat "$W/rc-controle_sem_migration")" = 1 ] || falha controle_sem_migration_rc
[ "$(grep -cE '^TOTAL=' "$W/kit-controle_sem_migration")" = 1 ] \
  && grep -qx 'TOTAL=31 ok=2 falhas=29' "$W/kit-controle_sem_migration" \
  && grep -qx 'RESULTADO: FALHOU (esperado TOTAL=31 ok=31 falhas=0; veio TOTAL=31 ok=2 falhas=29)' "$W/kit-controle_sem_migration" \
  || falha controle_sem_migration_total
sed -n 's/^FALHA //p' "$W/kit-controle_sem_migration" > "$W/falhas-vistas"
cmp -s "$W/falhas-esperadas" "$W/falhas-vistas" || falha controle_sem_migration_rotulos
[ "$(grep -c '^ok    ' "$W/kit-controle_sem_migration")" = 2 ] || falha controle_sem_migration_oks
echo "controle_sem_migration_rotulos_esperados=29 conferidos=sim"

kit controle_sem_rollback MODO=sem_rollback
[ "$(cat "$W/rc-controle_sem_rollback")" = 1 ] || falha controle_sem_rollback_rc
printf 'RESULTADO: FALHOU (psql saiu com código 3; SQLSTATE P0001)\n' > "$W/sem-rollback-esperado"
cmp -s "$W/sem-rollback-esperado" "$W/kit-controle_sem_rollback" || falha controle_sem_rollback_sqlstate
echo "controle_sem_rollback_sqlstate=P0001 conferido=sim"

qv FPK "$FPPAD" fingerprint_apos_kit "$FP"
[ "$FPK" = "$FP0" ] || falha fingerprint_apos_kit

# 4. Ensaio com dado real numa ÚNICA transação desfeita (corpos sem BEGIN;/COMMIT;)
corpo() { local src=$1 dst=$2
  [ "$(grep -cxE 'BEGIN;' "$src")" = 1 ] && [ "$(grep -cxE 'COMMIT;' "$src")" = 1 ] || falha "corpo_${dst}_controle_transacao"
  grep -vxE '(BEGIN|COMMIT);' "$src" > "$W/$dst.sql"
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;' "$W/$dst.sql"; then falha "corpo_${dst}_sobrou_transacao"; fi
  echo "corpo_$dst begin_removidos=1 commit_removidos=1"
  docker cp -q "$W/$dst.sql" "$C:/tmp/$dst.sql" 2> "$W/e" || falha "corpo_${dst}_copia"; }
corpo "$M" mig_corpo
corpo "$R" rb_corpo
q -v mig_corpo=/tmp/mig_corpo.sql -v rb_corpo=/tmp/rb_corpo.sql < "${S}_dado_real.sql" > "$W/eq" 2> "$W/eq.err" || falha dado_real
[ ! -s "$W/eq.err" ] || falha dado_real_stderr
publicar "$W/eq" 'linhas antes=[0-9]+ depois_migration=[0-9]+ depois_rollback=[0-9]+|migration linhas_antigas_com_coluna_nova=[0-9]+ trinta_dias_iguais=(true|false) ingest_mesmo_oid=(true|false) ingest_corpo_mudou=(true|false)|semana_real orgs=[0-9]+ linhas=[0-9]+ com_erro=[0-9]+ regravada_30d_igual=(true|false) colunas_novas_nulas=[0-9]+ coletas_iguais=(true|false)|rollback colunas_novas=[0-9]+ trinta_dias_iguais=(true|false) ingest_md5_igual_antes=(true|false) ingest_mesmo_oid=(true|false)|veredito=(ok|falha)' dado_real
[ "$(grep -c '^veredito=' "$W/eq")" = 1 ] && grep -qx 'veredito=ok' "$W/eq" || falha dado_real_veredito
# Conferência independente do veredito do SQL.
awk '
  /^linhas / { split($2,a,"="); split($3,b,"="); split($4,c,"="); if (a[2] < 1 || a[2] != b[2] || a[2] != c[2]) bad = "linhas"; n1++ }
  /^migration / { if ($2 != "linhas_antigas_com_coluna_nova=0" || $3 != "trinta_dias_iguais=true" || $4 != "ingest_mesmo_oid=true" || $5 != "ingest_corpo_mudou=true") bad = "migration"; n2++ }
  /^semana_real / { split($3,l,"="); split($6,z,"=");
    if (l[2] < 1 || $5 != "regravada_30d_igual=true" || z[2] != l[2] || $7 != "coletas_iguais=true") bad = "semana_real"; n3++ }
  /^rollback / { if ($2 != "colunas_novas=0" || $3 != "trinta_dias_iguais=true" || $4 != "ingest_md5_igual_antes=true" || $5 != "ingest_mesmo_oid=true") bad = "rollback"; n4++ }
  END { if (n1 != 1 || n2 != 1 || n3 != 1 || n4 != 1) bad = "contagem"; if (bad != "") { print bad; exit 1 } }' "$W/eq" > "$W/celulas" 2>&1 \
  || falha "dado_real_conferencia.$(head -c 40 "$W/celulas" | tr -cd 'a-z_')"
echo "dado_real_conferido=sim veredito_sql=ok"
qv FP1 "$FPPAD" fingerprint_nova_conexao "$FP"
echo "fingerprint_nova_conexao_apos_ensaio=$(printf %s "$FP1" | md5sum | cut -c1-12) igual_inicial=$([ "$FP1" = "$FP0" ] && echo sim || echo nao)"
[ "$FP1" = "$FP0" ] || falha fingerprint_apos_ensaio

# 5. Aplica a migration NA CÓPIA (arquivo inteiro), confere efeito, aplica o rollback e confere o fingerprint.
q < "$M" > /dev/null 2> "$W/e" || falha aplicar_migration
[ ! -s "$W/e" ] || falha aplicar_migration_stderr
qv FPM "$FPPAD" fingerprint_migration "$FP"
[ -n "$FPM" ] && [ "$FPM" != "$FP0" ] || falha migration_sem_efeito
# Valor conferido (exatamente 10, stderr vazio) ANTES de ser publicado.
qv NC '10' colunas_novas "select count(*) from information_schema.columns where table_schema='public' and table_name='portal_listing_snapshots' and column_name in ('views_180d','impressions_180d','contacts_180d','window_180_from','window_180_to','error_180d','views_total','impressions_total','contacts_total','error_total') and is_nullable='YES' and column_default is null"
echo "migration_aplicada_na_copia colunas_novas_anulaveis_sem_default=$NC"
q < "$R" > /dev/null 2> "$W/e" || falha aplicar_rollback
[ ! -s "$W/e" ] || falha aplicar_rollback_stderr
qv FP2 "$FPPAD" fingerprint_rollback "$FP"
echo "fingerprint_apos_rollback_operacional=$(printf %s "$FP2" | md5sum | cut -c1-12) igual_inicial=$([ "$FP2" = "$FP0" ] && echo sim || echo nao)"
[ "$FP2" = "$FP0" ] || falha fingerprint_rollback_operacional

# 6. Descarte confirmado (o trap imprime o veredito único; não consulta de novo depois da confirmação).
remover || falha limpeza
exit 0
