#!/usr/bin/env bash
# Troca de garantia/modelo + pedido do corretor + avisos (migration 20270210120000, t_4110c949) numa ÚNICA transação
# revertida (homologação ou clone, NUNCA produção). Aplica as bases da Locação que faltarem, tira a impressão digital
# (funções, tabelas, colunas, políticas e linhas das locações/documentos/anexos/links/minutas/avisos), aplica a
# migration, roda a suíte, desfaz com o rollback e confere que o esquema e os dados voltaram EXATAMENTE ao anterior.
# Por fim ROLLBACK: nada fica gravado.
# Uso: PGCONN="<conninfo da homologação>" bash supabase/tests/run-locacao-troca-garantia.sh
#  ou, num clone local isolado: PSQL="docker exec -i <container> psql -U postgres" bash ...
# Controle negativo: MIG=/dev/null roda a suíte sem a migration (tem de FALHAR).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
if [ -z "${PSQL:-}" ]; then
  PGCONN="${PGCONN:?defina PGCONN ou PSQL (homologação ou clone, nunca produção)}"
  PSQL="psql $PGCONN"
fi
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "PRODUCAO RECUSADA"; exit 1;; esac
V=20270210120000
MIG="${MIG:-$ROOT/supabase/migrations/${V}_locacao_troca_garantia.sql}"
RB="$ROOT/docs/sql/rollback/${V}_locacao_troca_garantia.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1" || true; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'')||':'||coalesce(p.proconfig::text,'')||':'||md5(pg_get_functiondef(p.oid)) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind = 'f'
  UNION ALL SELECT 'rel:'||c.relname||':'||c.relrowsecurity::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(c.relacl) a),'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'trg:'||tgrelid::regclass::text||'.'||tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'locacao%'
  UNION ALL SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) FROM pg_policies
  UNION ALL SELECT 'loc:'||id||':'||md5(row(l.*)::text) FROM public.locacoes l
  UNION ALL SELECT 'doc:'||id||':'||md5(row(d.*)::text) FROM public.locacao_documentos d
  UNION ALL SELECT 'anx:'||id||':'||md5(row(a.*)::text) FROM public.locacao_anexos a
  UNION ALL SELECT 'lnk:'||id||':'||md5(row(k.*)::text) FROM public.locacao_links k
  UNION ALL SELECT 'min:'||id||':'||md5(row(m.*)::text) FROM public.locacao_minutas m
  UNION ALL SELECT 'avi:'||id||':'||md5(row(v.*)::text) FROM public.locacao_avisos v) s),''));"
# Bases que o clone/homologação pode não ter (aplicadas só dentro da transação).
BASES=(
  "fn:public.locacao_codigo(bigint,jsonb)|20270206120000_locacao_codigo_imovel"
  "fn:public.locacao_papel_decisao(public.locacoes)|20270207120000_locacao_conferencia_contratos"
  "col:locacoes.pre_renda_tipo|20270208120000_locacao_caucao_comprovante_renda"
  "fn:public.locacao_docs_parte(public.locacoes,text,text)|20270209120000_locacao_fiador_estado_civil"
)
q1() { echo "$1" | $PSQL -X -At -q 2>/dev/null | tail -1; }
{
  echo "BEGIN;"
  for b in "${BASES[@]}"; do
    rel="${b%%|*}"; m="${b#*|}"
    case "$rel" in
      fn:*) q="SELECT to_regprocedure('${rel#fn:}') IS NOT NULL;";;
      col:*) c="${rel#col:}"; q="SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='${c%%.*}' AND column_name='${c#*.}');";;
    esac
    if [ "$(q1 "$q")" != "t" ]; then strip "$ROOT/supabase/migrations/$m.sql"; echo "\\echo [base $m]"; fi
  done
  echo "$FP"
  if [ "$MIG" != /dev/null ]; then strip "$MIG"; fi
  echo "\\echo [migration ok]"
  echo "SAVEPOINT suite;"
  strip "$HERE/locacao-troca-garantia.sql"
  strip "$HERE/locacao-troca-roteiro.sql"
  echo "SELECT CASE WHEN ok THEN 'ok   ' ELSE 'FALHA ' END || msg FROM r;"
  echo "SELECT 'TOTAL=' || count(*) || ' ok=' || count(*) FILTER (WHERE ok) || ' falhas=' || count(*) FILTER (WHERE NOT ok) FROM r;"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT suite;"
  if [ "$MIG" != /dev/null ]; then strip "$RB"; fi
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -b -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[(base|migration|rollback)|^(ok|FALHA|TOTAL=|FP=)|ERROR|LINE|DETAIL|CONTEXT|psql:" | tee /dev/stderr \
  | { OUT="$(cat)"; FPS="$(grep '^FP=' <<<"$OUT" | sort -u | wc -l)"
      if grep -qE '^FALHA|ERROR|psql:' <<<"$OUT" || ! grep -q 'falhas=0' <<<"$OUT" || [ "$FPS" != 1 ]; then
        echo "RESULTADO: FALHOU"; exit 1; fi; echo "RESULTADO: OK"; }
