#!/usr/bin/env bash
# t_ca0a10a7 (G1, migration 20270419120000): roda as provas com o runner do kit (fabrica/kit-testes/runner-sql.sh,
# chamado COMO ESTÁ). Banco descartável com a ESTRUTURA da produção, sem nenhuma linha de dado (pg_restore
# --schema-only de um dump só leitura + as entradas ACL do dump + o bloco auth.* de
# supabase/multiempresa/clone-bootstrap.sql), --network none --memory 1g --label max.cartao=t_ca0a10a7.
#   1) DEPOIS:   [migration] + suíte                         => TOTAL=68 ok=68 falhas=0
#   2) CONTROLE: suíte SEM a migration                       => o runner TEM de reprovar com TOTAL=68 ok=43 falhas=25,
#                e as 25 falhas são EXATAMENTE os rótulos da regra nova (13 casos reais + 12 extras)
#   3) ROLLBACK: [migration, rollback] + suíte do rollback   => TOTAL=4 ok=4 falhas=0
#   4) ENSAIO:   [migration] + prova de que a expressão "aberta" usada no ensaio somente leitura da produção
#                (leads_reativacao_interesse_real_ensaio_prod.py) dá o mesmo resultado das funções => TOTAL=1 ok=1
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
bash "$R" "$S" 68 "$CAT" "$MIG"

echo "== 2) CONTROLE (sem a migration: tem de reprovar)"
rc=0; bash "$R" "$S" 68 "$CAT" > "$T/controle.out" || rc=$?
cat "$T/controle.out"
[ "$rc" -ne 0 ] || { echo "ERRO: o controle sem a migration passou; a suíte não prova a regra nova"; exit 1; }
grep -qx 'TOTAL=68 ok=43 falhas=25' "$T/controle.out" || { echo "ERRO: controle diferente de 43 ok / 25 FALHA"; exit 1; }
cat > "$T/esperado" <<'EOF'
FALHA caso-05 (sem_interesse): termina em nao
FALHA caso-06 (duvida): não termina em retomado; no máximo 1 repergunta
FALHA caso-22 (sem_interesse): termina em nao
FALHA caso-24 (sem_interesse): termina em nao
FALHA caso-25 (sem_interesse): termina em nao
FALHA caso-29 (duvida): não termina em retomado; no máximo 1 repergunta
FALHA caso-31 (sem_sinal): não termina em retomado; no máximo 1 repergunta
FALHA caso-34 (sem_interesse): termina em nao
FALHA caso-36 (sem_interesse): termina em nao
FALHA caso-38 (sem_interesse): termina em nao
FALHA caso-41 (sem_interesse): termina em nao
FALHA caso-42 (sem_interesse): termina em nao
FALHA caso-44 (sem_interesse): termina em nao
FALHA acesso: funções novas e alteradas só para postgres e service_role; retorno_receber SECURITY DEFINER, search_path vazio
FALHA extra (a) dúvida ("Mais"): 1 repergunta, aquecer_repergunta, lead aguardando sem responsável
FALHA extra (a) dúvida + cumprimento: nunca 2 reperguntas, lead aguardando
FALHA extra (b) dúvida + 2ª fala ambígua: retomado com o responsável padrão
FALHA extra (g) recusa na 1ª resposta: motivo sem_interesse e a mesma mensagem de saída de hoje
FALHA extra (g) adiamento na 1ª resposta: motivo desistiu
FALHA extra (j) dúvida do cliente ANTES do envio não conta: 1ª dúvida da tentativa fica aguardando com 1 repergunta
FALHA extra (j) 2ª dúvida da mesma tentativa: retomado, sem 2ª repergunta
FALHA extra (k) dúvida ("procurando mais, obrigado"): aguardando com 1 repergunta
FALHA extra (k) dúvida + dúvida (retomado) + adiamento: nao/desistiu (dúvida não é "sim" claro), mensagem de saída
FALHA extra (l) recusa explícita na 1ª resposta ("Não estou procurando imóvel."): nao/sem_interesse e a mesma saída
FALHA extra (m) retomado ("Qual o valor?") + recusa explícita: nao/sem_interesse, saiu de "Responderam com interesse"
EOF
{ grep '^FALHA ' "$T/controle.out" || [ $? -eq 1 ]; } | sort > "$T/vistas"
sort "$T/esperado" > "$T/esperadas"
cmp -s "$T/esperadas" "$T/vistas" || { echo "ERRO: as falhas do controle não são exatamente os 25 rótulos da regra nova"; exit 1; }
echo "CONTROLE: OK (sem a migration o runner reprova, e só nos 25 rótulos da regra nova)"

echo "== 3) ROLLBACK (migration + rollback)"
bash "$R" "$SRB" 4 "$CATRB" "$MIG" "$RB"

echo "== 4) ENSAIO (expressão aberta do ensaio somente leitura = funções da migration)"
$PSQL -XqAt -v ON_ERROR_STOP=1 -c "select json_object_agg(p.proname, pg_get_functiondef(p.oid)) from pg_proc p
  where p.oid in (select unnest(array['public.lead_ia_norm(text)','public.lead_ia_e_optout(text)',
    'public.lead_aquecer_resposta_tipo(text)','public.lead_aquecer_busca_ativa(text)','public.lead_aquecer_recusa(text)',
    'public.lead_aquecer_desistencia(text)','public.lead_aquecer_neutra(text)','public.lead_aquecer_corretor(text)',
    'public.lead_aquecer_motivo_nao(text)']::regprocedure[]))" > "$T/defs.json"
mkdir -p "$T/e"
python3 -I "$DIR/leads_reativacao_interesse_real_ensaio_prod.py" --prova-inline "$T/defs.json" "$T/e/ensaio_inline.sql"
printf '%s\n' "ensaio: expressão inline do ensaio = funções da migration em todas as falas da fixture e extras" > "$T/e/ensaio_inline.catalogo.txt"
bash "$R" "$T/e/ensaio_inline.sql" 1 "$T/e/ensaio_inline.catalogo.txt" "$MIG"
echo "SUITE: OK (passa depois 68/68 / falha sem a migration 43+25 / rollback 4/4 / ensaio inline 1/1)"
