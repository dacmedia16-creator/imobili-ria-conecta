#!/usr/bin/env bash
# t_419563a9 (spec t_e86e5e32 §8.1–§8.2): suíte do kit + ensaio com dado real numa CÓPIA DESCARTÁVEL do backup. NUNCA produção.
# Uso: DUMP=<backup .dump> bash supabase/tests/dados_pagamento_juridico_copia_ensaio.sh
# Cria o próprio contêiner (--network none, --memory 1g, rótulo max.cartao + token aleatório, sem volume nem porta),
# restaura com bootstrap Auth e reconciliação (copia_restaurar.sh), roda a suíte (47) e os dois controles pelo kit,
# grava o fingerprint inicial (políticas das 2 tabelas + RPC), roda o ensaio com dado real numa ÚNICA transação desfeita
# (CORPOS da migration/rollback sem BEGIN;/COMMIT;) e confere em NOVA conexão que o fingerprint voltou ao inicial.
# "ENSAIO: OK" só sai depois da remoção confirmada do contêiner desta execução.
# Saída: SÓ códigos e contagens validadas por padrão; texto de psql/pg_restore nunca é exibido.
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
W=$(mktemp -d)
C=""
remover() { [ -n "$TOKEN" ] || return 1
  if [ -n "$C" ]; then docker rm -f "$C" > /dev/null 2>&1 || return 1; fi
  local resto; resto=$(docker ps -aq --filter "label=max.token=$TOKEN" 2> /dev/null) || return 1
  [ -z "$resto" ] || return 1
  C=""; }
LIMPEZA_REPORTADA=""
limpar() { local rc=$?; trap - EXIT
  if ! remover; then [ -n "$LIMPEZA_REPORTADA" ] || echo "ENSAIO: FALHOU etapa=limpeza"; [ "$rc" != 0 ] || rc=1; fi
  rm -rf "$W"; exit "$rc"; }
trap limpar EXIT
falha() { echo "ENSAIO: FALHOU etapa=$1"; exit 1; }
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
echo "fingerprint_inicial=$(printf %s "$FP0" | md5sum | cut -c1-12)"

# 3. Suíte do kit (47) e controles (sem migration / sem rollback devem falhar), na cópia de produção.
export PSQL="docker exec -i $C psql -h localhost -U supabase_admin -d postgres"
kit() { local nome=$1 esperado_rc=$2 rc=0; shift 2; env "$@" bash supabase/tests/run-dados-pagamento-juridico.sh > "$W/kit-$nome" 2>&1 || rc=$?
  local tot; tot=$(grep -E '^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$' "$W/kit-$nome" || echo "TOTAL=- (sem relatório)")
  echo "suite_$nome rc=$rc $tot"
  if [ "$esperado_rc" = 0 ]; then [ "$rc" = 0 ] || falha "suite_$nome"; else [ "$rc" != 0 ] || falha "controle_$nome"; fi; }
kit principal 0 MODO=depois
kit controle_sem_migration 1 MODO=antes
kit controle_sem_rollback 1 MODO=sem_rollback
grep -qx 'TOTAL=47 ok=47 falhas=0' "$W/kit-principal" || falha suite_total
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
grep -qx 'veredito=ok' "$W/eq" || falha dado_real_veredito
FP1=$(q -c "$FP" 2> "$W/e") || falha fingerprint_nova_conexao
echo "fingerprint_nova_conexao_apos_ensaio=$(printf %s "$FP1" | md5sum | cut -c1-12) igual_inicial=$([ "$FP1" = "$FP0" ] && echo sim || echo nao)"
[ "$FP1" = "$FP0" ] || falha fingerprint_apos_ensaio

# 5. Aplica a migration NA CÓPIA (arquivo inteiro), confere efeito, aplica o rollback e confere o fingerprint.
q < "$M" > /dev/null 2> "$W/e" || falha aplicar_migration
FPM=$(q -c "$FP" 2> "$W/e") || falha fingerprint_migration
[ "$FPM" != "$FP0" ] || falha migration_sem_efeito
q < "$R" > /dev/null 2> "$W/e" || falha aplicar_rollback
FP2=$(q -c "$FP" 2> "$W/e") || falha fingerprint_rollback
echo "fingerprint_apos_rollback_operacional=$(printf %s "$FP2" | md5sum | cut -c1-12) igual_inicial=$([ "$FP2" = "$FP0" ] && echo sim || echo nao)"
[ "$FP2" = "$FP0" ] || falha fingerprint_rollback_operacional

# 6. "ENSAIO: OK" só depois de remover E confirmar a remoção da cópia desta execução.
if ! remover; then LIMPEZA_REPORTADA=1; falha limpeza; fi
echo "limpeza=ok conteineres_do_token=0"
echo "ENSAIO: OK"
