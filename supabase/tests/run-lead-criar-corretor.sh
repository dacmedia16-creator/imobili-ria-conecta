#!/usr/bin/env bash
# Suíte "corretor e team leader cadastram lead manual" (t_b9bc4578, SPEC t_92b7bda0) na HOMOLOGAÇÃO, numa transação só,
# DESFEITA no fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   1) ANTES da migration 20270304120000: reprodução -> casos 'cr:' (corretor/TL cadastram) devem FALHAR;
#      casos 'ge:' (gestor/admin/corretor+gestor) passam e o resultado é guardado;
#   2) migration -> os mesmos casos de novo (todos passam) + gestor igual a ANTES + negativos (N1..N12);
#   3) respostas de Denis 07/12 (t_bfdac791): lead_criar_corretor_respostas.sql (R1 sem IA, R3 "Voce ja tem esse lead",
#      R4 sem prazo, D-f (b) transferência manual, D-g marca da transação) + lead_criar_corretor_aviso.sql (rodada 3:
#      WhatsApp da transferência com c2s_aviso_whats ligado = "Cadastro manual", nunca "C2S"; C2S/reativação iguais a antes);
#   4) rollback SQL -> lead_criar (3a5eb5ec...), lead_ia_iniciar (bada19ee...) e lead_c2s_aviso_texto (1aa57016...) voltam ao md5 de PRODUÇÃO, mesmo
#      proconfig/ACL, e corretor volta a 42501.
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-lead-criar-corretor.sh
#      PREREQ=1 ... (homologação atrasada: aplica antes, na mesma transação desfeita, as migrations de leads que faltam)
#      MIG=<outra migration> ... (prova de mutação: com uma migration adulterada a suíte TEM de falhar)
# Sai com código 1 em erro do psql, asserção falsa, reprodução que não falhou antes ou número de testes diferente.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
V=20270304120000
MIG="${MIG:-$RAIZ/supabase/migrations/${V}_crm_novo_lead_corretor.sql}"
RB="$RAIZ/docs/sql/rollback/${V}_crm_novo_lead_corretor.rollback.sql"
PROD_MD5=3a5eb5eccd84e80ddc2fda359714e45b
PROD_MD5_IA=bada19eed4282c10c419d751374f1b1e
PROD_MD5_AV=1aa570166d57185ef64719dbc5990817
ESPERADOS=${ESPERADOS:-157}
REPRO_ESPERADAS=14
FN="'public.lead_criar(text,text,text,text,text,uuid,uuid)'::regprocedure"
FNIA="'public.lead_ia_iniciar()'::regprocedure"
FNAV="'public.lead_c2s_aviso_texto(uuid,boolean)'::regprocedure"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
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
             20270120120000_leads_c2s_link_lais 20270121120000_leads_arquivar 20270219120000_leads_origens_painel \
             20270223120000_leads_chavesnamao 20270224120000_leads_distribuicao_modos; do
      sem_tx "$RAIZ/supabase/migrations/$f.sql"; done
  fi
  echo "CREATE TEMP TABLE _t (n serial, nome text, ok boolean, info text);"
  echo "CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid);"
  echo "CREATE TEMP TABLE _g (fase text, caso text, st text, resp text, eventos text, notif bigint, sem_aceite boolean, autor_ok boolean);"
  echo "CREATE OR REPLACE FUNCTION pg_temp.como(_uid uuid) RETURNS void LANGUAGE plpgsql AS \$c\$ BEGIN"
  echo "  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);"
  echo "  PERFORM set_config('request.jwt.claim.sub', _uid::text, true); PERFORM set_config('mt.ctx', '', true); END \$c\$;"
  # Fotografia do catálogo ANTES (N12): atributos de lead_criar e md5 das demais funções/políticas de leads.
  echo "CREATE TEMP TABLE _ddl AS SELECT p.proconfig::text AS cfg, coalesce(p.proacl::text, '') AS acl,"
  echo "  md5(pg_get_functiondef(p.oid)) AS antes, (SELECT md5(string_agg(x, ',' ORDER BY x)) FROM ("
  echo "     SELECT q.oid::regprocedure::text || md5(pg_get_functiondef(q.oid)) x FROM pg_proc q"
  echo "      WHERE q.pronamespace = 'public'::regnamespace AND q.proname IN ('leads_gestor', 'lead_inserir', 'lead_pode_ser_responsavel',"
  echo "            'lead_ctx', 'lead_distribuir', 'lead_notificar', 'lead_atribuir', 'leads_responsaveis_visiveis', 'lead_contatos')"
  echo "     UNION ALL SELECT policyname || cmd || coalesce(qual, '') || coalesce(with_check, '') FROM pg_policies WHERE schemaname = 'public' AND tablename = 'leads') s) AS h"
  echo "  , (SELECT q.proconfig::text FROM pg_proc q WHERE q.oid = $FNIA) AS ia_cfg,"
  echo "    (SELECT coalesce(q.proacl::text, '') FROM pg_proc q WHERE q.oid = $FNIA) AS ia_acl,"
  echo "    (SELECT md5(pg_get_functiondef(q.oid)) FROM pg_proc q WHERE q.oid = $FNIA) AS ia_antes,"
  echo "    (SELECT q.proconfig::text FROM pg_proc q WHERE q.oid = $FNAV) AS av_cfg,"
  echo "    (SELECT coalesce(q.proacl::text, '') FROM pg_proc q WHERE q.oid = $FNAV) AS av_acl"
  echo "  FROM pg_proc p WHERE p.oid = $FN;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: lead_criar ANTES = corpo de producao (md5 $PROD_MD5)', antes = '$PROD_MD5', antes FROM _ddl;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: lead_ia_iniciar ANTES = corpo de producao (md5 $PROD_MD5_IA)', ia_antes = '$PROD_MD5_IA', ia_antes FROM _ddl;"
  cat "$DIR/lead_criar_corretor_base.sql"
  echo "SET LOCAL t.fase = '1';"
  cat "$DIR/lead_criar_corretor_fase.sql"
  echo "UPDATE _t SET nome = 'ANTES (esperado FALHAR) ' || nome WHERE nome LIKE 'cr:%';"
  echo "UPDATE _t SET nome = 'ANTES ' || nome WHERE nome LIKE 'ge:%';"
  cat "$DIR/lead_criar_corretor_aviso_antes.sql"
  sem_tx "$MIG"
  echo "SET LOCAL t.fase = '2';"
  cat "$DIR/lead_criar_corretor_fase.sql"
  # Gestor/admin/corretor+gestor: mesmo resultado antes e depois (status, responsável, eventos, avisos, aceite, autor).
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ge: ' || a.caso || ' igual antes x depois (responsavel, eventos, avisos, aceite)',"
  echo "  (a.st, a.resp, a.eventos, a.notif, a.sem_aceite, a.autor_ok) IS NOT DISTINCT FROM (d.st, d.resp, d.eventos, d.notif, d.sem_aceite, d.autor_ok),"
  echo "  a.eventos || ' n=' || a.notif || ' | ' || d.eventos || ' n=' || d.notif FROM _g a JOIN _g d ON d.caso = a.caso AND d.fase = '2' WHERE a.fase = '1';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ge: gestor com responsavel = 1 aviso ao escolhido, evento \"escolhido pelo gestor\"',"
  echo "  notif = 1 AND eventos = 'atribuido:escolhido pelo gestor,criado:' AND resp = (SELECT v::text FROM _ids WHERE k = 'C1'), eventos || ' n=' || notif"
  echo "  FROM _g WHERE fase = '2' AND caso = 'gestor com responsavel';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'ge: gestor sem responsavel passa pela distribuicao (evento \"entrada manual\")',"
  echo "  eventos LIKE '%entrada manual%' AND eventos NOT LIKE '%cadastrado pelo próprio corretor%', eventos"
  echo "  FROM _g WHERE fase = '2' AND caso = 'gestor sem responsavel';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'T7 corretor+gestor usa o caminho do gestor (sem \"cadastrado pelo proprio corretor\")',"
  echo "  eventos NOT LIKE '%cadastrado pelo próprio corretor%' AND eventos LIKE '%entrada manual%', eventos"
  echo "  FROM _g WHERE fase = '2' AND caso = 'corretor+gestor sem responsavel';"
  cat "$DIR/lead_criar_corretor.sql"
  cat "$DIR/lead_criar_corretor_respostas.sql"
  cat "$DIR/lead_criar_corretor_aviso.sql"
  # Rollback: corpo de produção, mesmos atributos, e corretor volta a ser barrado.
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: lead_criar volta ao md5 de producao, mesmo search_path/SECURITY DEFINER/ACL',"
  echo "  md5(pg_get_functiondef(p.oid)) = '$PROD_MD5' AND p.prosecdef AND p.proconfig::text = d.cfg AND coalesce(p.proacl::text, '') = d.acl,"
  echo "  md5(pg_get_functiondef(p.oid)) FROM pg_proc p, _ddl d WHERE p.oid = $FN;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: lead_ia_iniciar volta ao md5 de producao, mesmo search_path/SECURITY DEFINER/ACL',"
  echo "  md5(pg_get_functiondef(p.oid)) = '$PROD_MD5_IA' AND p.prosecdef AND p.proconfig::text = d.ia_cfg AND coalesce(p.proacl::text, '') = d.ia_acl,"
  echo "  md5(pg_get_functiondef(p.oid)) FROM pg_proc p, _ddl d WHERE p.oid = $FNIA;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: lead_c2s_aviso_texto volta ao md5 de producao, mesmo search_path/SECURITY DEFINER/ACL',"
  echo "  md5(pg_get_functiondef(p.oid)) = '$PROD_MD5_AV' AND p.prosecdef AND p.proconfig::text = d.av_cfg AND coalesce(p.proacl::text, '') = d.av_acl,"
  echo "  md5(pg_get_functiondef(p.oid)) FROM pg_proc p, _ddl d WHERE p.oid = $FNAV;"
  echo "DO \$r\$ DECLARE r record; BEGIN"
  echo "  r := pg_temp.cria((SELECT v FROM _ids WHERE k = 'C1'), '15900089001', NULL);"
  echo "  INSERT INTO _t (nome, ok, info) SELECT 'rollback: corretor volta a receber 42501', r.st = '42501', r.st || ' ' || coalesce(r.msg, '');"
  echo "END \$r\$;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
TOTAL=$(echo "$OUT" | awk '/^RESULTADO /{split($2, a, "/"); print a[2]} END{}')
[ "${TOTAL:-0}" = "$ESPERADOS" ] || { echo "ERRO: esperado $ESPERADOS testes, veio '${TOTAL:-nenhum}'"; exit 1; }
REPRO=$(echo "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\) cr: /{n++} END{print n+0}')
[ "$REPRO" = "$REPRO_ESPERADAS" ] || { echo "ERRO: as $REPRO_ESPERADAS reproduções (corretor/TL) deveriam falhar antes da migration; falharam $REPRO"; exit 1; }
RUINS=$(echo "$OUT" | awk '/^FAIL / && !/^FAIL ANTES \(esperado FALHAR\) /{n++} END{print n+0}')
[ "$RUINS" = 0 ] || { echo "ERRO: $RUINS falha(s) fora da reprodução"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / gestor igual / rollback volta ao corpo de producao)"
