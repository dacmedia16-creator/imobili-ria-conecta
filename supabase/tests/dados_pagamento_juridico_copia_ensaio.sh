#!/usr/bin/env bash
# t_419563a9 (spec t_e86e5e32 §8.1–§8.2): suíte do kit + ensaio com dado real numa CÓPIA DESCARTÁVEL do backup. NUNCA produção.
# Uso: DUMP=<backup .dump> bash supabase/tests/dados_pagamento_juridico_copia_ensaio.sh
# Cria o próprio contêiner (--network none, --memory 1g, rótulo max.cartao + token aleatório, sem volume nem porta),
# restaura com bootstrap Auth e reconciliação (copia_restaurar.sh), roda a suíte (47) e os dois controles pelo kit,
# grava o fingerprint inicial (políticas das 2 tabelas + RPC), roda o ensaio com dado real numa ÚNICA transação desfeita
# (CORPOS da migration/rollback sem BEGIN;/COMMIT;) e confere em NOVA conexão que o fingerprint voltou ao inicial.
#
# Veredito ÚNICO: só o trap de saída imprime a linha "ENSAIO: ...", uma vez. "ENSAIO: OK" exige rc=0 de todas as
# etapas E descarte confirmado do contêiner (docker rm + consulta do token vazia). Depois do descarte confirmado não
# há nova consulta. Qualquer falha (inclusive de infraestrutura nos controles) => "ENSAIO: FALHOU etapa=<x>", rc=1.
# Controles com oráculo exato: sem migration = rc 1, TOTAL=47 ok=42 falhas=5 e os 5 rótulos esperados; sem rollback =
# rc 1 e só a linha do runner com SQLSTATE P0001. Ensaio: exatamente 9 medições (antes/depois/rollback × juridico/
# gestor/team_leader), sem ausência nem duplicata, conferidas aqui também (além do veredito do SQL).
# Saída: SÓ códigos e contagens validadas por padrão; texto de psql/pg_restore nunca é exibido.
# Autoteste (docker simulado, sem banco): bash supabase/tests/dados_pagamento_juridico_copia_ensaio_autoteste.sh
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
M=supabase/migrations/20270417120000_juridico_dados_pagamento_completo.sql
R=supabase/rollback/20270417120000_juridico_dados_pagamento_completo.sql
S=supabase/tests/dados_pagamento_juridico
CARTAO=t_419563a9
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
  if grep -v -E "^($pad)?$" "$arq" > /dev/null; then falha "$etapa.saida_fora_do_padrao"; fi
  awk -v p="^($pad)$" '$0 ~ p' "$arq"; }
q() { docker exec -i "$C" psql -X -qAt -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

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

# 2. Fidelidade: RPC da cópia (produção do backup) = md5 do baseline de produção = o que o rollback recria.
MD5_PROD=$(awk -F'\t' '$2=="venda_dados_pagamento(uuid)" {print $4}' supabase/multiempresa/baseline/md5-funcoes-prod-2026-12-06.txt)
MD5_COPIA=$(q -c "select md5(pg_get_functiondef('public.venda_dados_pagamento(uuid)'::regprocedure))" 2> "$W/e") || falha md5_copia
echo "rpc_md5_copia_igual_baseline_prod=$([ -n "$MD5_PROD" ] && [ "$MD5_PROD" = "$MD5_COPIA" ] && echo sim || echo nao)"
[ -n "$MD5_PROD" ] && [ "$MD5_PROD" = "$MD5_COPIA" ] || falha md5_prod

FP="select md5(string_agg(p.polrelid::regclass::text||'|'||p.polname||'|'||p.polcmd::text||'|'||p.polpermissive||'|'||p.polroles::text||'|'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''), E'\n' order by p.polrelid::regclass::text, p.polname)) || '/' || md5(pg_get_functiondef('public.venda_dados_pagamento(uuid)'::regprocedure)) || '/' || coalesce((select proacl::text from pg_proc where oid='public.venda_dados_pagamento(uuid)'::regprocedure),'') from pg_policy p where p.polrelid in ('public.corretor_dados_pagamento'::regclass,'public.sale_dados_pagamento'::regclass)"
FP0=$(q -c "$FP" 2> "$W/e") || falha fingerprint_inicial
[ -n "$FP0" ] || falha fingerprint_inicial_vazio
echo "fingerprint_inicial=$(printf %s "$FP0" | md5sum | cut -c1-12)"

# 3. Suíte do kit (47) e controles, cada um com ORÁCULO EXATO (não basta "saiu não zero").
export PSQL="docker exec -i $C psql -h localhost -U supabase_admin -d postgres"
kit() { local nome=$1 rc=0; shift; env "$@" bash supabase/tests/run-dados-pagamento-juridico.sh > "$W/kit-$nome" 2>&1 || rc=$?
  local tot; tot=$(grep -E '^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$' "$W/kit-$nome" | head -1 || true)
  echo "suite_$nome rc=$rc ${tot:-TOTAL=- (sem relatório)}"
  echo "$rc" > "$W/rc-$nome"; }
# Rótulos que DEVEM falhar sem a migration (casos novos do jurídico), na ordem do catálogo.
cat > "$W/falhas-esperadas" <<'EOF'
cdp ver: juridico (completo, todos da org)
cdp ver: juridico de OUTRA org (0)
sdp ver: juridico (venda liberada)
sdp ver: juridico em venda rascunho (0)
rpc: juridico completo
EOF
kit principal MODO=depois
[ "$(cat "$W/rc-principal")" = 0 ] || falha suite_principal
[ "$(grep -cE '^TOTAL=' "$W/kit-principal")" = 1 ] && grep -qx 'TOTAL=47 ok=47 falhas=0' "$W/kit-principal" \
  && grep -qx 'RESULTADO: OK (47/47)' "$W/kit-principal" && ! grep -q '^FALHA ' "$W/kit-principal" || falha suite_total

kit controle_sem_migration MODO=antes
[ "$(cat "$W/rc-controle_sem_migration")" = 1 ] || falha controle_sem_migration_rc
[ "$(grep -cE '^TOTAL=' "$W/kit-controle_sem_migration")" = 1 ] \
  && grep -qx 'TOTAL=47 ok=42 falhas=5' "$W/kit-controle_sem_migration" \
  && grep -qx 'RESULTADO: FALHOU (esperado TOTAL=47 ok=47 falhas=0; veio TOTAL=47 ok=42 falhas=5)' "$W/kit-controle_sem_migration" \
  || falha controle_sem_migration_total
sed -n 's/^FALHA //p' "$W/kit-controle_sem_migration" > "$W/falhas-vistas"
cmp -s "$W/falhas-esperadas" "$W/falhas-vistas" || falha controle_sem_migration_rotulos
[ "$(grep -c '^ok    ' "$W/kit-controle_sem_migration")" = 42 ] || falha controle_sem_migration_oks
echo "controle_sem_migration_rotulos_esperados=5 conferidos=sim"

kit controle_sem_rollback MODO=sem_rollback
[ "$(cat "$W/rc-controle_sem_rollback")" = 1 ] || falha controle_sem_rollback_rc
printf 'RESULTADO: FALHOU (psql saiu com código 3; SQLSTATE P0001)\n' > "$W/sem-rollback-esperado"
cmp -s "$W/sem-rollback-esperado" "$W/kit-controle_sem_rollback" || falha controle_sem_rollback_sqlstate
echo "controle_sem_rollback_sqlstate=P0001 conferido=sim"

FPK=$(q -c "$FP" 2> "$W/e") || falha fingerprint_apos_kit
[ "$FPK" = "$FP0" ] || falha fingerprint_apos_kit

# 4. Ensaio com dado real numa ÚNICA transação desfeita (corpos sem BEGIN;/COMMIT;)
corpo() { local src=$1 dst=$2
  [ "$(grep -cxE 'BEGIN;' "$src")" = 1 ] && [ "$(grep -cxE 'COMMIT;' "$src")" = 1 ] || falha "corpo_${dst}_controle_transacao"
  grep -vxE '(BEGIN|COMMIT);' "$src" > "$W/$dst.sql"
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$W/$dst.sql"; then falha "corpo_${dst}_sobrou_transacao"; fi
  echo "corpo_$dst begin_removidos=1 commit_removidos=1"
  docker cp -q "$W/$dst.sql" "$C:/tmp/$dst.sql" 2> "$W/e" || falha "corpo_${dst}_copia"; }
corpo "$M" mig_corpo
corpo "$R" rb_corpo
q -v mig_corpo=/tmp/mig_corpo.sql -v rb_corpo=/tmp/rb_corpo.sql < "${S}_dado_real.sql" > "$W/eq" 2> "$W/eq.err" || falha dado_real
[ ! -s "$W/eq.err" ] || falha dado_real_stderr
publicar "$W/eq" 'selecionados=[0-9]+ papeis=[a-z_,]+|cadastros_org_total=[0-9]+|rpc_com_juridico_(depois|rollback)=(true|false)|(antes|depois|rollback) (juridico|gestor|team_leader) cadastros_visiveis=[0-9]+ vendas_testadas=[0-9]+ rpc_linhas=[0-9]+ rpc_completo=[0-9]+ rpc_completo_proprio=[0-9]+ rpc_erros=[0-9]+|veredito=(ok|falha)' dado_real
grep -qx 'selecionados=3 papeis=gestor,juridico,team_leader' "$W/eq" || falha dado_real_papeis
grep -qx 'rpc_com_juridico_depois=true' "$W/eq" && grep -qx 'rpc_com_juridico_rollback=false' "$W/eq" || falha dado_real_corpo
[ "$(grep -c '^veredito=' "$W/eq")" = 1 ] && grep -qx 'veredito=ok' "$W/eq" || falha dado_real_veredito
# Conferência independente das 9 células (fase × papel): presença única de cada uma e as mesmas regras do veredito.
awk '
  /^cadastros_org_total=/ { split($0, t, "="); tot = t[2] + 0; ntot++; next }
  /^(antes|depois|rollback) (juridico|gestor|team_leader) / {
    k = $1 " " $2; n[k]++
    for (i = 3; i <= NF; i++) { split($i, kv, "="); v[k, kv[1]] = kv[2] + 0 }
  }
  END {
    split("antes depois rollback", F, " "); split("juridico gestor team_leader", P, " ")
    for (a = 1; a <= 3; a++) for (b = 1; b <= 3; b++) { k = F[a] " " P[b]; if (n[k] != 1) { print "celula_" F[a] "_" P[b]; exit 1 } }
    if (ntot != 1 || tot < 2) { print "total_org"; exit 1 }
    for (b = 1; b <= 3; b++) {
      p = P[b]; A = "antes " p; D = "depois " p; R = "rollback " p
      if (v[A, "rpc_erros"] || v[D, "rpc_erros"] || v[R, "rpc_erros"]) { print "erros_" p; exit 1 }
      if (v[A, "vendas_testadas"] < 1 || v[D, "vendas_testadas"] != v[A, "vendas_testadas"]) { print "vendas_" p; exit 1 }
      split("cadastros_visiveis vendas_testadas rpc_linhas rpc_completo rpc_completo_proprio", C, " ")
      for (c = 1; c <= 5; c++) if (v[R, C[c]] != v[A, C[c]]) { print "rollback_" p; exit 1 }
      if (p == "juridico") {
        if (v[A, "cadastros_visiveis"] > 1 || v[A, "rpc_completo"] != v[A, "rpc_completo_proprio"]) { print "antes_juridico"; exit 1 }
        if (v[D, "cadastros_visiveis"] != tot || v[D, "rpc_linhas"] < 1 || v[D, "rpc_completo"] != v[D, "rpc_linhas"] \
            || v[D, "rpc_linhas"] != v[A, "rpc_linhas"] || v[D, "rpc_completo"] <= v[A, "rpc_completo"]) { print "depois_juridico"; exit 1 }
      } else {
        for (c = 1; c <= 5; c++) if (v[D, C[c]] != v[A, C[c]]) { print "depois_" p; exit 1 }
        if (v[D, "rpc_completo"] != v[D, "rpc_completo_proprio"] || v[D, "rpc_linhas"] < 1) { print "mascara_" p; exit 1 }
      }
    }
  }' "$W/eq" > "$W/celulas" 2>&1 || falha "dado_real_celulas.$(head -c 40 "$W/celulas" | tr -cd 'a-z_')"
echo "dado_real_celulas=9 conferidas=sim veredito_sql=ok"
FP1=$(q -c "$FP" 2> "$W/e") || falha fingerprint_nova_conexao
echo "fingerprint_nova_conexao_apos_ensaio=$(printf %s "$FP1" | md5sum | cut -c1-12) igual_inicial=$([ "$FP1" = "$FP0" ] && echo sim || echo nao)"
[ "$FP1" = "$FP0" ] || falha fingerprint_apos_ensaio

# 5. Aplica a migration NA CÓPIA (arquivo inteiro), confere efeito, aplica o rollback e confere o fingerprint.
q < "$M" > /dev/null 2> "$W/e" || falha aplicar_migration
FPM=$(q -c "$FP" 2> "$W/e") || falha fingerprint_migration
[ -n "$FPM" ] && [ "$FPM" != "$FP0" ] || falha migration_sem_efeito
q < "$R" > /dev/null 2> "$W/e" || falha aplicar_rollback
FP2=$(q -c "$FP" 2> "$W/e") || falha fingerprint_rollback
echo "fingerprint_apos_rollback_operacional=$(printf %s "$FP2" | md5sum | cut -c1-12) igual_inicial=$([ "$FP2" = "$FP0" ] && echo sim || echo nao)"
[ "$FP2" = "$FP0" ] || falha fingerprint_rollback_operacional

# 6. Descarte confirmado (o trap imprime o veredito único; não consulta de novo depois da confirmação).
remover || falha limpeza
exit 0
