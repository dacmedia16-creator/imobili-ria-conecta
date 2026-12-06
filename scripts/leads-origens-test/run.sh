#!/usr/bin/env bash
# Suíte "Origens dos leads" (t_badc5082, PR1 da SPEC t_96df44f9) na HOMOLOGAÇÃO, numa transação só, DESFEITA no fim
# (ROLLBACK). Nada fica gravado. Nunca rodar em produção. Nenhum WhatsApp sai (só a fila do banco é conferida).
#   1) PREREQ=1: aplica, na mesma transação, as migrations de leads que a homologação ainda não tem (base = produção);
#   2) fixture fictícia (2 imobiliárias) + regressão ZAP/C2S ANTES da migration (lista de resultados);
#   3) ANTES: reprodução "painel de origens existe" deve FALHAR;
#   4) migration 20270219120000 -> regressão de novo (tem de dar a MESMA lista) -> suíte (papel, cross-org, token,
#      contadores, destinatário/idempotência, dedupe);
#   5) Eleita/Volute fictícias com os ids de produção -> migration 20270220120000 -> conferência "tudo desligado";
#   6) rollbacks (na ordem) -> funções voltam ao md5 de produção e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" PREREQ=1 bash scripts/leads-origens-test/run.sh
# Sai com código 1 em erro do psql, asserção falsa, regressão diferente ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
MIG="$RAIZ/supabase/migrations/20270219120000_leads_origens_painel.sql"
CFG="$RAIZ/supabase/migrations/20270220120000_leads_origens_eleita_volute.sql"
RB="$RAIZ/docs/sql/rollback/20270219120000_leads_origens_painel.rollback.sql"
RBCFG="$RAIZ/docs/sql/rollback/20270220120000_leads_origens_eleita_volute.rollback.sql"
MIG2="$RAIZ/supabase/migrations/20270223120000_leads_chavesnamao.sql"
RB2="$RAIZ/docs/sql/rollback/20270223120000_leads_chavesnamao.rollback.sql"
ESPERADOS=${ESPERADOS:-223}
# Funções que o PR2a recria (lead_inserir = produção; as outras duas = PR1): o rollback do PR2a tem de devolvê-las iguais.
MD5PR1="SELECT string_agg(proname||'='||md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc
 WHERE pronamespace='public'::regnamespace AND proname IN ('lead_inserir','lead_grupo_olx_receber','lead_origem_token')"
# Fixture A como no início (tokens da suíte, aviso desligado, rodízio do começo): a regressão do PR2a roda igual antes/depois.
RESET_A="UPDATE public.lead_config SET grupo_olx_token_hash = encode(extensions.digest('zapA_' || repeat('a', 40), 'sha256'), 'hex'),
  c2s_token_hash = encode(extensions.digest('c2sA_' || repeat('c', 40), 'sha256'), 'hex'), c2s_desde = now() - interval '1 day',
  c2s_aviso_whats = false, portal_aviso_whats = false, rodizio_ultimo_id = NULL, leads_juntar_horas = 24
  WHERE organization_id = 'a2c00000-0000-4000-8000-0000000000a0';"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proconfig::text,'')||':'||coalesce(p.proacl::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname||':'||coalesce(qual,'') FROM pg_policies WHERE schemaname='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'trg:'||tgrelid::regclass::text||'.'||tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'leads%'
  UNION ALL SELECT 'acl:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace) s),''))"
MD5Q="SELECT string_agg(proname||'='||md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc
 WHERE pronamespace='public'::regnamespace AND proname IN ('lead_grupo_olx_receber','lead_grupo_olx_token','lead_c2s_receber','lead_avisos_corretor_reservar')"
PROD_MD5="lead_avisos_corretor_reservar=22519b37ad42e14b66a880438e03095e,lead_c2s_receber=b8d43561aa692d76b966252f0b9cafbf,lead_grupo_olx_receber=b97c350e5c3cede20f3f189e19f29db9,lead_grupo_olx_token=a1ef245e171ce01976196eb03f6cdf2b"
OUT=$({
  echo "BEGIN;"
  if [ "${PREREQ:-0}" = "1" ]; then
    echo "DO \$p\$ BEGIN IF to_regprocedure('public.eh_so_locacao(uuid)') IS NULL THEN"
    echo "  CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';"
    echo "END IF; END \$p\$;"
    for f in 20261213120000_leads_ia_modo_equipe 20270102120000_leads_c2s 20270103120000_leads_gestor_ve_equipe \
             20270104120000_leads_sem_responsavel_so_admin 20270105120000_crm_funil_locacao \
             20270108120000_leads_reativacao_c2s_victoria 20270114120000_leads_c2s_aviso_limpo \
             20270115120000_leads_reativo_denis 20270116120000_leads_reativacao_pagina \
             20270118120000_leads_reativo_descartar 20270119120000_leads_c2s_sem_corretor \
             20270120120000_leads_c2s_link_lais 20270121120000_leads_arquivar; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  cat "$DIR/helpers.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'base: 4 funções iguais à produção de 06/12 (md5)', ($MD5Q) = '$PROD_MD5', ($MD5Q);"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  cat "$DIR/base.sql"
  cat "$DIR/regressao.sql"
  echo "CREATE TEMP TABLE _reg_antes AS SELECT pg_temp.regressao() AS r;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES (esperado FALHAR) painel de origens existe', to_regprocedure('public.lead_origens_painel()') IS NOT NULL, 'ok';"
  sem_tx "$MIG"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: painel criado', to_regprocedure('public.lead_origens_painel()') IS NOT NULL, 'ok';"
  echo "CREATE TEMP TABLE _reg_depois AS SELECT pg_temp.regressao() AS r;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'regressão ZAP/C2S: mesmos resultados antes e depois (' || cardinality(a.r) || ' itens)', a.r = d.r AND cardinality(a.r) = 26, array_to_string(d.r, ' | ') FROM _reg_antes a, _reg_depois d;"
  cat "$DIR/test_origens.sql"
  # Eleita e Volute não existem na homologação: cria com os ids de produção e nomes fictícios (transação desfeita).
  echo "INSERT INTO public.organizations (id, slug, nome, status) VALUES ('318bb5db-8c3d-4c40-8b13-e92ec5ad8273', 'teste-ficticia-el', 'Ficticia EL', 'ativa'), ('b775f8ae-4269-471a-93bb-5901ea87e310', 'teste-ficticia-vo', 'Ficticia VO', 'ativa') ON CONFLICT (id) DO NOTHING;"
  sem_tx "$CFG"
  cat "$DIR/test_config_inicial.sql"
  # PR2a (t_11a77c19): Chaves na Mão + lead_portal_juntar. Reprodução ANTES (deve falhar), regressão ZAP/C2S igual
  # antes/depois da migration do PR2a (mesma fixture), suíte do Chaves, trava do rollback e rollback -> corpos do PR1.
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES PR2a (esperado FALHAR) Chaves na Mão recebe lead', to_regprocedure('public.lead_chavesnamao_receber(text,jsonb)') IS NOT NULL, 'ok';"
  echo "CREATE TEMP TABLE _md5_pr1 AS SELECT ($MD5PR1) AS h;"
  echo "$RESET_A"
  echo "CREATE TEMP TABLE _reg2_antes AS SELECT pg_temp.regressao() AS r;"
  sem_tx "$MIG2"
  echo "$RESET_A"
  echo "CREATE TEMP TABLE _reg2_depois AS SELECT pg_temp.regressao() AS r;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'PR2a: regressão ZAP/C2S igual antes e depois (' || cardinality(a.r) || ' itens)', a.r = d.r AND cardinality(a.r) = 26, array_to_string(d.r, ' | ') FROM _reg2_antes a, _reg2_depois d;"
  cat "$DIR/test_chavesnamao.sql"
  # Trava do rollback: com lead do Chaves na Mão gravado, o rollback PARA (não apaga lead nenhum).
  printf '%s\n' "\\set rb2 \`grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*\$' $RB2\`"
  echo "CREATE TEMP TABLE _rb2 AS SELECT :'rb2'::text AS s;"
  echo "DO \$x\$ DECLARE _m text; BEGIN BEGIN EXECUTE (SELECT s FROM _rb2); _m := 'rodou'; EXCEPTION WHEN raise_exception THEN _m := SQLERRM; END;
    PERFORM pg_temp.ok('rollback PR2a: com lead do Chaves gravado, PARA sem apagar', _m LIKE 'Há leads do Chaves na Mão%' AND EXISTS (SELECT 1 FROM public.leads WHERE origem = 'chavesnamao'), _m); END \$x\$;"
  # Para exercitar o rollback, tira só os leads fictícios do Chaves (transação desfeita no fim).
  echo "DELETE FROM public.leads WHERE origem = 'chavesnamao' AND organization_id IN ('a2c00000-0000-4000-8000-0000000000a0', 'b2c00000-0000-4000-8000-0000000000b0');"
  # Fixture de C2S (PR1, já em produção) + sentinela de outra origem ANTES do rollback (t_c75e3dd7): o rollback do
  # PR2a só pode apagar o que criou (origem 'chavesnamao'). Um lead C2S novo gera lead, contador e aviso do C2S.
  echo "$RESET_A"
  echo "UPDATE public.lead_config SET c2s_aviso_whats = true WHERE organization_id = 'a2c00000-0000-4000-8000-0000000000a0';"
  echo "CREATE TEMP TABLE _c2s_rb AS SELECT pg_temp.c2s('c2sA_' || repeat('c', 40), 'KRB1', '5515900002091', 'origens-a20004@exemplo.test') AS r;"
  echo "INSERT INTO public.lead_portal_recebimentos (organization_id, resultado, origem) VALUES ('a2c00000-0000-4000-8000-0000000000a0', 'ok', 'imovelweb');"
  echo "INSERT INTO public.lead_portal_avisos (organization_id, lead_id, externo_id, origem) SELECT organization_id, id, 'SENT-IW1', 'imovelweb' FROM public.leads WHERE organization_id = 'a2c00000-0000-4000-8000-0000000000a0' AND origem = 'c2s' LIMIT 1;"
  PRESERVA="SELECT jsonb_build_object(
    'c2s_leads', (SELECT count(*) FROM public.leads WHERE origem = 'c2s'),
    'c2s_origens', (SELECT jsonb_agg(jsonb_build_array(organization_id, total, ultimo_resultado, ultimo_erro, token_hash IS NULL) ORDER BY organization_id) FROM public.lead_origens WHERE origem = 'c2s'),
    'c2s_ignorados', (SELECT count(*) FROM public.lead_c2s_ignorados),
    'c2s_avisos', (SELECT count(*) FROM public.lead_avisos_corretor WHERE evento = 'c2s'),
    'c2s_token', (SELECT count(*) FROM public.lead_config WHERE c2s_token_hash IS NOT NULL),
    'zap_receb', (SELECT count(*) FROM public.lead_portal_recebimentos WHERE origem = 'grupo_olx'),
    'zap_avisos', (SELECT count(*) FROM public.lead_portal_avisos WHERE origem = 'grupo_olx'),
    'outra_receb', (SELECT count(*) FROM public.lead_portal_recebimentos WHERE origem NOT IN ('grupo_olx', 'chavesnamao')),
    'outra_avisos', (SELECT count(*) FROM public.lead_portal_avisos WHERE origem NOT IN ('grupo_olx', 'chavesnamao')))"
  echo "CREATE TEMP TABLE _preserva AS SELECT ($PRESERVA) AS j;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'fixture rollback PR2a: C2S recebido (lead, contador, aviso) + recebimentos do Chaves + sentinela de outra origem', (SELECT r FROM _c2s_rb) = 'ok' AND (j->>'c2s_leads')::int > 0 AND (j->>'c2s_avisos')::int > 0 AND j->'c2s_origens' IS NOT NULL AND (j->>'outra_receb')::int = 1 AND (j->>'outra_avisos')::int = 1 AND EXISTS (SELECT 1 FROM public.lead_portal_recebimentos WHERE origem = 'chavesnamao') AND EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE origem = 'chavesnamao'), (SELECT r FROM _c2s_rb) || ' ' || j::text FROM _preserva;"
  sem_tx "$RB2"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback PR2a: lead_inserir + ZAP + link voltam ao md5 de produção/PR1', ($MD5PR1) = h, ($MD5PR1) FROM _md5_pr1;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback PR2a: C2S, Grupo ZAP e outra origem preservados (leads, contador, ignorados, avisos, token, recebimentos)', j = ($PRESERVA), ($PRESERVA)::text FROM _preserva;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback PR2a: recebimentos e avisos do Chaves na Mão removidos', NOT EXISTS (SELECT 1 FROM public.lead_portal_recebimentos WHERE origem = 'chavesnamao') AND NOT EXISTS (SELECT 1 FROM public.lead_portal_avisos WHERE origem = 'chavesnamao'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback PR2a: funções do Chaves somem e CHECK volta', to_regprocedure('public.lead_chavesnamao_receber(text,jsonb)') IS NULL AND to_regprocedure('public.lead_portal_juntar(uuid,text,text,text,text,text,text)') IS NULL AND (SELECT pg_get_constraintdef(oid) NOT LIKE '%chavesnamao%' FROM pg_constraint WHERE conname = 'leads_origem_check'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback PR2a: link do Chaves apagado', NOT EXISTS (SELECT 1 FROM public.lead_origens WHERE origem = 'chavesnamao' AND token_hash IS NOT NULL), 'ok';"
  # Rollbacks na ordem (a config inicial primeiro). Os leads fictícios ficam até o ROLLBACK final.
  sem_tx "$RBCFG"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: 4 funções voltam ao md5 de produção', ($MD5Q) = '$PROD_MD5', ($MD5Q);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: lead_origens e funções novas somem', to_regclass('public.lead_origens') IS NULL AND to_regprocedure('public.lead_origens_painel()') IS NULL AND to_regprocedure('public.lead_portal_aviso_enfileirar()') IS NULL, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catálogo volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT" | grep -v NOTICE; echo "ERRO: psql falhou"; exit 1; }
OUT=$(printf '%s\n' "$OUT" | grep -v NOTICE)
echo "$OUT"
echo "$OUT" | grep -q '^FAIL ANTES (esperado FALHAR) painel de origens existe' || { echo "ERRO: a reprodução deveria falhar antes da migration"; exit 1; }
echo "$OUT" | grep -q '^FAIL ANTES PR2a (esperado FALHAR) Chaves na Mão recebe lead' || { echo "ERRO: a reprodução do PR2a deveria falhar antes da migration"; exit 1; }
FALHAS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/\(esperado FALHAR\)/ {n++} END {print n+0}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s) depois da migration"; exit 1; }
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / regressão ZAP-C2S igual / 2 organizações / config inicial desligada / rollback volta igual)"
