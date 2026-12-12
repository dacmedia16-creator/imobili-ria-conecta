#!/usr/bin/env bash
# Nota do imóvel F3 (t_1bac7401, migration 20270421120000): roda a suíte pelo runner do kit (COMO ESTÁ).
# Banco descartável com a ESTRUTURA da produção e nenhuma linha (supabase/tests/preparar-banco-nota-imovel.sh).
# Nunca produção: o runner recusa a ref de produção.
#   1) DEPOIS: F2 → montagem → F3 → rollback F3 → foto → F3 → suíte.
#      Exige a saída EXATA do runner: arquivos confirmados, 27 rótulos "ok", TOTAL=27 ok=27 falhas=0, RESULTADO: OK.
#   2) CONTROLES (cada um com UMA linha trocada na migration). O runner tem de reprovar POR ASSERÇÃO, com a saída
#      EXATA esperada: os mesmos arquivos confirmados, os 27 rótulos do catálogo e, como FALHA, só os rótulos
#      listados para aquele controle. Erro de conexão, de SQL, de montagem ou relatório inválido NÃO servem de
#      prova: a saída fica diferente da esperada e este script sai com código 1, sem imprimir sucesso.
#        visibilidade: tira exclusive_can_view (vê a imobiliária toda) → caem os positivos de captor, gestor e TL
#                      (passam a ver KY, de outra equipe) e os 3 negativos da mesma imobiliária = 6
#        visitas:      conta toda situação (inclusive a cancelada) → K1 passa a ter 3 visitas: caem a regra de
#                      visitas e os 5 positivos (conferem a linha inteira de K1) = 6
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" [KIT=<dir do kit>] bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
R="$KIT/runner-sql.sh"
V=20270421120000
N=27
F2="$RAIZ/supabase/migrations/20270420120000_nota_imovel_respostas.sql"
MIG="$RAIZ/supabase/migrations/${V}_nota_imovel_dados.sql"
RB="$RAIZ/docs/sql/rollback/${V}_nota_imovel_dados.rollback.sql"
S="$DIR/nota_imovel_dados.sql"; CAT="$DIR/nota_imovel_dados.catalogo.txt"
MONT="$DIR/nota_imovel_dados_montagem.sql"; FOTO="$DIR/nota_imovel_dados_foto_rollback.sql"
T=$(mktemp -d)
trap 'rm -f -- "$T"/*; rmdir -- "$T"' EXIT

grep -v -E '^(# |$)' "$CAT" > "$T/rotulos"
[ "$(grep -c . "$T/rotulos")" = "$N" ] || { echo "ERRO: o catálogo não tem $N rótulos"; exit 1; }

# Saída exata que o runner publica. $1 = migration F3 usada; $2 = arquivo com os rótulos que devem dar FALHA.
esperado() {
  local m=$1 falhas=$2 nf
  nf=$(grep -c . "$falhas" || [ $? -eq 1 ])
  for f in "$F2" "$MONT" "$m" "$RB" "$FOTO" "$m"; do echo "[migration ok] $(basename "$f")"; done
  awk -v F="$falhas" 'BEGIN { while ((getline l < F) > 0) f[l] = 1 } { print ((($0 in f) ? "FALHA " : "ok    ") $0) }' "$T/rotulos"
  echo "TOTAL=$N ok=$((N - nf)) falhas=$nf"
  if [ "$nf" -eq 0 ]; then echo "RESULTADO: OK ($N/$N)"
  else echo "RESULTADO: FALHOU (esperado TOTAL=$N ok=$N falhas=0; veio TOTAL=$N ok=$((N - nf)) falhas=$nf)"; fi
}
rodar() {
  local nome=$1 m=$2 falhas=$3 rc_esp=$4 rc=0
  bash "$R" "$S" "$N" "$CAT" "$F2" "$MONT" "$m" "$RB" "$FOTO" "$m" > "$T/$nome.out" || rc=$?
  esperado "$m" "$falhas" > "$T/$nome.esp"
  cat "$T/$nome.out"
  if [ "$rc" -ne "$rc_esp" ] || ! cmp -s "$T/$nome.out" "$T/$nome.esp"; then
    echo "ERRO: $nome — saída do runner diferente da esperada (código $rc, esperado $rc_esp); não é prova"; exit 1
  fi
}
# Gera a migration do controle trocando exatamente 1 linha (trecho $2 vira $3) e confere a troca.
controle_mig() {
  local nome=$1 de=$2 para=$3 out="$T/${V}_nota_imovel_dados_$1.sql" n
  [ "$(grep -c -F -- "$de" "$MIG")" = 1 ] || { echo "ERRO: controle $nome — trecho não encontrado 1 vez"; exit 1; }
  awk -v DE="$de" -v PARA="$para" \
    '{ i = index($0, DE); if (i) $0 = substr($0, 1, i - 1) PARA substr($0, i + length(DE)); print }' "$MIG" > "$out"
  n=$(diff "$MIG" "$out" | grep -c '^>' || [ $? -eq 1 ])
  [ "$n" = 1 ] || { echo "ERRO: controle $nome deveria trocar 1 linha (trocou $n)"; exit 1; }
}

echo "== 1) DEPOIS (F2, montagem, F3, rollback, F3): $N/$N"
: > "$T/nenhuma"
rodar depois "$MIG" "$T/nenhuma" 0

echo "== 2a) CONTROLE VISIBILIDADE (sem exclusive_can_view): reprova exatamente 6 rótulos"
controle_mig visibilidade "       AND public.exclusive_can_view(c.id, _me))," "       AND true),"
cat > "$T/falhas.visibilidade" <<'EOF'
ver: captor (dono) recebe K1 com os campos esperados (e só as captações que pode ver)
ver: gestor líder do captor recebe K1 com os campos esperados (e só as captações que pode ver)
ver: team leader líder do captor recebe K1 com os campos esperados (e só as captações que pode ver)
negar: gestor e team leader não líderes — 0 linhas da imobiliária A e K1 ausente (lista e por ID)
negar: outro corretor e corretor da locação — 0 linhas da imobiliária A e K1 ausente (lista e por ID)
negar: financeiro e papéis da locação (contratos, vistoria, gestora) — 0 linhas da imobiliária A e K1 ausente (lista e por ID)
EOF
rodar visibilidade "$T/${V}_nota_imovel_dados_visibilidade.sql" "$T/falhas.visibilidade" 1

echo "== 2b) CONTROLE VISITAS (conta toda situação): reprova exatamente 6 rótulos"
controle_mig visitas "     WHERE v.situacao IN ('completo', 'finalizado_parcial')" "     WHERE true"
cat > "$T/falhas.visitas" <<'EOF'
ver: captor (dono) recebe K1 com os campos esperados (e só as captações que pode ver)
ver: admin recebe K1 com os campos esperados (e só as captações que pode ver)
ver: super_admin recebe K1 com os campos esperados (e só as captações que pode ver)
ver: gestor líder do captor recebe K1 com os campos esperados (e só as captações que pode ver)
ver: team leader líder do captor recebe K1 com os campos esperados (e só as captações que pode ver)
regra: visita de outra captação, de 31 dias ou que não aconteceu (cancelada) não conta; completo e parcial contam
EOF
rodar visitas "$T/${V}_nota_imovel_dados_visitas.sql" "$T/falhas.visitas" 1

echo "SUITE: OK (depois $N/$N; controle de visibilidade reprovou os 6 rótulos esperados; controle de visitas, os 6)"
