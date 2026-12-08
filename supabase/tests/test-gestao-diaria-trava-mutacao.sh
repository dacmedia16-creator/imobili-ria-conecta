#!/usr/bin/env bash
# Teste de MUTAÇÃO da suíte da trava D2 (t_3fb22707): cada mutante da migration 20270309120000 TEM de derrubar
# run-gestao-diaria-trava.sh. Se algum mutante passar, a suíte não protege a regra -> sai 1.
# Homologação (mesmo PSQL do runner), tudo em BEGIN … ROLLBACK. Uso: PSQL="bash <dir>/hw.sh" bash <este arquivo>
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
MIG="$RAIZ/supabase/migrations/20270309120000_diario_admin_nao_lanca.sql"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# nome|expressão sed aplicada à migration
MUTANTES=(
  "sem_portao|s/USING ERRCODE = '42501';\$/USING ERRCODE = '42501'; -- x/; s/AND ur.role IN ('admin', 'super_admin'))/AND ur.role IN ('financeiro'))/"
  "opcao1_trava_papel_duplo|s/AND ur.role IN ('corretor', 'gestor', 'team_leader'))/AND ur.role IN ('financeiro'))/"
  "papel_de_qualquer_org|0,/AND ur.organization_id = NEW.organization_id/s///"
  "so_admin|s/ur.role IN ('admin', 'super_admin')/ur.role IN ('admin')/"
  "codigo_errado|s/não lançam no diário.' USING ERRCODE = '42501'/não lançam no diário.' USING ERRCODE = '22023'/"
  # (o ramo "Usuário inativo" do corpo é redundante com a policy usuario_ativo: mutá-lo não muda o resultado)
  "corpo_dia_40|s/NEW.dia < _hoje - 31/NEW.dia < _hoje - 40/"
  "corpo_sem_visita|s/IF NEW.tipo = 'visita' THEN/IF false THEN/"
)
FALHAS=0
for m in "${MUTANTES[@]}"; do
  nome=${m%%|*}; expr=${m#*|}
  sed -e "$expr" "$MIG" >"$TMP/$nome.sql"
  if cmp -s "$MIG" "$TMP/$nome.sql"; then echo "ERRO: mutante $nome não alterou a migration"; exit 1; fi
  RC=0
  MIG="$TMP/$nome.sql" PSQL="$PSQL" bash "$DIR/run-gestao-diaria-trava.sh" >"$TMP/$nome.log" 2>&1 || RC=$?
  if [ "$RC" -eq 0 ]; then
    echo "SOBREVIVEU: $nome (a suíte passou com a migration alterada)"; FALHAS=$((FALHAS + 1))
  else
    echo "morto: $nome -> $(grep -m1 -E '^FALHA|^ERRO' "$TMP/$nome.log")"
  fi
done
[ "$FALHAS" -eq 0 ] || { echo "ERRO: $FALHAS mutante(s) sobreviveram"; exit 1; }
echo "MUTACAO OK: ${#MUTANTES[@]} mutantes mortos"
