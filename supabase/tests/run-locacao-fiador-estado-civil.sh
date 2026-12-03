#!/usr/bin/env bash
# Fiador: estado civil obrigatório e certidão de casamento só se casado/união estável (migration 20270209120000,
# t_2e01a599) numa ÚNICA transação revertida (homologação ou clone, NUNCA produção). Aplica as bases da Locação que
# faltarem, põe as 6 funções com o texto de produção (o mesmo do rollback), tira a impressão digital, aplica a migration,
# roda a suíte nova e, como regressão, a suíte dos links do cliente (20261124120000); desfaz a migration e confere que
# o esquema voltou EXATAMENTE ao anterior e que as 6 funções voltaram ao texto de produção (md5). Por fim ROLLBACK.
# Uso: PGCONN="<conninfo da homologação>" bash supabase/tests/run-locacao-fiador-estado-civil.sh
#      MIG=<outra migration> para o controle negativo (a suíte nova tem de falhar).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PGCONN="${PGCONN:?defina PGCONN (homologação ou clone, nunca produção)}"
case "$PGCONN" in *xvvymgurpchhlmbpjbgc*) echo "PRODUCAO RECUSADA"; exit 1;; esac
V=20270209120000
MIG="${MIG:-$ROOT/supabase/migrations/${V}_locacao_fiador_estado_civil.sql}"
RB="$ROOT/supabase/rollback/${V}_locacao_fiador_estado_civil.rollback.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'')||':'||coalesce(p.proconfig::text,'')||':'||md5(pg_get_functiondef(p.oid)) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind = 'f'
  UNION ALL SELECT 'rel:'||c.relname||':'||c.relrowsecurity::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(c.relacl) a),'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) FROM pg_policies
  UNION ALL SELECT 'loc:'||id||':'||md5(row(l.*)::text) FROM public.locacoes l
  UNION ALL SELECT 'doc:'||id||':'||md5(row(d.*)::text) FROM public.locacao_documentos d
  UNION ALL SELECT 'ct:'||locacao_id||':'||md5(row(c.*)::text) FROM public.locacao_contrato_dados c) s),''));"
# md5 (pg_get_functiondef) das 6 funções em produção, lidas em 03/12/2026 (só leitura).
PROD="locacao_checklist_l=1815a715f7e2291528680eb4fa83653e locacao_consultar_imovel=b109277dc6b503808abfd73f9f505f4b locacao_contrato_faltando=834028c1ecace362ff52a19e84e874e7 locacao_link_enviar=7c3cda9df2134a314cf11b684688b0a8 locacao_link_ler=ca7b36eb7e4a3770a2acb246fd62185c locacao_partes_json=7067838fc437c7167e3d4284ec73899d"
MD5="SELECT 'MD5 ' || CASE WHEN string_agg(p.proname || '=' || md5(pg_get_functiondef(p.oid)), ' ' ORDER BY p.proname) = '$PROD'
  THEN 'igual a produção' ELSE 'DIFERENTE de produção: ' || string_agg(p.proname || '=' || md5(pg_get_functiondef(p.oid)), ' ' ORDER BY p.proname) END
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_checklist_l', 'locacao_partes_json',
  'locacao_contrato_faltando', 'locacao_link_ler', 'locacao_link_enviar', 'locacao_consultar_imovel');"
BASES=(
  "fn:public.so_locacao_ativo(uuid)|20261122120100_papel_locacao"
  "public.locacao_pre_links|20261124120000_locacao_cliente_preenche 20261124130000_locacao_pre_aprovacao"
  "public.locacao_config_sf_backup|20261129120000_locacao_seguro_fianca_sem_docs"
  "public.locacao_minutas|20261130120000_locacao_minuta_anexada"
  "public.locacao_anexos|20261201120000_locacao_modelos_contrato"
  "public.locacao_lancamentos|20261201150000_locacao_reuniao_16_11"
  "fn:public.locacao_tem_gas(public.locacoes)|20261211120000_locacao_boletos_condominio_gas"
  "fn:public.locacao_consultar_imovel(text)|20261211130000_locacao_consultar_imovel"
  "fn:public.locacao_contas_condominio(public.locacoes)|20261211150000_locacao_agua_gas_condominio"
  "public.locacao_docs_finais|20261214130000_locacao_documentos_finais"
  "public.locacao_parceiro_pagamento|20261214140000_locacao_parceiro_pagamento"
  "public.locacao_moradores|20261216120000_locacao_moradores_pacote"
  "col:locacoes.sem_administracao|20261217120000_locacao_sem_administracao"
  "fn:public.locacao_codigo(bigint,jsonb)|20270206120000_locacao_codigo_imovel"
  "fn:public.locacao_papel_decisao(public.locacoes)|20270207120000_locacao_conferencia_contratos"
  "col:locacoes.pre_renda_tipo|20270208120000_locacao_caucao_comprovante_renda"
)
{
  echo "BEGIN;"
  for b in "${BASES[@]}"; do
    rel="${b%%|*}"; migs="${b#*|}"
    case "$rel" in
      fn:*) q="SELECT to_regprocedure('${rel#fn:}') IS NOT NULL";;
      col:*) c="${rel#col:}"; q="SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='${c%%.*}' AND column_name='${c#*.}')";;
      *) q="SELECT to_regclass('$rel') IS NOT NULL";;
    esac
    tem=$(psql "$PGCONN" -X -At -c "$q")
    if [ "$tem" != "t" ]; then for m in $migs; do strip "$ROOT/supabase/migrations/$m.sql"; echo "\\echo [base $m]"; done; fi
  done
  # As 6 funções passam a ter o texto de produção (o mesmo do rollback): o rollback prova que volta ao que está no ar.
  strip "$RB" | sed -n '/^CREATE OR REPLACE FUNCTION/,/^\$function\$;$/p'
  echo "$MD5"
  echo "$FP"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "SAVEPOINT suite;"
  strip "$HERE/locacao-fiador-estado-civil.sql"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT suite;"
  if [ "${SEM_REGRESSAO:-}" != "1" ]; then
    echo "SAVEPOINT regr;"
    # Regressão: suíte dos links do cliente. Regra nova: o fiador escolhe o estado civil no link antes de enviar
    # (solteiro(a), o mesmo que a suíte grava depois nos dados do contrato). A suíte é anterior aos moradores
    # obrigatórios (t_8f09d406): os dados do contrato dela ganham "moradores".
    strip "$HERE/locacao-links.sql" | sed -e "s/^SELECT 'TOTAL=' || /SELECT 'TOTAL=' || 'REGRESSAO-LINKS ' || /" \
      -e "s/'dia_vencimento','10')/'dia_vencimento','10','moradores','Morador Fictício')/" \
      -e "/^SELECT public.locacao_link_enviar((SELECT t FROM toks WHERE k='e')/i SELECT public.locacao_link_salvar((SELECT t FROM toks WHERE k='e'),repeat('5',64),'{\"fia_estado_civil\":\"solteiro(a)\"}');" \
      | grep -v "RAISE EXCEPTION 'Falha na suíte locacao-links'"
    echo "RESET ROLE;"
    echo "ROLLBACK TO SAVEPOINT regr;"
  fi
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "$MD5"
  echo "ROLLBACK;"
} | psql "$PGCONN" -X -q -At -b -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[(base|migration|rollback)|^(ok|FALHA|TOTAL=|FP=|MD5)|ERROR|LINE|DETAIL|CONTEXT|psql:|WARNING"
