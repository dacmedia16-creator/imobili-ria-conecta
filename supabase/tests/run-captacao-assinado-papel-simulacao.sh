#!/usr/bin/env bash
# Item 7 da B1 (t_2f8dfddf): simulação com dados REAIS numa CÓPIA da produção (banco local descartável, sem rede),
# em BEGIN…ROLLBACK. Imprime SÓ contagens; nunca mensagem, nome, telefone ou id.
# Recusa rodar em banco sem a marca max.banco_descartavel=sim (ver copia-descartavel-captacao-papel.sh).
# FALHA (rc=1) se: psql falhar; houver WARNING/erro de montagem; o nº de alvos não for ALVOS (padrão 3); faltar gestor
# para algum alvo; e, por papel (captador e gestor), não for exatamente: ANTES ALVOS tentativas / 0 aprovadas e
# DEPOIS ALVOS tentativas / ALVOS anexadas+aprovadas (1 histórico 'aprovar' do papel e aviso na fila em cada uma).
# Uso: PSQL="docker exec -i b1-pg psql -X -U postgres -h localhost -d postgres -q -At -v ON_ERROR_STOP=1" \
#        bash supabase/tests/run-captacao-assinado-papel-simulacao.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
ALVOS=${ALVOS:-3}
# MIG pode ser trocado só para o teste negativo do próprio runner (migration quebrada => tem de falhar).
MIG=${MIG:-"$RAIZ/supabase/migrations/20270316120000_captacao_assinado_papel.sql"}
falha() { echo "ERRO simulacao: $*"; exit 1; }
# Rodada 4: toda chamada ao psql passa por pq (stderr capturado e descartado; cliente com falha => rc=1, só mensagem fixa).
. "$DIR/lib-psql-privado.sh" simulacao
MARCA=$(echo "SELECT coalesce(current_setting('max.banco_descartavel', true), '');" | pq marca) || falha "psql falhou na marca"
[ "$MARCA" = "sim" ] || falha "banco sem a marca max.banco_descartavel=sim (não é a cópia descartável)"
# Linhas de resultado: só números e códigos, num formato fixo (conferido abaixo linha a linha).
OUT=$({
  echo "BEGIN;"
  # NOTICE do DDL (DROP … IF EXISTS) não sai; WARNING e erro continuam saindo e derrubam o runner.
  echo "SET LOCAL client_min_messages = warning;"
  cat "$DIR/captacao_assinado_papel_simulacao.sql"
  grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$MIG"
  echo "SELECT pg_temp.roda('depois');"
  echo "SELECT 'ALVO ' || count(*) || ' ' || count(lider_id) FROM _sim_alvo;"
  echo "SELECT 'MONTAGEM ' || count(*) FILTER (WHERE montagem) FROM _sim;"
  echo "SELECT 'RES ' || f.fase || ' ' || q.quem || ' ' || count(s.*) || ' ' ||
    count(s.*) FILTER (WHERE s.erro IS NULL AND s.status_depois = 'aprovada' AND s.aprovar = 1 AND s.fila > 0) || ' ' ||
    count(s.*) FILTER (WHERE s.erro IS NOT NULL)
    FROM (VALUES ('antes'), ('depois')) f(fase) CROSS JOIN (VALUES ('captador'), ('gestor')) q(quem)
    LEFT JOIN _sim s ON s.fase = f.fase AND s.quem = q.quem GROUP BY f.fase, q.quem ORDER BY f.fase, q.quem;"
  echo "ROLLBACK;"
} | pq ensaio) || falha "psql falhou no ensaio (saída suprimida: pode conter dados)"
# Rodada 3: NADA é impresso antes de validar. 1) qualquer linha fora do formato fixo (WARNING, NOTICE, erro, texto
# livre, mesmo prefixado por RES) => falha sem ecoar o texto; 2) cada chave (ALVO, MONTAGEM, RES fase papel) tem de
# aparecer EXATAMENTE 1 vez (duplicata ou ausência => falha); 3) os valores têm de ser os esperados. Só depois disso
# o runner imprime os números, remontados a partir dos valores já conferidos.
EXTRA=$(printf '%s\n' "$OUT" | awk '!/^(ALVO [0-9]+ [0-9]+|MONTAGEM [0-9]+|RES (antes|depois) (captador|gestor) [0-9]+ [0-9]+ [0-9]+)$/ && NF {n++} END {print n+0}')
[ "$EXTRA" = 0 ] || falha "$EXTRA linha(s) fora do formato (texto suprimido)"
CHAVES=("ALVO" "MONTAGEM" "RES antes captador" "RES antes gestor" "RES depois captador" "RES depois gestor")
for k in "${CHAVES[@]}"; do
  N=$(printf '%s\n' "$OUT" | awk -v k="$k" 'index($0, k" ") == 1 {n++} END {print n+0}')
  [ "$N" = 1 ] || falha "a linha '$k' apareceu $N vez(es); exigido exatamente 1"
done
L() { printf '%s\n' "$OUT" | awk -v k="$1" 'index($0, k" ") == 1 {print substr($0, length(k) + 2)}'; }
[ "$(L ALVO)" = "$ALVOS $ALVOS" ] || falha "esperava $ALVOS alvos, todos com gestor"
[ "$(L MONTAGEM)" = "0" ] || falha "erro de montagem do ensaio"
for q in captador gestor; do
  [ "$(L "RES antes $q")" = "$ALVOS 0 $ALVOS" ] || falha "antes/$q fora do esperado ($ALVOS 0 $ALVOS)"
  [ "$(L "RES depois $q")" = "$ALVOS $ALVOS 0" ] || falha "depois/$q fora do esperado ($ALVOS $ALVOS 0)"
done
# Saída: só números já validados (tentativas, aprovadas, recusadas por fase/papel).
echo "ALVO $ALVOS $ALVOS"
for f in antes depois; do for q in captador gestor; do echo "RES $f $q $(L "RES $f $q")"; done; done
echo "SIMULACAO OK: $ALVOS alvos; antes 0/$ALVOS por papel; depois $ALVOS/$ALVOS anexadas e aprovadas por papel (captador e gestor), com aviso na fila; tudo desfeito (ROLLBACK)"
