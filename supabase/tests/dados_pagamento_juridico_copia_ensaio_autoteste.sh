#!/usr/bin/env bash
# Autoteste do orquestrador dados_pagamento_juridico_copia_ensaio.sh (cartão t_419563a9). SEM banco, SEM dado real:
# docker, kit e restauração são simulados numa árvore temporária. Prova que:
#   - o caminho nominal termina com UMA linha "ENSAIO: OK" e rc=0;
#   - falha de infraestrutura em qualquer controle, oráculo diferente do esperado, relatório incompleto/duplicado,
#     veredito do SQL incoerente com as células e limpeza sem confirmação terminam com UMA linha "ENSAIO: FALHOU", rc=1,
#     e nunca imprimem "ENSAIO: OK";
#   - depois do descarte confirmado não há nova consulta ao Docker (uma falha de "docker ps" posterior não muda o veredito).
# Uso: bash supabase/tests/dados_pagamento_juridico_copia_ensaio_autoteste.sh   => imprime um caso por linha e
#      "AUTOTESTE: TOTAL=N ok=N falhas=0" (rc=0) ou rc=1.
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
V=20270417120000_juridico_dados_pagamento_completo.sql
BASE=$(mktemp -d)
trap 'rm -rf "$BASE"' EXIT

montar() { local p=$1
  mkdir -p "$p/supabase/tests" "$p/supabase/migrations" "$p/supabase/rollback" "$p/supabase/multiempresa/baseline" "$p/bin"
  cp "$DIR/dados_pagamento_juridico_copia_ensaio.sh" "$DIR/run-dados-pagamento-juridico.sh" "$DIR/dados_pagamento_juridico_dado_real.sql" \
     "$DIR/dados-pagamento-juridico.catalogo.txt" "$p/supabase/tests/"
  cp "$RAIZ/supabase/migrations/$V" "$p/supabase/migrations/"
  cp "$RAIZ/supabase/rollback/$V" "$p/supabase/rollback/"
  printf 'public\tvenda_dados_pagamento(uuid)\tf\tdigest\n' > "$p/supabase/multiempresa/baseline/md5-funcoes-prod-2026-12-06.txt"
  printf 'printf "guarda_alvo=ok\\nrestaurar=ok\\n"\n' > "$p/supabase/tests/dados_pagamento_juridico_copia_restaurar.sh"
  # Kit simulado: imprime o relatório que o runner v3 imprimiria em cada modo (ou falha de infraestrutura).
  cat > "$p/kit.sh" <<'EOF'
case "${MODO:-depois}" in
  depois) [ "$FALHA" != principal_infra ] || { echo 'RESULTADO: FALHOU (psql saiu com código 2; SQLSTATE 08006)'; exit 1; }
          grep -v '^#' "$3" | sed 's/^/ok    /'; echo 'TOTAL=47 ok=47 falhas=0'; echo 'RESULTADO: OK (47/47)';;
  antes)  [ "$FALHA" != antes_infra ] || { echo 'RESULTADO: FALHOU (psql saiu com código 2; SQLSTATE 08006)'; exit 1; }
          F='cdp ver: juridico (completo, todos da org)|cdp ver: juridico de OUTRA org (0)|sdp ver: juridico (venda liberada)|sdp ver: juridico em venda rascunho (0)|rpc: juridico completo'
          [ "$FALHA" != antes_rotulo ] || F='cdp ver: admin|cdp ver: juridico de OUTRA org (0)|sdp ver: juridico (venda liberada)|sdp ver: juridico em venda rascunho (0)|rpc: juridico completo'
          grep -v '^#' "$3" | awk -v f="$F" 'BEGIN{n=split(f,a,"|"); for(i=1;i<=n;i++) x[a[i]]=1} {print ((($0 in x)?"FALHA ":"ok    ") $0)}'
          echo 'TOTAL=47 ok=42 falhas=5'; echo 'RESULTADO: FALHOU (esperado TOTAL=47 ok=47 falhas=0; veio TOTAL=47 ok=42 falhas=5)'; exit 1;;
  sem_rollback) case "$FALHA" in
          rollback_infra) echo 'RESULTADO: FALHOU (psql saiu com código 2; SQLSTATE 08006)'; exit 1;;
          rollback_generico) echo 'RESULTADO: FALHOU (psql saiu com código 3; SQLSTATE 42P01)'; exit 1;;
          rollback_passa) grep -v '^#' "$3" | sed 's/^/ok    /'; echo 'TOTAL=47 ok=47 falhas=0'; echo 'RESULTADO: OK (47/47)'; exit 0;;
          *) echo 'RESULTADO: FALHOU (psql saiu com código 3; SQLSTATE P0001)'; exit 1;;
        esac;;
esac
EOF
  # Docker simulado. ESTADO guarda: contêiner vivo, fingerprint alterado, contagem de consultas pós-descarte.
  cat > "$p/bin/docker" <<'EOF'
#!/bin/bash
med() { cat <<'M'
selecionados=3 papeis=gestor,juridico,team_leader
cadastros_org_total=45
rpc_com_juridico_depois=true
rpc_com_juridico_rollback=false
antes gestor cadastros_visiveis=0 vendas_testadas=32 rpc_linhas=82 rpc_completo=29 rpc_completo_proprio=29 rpc_erros=0
depois gestor cadastros_visiveis=0 vendas_testadas=32 rpc_linhas=82 rpc_completo=29 rpc_completo_proprio=29 rpc_erros=0
rollback gestor cadastros_visiveis=0 vendas_testadas=32 rpc_linhas=82 rpc_completo=29 rpc_completo_proprio=29 rpc_erros=0
antes juridico cadastros_visiveis=0 vendas_testadas=80 rpc_linhas=192 rpc_completo=10 rpc_completo_proprio=10 rpc_erros=0
depois juridico cadastros_visiveis=45 vendas_testadas=80 rpc_linhas=192 rpc_completo=192 rpc_completo_proprio=10 rpc_erros=0
rollback juridico cadastros_visiveis=0 vendas_testadas=80 rpc_linhas=192 rpc_completo=10 rpc_completo_proprio=10 rpc_erros=0
antes team_leader cadastros_visiveis=1 vendas_testadas=57 rpc_linhas=168 rpc_completo=53 rpc_completo_proprio=53 rpc_erros=0
depois team_leader cadastros_visiveis=1 vendas_testadas=57 rpc_linhas=168 rpc_completo=53 rpc_completo_proprio=53 rpc_erros=0
rollback team_leader cadastros_visiveis=1 vendas_testadas=57 rpc_linhas=168 rpc_completo=53 rpc_completo_proprio=53 rpc_erros=0
veredito=ok
M
}
case "$1" in
  run) touch "$ESTADO/vivo"; echo id_simulado;;
  rm) [ "$FALHA" != rm_falha ] || exit 1; rm -f "$ESTADO/vivo"; touch "$ESTADO/removido";;
  ps) # pos_descarte: uma 2ª consulta depois do descarte confirmado falharia (sonda da revisão 1).
      if [ "$FALHA" = pos_descarte ] && [ -f "$ESTADO/consultas_pos_rm" ]; then echo x >> "$ESTADO/consultas_pos_rm"; exit 9; fi
      if [ -f "$ESTADO/removido" ]; then echo x >> "$ESTADO/consultas_pos_rm"; fi
      [ "$FALHA" != ps_falha ] || exit 9
      if [ "$FALHA" = ps_resto ] || [ -f "$ESTADO/vivo" ]; then echo id_simulado; fi;;
  exec) case "$*" in
    *pg_isready*) :;;
    *'select md5(pg_get_functiondef'*) echo digest;;
    *'select md5(string_agg'*) if [ -f "$ESTADO/alterado" ]; then echo depois; else echo inicial; fi;;
    *mig_corpo=/tmp/mig_corpo.sql*) cat > /dev/null
       case "$FALHA" in
         sem_medicao) printf 'selecionados=3 papeis=gestor,juridico,team_leader\ncadastros_org_total=45\nrpc_com_juridico_depois=true\nrpc_com_juridico_rollback=false\nveredito=ok\n';;
         celula_dup) med | sed '5p';;
         celula_falta) med | sed '/^rollback team_leader/d';;
         celula_incoerente) med | sed 's/^depois gestor cadastros_visiveis=0 vendas_testadas=32 rpc_linhas=82 rpc_completo=29/depois gestor cadastros_visiveis=0 vendas_testadas=32 rpc_linhas=82 rpc_completo=82/';;
         veredito_falha) med | sed 's/^veredito=ok/veredito=falha/';;
         *) med;;
       esac;;
    *) if [[ $(cat) == *"'financeiro', 'juridico'"* ]]; then touch "$ESTADO/alterado"; else rm -f "$ESTADO/alterado"; fi;;
  esac;;
  cp) :;;
  *) exit 99;;
esac
EOF
  chmod 700 "$p/bin/docker"
  printf '#!/bin/sh\nexit 0\n' > "$p/bin/sleep"; chmod 700 "$p/bin/sleep"; }

N=0; OK=0
caso() { local falha=$1 rc_esp=$2 linha_esp=$3 p; p="$BASE/$falha"; mkdir -p "$p"; montar "$p"
  local rc=0
  PATH="$p/bin:$PATH" DUMP="$p/ficticio" KIT="$p/kit.sh" ESTADO="$p" FALHA="$falha" \
    bash "$p/supabase/tests/dados_pagamento_juridico_copia_ensaio.sh" > "$p/out" 2> "$p/err" || rc=$?
  local veredictos; veredictos=$(grep -c '^ENSAIO: ' "$p/out" || true)
  local linha; linha=$(grep '^ENSAIO: ' "$p/out" | head -1 || true)
  local pos=0; [ ! -f "$p/consultas_pos_rm" ] || pos=$(wc -l < "$p/consultas_pos_rm")
  local bom=1
  [ "$rc" = "$rc_esp" ] || bom=0
  [ "$veredictos" = 1 ] || bom=0
  [ "$linha" = "$linha_esp" ] || bom=0
  [ ! -s "$p/err" ] || bom=0
  if [ "$rc_esp" != 0 ] && grep -q '^ENSAIO: OK' "$p/out"; then bom=0; fi
  # Após o descarte confirmado: no máximo a 1ª consulta (a confirmação), nenhuma redundante.
  if [ "$rc_esp" = 0 ] && [ "$pos" != 1 ]; then bom=0; fi
  [ ! -f "$p/vivo" ] || [ "$falha" = rm_falha ] || bom=0
  N=$((N + 1)); [ "$bom" = 1 ] && OK=$((OK + 1))
  echo "$([ "$bom" = 1 ] && echo 'ok   ' || echo 'FALHA') $falha rc=$rc veredictos=$veredictos consultas_pos_rm=$pos '$linha'"; }

caso nenhuma 0 'ENSAIO: OK'
caso pos_descarte 0 'ENSAIO: OK'
caso principal_infra 1 'ENSAIO: FALHOU etapa=suite_principal'
caso antes_infra 1 'ENSAIO: FALHOU etapa=controle_sem_migration_total'
caso antes_rotulo 1 'ENSAIO: FALHOU etapa=controle_sem_migration_rotulos'
caso rollback_infra 1 'ENSAIO: FALHOU etapa=controle_sem_rollback_sqlstate'
caso rollback_generico 1 'ENSAIO: FALHOU etapa=controle_sem_rollback_sqlstate'
caso rollback_passa 1 'ENSAIO: FALHOU etapa=controle_sem_rollback_rc'
caso sem_medicao 1 'ENSAIO: FALHOU etapa=dado_real_celulas.celula_antes_juridico'
caso celula_dup 1 'ENSAIO: FALHOU etapa=dado_real_celulas.celula_antes_gestor'
caso celula_falta 1 'ENSAIO: FALHOU etapa=dado_real_celulas.celula_rollback_team_leader'
caso celula_incoerente 1 'ENSAIO: FALHOU etapa=dado_real_celulas.depois_gestor'
caso veredito_falha 1 'ENSAIO: FALHOU etapa=dado_real_veredito'
caso rm_falha 1 'ENSAIO: FALHOU etapa=limpeza'
caso ps_falha 1 'ENSAIO: FALHOU etapa=limpeza'
caso ps_resto 1 'ENSAIO: FALHOU etapa=limpeza'
echo "AUTOTESTE: TOTAL=$N ok=$OK falhas=$((N - OK))"
[ "$OK" = "$N" ]
