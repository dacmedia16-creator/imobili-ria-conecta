#!/usr/bin/env bash
# Linha de base de isolamento com 56 atores REAIS (1 por org×papel) na cópia isolada. Saída sem PII.
# Controle positivo: cada ator precisa ver ao menos 1 linha da PRÓPRIA org em profiles (senão o teste estaria cego).
set -uo pipefail
W=/root/.hermes/kanban/workspaces/t_3279eaa2/s
C=adm-fase1
OUT=$W/linha_base/iso_real; mkdir -p "$OUT"
: > "$OUT/resumo.txt"
i=0
while read -r U O R; do
  i=$((i+1))
  docker exec -i "$C" psql -X -U supabase_admin -h localhost -d postgres -v uid="$U" -v org="$O" -v papel="$R" -f - < "$W/iso_ator.sql" > "$OUT/a$i.log" 2>&1
  prop=$(docker exec -i "$C" psql -X -U supabase_admin -h localhost -d postgres -At -f - <<<"BEGIN READ ONLY; SELECT set_config('request.jwt.claims', json_build_object('sub','$U','role','authenticated')::text, true) \\g /dev/null
SET LOCAL ROLE authenticated; SELECT count(*) FROM public.profiles WHERE organization_id='$O'; ROLLBACK;" 2>&1 | grep -E '^[0-9]+$' | tail -1)
  tabs=$(grep -c '^TAB|' "$OUT/a$i.log")
  vaz=$(awk -F'|' '/^TAB\|/ && $3!="0" && $3!="sem_grant"' "$OUT/a$i.log" | wc -l)
  sg=$(grep -c '|sem_grant$' "$OUT/a$i.log")
  ctx=$(grep -m1 '^CTX|' "$OUT/a$i.log" | cut -d'|' -f3)
  err=$(grep -c ERROR "$OUT/a$i.log")
  echo "ator=$i org=${O:0:8} papel=$R tabelas=$tabs vazamentos=$vaz sem_grant=$sg ctx_ok=$ctx proprios_profiles=$prop erros=$err" >> "$OUT/resumo.txt"
done < "$W/atores.txt"
echo "ATORES=$(wc -l < "$OUT/resumo.txt") COM_VAZAMENTO=$(grep -vc 'vazamentos=0 ' "$OUT/resumo.txt") CTX_ERRADO=$(grep -vc 'ctx_ok=true' "$OUT/resumo.txt") CEGOS=$(grep -c 'proprios_profiles=0 \|proprios_profiles= ' "$OUT/resumo.txt") COM_ERRO=$(grep -vc 'erros=0$' "$OUT/resumo.txt")"
