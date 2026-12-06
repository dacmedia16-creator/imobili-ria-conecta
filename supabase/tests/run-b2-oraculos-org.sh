#!/usr/bin/env bash
# Suíte Lote B2 (t_2566b491): oráculos de papel/admin por organização (migration 20261206120000) + REVOKE das 2 RPCs
# públicas antigas (migration 20261206120100). Roda na HOMOLOGAÇÃO (ou clone), numa ÚNICA transação DESFEITA no fim.
# Nunca produção. Nada fica gravado.
#   1) espelho de produção (corpos/donos/EXECUTE que a homologação tem atrasados) + base = md5 de produção;
#   2) fixture sintética org A × org B + super admin da plataforma; "foto" de ~80 chamadas por papel (antes);
#   3) ANTES: reproduções que DEVEM FALHAR (corretor da B vê o papel de corretor da A, confirma admin da plataforma,
#      sonda módulo da A; S1 sem org_isolation: is_sale_* da outra org vira true);
#   4) migrations A e B -> asserções: negativos de outra org, mesma org, próprio usuário, plataforma, sem usuário,
#      políticas e lista anon inalteradas, RPCs antigas negadas a anon/authenticated e ok para service_role/postgres;
#   5) rollbacks B e A -> md5 dos corpos e EXECUTE = produção; catálogo e "foto" iguais ao antes;
#   6) reaplica A e B -> "foto" igual à do depois. ROLLBACK.
# Uso: PSQL="bash <dir>/hw.sh" bash supabase/tests/run-b2-oraculos-org.sh
#   (hw.sh = psql da homologação qvhyepwduhlgqwpgmpvh lendo SQL do stdin; recusa outro banco.)
# Sai com código 1 em erro do psql, asserção falsa, reprodução que não falhou antes ou contagem diferente.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin)}"
MIG_A="$RAIZ/supabase/migrations/20261206120000_oraculos_admin_por_org.sql"
RB_A="$RAIZ/supabase/rollback/20261206120000_oraculos_admin_por_org.sql"
MIG_B="$RAIZ/supabase/migrations/20261206120100_revoke_rpcs_publicas_antigas.sql"
RB_B="$RAIZ/supabase/rollback/20261206120100_revoke_rpcs_publicas_antigas.sql"
ESPERADOS=${ESPERADOS:-195}
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
# md5(pg_get_functiondef) e EXECUTE de PRODUÇÃO em 06/12/2026 (antes das migrations), lidos só leitura.
PROD="('academia.is_platform_admin(uuid)','ba58ddac01f7b39dd1ff8d8caa8a97ba','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('academia.user_role(uuid)','dd94c14fbb0d9217ddf75dd2a8a5c5db','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.is_platform_super_admin(uuid)','e9bc84af9842db258529fbd12b2d183b','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres,mt_1b_definer=X/postgres}'),
 ('public.photo_modulo_ligado(uuid)','4c6bc0268dbba0725d51b54a5c32c77a','{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.is_sale_corretor(uuid,uuid)','214748591cb5364f5cc2d0edc7dcd7fa','{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'),
 ('public.is_sale_responsavel(uuid,uuid)','6610d53263c7bbdf85e499053eebab64','{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'),
 ('public.list_public_specialists(text,bigint)','d3d2f2b2240ef1c87496575b90700d1f','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
 ('public.list_public_positioning_regions()','a0bd3142c4b027831586c3c548708197','{postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}')"
ACL_SET="(SELECT string_agg(coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||'='||a.privilege_type, ',' ORDER BY coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')) FROM aclexplode(p.proacl) a)"
ACL_SET_TXT="(SELECT string_agg(coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||'='||a.privilege_type, ',' ORDER BY coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')) FROM aclexplode(x.acl::aclitem[]) a)"
estado() { # $1 = rótulo; confere md5 + dono + EXECUTE (como conjunto) das 8 funções contra produção
  echo "SELECT pg_temp.ok('$1: ' || x.sig || ' = produção (md5, dono, EXECUTE)',
    md5(pg_get_functiondef(p.oid)) = x.m AND $ACL_SET = $ACL_SET_TXT
    AND pg_get_userbyid(p.proowner) = split_part(split_part(x.acl, '/', 2), ',', 1)::text,
    md5(pg_get_functiondef(p.oid)) || ' ' || coalesce(p.proacl::text, ''))
    FROM (VALUES $PROD) x(sig, m, acl) JOIN pg_proc p ON p.oid = x.sig::regprocedure;"
}
OUT=$({
  echo "BEGIN;"
  echo "SET LOCAL lock_timeout = '20s';"
  cat "$DIR/b2_oraculos_espelho_producao.sql"
  cat "$DIR/b2_oraculos_org_fixture.sql"
  estado "base"
  echo "CREATE TEMP TABLE _fp AS SELECT pg_temp.fp() AS h, pg_temp.fp_pol() AS pol, pg_temp.anon_exec() AS anon;"
  echo "SELECT pg_temp.foto('antes');"
  # Reproduções ANTES (devem FALHAR): o diagnóstico A1-02/A1-01 com os corpos de produção.
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) corretor da B NAO descobre o papel do corretor da A', valor = '∅', valor) FROM _obs WHERE fase='antes' AND k=1;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) corretor da B NAO confirma que admin da A e admin da plataforma (academia)', valor = 'false', valor) FROM _obs WHERE fase='antes' AND k=2;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) corretor da B NAO confirma admin da plataforma (is_platform_super_admin)', valor = 'false', valor) FROM _obs WHERE fase='antes' AND k=3;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) corretor da B NAO sonda o modulo de fotos da A', valor = 'false', valor) FROM _obs WHERE fase='antes' AND k=4;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) S1 sem org_isolation: is_sale_corretor da venda da A pelo corretor da B e false', v = 'false', v) FROM (SELECT pg_temp.s1('corretor_b', 'public.is_sale_corretor({corretor_a}, {sale_a})') v) s;"
  echo "SELECT pg_temp.ok('ANTES (esperado FALHAR) S1 sem org_isolation: is_sale_responsavel da venda da A pelo corretor da B e false', v = 'false', v) FROM (SELECT pg_temp.s1('corretor_b', 'public.is_sale_responsavel({corretor_a}, {sale_a})') v) s;"
  echo "\\echo [migration A]"
  sem_tx "$MIG_A"
  echo "DROP TABLE _b2_antes;"
  echo "\\echo [migration B]"
  sem_tx "$MIG_B"
  echo "SELECT pg_temp.foto('depois');"
  # Valor esperado depois, quando definido.
  echo "SELECT pg_temp.ok('DEPOIS ' || d.grupo || ' ' || d.quem || ': ' || d.expr || ' = ' || d.depois, o.valor = d.depois, o.valor)
          FROM _obs_def d JOIN _obs o ON o.fase='depois' AND o.k=d.k WHERE d.depois IS NOT NULL ORDER BY d.k;"
  # Igual ao antes em tudo que não é negativo novo; negativo novo tem de ter mudado.
  echo "SELECT pg_temp.ok('INALTERADO ' || d.grupo || ' ' || d.quem || ': ' || d.expr, a.valor = o.valor, a.valor || ' -> ' || o.valor)
          FROM _obs_def d JOIN _obs a ON a.fase='antes' AND a.k=d.k JOIN _obs o ON o.fase='depois' AND o.k=d.k
         WHERE NOT d.muda ORDER BY d.k;"
  echo "SELECT pg_temp.ok('MUDOU ' || d.grupo || ' ' || d.quem || ': ' || d.expr, a.valor IS DISTINCT FROM o.valor, a.valor || ' -> ' || o.valor)
          FROM _obs_def d JOIN _obs a ON a.fase='antes' AND a.k=d.k JOIN _obs o ON o.fase='depois' AND o.k=d.k
         WHERE d.muda ORDER BY d.k;"
  echo "SELECT pg_temp.ok('DEPOIS S1 sem org_isolation: is_sale_corretor da venda da A pelo corretor da B e false', v = 'false', v) FROM (SELECT pg_temp.s1('corretor_b', 'public.is_sale_corretor({corretor_a}, {sale_a})') v) s;"
  echo "SELECT pg_temp.ok('DEPOIS S1 sem org_isolation: is_sale_responsavel da venda da A pelo corretor da B e false', v = 'false', v) FROM (SELECT pg_temp.s1('corretor_b', 'public.is_sale_responsavel({corretor_a}, {sale_a})') v) s;"
  echo "SELECT pg_temp.ok('DEPOIS S1 sem org_isolation: corretor da A segue true na propria venda', v = 'true', v) FROM (SELECT pg_temp.s1('corretor_a', 'public.is_sale_corretor({corretor_a}, {sale_a})') v) s;"
  echo "SELECT pg_temp.ok('DEPOIS politicas identicas (nenhuma criada/alterada)', pol = pg_temp.fp_pol()) FROM _fp;"
  echo "SELECT pg_temp.ok('DEPOIS dono/EXECUTE das 6 funcoes iguais aos de producao', count(*) = 6, count(*)::text)
          FROM (VALUES $PROD) x(sig, m, acl) JOIN pg_proc p ON p.oid = x.sig::regprocedure
         WHERE x.sig NOT LIKE '%list_public%' AND $ACL_SET = $ACL_SET_TXT;"
  echo "SELECT pg_temp.ok('DEPOIS search_path vazio nas 6', count(*) = 6) FROM pg_proc p WHERE p.oid IN ('academia.user_role(uuid)'::regprocedure,'academia.is_platform_admin(uuid)'::regprocedure,'public.is_platform_super_admin(uuid)'::regprocedure,'public.photo_modulo_ligado(uuid)'::regprocedure,'public.is_sale_corretor(uuid,uuid)'::regprocedure,'public.is_sale_responsavel(uuid,uuid)'::regprocedure) AND p.proconfig = ARRAY['search_path=\"\"'];"
  # Parte B
  echo "SELECT pg_temp.ok('B: lista anon = antes menos as 2 RPCs antigas', pg_temp.anon_exec() = (SELECT string_agg(x, ';' ORDER BY x) FROM unnest(string_to_array(anon, ';')) x WHERE x NOT IN ('list_public_specialists(text,bigint)','list_public_positioning_regions()')), pg_temp.anon_exec()) FROM _fp;"
  for r in "list_public_specialists(text,bigint)" "list_public_positioning_regions()"; do
    echo "SELECT pg_temp.ok('B: anon NAO executa $r', NOT has_function_privilege('anon', 'public.$r'::regprocedure, 'EXECUTE'));"
    echo "SELECT pg_temp.ok('B: authenticated NAO executa $r', NOT has_function_privilege('authenticated', 'public.$r'::regprocedure, 'EXECUTE'));"
    echo "SELECT pg_temp.ok('B: service_role executa $r', has_function_privilege('service_role', 'public.$r'::regprocedure, 'EXECUTE'));"
  done
  echo "SELECT pg_temp.ok('B: chamada real como anon de list_public_specialists nega (42501)', pg_temp.v('anon', '(SELECT count(*) FROM public.list_public_specialists(NULL, NULL))') = 'erro:42501', pg_temp.v('anon', '(SELECT count(*) FROM public.list_public_specialists(NULL, NULL))'));"
  echo "SELECT pg_temp.ok('B: chamada real como anon de list_public_positioning_regions nega (42501)', pg_temp.v('anon', '(SELECT count(*) FROM public.list_public_positioning_regions())') = 'erro:42501');"
  echo "SELECT pg_temp.ok('B: chamada real logado (corretor da A) de list_public_specialists nega (42501)', pg_temp.v('corretor_a', '(SELECT count(*) FROM public.list_public_specialists(NULL, NULL))') = 'erro:42501');"
  echo "SELECT pg_temp.ok('B: chamada real logado de list_public_positioning_regions nega (42501)', pg_temp.v('admin_b', '(SELECT count(*) FROM public.list_public_positioning_regions())') = 'erro:42501');"
  echo "SELECT pg_temp.ok('B: service_role ainda chama as 2', pg_temp.v('svc', '(SELECT count(*) FROM public.list_public_specialists(NULL, NULL)) + (SELECT count(*) FROM public.list_public_positioning_regions())') ~ '^[0-9]+\$', pg_temp.v('svc', '(SELECT count(*) FROM public.list_public_specialists(NULL, NULL)) + (SELECT count(*) FROM public.list_public_positioning_regions())'));"
  echo "SELECT pg_temp.ok('B: /especialistas segue com anon (list_public_org_specialists, list_public_org_regions, list_public_specialist_agencies)', pg_temp.v('anon', '(SELECT count(*) FROM public.list_public_org_specialists(''teste-b2-a'', NULL, NULL)) + (SELECT count(*) FROM public.list_public_org_regions(''teste-b2-a'')) + (SELECT count(*) FROM public.list_public_specialist_agencies())') ~ '^[0-9]+\$');"
  echo "\\echo [rollback B + rollback A]"
  sem_tx "$RB_B"
  sem_tx "$RB_A"
  estado "rollback"
  echo "SELECT pg_temp.ok('rollback: catalogo inteiro (public+academia, corpos, donos, EXECUTE, politicas) igual ao antes', h = pg_temp.fp()) FROM _fp;"
  echo "SELECT pg_temp.ok('rollback: lista anon igual ao antes', anon = pg_temp.anon_exec()) FROM _fp;"
  echo "SELECT pg_temp.foto('rollback');"
  echo "SELECT pg_temp.ok('rollback: todas as chamadas voltam ao valor de antes', count(*) = 0, string_agg(a.k::text, ',')) FROM _obs a JOIN _obs r ON r.fase='rollback' AND r.k=a.k WHERE a.fase='antes' AND a.valor IS DISTINCT FROM r.valor;"
  echo "\\echo [reaplica A + B]"
  sem_tx "$MIG_A"
  echo "DROP TABLE _b2_antes;"
  sem_tx "$MIG_B"
  echo "SELECT pg_temp.foto('reaplicada');"
  echo "SELECT pg_temp.ok('reaplicada: todas as chamadas iguais ao depois', count(*) = 0, string_agg(a.k::text, ',')) FROM _obs a JOIN _obs r ON r.fase='reaplicada' AND r.k=a.k WHERE a.fase='depois' AND a.valor IS DISTINCT FROM r.valor;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT"; echo "ERRO: psql falhou"; exit 1; }
echo "$OUT"
# As reproduções têm de FALHAR antes das migrations.
for r in 'corretor da B NAO descobre o papel do corretor da A' 'corretor da B NAO confirma que admin da A e admin da plataforma (academia)' \
         'corretor da B NAO confirma admin da plataforma (is_platform_super_admin)' 'corretor da B NAO sonda o modulo de fotos da A' \
         'S1 sem org_isolation: is_sale_corretor da venda da A pelo corretor da B e false' \
         'S1 sem org_isolation: is_sale_responsavel da venda da A pelo corretor da B e false'; do
  printf '%s\n' "$OUT" | grep -qF "FAIL ANTES (esperado FALHAR) $r" || { echo "ERRO: a reprodução '$r' deveria falhar antes"; exit 1; }
done
FALHAS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
[ "$FALHAS" = 0 ] || { echo "ERRO: $FALHAS falha(s) depois das migrations"; exit 1; }
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
if [ "$ESPERADOS" != 0 ] && [ "$TOTAL" != "$ESPERADOS" ]; then echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; fi
echo "SUITE B2 OK: $TOTAL testes (6 reproduções falharam antes, todas as asserções passam depois)"
