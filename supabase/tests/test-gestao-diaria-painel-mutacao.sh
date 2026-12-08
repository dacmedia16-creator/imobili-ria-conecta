#!/usr/bin/env bash
# Teste de MUTAÇÃO da suíte do painel por corretor (t_15372fcf): cada mutante da migration 20270310120000 TEM de
# derrubar run-gestao-diaria-painel.sh. Se algum mutante passar, a suíte não protege a regra -> sai 1.
# Mesmo banco de teste do runner, tudo em BEGIN … ROLLBACK. Uso: PSQL="bash <dir>/psql-teste.sh" bash <este arquivo>
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
MIG="$RAIZ/supabase/migrations/20270310120000_gestao_diaria_painel.sql"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# nome|expressão sed aplicada à migration
MUTANTES=(
  # Tira o PORTÃO DE EQUIPE: todo membro ativo da org entra, para qualquer papel.
  "sem_portao_equipe|s/FROM public.metas_equipe_escopo(_equipe_id) e;/FROM (SELECT m.user_id, public.equipe_vigente(m.user_id, now()) AS team_id FROM public.organization_members m WHERE m.organization_id = _org AND m.ativo) e;/"
  # Portão só no NULL: com _equipe_id informado, ignora a equipe pedida (TL veria equipe alheia).
  "portao_ignora_equipe|s/FROM public.metas_equipe_escopo(_equipe_id) e;/FROM public.metas_equipe_escopo(NULL) e;/"
  "anon_com_execute|s/GRANT EXECUTE ON FUNCTION public.gestao_diaria_painel(date, uuid) TO authenticated, service_role;/GRANT EXECUTE ON FUNCTION public.gestao_diaria_painel(date, uuid) TO authenticated, service_role, anon;/"
  "mes_valida_antes_da_permissao|0,/IF _me IS NULL OR _org IS NULL/s//IF _mes > now() THEN RAISE EXCEPTION 'x' USING ERRCODE = '22023'; END IF; IF _me IS NULL OR _org IS NULL/"
  "sem_limite_12_meses|s/interval '12 months'/interval '13 months'/"
  "dia_fora_do_mes|s/AND d.dia BETWEEN _ini AND _fim/AND d.dia BETWEEN _ini - 1 AND _fim/"
  "visita_antiga_conta|s/FILTER (WHERE d.tipo = 'visita_comprador')/FILTER (WHERE d.tipo IN ('visita_comprador', 'visita'))/"
  "captacao_descartada_conta|s/AND c.discarded_at IS NULL/AND true/"
  "captacao_so_captor|s/coalesce(c.captador_original_id, c.captor_id) AS uid/c.captor_id AS uid/"
  "venda_conta_linhas|s/sum(greatest(0, coalesce((v ->> 'lados')::integer, 0)))/count(*)/"
)
FALHAS=0
for m in "${MUTANTES[@]}"; do
  nome=${m%%|*}; expr=${m#*|}
  sed -e "$expr" "$MIG" >"$TMP/$nome.sql"
  if cmp -s "$MIG" "$TMP/$nome.sql"; then echo "ERRO: mutante $nome não alterou a migration"; exit 1; fi
  RC=0
  MIG="$TMP/$nome.sql" PSQL="$PSQL" bash "$DIR/run-gestao-diaria-painel.sh" >"$TMP/$nome.log" 2>&1 || RC=$?
  if [ "$RC" -eq 0 ]; then
    echo "SOBREVIVEU: $nome (a suíte passou com a migration alterada)"; FALHAS=$((FALHAS + 1))
  else
    echo "morto: $nome -> $(grep -m1 -E '^FALHA|^ERRO' "$TMP/$nome.log")"
  fi
done
[ "$FALHAS" -eq 0 ] || { echo "ERRO: $FALHAS mutante(s) sobreviveram"; exit 1; }
echo "MUTACAO OK: ${#MUTANTES[@]} mutantes mortos"
