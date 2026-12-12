#!/usr/bin/env bash
# t_508dca89 (spec t_8ba2517e §7–§8): ensaio completo numa CÓPIA DESCARTÁVEL do backup de produção. NUNCA produção.
# Uso: DUMP=<backup .dump> bash supabase/tests/lead_mensagens_rls_copia_ensaio.sh
# O roteiro cria o próprio contêiner (--network none, --memory 1g, rótulo max.cartao + token aleatório, sem volume nem
# porta), restaura com bootstrap Auth e reconciliação (copia_restaurar.sh), roda as suítes A (73) e B (2) pelo kit,
# escolhe papéis/conversas, mede ANTES, faz o ensaio de equivalência e reversão numa ÚNICA transação desfeita
# (migration/rollback sem BEGIN;/COMMIT;), confere em NOVA conexão o fingerprint das políticas, aplica a migration na
# cópia, mede DEPOIS, aplica o rollback e confere o fingerprint de novo. Remove o contêiner ao sair.
# "ENSAIO: OK" só sai DEPOIS da remoção confirmada do contêiner desta execução (docker rm -f rc=0 e nenhum contêiner
# com o token desta execução no docker ps -a). Remoção falhou = "ENSAIO: FALHOU etapa=limpeza" e rc=1.
# Saída: SÓ códigos e contagens validadas por padrão; texto de psql/pg_restore nunca é exibido.
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
KIT=/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh
M=supabase/migrations/20270416120000_lead_mensagens_rls_so_a_conversa.sql
R=docs/sql/rollback/20270416120000_lead_mensagens_rls_so_a_conversa.rollback.sql
S=supabase/tests/lead_mensagens_rls
CARTAO=t_508dca89
TOKEN=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
W=$(mktemp -d)
C=""
# Remove a cópia desta execução e CONFIRMA: rc do docker rm = 0 e nenhum contêiner com o token desta execução restante.
remover() { [ -n "$TOKEN" ] || return 1
  if [ -n "$C" ]; then docker rm -f "$C" > /dev/null 2>&1 || return 1; fi
  local resto; resto=$(docker ps -aq --filter "label=max.token=$TOKEN" 2> /dev/null) || return 1
  [ -z "$resto" ] || return 1
  C=""; }
# Rede de segurança em qualquer saída: tenta remover; se não conseguir, o rc nunca termina 0.
LIMPEZA_REPORTADA=""
limpar() { local rc=$?; trap - EXIT
  if ! remover; then [ -n "$LIMPEZA_REPORTADA" ] || echo "ENSAIO: FALHOU etapa=limpeza"; [ "$rc" != 0 ] || rc=1; fi
  rm -rf "$W"; exit "$rc"; }
trap limpar EXIT
falha() { echo "ENSAIO: FALHOU etapa=$1"; exit 1; }
# Exibe só as linhas do arquivo que casam com o padrão; qualquer outra linha não vazia = falha (sem exibir).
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

FP="select md5(string_agg(p.polrelid::regclass::text||'|'||p.polname||'|'||p.polcmd::text||'|'||p.polpermissive||'|'||p.polroles::text||'|'||coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''), E'\n' order by p.polrelid::regclass::text, p.polname)) from pg_policy p where p.polrelid in ('public.lead_mensagens'::regclass,'public.lead_conversas'::regclass)"
FP0=$(q -c "$FP" 2> "$W/e") || falha fingerprint_inicial
echo "fingerprint_inicial=${FP0:0:12}"

# 2. Suítes do kit (A=73, B=2) e controles (sem migration / sem rollback devem falhar)
export PSQL="docker exec -i $C psql -h localhost -U supabase_admin -d postgres"
kit() { local nome=$1 esperado_rc=$2 rc=0; shift 2; bash "$KIT" "$@" > "$W/kit-$nome" 2>&1 || rc=$?
  local tot; tot=$(grep -E '^TOTAL=[0-9]+ ok=[0-9]+ falhas=[0-9]+$' "$W/kit-$nome" || echo "TOTAL=- (sem relatório)")
  echo "suite_$nome rc=$rc $tot"
  if [ "$esperado_rc" = 0 ]; then [ "$rc" = 0 ] || falha "suite_$nome"; else [ "$rc" != 0 ] || falha "controle_$nome"; fi; }
kit A 0 "$S.sql" 73 "$S.catalogo.txt" "${S}_guarda.sql" "$M"
kit B 0 "${S}_rollback.sql" 2 "${S}_rollback.catalogo.txt" "${S}_guarda.sql" "$M" "$R"
kit A_controle_sem_migration 1 "$S.sql" 73 "$S.catalogo.txt" "${S}_guarda.sql"
kit B_controle_sem_rollback 1 "${S}_rollback.sql" 2 "${S}_rollback.catalogo.txt" "${S}_guarda.sql" "$M"
grep -qx 'TOTAL=73 ok=73 falhas=0' "$W/kit-A" && grep -qx 'TOTAL=2 ok=2 falhas=0' "$W/kit-B" || falha suites_total

# 3. Escolha de papéis e conversas (só contagens)
q < "${S}_copia_escolher.sql" > "$W/esc" 2> "$W/esc.err" || falha escolher
[ ! -s "$W/esc.err" ] || falha escolher_stderr
publicar "$W/esc" 'selecionados=[0-9]+ papeis=[a-z_,]+|conversas_visiveis tl=[0-9]+ gestor=[0-9]+|conversa_msgs [a-z_]+=[0-9]+|conversa_maior_base_msgs=[0-9]+' escolher
grep -qx 'selecionados=8 papeis=admin,corretor,gestor,maior,maior_vis_gestor,maior_vis_tl,outra_org,tl' "$W/esc" || falha escolher_papeis

# 4. Medição ANTES (política original)
LINHA_MEDIR='(antes|depois) (gestor|tl) conversa=(do_tl|maior|maior_vis) projecao_campos=5 mediana_ms=([0-9.]+|estourou_[0-9]+s) linhas=([0-9]+|-) chamadas_pode_ver_ultima_exec=([0-9]+|-)'
q -v rotulo=antes -v limite=60s < "${S}_copia_medir.sql" > "$W/antes" 2> "$W/antes.err" || falha medir_antes
[ ! -s "$W/antes.err" ] || falha medir_antes_stderr
publicar "$W/antes" "$LINHA_MEDIR" medir_antes
[ "$(grep -cE "^$LINHA_MEDIR$" "$W/antes")" = 6 ] || falha medir_antes_celulas

# 5. Equivalência + reversão com dado real numa ÚNICA transação desfeita (corpos sem BEGIN;/COMMIT;)
corpo() { local src=$1 dst=$2
  [ "$(grep -cxE 'BEGIN;' "$src")" = 1 ] && [ "$(grep -cxE 'COMMIT;' "$src")" = 1 ] || falha "corpo_${dst}_controle_transacao"
  grep -vxE '(BEGIN|COMMIT);' "$src" > "$W/$dst.sql"
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|END|START TRANSACTION)[[:space:]]*;' "$W/$dst.sql"; then falha "corpo_${dst}_sobrou_transacao"; fi
  docker cp -q "$W/$dst.sql" "$C:/tmp/$dst.sql" 2> "$W/e" || falha "corpo_${dst}_copia"; }
corpo "$M" mig_corpo
corpo "$R" rb_corpo
q -v mig_corpo=/tmp/mig_corpo.sql -v rb_corpo=/tmp/rb_corpo.sql < "${S}_dado_real.sql" > "$W/eq" 2> "$W/eq.err" || falha dado_real
[ ! -s "$W/eq.err" ] || falha dado_real_stderr
publicar "$W/eq" 'politica_(antes|depois|rollback)=(in|exists)|usuarios=[0-9]+ conversas_verificadas=[0-9]+ mensagens_verificadas=[0-9]+ divergencias=[0-9]+ divergencias_rollback=[0-9]+|(admin|gestor|tl|corretor|outra_org) visiveis_antes=[0-9]+ visiveis_depois=[0-9]+ visiveis_rollback=[0-9]+' dado_real
grep -qx 'politica_antes=in' "$W/eq" && grep -qx 'politica_depois=exists' "$W/eq" && grep -qx 'politica_rollback=in' "$W/eq" || falha dado_real_politicas
grep -qE '^usuarios=5 conversas_verificadas=[1-9][0-9]* mensagens_verificadas=[1-9][0-9]* divergencias=0 divergencias_rollback=0$' "$W/eq" || falha dado_real_divergencia
[ "$(grep -cE '^(admin|gestor|tl|corretor|outra_org) visiveis_antes=[1-9]' "$W/eq")" = 5 ] || falha dado_real_papel_sem_visiveis
FP1=$(q -c "$FP" 2> "$W/e") || falha fingerprint_nova_conexao
echo "fingerprint_nova_conexao_apos_rollback=${FP1:0:12} igual_inicial=$([ "$FP1" = "$FP0" ] && echo sim || echo nao)"
[ "$FP1" = "$FP0" ] || falha fingerprint_apos_ensaio

# 6. Aplica a migration NA CÓPIA (de verdade), mede DEPOIS, aplica o rollback e confere o fingerprint
q < "$M" > /dev/null 2> "$W/e" || falha aplicar_migration
FPM=$(q -c "$FP" 2> "$W/e") || falha fingerprint_migration
[ "$FPM" != "$FP0" ] || falha migration_sem_efeito
q -v rotulo=depois -v limite=60s < "${S}_copia_medir.sql" > "$W/depois" 2> "$W/depois.err" || falha medir_depois
[ ! -s "$W/depois.err" ] || falha medir_depois_stderr
publicar "$W/depois" "$LINHA_MEDIR" medir_depois
[ "$(grep -cE "^$LINHA_MEDIR$" "$W/depois")" = 6 ] || falha medir_depois_celulas
q < "$R" > /dev/null 2> "$W/e" || falha aplicar_rollback
FP2=$(q -c "$FP" 2> "$W/e") || falha fingerprint_rollback
echo "fingerprint_apos_rollback_operacional=${FP2:0:12} igual_inicial=$([ "$FP2" = "$FP0" ] && echo sim || echo nao)"
[ "$FP2" = "$FP0" ] || falha fingerprint_rollback_operacional

# 7. Portão A→B: caso positivo (maior_vis) com linhas > 0 e, nas linhas iguais antes×depois; toda célula DEPOIS < 1 s
python3 -I - "$W/antes" "$W/depois" <<'PY' || falha portao
import re, sys
pad = re.compile(r"^(antes|depois) (gestor|tl) conversa=(\w+) projecao_campos=5 mediana_ms=(\S+) linhas=(\S+) ")
d = {}
for arq in sys.argv[1:3]:
    for l in open(arq):
        m = pad.match(l)
        if m: d[(m[1], m[2], m[3])] = (m[4], m[5])
ok = True
for papel in ("tl", "gestor"):
    for cel in ("do_tl", "maior", "maior_vis"):
        a, b = d[("antes", papel, cel)], d[("depois", papel, cel)]
        if b[0].startswith("estourou") or float(b[0]) >= 1000: ok = False
        if not a[0].startswith("estourou") and a[1] != b[1]: ok = False
    if not d[("depois", papel, "maior_vis")][1].isdigit() or int(d[("depois", papel, "maior_vis")][1]) == 0: ok = False
print("portao_A=" + ("cumpre_meta_1s" if ok else "NAO_cumpre"))
sys.exit(0 if ok else 1)
PY
# 8. "ENSAIO: OK" só depois de remover E confirmar a remoção da cópia desta execução.
if ! remover; then LIMPEZA_REPORTADA=1; falha limpeza; fi
echo "limpeza=ok conteineres_do_token=0"
echo "ENSAIO: OK"
