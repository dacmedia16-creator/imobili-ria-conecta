#!/usr/bin/env bash
# t_ca0a10a7 (G1, migration 20270419120000): roda as 3 provas com o runner do kit (fabrica/kit-testes/runner-sql.sh,
# chamado COMO ESTÁ). Banco descartável com a ESTRUTURA da produção, sem nenhuma linha de dado (pg_restore
# --section pre-data/post-data de um dump só leitura + as entradas ACL do dump + o bloco auth.* de
# supabase/multiempresa/clone-bootstrap.sql), --network none --memory 1g --label max.cartao=t_ca0a10a7.
#   1) DEPOIS:   [migration] + suíte                         => TOTAL=60 ok=60 falhas=0
#   2) CONTROLE: suíte SEM a migration                       => o runner TEM de reprovar com TOTAL=60 ok=41 falhas=19,
#                e as 19 falhas são EXATAMENTE os rótulos da regra nova (13 casos reais + 6 extras)
#   3) ROLLBACK: [migration, rollback] + suíte do rollback   => TOTAL=4 ok=4 falhas=0
# Uso: PSQL="docker exec -i <container> psql -U supabase_admin -h localhost -d postgres" [KIT=<dir do kit>] bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
KIT=${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes}
R="$KIT/runner-sql.sh"
MIG="$RAIZ/supabase/migrations/20270419120000_leads_reativacao_interesse_real.sql"
RB="$RAIZ/docs/sql/rollback/20270419120000_leads_reativacao_interesse_real.rollback.sql"
S="$DIR/leads_reativacao_interesse_real.sql"; CAT="$DIR/leads_reativacao_interesse_real.catalogo.txt"
SRB="$DIR/leads_reativacao_interesse_real_rollback.sql"; CATRB="$DIR/leads_reativacao_interesse_real_rollback.catalogo.txt"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

echo "== 1) DEPOIS (com a migration)"
bash "$R" "$S" 60 "$CAT" "$MIG"

echo "== 2) CONTROLE (sem a migration: tem de reprovar)"
rc=0; bash "$R" "$S" 60 "$CAT" > "$T/controle.out" || rc=$?
cat "$T/controle.out"
[ "$rc" -ne 0 ] || { echo "ERRO: o controle sem a migration passou; a suíte não prova a regra nova"; exit 1; }
grep -qx 'TOTAL=60 ok=41 falhas=19' "$T/controle.out" || { echo "ERRO: controle diferente de 41 ok / 19 FALHA"; exit 1; }
cat > "$T/esperado" <<'EOF'
FALHA caso 05 6b2ee4b7 (sem_interesse): termina em nao
FALHA caso 06 408f47c0 (duvida): não termina em retomado; no máximo 1 repergunta
FALHA caso 22 d72fe210 (sem_interesse): termina em nao
FALHA caso 24 01b479ec (sem_interesse): termina em nao
FALHA caso 25 b5c38b15 (sem_interesse): termina em nao
FALHA caso 29 1afcc3e5 (duvida): não termina em retomado; no máximo 1 repergunta
FALHA caso 31 783a5c00 (sem_sinal): não termina em retomado; no máximo 1 repergunta
FALHA caso 34 4a5dd026 (sem_interesse): termina em nao
FALHA caso 36 8ac16497 (sem_interesse): termina em nao
FALHA caso 38 031a4f62 (sem_interesse): termina em nao
FALHA caso 41 90709ffe (sem_interesse): termina em nao
FALHA caso 42 145c46f4 (sem_interesse): termina em nao
FALHA caso 44 1b79dabc (sem_interesse): termina em nao
FALHA acesso: funções novas e alteradas só para postgres e service_role; retorno_receber SECURITY DEFINER, search_path vazio
FALHA extra (a) dúvida ("Mais"): 1 repergunta, aquecer_repergunta, lead aguardando sem responsável
FALHA extra (a) dúvida + cumprimento: nunca 2 reperguntas, lead aguardando
FALHA extra (b) dúvida + 2ª fala ambígua: retomado com o responsável padrão
FALHA extra (g) recusa na 1ª resposta: motivo sem_interesse e a mesma mensagem de saída de hoje
FALHA extra (g) adiamento na 1ª resposta: motivo desistiu
EOF
{ grep '^FALHA ' "$T/controle.out" || [ $? -eq 1 ]; } | sort > "$T/vistas"
sort "$T/esperado" > "$T/esperadas"
cmp -s "$T/esperadas" "$T/vistas" || { echo "ERRO: as falhas do controle não são exatamente os 19 rótulos da regra nova"; exit 1; }
echo "CONTROLE: OK (sem a migration o runner reprova, e só nos 19 rótulos da regra nova)"

echo "== 3) ROLLBACK (migration + rollback)"
bash "$R" "$SRB" 4 "$CATRB" "$MIG" "$RB"
echo "SUITE: OK (passa depois 60/60 / falha sem a migration 41+19 / rollback 4/4)"
