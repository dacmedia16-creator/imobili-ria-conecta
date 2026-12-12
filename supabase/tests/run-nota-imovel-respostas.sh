#!/usr/bin/env bash
# Nota do imóvel F2 (t_2274a578, migration 20270420120000): roda a suíte pelo runner do kit (COMO ESTÁ).
# Banco descartável com a ESTRUTURA da produção e nenhuma linha (supabase/tests/preparar-banco-nota-imovel.sh).
# Nunca produção: o runner recusa a ref de produção.
#   1) DEPOIS: montagem → migration → rollback → foto → migration → suíte.
#      Exige a saída EXATA do runner: arquivos confirmados, 39 rótulos "ok", TOTAL=39 ok=39 falhas=0, RESULTADO: OK.
#   2) CONTROLES (cada um com UMA linha trocada na migration). O runner tem de reprovar POR ASSERÇÃO, com a saída
#      EXATA esperada: os mesmos arquivos confirmados, os 39 rótulos do catálogo e, como FALHA, só os rótulos
#      listados para aquele controle. Erro de conexão, de SQL, de montagem ou relatório inválido NÃO servem de
#      prova: a saída fica diferente da esperada e este script sai com código 1, sem imprimir sucesso.
#        escrita: gestor e team_leader passam a gravar → caem as 2 negações de liderança
#        leitura: RLS libera a imobiliária toda          → caem as 6 leituras que dependem da equipe
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" [KIT=<dir do kit>] bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
R="$KIT/runner-sql.sh"
V=20270420120000
N=39
MIG="$RAIZ/supabase/migrations/${V}_nota_imovel_respostas.sql"
RB="$RAIZ/docs/sql/rollback/${V}_nota_imovel_respostas.rollback.sql"
S="$DIR/nota_imovel_respostas.sql"; CAT="$DIR/nota_imovel_respostas.catalogo.txt"
MONT="$DIR/nota_imovel_respostas_montagem.sql"; FOTO="$DIR/nota_imovel_respostas_foto_rollback.sql"
T=$(mktemp -d)
trap 'rm -f -- "$T"/*; rmdir -- "$T"' EXIT

# Rótulos do catálogo, na ordem (o runner publica nessa ordem).
grep -v -E '^(# |$)' "$CAT" > "$T/rotulos"
[ "$(grep -c . "$T/rotulos")" = "$N" ] || { echo "ERRO: o catálogo não tem $N rótulos"; exit 1; }

# Saída exata que o runner publica. $1 = migration usada; $2 = arquivo com os rótulos que devem dar FALHA.
esperado() {
  local m=$1 falhas=$2 nf
  nf=$(grep -c . "$falhas" || [ $? -eq 1 ])
  for f in "$MONT" "$m" "$RB" "$FOTO" "$m"; do echo "[migration ok] $(basename "$f")"; done
  awk -v F="$falhas" 'BEGIN { while ((getline l < F) > 0) f[l] = 1 } { print ((($0 in f) ? "FALHA " : "ok    ") $0) }' "$T/rotulos"
  echo "TOTAL=$N ok=$((N - nf)) falhas=$nf"
  if [ "$nf" -eq 0 ]; then echo "RESULTADO: OK ($N/$N)"
  else echo "RESULTADO: FALHOU (esperado TOTAL=$N ok=$N falhas=0; veio TOTAL=$N ok=$((N - nf)) falhas=$nf)"; fi
}
# Roda o runner e compara a saída INTEIRA e o código de saída com os esperados.
rodar() {
  local nome=$1 m=$2 falhas=$3 rc_esp=$4 rc=0
  bash "$R" "$S" "$N" "$CAT" "$MONT" "$m" "$RB" "$FOTO" "$m" > "$T/$nome.out" || rc=$?
  esperado "$m" "$falhas" > "$T/$nome.esp"
  cat "$T/$nome.out"
  if [ "$rc" -ne "$rc_esp" ] || ! cmp -s "$T/$nome.out" "$T/$nome.esp"; then
    echo "ERRO: $nome — saída do runner diferente da esperada (código $rc, esperado $rc_esp); não é prova"; exit 1
  fi
}
# Gera a migration do controle trocando exatamente 1 linha (trecho $2 vira $3) e confere a troca.
controle_mig() {
  local nome=$1 de=$2 para=$3 out="$T/${V}_nota_imovel_respostas_$1.sql" n
  [ "$(grep -c -F -- "$de" "$MIG")" = 1 ] || { echo "ERRO: controle $nome — trecho não encontrado 1 vez"; exit 1; }
  awk -v DE="$de" -v PARA="$para" \
    '{ i = index($0, DE); if (i) $0 = substr($0, 1, i - 1) PARA substr($0, i + length(DE)); print }' "$MIG" > "$out"
  n=$(diff "$MIG" "$out" | grep -c '^>' || [ $? -eq 1 ])
  [ "$n" = 1 ] || { echo "ERRO: controle $nome deveria trocar 1 linha (trocou $n)"; exit 1; }
}

echo "== 1) DEPOIS (migration, rollback, migration): $N/$N"
: > "$T/nenhuma"
rodar depois "$MIG" "$T/nenhuma" 0

echo "== 2a) CONTROLE ESCRITA (gestor e team_leader gravam): reprova exatamente 2 rótulos"
controle_mig escrita "ARRAY['admin','super_admin']::public.app_role[]" \
  "ARRAY['admin','super_admin','gestor','team_leader']::public.app_role[]"
cat > "$T/falhas.escrita" <<'EOF'
negar gravar: gestor e team leader líderes do captor — erro 42501
negar gravar: gestor e team leader líderes do captor — nada criado nem alterado
EOF
rodar escrita "$T/${V}_nota_imovel_respostas_escrita.sql" "$T/falhas.escrita" 1

echo "== 2b) CONTROLE LEITURA (RLS libera a imobiliária toda): reprova exatamente 6 rótulos"
controle_mig leitura \
  "USING (organization_id = public.current_org_id() AND public.exclusive_can_view(capture_id, auth.uid()));" \
  "USING (organization_id = public.current_org_id());"
cat > "$T/falhas.leitura" <<'EOF'
ler: captor (dono) vê as respostas da captação
ler: gestor líder do captor vê as respostas da captação
ler: team leader líder do captor vê as respostas da captação
ler: gestor não líder — 0 linhas
ler: outro corretor — 0 linhas
ler: financeiro — 0 linhas
EOF
rodar leitura "$T/${V}_nota_imovel_respostas_leitura.sql" "$T/falhas.leitura" 1

echo "SUITE: OK (depois $N/$N; controle de escrita reprovou os 2 rótulos esperados; controle de leitura, os 6)"
