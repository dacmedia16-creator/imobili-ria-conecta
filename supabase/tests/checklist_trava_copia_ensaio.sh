#!/usr/bin/env bash
# t_9e3e573d (SPEC t_10b53014 §6 F1): suíte do kit + controles + ensaio com dado real + rollback operacional numa
# CÓPIA DESCARTÁVEL do backup de produção. NUNCA produção. Modelo: dados_pagamento_juridico_copia_ensaio.sh (t_419563a9).
# Uso: DUMP=<backup .dump> bash supabase/tests/checklist_trava_copia_ensaio.sh
#   (pesado? não: só psql/pg_restore num contêiner de 1 GB; sem build nem navegador.)
# Etapas (falha fechada em todas; saída SÓ de códigos e contagens validados por padrão):
#   1. Cria o próprio contêiner (--network none, --memory 1g, rótulos max.cartao + token aleatório, sem volume/porta)
#      e restaura o backup (checklist_trava_copia_restaurar.sh: guarda do alvo, bootstrap Auth, reconciliação).
#   2. Fingerprint inicial (gatilhos + políticas de owner_feedback_action_done, funções da trava, md5 das marcações).
#   3. Suíte do kit (29) e 3 controles com ORÁCULO EXATO: versão anterior = 27/29; sem migration = 17/29 e os 12
#      rótulos esperados; sem rollback = rc 1 e só a linha do runner com SQLSTATE P0001. Fingerprint igual depois.
#   4. Dado real numa ÚNICA transação desfeita: CORPO da migration (BEGIN;/COMMIT; removidos e contados) +
#      checklist_trava_dado_real.sql + ROLLBACK. Confere: apagar/inserir em código travado = e=42501, em código livre
#      = n=1, marcações iguais. Em NOVA conexão, o fingerprint voltou ao inicial.
#   5. Rollback operacional na cópia (arquivos inteiros, com COMMIT): aplica -> reverte -> aplica -> reverte, com o
#      fingerprint conferido a cada passo (aplicada = mesmo valor nas duas vezes; revertida = inicial).
#   6. Descarte confirmado do contêiner. Veredito ÚNICO ("ENSAIO: OK" / "ENSAIO: FALHOU etapa=<x>") impresso pelo trap.
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
M=supabase/migrations/20270424120000_checklist_trava_captacao_ativa.sql
R=supabase/rollback/20270424120000_checklist_trava_captacao_ativa.sql
S=supabase/tests/checklist_trava
CARTAO=t_9e3e573d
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
# Publica só se TODAS as linhas casarem o padrão (senão falha sem exibir nada).
publicar() { local arq=$1 pad=$2 etapa=$3
  if grep -v -E "^($pad)?$" "$arq" > /dev/null; then falha "$etapa.saida_fora_do_padrao"; fi
  awk -v p="^($pad)$" '$0 ~ p' "$arq"; }
q() { docker exec -i "$C" psql -X -qAt -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

# 1. Contêiner + restauração
C=$(docker run -d --rm --pull never --network none --memory 1g --label "max.cartao=$CARTAO" --label "max.token=$TOKEN" \
      --name "pg-$CARTAO-$TOKEN" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_PASSWORD=apenas-lab \
      public.ecr.aws/supabase/postgres:17.6.1.165 2> "$W/e") || falha conteiner
for _ in $(seq 1 90); do docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 && break; sleep 1; done
sleep 3
docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 || falha conteiner_pronto
C=$C TOKEN=$TOKEN DUMP=$DUMP bash "$S"_copia_restaurar.sh > "$W/rest" 2> "$W/rest.err" || { publicar "$W/rest" 'restaurar=FALHOU etapa=[a-z_]+( rc=[0-9]+)?|[a-z_]+=[a-z0-9_]+( [a-z_]+=[0-9]+)*|reconciliar [a-z_]+ dump=[0-9]+ copia=[0-9]+' restaurar; falha restaurar; }
[ ! -s "$W/rest.err" ] || falha restaurar_stderr
publicar "$W/rest" 'guarda_alvo=ok|bootstrap_auth=ok|fks_auth_excluidas=[0-9]+ toc_total=[0-9]+ toc_usado=[0-9]+|pg_restore_rc=0 stderr_linhas=0|acl_rc=0 acl_entradas=[0-9]+ stderr_linhas=0|reconciliar [a-z_]+ dump=[0-9]+ copia=[0-9]+|restaurar=ok' restaurar
grep -qx 'restaurar=ok' "$W/rest" || falha restaurar_incompleto

# 2. Fingerprint: gatilhos + políticas da tabela | funções da trava | md5 das marcações (nunca exibido, só o md5 curto).
FP="select (select md5(coalesce(string_agg(t.tgname||'|'||pg_get_triggerdef(t.oid), E'\n' order by t.tgname),'')) from pg_trigger t where t.tgrelid='public.owner_feedback_action_done'::regclass and not t.tgisinternal)
  ||'/'||(select md5(coalesce(string_agg(p.polname||'|'||p.polcmd::text||'|'||p.polpermissive||'|'||p.polroles::text||'|'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''), E'\n' order by p.polname),'')) from pg_policy p where p.polrelid='public.owner_feedback_action_done'::regclass)
  ||'/'||(select coalesce(md5(string_agg(p.oid::regprocedure::text||'|'||md5(pg_get_functiondef(p.oid))||'|'||coalesce(p.proacl::text,''), E'\n' order by p.oid::regprocedure::text)),'sem_funcoes') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('owner_feedback_checklist_travado','owner_feedback_done_trava','owner_feedback_actions_trava'))
  ||'/'||(select md5(coalesce(string_agg(t.tgname||'|'||pg_get_triggerdef(t.oid), E'\n' order by t.tgname),'')) from pg_trigger t where t.tgrelid='public.owner_feedback_actions'::regclass and not t.tgisinternal)
  ||'/'||(select count(*)||':'||md5(coalesce(string_agg(a.id::text||a.organization_id::text||a.list||a.active::text, ',' order by a.id),'')) from public.owner_feedback_actions a)
  ||'/'||(select count(*)||':'||md5(coalesce(string_agg(d.id::text||d.action_id::text||d.listing_code||d.done_at::text, ',' order by d.id),'')) from public.owner_feedback_action_done d)"
fp() { q -c "$FP" 2> "$W/e"; }
curto() { printf %s "$1" | md5sum | cut -c1-12; }
FP0=$(fp) || falha fingerprint_inicial
[ -n "$FP0" ] || falha fingerprint_inicial_vazio
case "$FP0" in */sem_funcoes/*) ;; *) falha fingerprint_inicial_ja_tem_trava ;; esac
echo "fingerprint_inicial=$(curto "$FP0") funcoes_da_trava=0"

# 3. Suíte do kit (29) e controles com oráculo exato
export PSQL="docker exec -i $C psql -h localhost -U supabase_admin -d postgres"
kit() { local nome=$1 rc=0; shift; env "$@" bash supabase/tests/run-checklist-trava.sh > "$W/kit-$nome" 2>&1 || rc=$?
  local tot; tot=$(grep -E '^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$' "$W/kit-$nome" | head -1) || tot=""
  echo "suite_$nome rc=$rc ${tot:-TOTAL=- (sem relatório)}"
  echo "$rc" > "$W/rc-$nome"; }
printf '%s\n' \
  'ativa: corretor inserir negado (42501, contagem igual)' \
  'ativa: corretor apagar negado (42501, contagem igual)' \
  'ativa: gestor inserir negado (42501, contagem igual)' \
  'ativa: gestor apagar negado (42501, contagem igual)' \
  'ativa: admin inserir negado (42501, contagem igual)' \
  'ativa: admin apagar negado (42501, contagem igual)' \
  'ativa: service_role inserir negado (42501, contagem igual)' \
  'ativa: service_role apagar negado (42501, contagem igual)' \
  'ativa: service_role atualizar negado (42501, marcação igual)' \
  'codigo antigo trocado de captacao ativa bloqueia' \
  'link aguardando_gestor de captacao ativa bloqueia' \
  'outra imobiliaria: mesma chave nao e afetada' > "$W/falhas-esperadas"
printf '%s\n' \
  'ativa: admin apagar negado (42501, contagem igual)' \
  'ativa: service_role apagar negado (42501, contagem igual)' > "$W/falhas-esperadas-v1"
kit principal MODO=depois
[ "$(cat "$W/rc-principal")" = 0 ] || falha suite_principal
[ "$(grep -cE '^TOTAL=' "$W/kit-principal")" = 1 ] && grep -qx 'TOTAL=29 ok=29 falhas=0' "$W/kit-principal" \
  && grep -qx 'RESULTADO: OK (29/29)' "$W/kit-principal" && ! grep -q '^FALHA ' "$W/kit-principal" \
  && [ "$(grep -c '^ok    ' "$W/kit-principal")" = 29 ] || falha suite_total
kit controle_sem_migration MODO=antes
[ "$(cat "$W/rc-controle_sem_migration")" = 1 ] || falha controle_sem_migration_rc
[ "$(grep -cE '^TOTAL=' "$W/kit-controle_sem_migration")" = 1 ] \
  && grep -qx 'TOTAL=29 ok=17 falhas=12' "$W/kit-controle_sem_migration" \
  && grep -qx 'RESULTADO: FALHOU (esperado TOTAL=29 ok=29 falhas=0; veio TOTAL=29 ok=17 falhas=12)' "$W/kit-controle_sem_migration" \
  || falha controle_sem_migration_total
sed -n 's/^FALHA //p' "$W/kit-controle_sem_migration" > "$W/falhas-vistas"
cmp -s "$W/falhas-esperadas" "$W/falhas-vistas" || falha controle_sem_migration_rotulos
[ "$(grep -c '^ok    ' "$W/kit-controle_sem_migration")" = 17 ] || falha controle_sem_migration_oks
echo "controle_sem_migration_rotulos_esperados=12 conferidos=sim"
# Regressão da devolução 1: migration do HEAD 4dc5a173 (sem o gatilho do catálogo) reprova só as 2 células da cascata.
kit controle_migration_v1 MODO=migration_v1
[ "$(cat "$W/rc-controle_migration_v1")" = 1 ] || falha controle_migration_v1_rc
[ "$(grep -cE '^TOTAL=' "$W/kit-controle_migration_v1")" = 1 ] \
  && grep -qx 'TOTAL=29 ok=27 falhas=2' "$W/kit-controle_migration_v1" || falha controle_migration_v1_total
sed -n 's/^FALHA //p' "$W/kit-controle_migration_v1" > "$W/falhas-vistas-v1"
cmp -s "$W/falhas-esperadas-v1" "$W/falhas-vistas-v1" || falha controle_migration_v1_rotulos
echo "controle_migration_v1_rotulos_esperados=2 conferidos=sim"
kit controle_sem_rollback MODO=sem_rollback
[ "$(cat "$W/rc-controle_sem_rollback")" = 1 ] || falha controle_sem_rollback_rc
printf 'RESULTADO: FALHOU (psql saiu com código 3; SQLSTATE P0001)\n' > "$W/sem-rollback-esperado"
cmp -s "$W/sem-rollback-esperado" "$W/kit-controle_sem_rollback" || falha controle_sem_rollback_sqlstate
echo "controle_sem_rollback_sqlstate=P0001 conferido=sim"
FPK=$(fp) || falha fingerprint_apos_kit
[ "$FPK" = "$FP0" ] || falha fingerprint_apos_kit
echo "fingerprint_apos_suite_e_controles=$(curto "$FPK") igual_inicial=sim"

# 4. Dado real numa ÚNICA transação desfeita (CORPO da migration, sem BEGIN;/COMMIT;)
corpo() { local src=$1 dst=$2
  [ "$(grep -cxE 'BEGIN;' "$src")" = 1 ] && [ "$(grep -cxE 'COMMIT;' "$src")" = 1 ] || falha "corpo_${dst}_controle_transacao"
  grep -vxE '(BEGIN|COMMIT);' "$src" > "$W/$dst.sql"
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;' "$W/$dst.sql"; then falha "corpo_${dst}_sobrou_transacao"; fi
  echo "corpo_$dst begin_removidos=1 commit_removidos=1"; }
corpo "$M" mig_corpo
{ echo "BEGIN;"; echo "SET client_min_messages = warning;"; cat "$W/mig_corpo.sql" "${S}_dado_real.sql"; echo "ROLLBACK;"; } \
  | q -v VERBOSITY=sqlstate > "$W/eq" 2> "$W/eq.err" || falha dado_real
[ ! -s "$W/eq.err" ] || falha dado_real_stderr
publicar "$W/eq" 'dado_real marcas_total=[0-9]+|dado_real marcas_checklist=[0-9]+ marcas_checklist_travadas=[0-9]+ marcas_marketing_em_codigo_travado=[0-9]+|dado_real codigos_com_checklist=[0-9]+ codigos_travados=[0-9]+|dado_real alvo_(livre|travado)=(sim|sem_acao_livre)|dado_real (livre|travado)_(apagar|inserir)=(n=[0-9]+|e=[0-9A-Z]{5}|pulado)|dado_real marcas_iguais_na_transacao=(sim|nao)' dado_real
for l in 'dado_real alvo_livre=sim' 'dado_real alvo_travado=sim' 'dado_real travado_apagar=e=42501' \
         'dado_real travado_inserir=e=42501' 'dado_real livre_apagar=n=1' 'dado_real livre_inserir=n=1' \
         'dado_real marcas_iguais_na_transacao=sim'; do
  [ "$(grep -cxF "$l" "$W/eq")" = 1 ] || falha "dado_real_oraculo"
done
# 10 linhas: total, por lista, códigos, 2 alvos, 2 apagar, 2 inserir, marcações iguais.
[ "$(grep -c '^dado_real ' "$W/eq")" = 10 ] || falha dado_real_linhas
echo "dado_real_oraculos=7 conferidos=sim"
FP1=$(fp) || falha fingerprint_nova_conexao
echo "fingerprint_nova_conexao_apos_dado_real=$(curto "$FP1") igual_inicial=$([ "$FP1" = "$FP0" ] && echo sim || echo nao)"
[ "$FP1" = "$FP0" ] || falha fingerprint_apos_dado_real

# 4b. Roteiro de produção (checklist_trava_roteiro_producao.sql) exatamente como o MAX Tecnologia vai rodar: o corpo
#     embutido tem de ser o da migration byte a byte; com login de ensaio NÃO isento (membro de postgres) prova os dois
#     estados; com sessão isenta (postgres) para na 1ª instrução com P0001 sem escrever. Fingerprint igual.
RT=supabase/tests/checklist_trava_roteiro_producao.sql
awk '/^-- >>> CORPO DA MIGRATION/{on=1; next} /^-- <<< FIM DO CORPO DA MIGRATION/{on=0} on' "$RT" > "$W/rot_corpo.sql"
cmp -s "$W/rot_corpo.sql" "$W/mig_corpo.sql" || falha roteiro_corpo_diferente_da_migration
[ "$(grep -ciE '^[[:space:]]*(BEGIN|START TRANSACTION)[[:space:]]*;' "$RT")" = 1 ] \
  && [ "$(grep -ciE '^[[:space:]]*COMMIT[[:space:]]*;|^END( WORK| TRANSACTION)?[[:space:]]*;' "$RT")" = 0 ] \
  && [ "$(grep -ciE '^[[:space:]]*ROLLBACK[[:space:]]*;' "$RT")" = 1 ] && [ "$(tail -n 1 "$RT")" = 'ROLLBACK;' ] \
  || falha roteiro_delimitadores
echo "roteiro corpo_igual_migration=sim begin=1 commit=0 rollback_final=1"
q -c "CREATE ROLE ensaio_t9e3 LOGIN; GRANT postgres TO ensaio_t9e3;" > /dev/null 2> "$W/e" || falha roteiro_login
docker exec -i "$C" psql -X -qAt -h localhost -U ensaio_t9e3 -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate \
  < "$RT" > "$W/rot" 2> "$W/rot.err" || falha roteiro_execucao
[ ! -s "$W/rot.err" ] || falha roteiro_stderr
padrao='^roteiro ativa_inserir=42501 ativa_apagar=42501 ativa_atualizar=42501 rascunho_inserir=1 rascunho_apagar=1 antes=([1-9][0-9]*) depois=([1-9][0-9]*) vinculo_temporario=[01]$'
linha=$(<"$W/rot")
[[ $linha =~ $padrao ]] && [ "${BASH_REMATCH[1]}" = "${BASH_REMATCH[2]}" ] || falha roteiro_oraculo
printf '%s\n' "$linha" > "$W/esperado"
cmp -s "$W/esperado" "$W/rot" || falha roteiro_linhas
printf '%s\n' "$linha"
RC=0; docker exec -i "$C" psql -X -qAt -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate \
  < "$RT" > "$W/rot2" 2> "$W/rot2.err" || RC=$?
[ "$RC" = 3 ] && [ ! -s "$W/rot2" ] && [ "$(cat "$W/rot2.err")" = 'ERROR:  P0001' ] || falha roteiro_sessao_isenta_nao_recusada
echo "roteiro sessao_isenta_recusada=sim sqlstate=P0001 linhas=0"
q -c "DROP ROLE ensaio_t9e3;" > /dev/null 2> "$W/e" || falha roteiro_login_remover
FP2=$(fp) || falha fingerprint_apos_roteiro
echo "fingerprint_nova_conexao_apos_roteiro=$(curto "$FP2") igual_inicial=$([ "$FP2" = "$FP0" ] && echo sim || echo nao)"
[ "$FP2" = "$FP0" ] || falha fingerprint_apos_roteiro

# 5. Rollback operacional (arquivos inteiros, com COMMIT): aplica -> reverte -> aplica -> reverte
passo() { local nome=$1 arq=$2
  q -c "SET client_min_messages = warning;" -f /dev/stdin < "$arq" > /dev/null 2> "$W/e" || falha "rollback_op_$nome"
  [ ! -s "$W/e" ] || falha "rollback_op_${nome}_stderr"; }
passo aplica1 "$M"; FPA1=$(fp) || falha fp_aplica1
passo reverte1 "$R"; FPR1=$(fp) || falha fp_reverte1
passo aplica2 "$M"; FPA2=$(fp) || falha fp_aplica2
passo reverte2 "$R"; FPR2=$(fp) || falha fp_reverte2
case "$FPA1" in */sem_funcoes/*) falha rollback_op_aplica_sem_funcoes ;; esac
echo "rollback_op aplica1=$(curto "$FPA1") reverte1=$(curto "$FPR1") aplica2=$(curto "$FPA2") reverte2=$(curto "$FPR2") inicial=$(curto "$FP0")"
[ "$FPA1" != "$FP0" ] && [ "$FPA1" = "$FPA2" ] && [ "$FPR1" = "$FP0" ] && [ "$FPR2" = "$FP0" ] || falha rollback_op_fingerprint
echo "rollback_op aplicada_igual_nas_2_vezes=sim revertida_igual_inicial=sim marcacoes_iguais=sim"

# 6. Descarte confirmado (o trap imprime o veredito único)
remover || falha limpeza
exit 0
