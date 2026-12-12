#!/usr/bin/env bash
# Nota do imóvel F3 (t_1bac7401; SPEC t_cdf9952f §14): ensaio com DADO REAL da Única numa CÓPIA DESCARTÁVEL do
# backup de produção. NUNCA produção. Uso:
#   DUMP=<backup .dump> F1=<caminho de src/lib/nota-imovel.ts da F1> bash supabase/tests/nota_imovel_dados_copia_ensaio.sh
# 1. Cria o próprio contêiner (--network none, --memory 1g, rótulos max.cartao + token aleatório, sem volume nem porta).
# 2. Restaura (nota_imovel_dados_copia_restaurar.sh: guarda do alvo, bootstrap Auth, pg_restore estrito, ACLs,
#    reconciliação dump × cópia de exclusive_captures, exclusive_plan_done, visita_visitas e leads).
# 3. Roda nota_imovel_dados_dado_real.sql numa ÚNICA transação desfeita, com os CORPOS das migrations F2 e F3
#    (BEGIN;/COMMIT; tirados e contados = 1 cada) e confere em NOVA conexão que nada ficou (F2/F3 ausentes, md5 igual).
# 4. Calcula faixa/provisória de cada captação com o módulo da F1 (só números; o arquivo não tem nome nem texto).
# 5. Remove o contêiner e confirma pelo token. Veredito ÚNICO no fim: "ENSAIO: OK" ou "ENSAIO: FALHOU etapa=<x>".
# Saída: SÓ linhas que casam com padrões fixos de contagem/tempo/booleano; nada do psql/pg_restore é ecoado.
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}" "${F1:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
S=supabase/tests/nota_imovel_dados
CARTAO=t_1bac7401
TOKEN=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
[ "${#TOKEN}" = 16 ] || { echo "ENSAIO: FALHOU etapa=token"; exit 1; }
W=$(mktemp -d)
C=""; ETAPA=""; DESCARTADO=""
remover() {
  if [ -n "$C" ]; then docker rm -f "$C" > /dev/null 2>&1 || return 1; fi
  local resto; resto=$(docker ps -aq --filter "label=max.token=$TOKEN" 2> /dev/null) || return 1
  [ -z "$resto" ] || return 1
  C=""; DESCARTADO=1; }
finalizar() { local rc=$?; trap - EXIT
  set +e
  if [ -z "$DESCARTADO" ] && ! remover; then [ -n "$ETAPA" ] || ETAPA=limpeza; [ "$rc" != 0 ] || rc=1; fi
  rm -rf "$W"
  if [ "$rc" = 0 ] && [ -z "$ETAPA" ] && [ -n "$DESCARTADO" ]; then
    echo "limpeza=ok conteineres_do_token=0"; echo "ENSAIO: OK"; exit 0
  fi
  echo "ENSAIO: FALHOU etapa=${ETAPA:-desconhecida}"; exit 1; }
trap finalizar EXIT
falha() { ETAPA=$1; exit 1; }
# Publica só as linhas que casam com o padrão; qualquer outra linha (ou fragmento sem newline) reprova.
publicar() { local arq=$1 pad=$2 etapa=$3
  if [ -s "$arq" ] && [ "$(tail -c 1 "$arq" | od -An -tx1 | tr -d ' \n')" != 0a ]; then falha "$etapa.saida_fragmento"; fi
  if tr -d '\000\r' < "$arq" | cmp -s - "$arq"; then :; else falha "$etapa.saida_fora_do_padrao"; fi
  if grep -v -E "^($pad)?$" "$arq" > /dev/null; then falha "$etapa.saida_fora_do_padrao"; fi
  awk -v p="^($pad)$" '$0 ~ p' "$arq"; }
q() { docker exec -i "$C" psql -X -qAt -h localhost -U supabase_admin -d postgres -v ON_ERROR_STOP=1 "$@"; }

C=$(docker run -d --rm --pull never --network none --memory 1g --label "max.cartao=$CARTAO" --label "max.token=$TOKEN" \
      --name "pg-$CARTAO-$TOKEN" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_PASSWORD=apenas-lab \
      public.ecr.aws/supabase/postgres:17.6.1.165 2> "$W/e") || falha conteiner
for _ in $(seq 1 90); do docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 && break; sleep 1; done
sleep 3
docker exec "$C" pg_isready -h localhost -U supabase_admin > /dev/null 2>&1 || falha conteiner_pronto

# 2. Restauração
C=$C TOKEN=$TOKEN DUMP=$DUMP bash "$S"_copia_restaurar.sh > "$W/rest" 2> "$W/rest.err" || falha restaurar
[ ! -s "$W/rest.err" ] || falha restaurar_stderr
publicar "$W/rest" 'guarda_alvo=ok|bootstrap_auth=ok|fks_auth_excluidas=[0-9]+ toc_total=[0-9]+ toc_usado=[0-9]+|pg_restore_rc=0 stderr_linhas=0|acl_rc=0 acl_entradas=[0-9]+ stderr_linhas=0|reconciliar [a-z_]+ dump=[0-9]+ copia=[0-9]+|restaurar=ok' restaurar
grep -qx 'restaurar=ok' "$W/rest" || falha restaurar_incompleto
# Estatísticas como na produção (autovacuum/analyze já rodaram lá). ANALYZE não altera linha nenhuma.
q -c "ANALYZE" > /dev/null 2> "$W/an.err" || falha analyze
[ ! -s "$W/an.err" ] || falha analyze_stderr
echo "analyze=ok"

# 3. Ensaio numa transação desfeita (corpos das migrations, sem BEGIN;/COMMIT;)
corpo() { local src=$1 dst=$2
  [ "$(grep -cxE 'BEGIN;' "$src")" = 1 ] && [ "$(grep -cxE 'COMMIT;' "$src")" = 1 ] || falha "corpo_${dst}_transacao"
  grep -vxE '(BEGIN|COMMIT);' "$src" > "$W/$dst.sql"
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION)[[:space:]]*;' "$W/$dst.sql"; then falha "corpo_${dst}_sobrou"; fi
  echo "corpo_$dst begin_removidos=1 commit_removidos=1"
  docker cp -q "$W/$dst.sql" "$C:/tmp/$dst.sql" 2> "$W/e" || falha "corpo_${dst}_copia"; }
corpo supabase/migrations/20270420120000_nota_imovel_respostas.sql f2
corpo supabase/migrations/20270421120000_nota_imovel_dados.sql f3
docker cp -q "${S}_dado_real.sql" "$C:/tmp/dado_real.sql" 2> "$W/e" || falha dado_real_copia
docker exec -i "$C" psql -X -q -h localhost -U supabase_admin -d postgres -v f2=/tmp/f2.sql -v f3=/tmp/f3.sql \
  -f /tmp/dado_real.sql > "$W/eq" 2> "$W/eq.err" || falha dado_real
[ ! -s "$W/eq.err" ] || falha dado_real_stderr
# Controle do próprio ensaio (só para provar que a validação reprova): CONTROLE=sem_medicao tira da saída SÓ a
# linha de medição do admin. Esperado: código 1, "ENSAIO: FALHOU etapa=oraculo_medicao_admin", sem "ENSAIO: OK".
case "${CONTROLE:-}" in
  '') ;;
  sem_medicao) grep -v '^admin_linhas=' "$W/eq" > "$W/eq.ctl" || [ $? -eq 1 ]; mv "$W/eq.ctl" "$W/eq" ;;
  *) falha controle_desconhecido ;;
esac
B='(true|false)'
publicar "$W/eq" "orgs_unica=[0-9]+|captacoes_elegiveis_unica=[0-9]+|admin_escolhido=1 corretor_escolhido=1|admin_linhas=[0-9]+ admin_tempos_ms=[0-9]+,[0-9]+,[0-9]+ admin_linhas_por_chamada=[0-9]+,[0-9]+,[0-9]+|admin_lista_igual_elegiveis=$B|corretor_linhas=[0-9]+ corretor_tempo_ms=[0-9]+ corretor_so_as_proprias=$B corretor_linhas_iguais_admin=$B|b8435530_encontrada=[0-9]+|b8435530 itens_view=[0-9]+ itens_plano=[0-9]+ vencidas=[0-9]+ feitas_vencidas=[0-9]+ pontos_vencidos=[0-9]+ pontos_feitos=[0-9]+ essenciais_atrasadas=[0-9]+ funcao_igual_oraculo=$B igual_na_lista_inteira=$B tempo_sozinha_ms=[0-9]+|plano_oraculo_conferidas=[0-9]+ iguais=[0-9]+|exemplo_[ABC] na_lista=$B dias=[0-9-]+ leads30=[0-9-]+ contatos_portal30=[0-9-]+ confirmado=($B|-) visitas30=[0-9-]+ propostas30=[0-9-]+ plano=[0-9-]+/[0-9-]+ pontos=[0-9-]+/[0-9-]+ essenciais_atrasadas=[0-9-]+|dados_md5_igual_antes=$B escritas_tabelas_lidas=[0-9]+|antes_md5=[0-9a-f]{12}" dado_real
# Oráculos do ensaio (falha fechada).
# Cada registro obrigatório aparece EXATAMENTE 1 vez (ausente ou repetido reprova).
umavez() { [ "$(grep -cE "^$1" "$W/eq" || [ $? -eq 1 ])" = 1 ] || falha "$2"; }
umavez 'orgs_unica=' oraculo_org_registro
umavez 'captacoes_elegiveis_unica=' oraculo_elegiveis_registro
umavez 'admin_linhas=' oraculo_medicao_admin
umavez 'corretor_linhas=' oraculo_corretor_registro
grep -qx 'orgs_unica=1' "$W/eq" || falha oraculo_org
# Medição do admin (§14.3): as 3 chamadas da lista inteira devolveram TODA a população elegível (E > 0) e cada tempo
# foi medido. admin_linhas = linhas guardadas da 1ª chamada; por chamada = E,E,E.
ELEG=$(sed -n 's/^captacoes_elegiveis_unica=\([0-9][0-9]*\)$/\1/p' "$W/eq")
[ -n "$ELEG" ] && [ "$ELEG" -gt 0 ] || falha oraculo_elegiveis
grep -qxE "admin_linhas=$ELEG admin_tempos_ms=[0-9]+,[0-9]+,[0-9]+ admin_linhas_por_chamada=$ELEG,$ELEG,$ELEG" "$W/eq" \
  || falha oraculo_medicao_admin_populacao
grep -qx 'admin_lista_igual_elegiveis=true' "$W/eq" || falha oraculo_admin_lista
grep -qE '^corretor_linhas=[1-9][0-9]* corretor_tempo_ms=[0-9]+ corretor_so_as_proprias=true corretor_linhas_iguais_admin=true$' "$W/eq" || falha oraculo_corretor
grep -qx 'b8435530_encontrada=1' "$W/eq" || falha oraculo_b8435530
grep -qE '^b8435530 itens_view=557 .* funcao_igual_oraculo=true igual_na_lista_inteira=true ' "$W/eq" || falha oraculo_b8435530_plano
awk -F'[= ]' '/^plano_oraculo_conferidas=/ { exit !($2 > 0 && $2 == $4) }' "$W/eq" || falha oraculo_plano_todas
[ "$(grep -c '^exemplo_[ABC] na_lista=true ' "$W/eq")" = 3 ] || falha oraculo_exemplos
grep -qx 'dados_md5_igual_antes=true escritas_tabelas_lidas=0' "$W/eq" || falha oraculo_zero_escrita

# Nova conexão: nada da transação ficou (F2/F3 ausentes; md5 das tabelas lidas igual ao de antes).
MD5_ANTES=$(sed -n 's/^antes_md5=//p' "$W/eq")
q -c "SELECT (to_regclass('public.nota_imovel_respostas') IS NULL AND to_regprocedure('public.nota_imovel_dados(uuid)') IS NULL)::text" \
  > "$W/nc" 2> "$W/nc.err" || falha nova_conexao
[ ! -s "$W/nc.err" ] && grep -qx true "$W/nc" || falha nova_conexao_f2f3_presentes
sed -n '/^CREATE FUNCTION pg_temp.dados/,/^END \$\$;/p' "${S}_dado_real.sql" > "$W/fn.sql"
[ "$(grep -c '^END \$\$;' "$W/fn.sql")" = 1 ] || falha nova_conexao_leitura
{ cat "$W/fn.sql"; echo "SELECT left(pg_temp.dados(), 12);"; } | q > "$W/md5" 2> "$W/md5.err" || falha nova_conexao_md5
[ ! -s "$W/md5.err" ] && grep -qxE '[0-9a-f]{12}' "$W/md5" || falha nova_conexao_md5_saida
[ "$(cat "$W/md5")" = "$MD5_ANTES" ] || falha nova_conexao_md5_diferente
echo "nova_conexao f2_f3_ausentes=true md5_tabelas_lidas_igual=true"

# 4. Faixas pelo módulo da F1 (arquivo só com números, copiado da cópia descartável)
docker cp -q "$C:/tmp/nota_dados.json" "$W/nota_dados.json" 2> "$W/e" || falha faixas_copia
node --experimental-strip-types --no-warnings "${S}_faixas.mjs" "$F1" "$W/nota_dados.json" > "$W/fx" 2> "$W/fx.err" || falha faixas
[ ! -s "$W/fx.err" ] || falha faixas_stderr
publicar "$W/fx" 'captacoes=[0-9]+ com_nota=[0-9]+ sem_nota=[0-9]+ provisorias=[0-9]+|faixa [A-Za-zÀ-ú]+( provisoria)?=[0-9]+|exemplo_[ABC] T1=[0-5] T2=[0-5] T3=(falta|[1-5]) T4=[0-5] T5=(falta|[1-4]) total=[0-9]+( a [0-9]+)? faixa=[A-Za-zÀ-ú]+ provisoria=(true|false)' faixas
# Reconciliação com o LEIAME da maquete (T1/T2/T4; T3/T5 sem resposta real).
grep -qE '^exemplo_A T1=3 T2=3 T3=falta T4=1 T5=falta total=9 a 16 ' "$W/fx" || falha leiame_A
grep -qE '^exemplo_B T1=2 T2=3 T3=falta T4=5 ' "$W/fx" || falha leiame_B
grep -qE '^exemplo_C T1=3 T2=2 T3=falta T4=1 ' "$W/fx" || falha leiame_C
echo "leiame_A_B_C=conferem"

# 5. Descarte confirmado (o veredito sai no trap)
remover || falha limpeza
