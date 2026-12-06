#!/usr/bin/env bash
# Suíte "Distribuição dos leads em 4 modos" (t_737ad55e, SPEC t_f6d0fcc3 §10) na HOMOLOGAÇÃO, numa transação só,
# DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção. Nenhum WhatsApp sai (só a fila é conferida).
#   1) pré-requisitos (leads-distribuicao/prereq.sh): homologação = funções de leads de PRODUÇÃO (md5 conferido);
#   2) fixture fictícia (2 imobiliárias, 2 equipes) + regressão dos 3 valores de hoje + C2S ANTES da migration;
#   3) ANTES: reprodução "fila editável existe" deve FALHAR;
#   4) migration 20270224120000 -> regressão de novo (tem de dar a MESMA lista) -> config das imobiliárias reais
#      intacta -> suíte F1/F2/F3 (T2–T27);
#   5) T13 rollback: com uma imobiliária no modo novo -> funções voltam ao md5 de produção, ela volta a
#      captador_depois_rodizio e o catálogo volta igual (fingerprint).
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-leads-distribuicao.sh
# Sai com código 1 em erro do psql, asserção falsa, regressão diferente ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
S="$DIR/leads-distribuicao"
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG="$RAIZ/supabase/migrations/20270224120000_leads_distribuicao_modos.sql"
RB="$RAIZ/docs/sql/rollback/20270224120000_leads_distribuicao_modos.rollback.sql"
ESPERADOS=${ESPERADOS:-91}
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
MD5Q="SELECT string_agg(proname || '=' || md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace AND proname IN ('lead_atribuir', 'lead_config_salvar', 'lead_distribuir', 'lead_rodizio_proximo', 'leads_processar_prazos')"
# pg_get_functiondef de PRODUÇÃO em 06/12/2026 (leitura só, supabase_read_only_user).
PROD_MD5="lead_atribuir=a0912a2b1343ab49dd940fde8824f59d,lead_config_salvar=a06f2a7f740f48df9a85808c73006852,lead_distribuir=0393a84859ec41bd5da6d3058f6d2e62,lead_rodizio_proximo=99e4210dc1f9a09bdcf3929f6cf3356b,leads_processar_prazos=34031f71d12ed128002e77532ab60f2b"
# Funções do PR1/PR2a que tocam a distribuição e o aviso: não podem mudar.
MD5V="SELECT string_agg(proname || '=' || md5(pg_get_functiondef(oid)), ',' ORDER BY proname) FROM pg_proc
 WHERE pronamespace = 'public'::regnamespace AND proname IN ('lead_portal_aviso_enfileirar', 'lead_c2s_receber', 'lead_avisos_corretor_reservar', 'lead_mandar_banco', 'lead_ja_recebeu', 'lead_pode_ser_responsavel')"
# Config de distribuição das imobiliárias que NÃO são da suíte (na homologação; em produção: Única, Eleita, Volute...).
CFG="SELECT md5(coalesce(string_agg(organization_id::text || distribuicao || prazo_aceite_min || coalesce(rodizio_ultimo_id::text, '-'), ',' ORDER BY organization_id), ''))
 FROM public.lead_config WHERE organization_id::text NOT LIKE 'd1500000-%'"
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proconfig::text,'')||':'||coalesce(p.proacl::text,'')||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'pol:'||tablename||'.'||policyname||':'||coalesce(qual,'') FROM pg_policies WHERE schemaname='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'colacl:'||table_name||'.'||column_name||':'||grantee||':'||privilege_type FROM information_schema.column_privileges WHERE table_schema='public' AND table_name IN ('leads','lead_config')
  UNION ALL SELECT 'trg:'||tgrelid::regclass::text||'.'||tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE 'lead%'
  UNION ALL SELECT 'acl:'||c.relname||':'||coalesce(c.relacl::text,'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace) s),''))"
OUT=$({
  echo "BEGIN;"
  bash "$S/prereq.sh"
  cat "$RAIZ/scripts/leads-origens-test/helpers.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'base: 5 funções da distribuição iguais à produção de 06/12 (md5)', ($MD5Q) = '$PROD_MD5', ($MD5Q);"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h, ($MD5V) AS v, ($CFG) AS c;"
  cat "$S/base.sql"
  cat "$S/regressao.sql"
  echo "CREATE TEMP TABLE _reg_antes AS SELECT pg_temp.regressao() AS r;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ANTES (esperado FALHAR) fila editável e pausa existem', to_regprocedure('public.lead_fila_ler()') IS NOT NULL, 'ok';"
  sem_tx "$MIG"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: fila, pausa e RPCs criadas', to_regprocedure('public.lead_fila_ler()') IS NOT NULL AND to_regclass('public.lead_fila_pausa') IS NOT NULL, 'ok';"
  echo "CREATE TEMP TABLE _reg_depois AS SELECT pg_temp.regressao() AS r;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T1 regressão captador_depois_rodizio / rodizio / manual / job / gestor / C2S: mesma lista antes e depois (' || cardinality(a.r) || ' itens)', a.r = d.r AND cardinality(a.r) = 20, CASE WHEN a.r = d.r THEN left(array_to_string(d.r, ' || '), 600) ELSE (SELECT string_agg('#' || i || ' ANTES=' || a.r[i] || ' DEPOIS=' || d.r[i], ' ## ') FROM generate_subscripts(a.r, 1) i WHERE a.r[i] IS DISTINCT FROM d.r[i]) END FROM _reg_antes a, _reg_depois d;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'Única intacta: config de distribuição das imobiliárias reais igual (modo, prazo, ponteiro)', c = ($CFG), 'ok' FROM _fp;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'Única intacta: aviso, C2S, banco e regras de elegibilidade com o mesmo md5', v = ($MD5V), ($MD5V) FROM _fp;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'imobiliárias existentes continuam distribuindo na hora (dist_fora_horario=true); nova nasce esperando as 8h', NOT EXISTS (SELECT 1 FROM public.lead_config WHERE NOT dist_fora_horario) AND (SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_config' AND column_name = 'dist_fora_horario') = 'false', 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'funções novas sem EXECUTE para anon; internas sem authenticated', NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_distribuicao_salvar','lead_fila_ler','lead_fila_ordenar','lead_fila_pausar','lead_fila_elegivel','lead_proxima_abertura','lead_equipe_do','lead_equipe_proximo','lead_prazo_ate_limpar') AND has_function_privilege('anon', p.oid, 'EXECUTE')) AND NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('lead_fila_elegivel','lead_proxima_abertura','lead_equipe_do','lead_equipe_proximo','lead_prazo_ate_limpar','lead_distribuir','leads_processar_prazos','lead_rodizio_proximo') AND has_function_privilege('authenticated', p.oid, 'EXECUTE')) AND NOT has_table_privilege('authenticated', 'public.lead_fila', 'SELECT') AND NOT has_table_privilege('anon', 'public.lead_fila_pausa', 'SELECT'), 'ok';"
  cat "$S/helpers.sql"
  cat "$S/test_distribuicao.sql"
  # T13: rollback com a imobiliária A num modo novo e a B no antigo.
  echo "UPDATE public.lead_config SET distribuicao = 'captador_equipe' WHERE organization_id = 'd1500000-0000-4000-8000-0000000000a0';"
  echo "UPDATE public.lead_config SET distribuicao = 'rodizio' WHERE organization_id = 'd1500000-0000-4000-8000-0000000000b0';"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T13 rollback: 5 funções voltam ao md5 de produção (pg_get_functiondef + atributos)', ($MD5Q) = '$PROD_MD5', ($MD5Q);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T13 rollback: imobiliária no modo novo volta a captador_depois_rodizio; a do modo antigo fica', (SELECT distribuicao FROM public.lead_config WHERE organization_id = 'd1500000-0000-4000-8000-0000000000a0') = 'captador_depois_rodizio' AND (SELECT distribuicao FROM public.lead_config WHERE organization_id = 'd1500000-0000-4000-8000-0000000000b0') = 'rodizio', 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T13 rollback: tabelas, colunas e funções novas somem; leads e eventos ficam', to_regclass('public.lead_fila') IS NULL AND to_regclass('public.lead_fila_pausa') IS NULL AND to_regprocedure('public.lead_fila_ler()') IS NULL AND to_regprocedure('public.lead_proxima_abertura(timestamptz)') IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('prazo_aceite_ate', 'distribuir_apos', 'dist_fora_horario', 'prazo_aceite_equipe_min')) AND EXISTS (SELECT 1 FROM public.leads WHERE organization_id = 'd1500000-0000-4000-8000-0000000000a0') AND EXISTS (SELECT 1 FROM public.lead_eventos WHERE organization_id = 'd1500000-0000-4000-8000-0000000000a0'), 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T13 rollback: catálogo volta igual (fingerprint) e config das imobiliárias reais intacta', h = ($FP) AND c = ($CFG) AND v = ($MD5V), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT" | grep -v NOTICE; echo "ERRO: psql falhou"; exit 1; }
OUT=$(printf '%s\n' "$OUT" | grep -v -E 'NOTICE|WARNING')
echo "$OUT"
echo "$OUT" | grep -q '^FAIL ANTES (esperado FALHAR) fila editável e pausa existem' || { echo "ERRO: a reprodução deveria falhar antes da migration"; exit 1; }
FALHAS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/\(esperado FALHAR\)/ {n++} END {print n+0}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s) depois da migration"; exit 1; }
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / regressão igual / Única intacta / rollback volta ao md5 de produção)"
