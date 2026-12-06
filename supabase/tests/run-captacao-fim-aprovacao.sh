#!/usr/bin/env bash
# Suíte do PR3b (SPEC t_9394be96 item 3 / seção 4.8; cartão t_07a05e76) na HOMOLOGAÇÃO, numa transação só, DESFEITA no
# fim (ROLLBACK). Nada fica gravado. Nunca rodar em produção.
#   0) põe a homologação no estado de PRODUÇÃO de 06/12/2026 (_prod.sql) e confere md5 + atributos das 4 funções que o
#      PR altera contra o lido na produção;
#   1) dados fictícios (2 organizações, alvos da migração) -> snapshot financeiro ANTES -> FASE=antes: os testes de
#      comportamento novo TÊM de falhar ("falhou antes");
#   2) migration -> atributos = produção -> conferência da migração de dados (oráculo, backup, histórico, org B
#      intacta, zero aviso) -> migration DE NOVO (idempotente: nada muda) -> FASE=depois: tudo passa ->
#      snapshot DEPOIS -> EXCEPT = 0 nos dois sentidos (SPEC 7.1);
#   3) rollback SQL -> dados das linhas do backup voltam, md5 e atributos = produção, catálogo de funções igual.
# Uso: PSQL="bash <dir>/hq.sh -" bash supabase/tests/run-captacao-fim-aprovacao.sh
#      MUTACAO=1 ... devolve o 'aprovar' manual do gestor (linha SEM_APROVAR_MANUAL): a suíte TEM de falhar.
#      MUTACAO=2 ... volta a engolir o erro da aprovação no webhook (linha SEM_ENGOLIR_ERRO): a suíte TEM de falhar.
# Sai com código 1 em erro do psql, asserção falsa ou número de testes diferente do esperado.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (psql da homologação lendo SQL do stdin, com ON_ERROR_STOP)}"
V=20270224120000
MIG="$RAIZ/supabase/migrations/${V}_captacao_fim_aprovacao.sql"
RB="$RAIZ/docs/sql/rollback/${V}_captacao_fim_aprovacao.rollback.sql"
ESPERADOS=105
FALHAS_ANTES_ESPERADAS=18
# md5(pg_get_functiondef) e atributos lidos na PRODUÇÃO em 06/12/2026.
MD5_PROD="clicksign_attach_signed:ee46ce95fe1a4c10752d9ff880bf8ed8,exclusive_register_document:93283aaf0750fda38543a8940f035892,exclusive_set_signed_on:0fd1c6dd503ad2988d6dac4b25d16cd3,exclusive_transition:0c0e744686abfd685a2230bb912f2bd7"
NOMES="'exclusive_transition', 'clicksign_attach_signed', 'exclusive_register_document', 'exclusive_set_signed_on'"
MD5_AGORA="SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
ATRIB_PROD='clicksign_attach_signed:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,service_role=X/postgres} exclusive_register_document:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer} exclusive_set_signed_on:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer} exclusive_transition:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'
ATRIB="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ($NOMES)"
# Funções novas: dono mt_1b_definer (RPCs) e postgres (interna), DEFINER, search_path '' e ACL mínima.
ATRIB_NOVAS_ESPERADO='exclusive_anexar_assinado_externo:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer} exclusive_aprovar_auto:postgres:true:v:{"search_path=\"\""}:{postgres=X/postgres,mt_1b_definer=X/postgres} exclusive_corrigir_data_assinatura:mt_1b_definer:true:v:{"search_path=\"\""}:{mt_1b_definer=X/mt_1b_definer,authenticated=X/mt_1b_definer,service_role=X/mt_1b_definer}'
ATRIB_NOVAS="SELECT string_agg(p.proname || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
  || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, ''), ' ' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_aprovar_auto', 'exclusive_anexar_assinado_externo',
  'exclusive_corrigir_data_assinatura')"
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
mig() {
  case "${MUTACAO:-0}" in
    # o gestor volta a aprovar pelo botão (o "aprovar" manual)
    1) sem_tx "$MIG" | awk '/-- SEM_APROVAR_MANUAL/ {
         print "    IF NOT public.exclusive_is_manager(_id,auth.uid()) THEN RAISE EXCEPTION '"'"'Ação não permitida'"'"'; END IF;";
         print "    UPDATE public.exclusive_captures SET status='"'"'aprovada'"'"', updated_at=now(),";
         print "      signed_on=coalesce(signed_on,(now() AT TIME ZONE '"'"'America/Sao_Paulo'"'"')::date) WHERE id=_id;"; next}
       {print}' ;;
    # o webhook volta a engolir o erro da aprovação automática
    2) sem_tx "$MIG" | awk '/-- SEM_ENGOLIR_ERRO/ {
         print "    BEGIN PERFORM public.exclusive_aprovar_auto(_c.id, '"'"'clicksign'"'"'); EXCEPTION WHEN others THEN NULL; END;"; next}
       {print}' ;;
    *) sem_tx "$MIG" ;;
  esac
}
# A mutação precisa de fato mudar o SQL (senão a "prova" não prova nada).
if [ "${MUTACAO:-0}" != 0 ]; then
  if diff -q <(sem_tx "$MIG") <(mig) > /dev/null; then echo "ERRO: MUTACAO=${MUTACAO} não alterou a migration"; exit 1; fi
  echo "MUTACAO=${MUTACAO}: diff aplicado à migration:"; diff <(sem_tx "$MIG") <(mig) || [ $? -eq 1 ]
fi
# Catálogo de funções e restrições de exclusive_captures (o rollback tem de devolver igual; a tabela de backup fica).
FP="SELECT md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce(p.proacl::text,'')||':'||pg_get_userbyid(p.proowner)||':'||md5(p.prosrc) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  UNION ALL SELECT 'ck:'||conname||':'||pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='public.exclusive_captures'::regclass
  UNION ALL SELECT 'tg:'||tgname||':'||tgenabled::text FROM pg_trigger WHERE tgrelid='public.exclusive_captures'::regclass) s),''))"
SNAP="SELECT s.organization_id, to_char(v.venda_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS mes,
       count(DISTINCT c.sale_id) AS vendas, sum(s.valor_negociado) AS vgv_cheio, sum(c.vgv_proprio) AS vgv_remax,
       sum(s.valor_total_comissao) AS comissao_bruta, sum(c.comissao_propria) AS comissao_propria
  FROM public.vendas_comerciais_canonicas() c
  JOIN public.vendas_comerciais_validas() v ON v.sale_id = c.sale_id
  JOIN public.sales s ON s.id = c.sale_id
 GROUP BY 1, 2"
OUT=$({
  echo "BEGIN;"
  cat "$DIR/captacao_fim_aprovacao_prod.sql"
  cat "$DIR/captacao_fim_aprovacao_base.sql"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: ponto de partida = md5 de producao das 4 funcoes', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'controle: atributos das 4 funcoes = producao (dono, DEFINER, search_path, ACL)', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "CREATE TEMP TABLE _fp AS SELECT ($FP) AS h;"
  echo "CREATE TEMP TABLE snap_antes AS $SNAP;"
  echo "SELECT set_config('suite.fase', 'antes', true);"
  cat "$DIR/captacao_fim_aprovacao.sql"
  echo "SELECT pg_temp.fotografa();"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: atributos das 4 funcoes alteradas iguais aos de producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, ($ATRIB);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'migration: 3 funcoes novas com dono, DEFINER, search_path e ACL esperados', ($ATRIB_NOVAS) = \$a\$$ATRIB_NOVAS_ESPERADO\$a\$, ($ATRIB_NOVAS);"
  cat "$DIR/captacao_fim_aprovacao_migracao.sql"
  mig
  echo "INSERT INTO _t (nome, ok, info) SELECT 'idempotencia: migration rodada 2 vezes nao duplica backup, historico, voucher nem muda captacao',
    (SELECT count(*) FROM public.exclusive_migracao_aprovacao_bkp) = c.bkp
    AND (SELECT count(*) FROM public.exclusive_history WHERE action IN ('aprovar', 'signed_on_preenchido_migracao')) = c.hist
    AND (SELECT count(*) FROM public.photo_vouchers) = c.vouch
    AND (SELECT md5(string_agg(x.id || x.status || coalesce(x.signed_on::text, '-'), ',' ORDER BY x.id)) FROM public.exclusive_captures x) = c.caps,
    'bkp ' || c.bkp || ' hist ' || c.hist FROM _cont1 c;"
  echo "SELECT set_config('suite.fase', 'depois', true);"
  cat "$DIR/captacao_fim_aprovacao.sql"
  echo "CREATE TEMP TABLE snap_depois AS $SNAP;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: snapshot de vendas nao vazio', count(*) > 0, count(*)::text || ' linhas org/mes' FROM snap_antes;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: antes EXCEPT depois = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_antes EXCEPT SELECT * FROM snap_depois) x;"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'invariante: depois EXCEPT antes = 0 linhas', count(*) = 0, count(*)::text FROM (SELECT * FROM snap_depois EXCEPT SELECT * FROM snap_antes) x;"
  sem_tx "$RB"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: dados das 6 linhas do backup voltam (status e signed_on de antes)',
    count(*) = 6 AND bool_and(c.status = b.status_antes AND c.signed_on IS NOT DISTINCT FROM b.signed_on_antes), count(*)::text
    FROM public.exclusive_migracao_aprovacao_bkp b JOIN public.exclusive_captures c ON c.id = b.id
   WHERE b.organization_id IN (pg_temp.id('A'), pg_temp.id('B'));"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: md5 das 4 funcoes volta ao de producao', ($MD5_AGORA) = '$MD5_PROD', ($MD5_AGORA);"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: atributos das 4 funcoes = producao', ($ATRIB) = \$a\$$ATRIB_PROD\$a\$, 'ok';"
  echo "INSERT INTO _t (nome, ok, info) SELECT 'rollback: catalogo de funcoes, restricoes e gatilhos volta igual (fingerprint)', h = ($FP), 'ok' FROM _fp;"
  echo "SELECT CASE WHEN ok THEN 'OK   ' ELSE 'FAIL ' END || nome || ' [' || coalesce(info, '') || ']' FROM _t ORDER BY n;"
  echo "SELECT 'RESULTADO ' || count(*) FILTER (WHERE ok) || '/' || count(*) FROM _t;"
  echo "ROLLBACK;"
} | $PSQL 2>&1) || { echo "$OUT" | tail -40; echo "ERRO: psql falhou"; exit 1; }
printf '%s\n' "$OUT" | grep -E '^(OK|FAIL) |^RESULTADO|WARNING|ERROR'
# Contagens com awk (sempre imprime um número): nenhum erro é mascarado, todos derrubam o runner.
FALHAS_ANTES=$(printf '%s\n' "$OUT" | awk '/^FAIL ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
OK_ANTES=$(printf '%s\n' "$OUT" | awk '/^OK   ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
FALHAS_DEPOIS=$(printf '%s\n' "$OUT" | awk '/^FAIL / && !/ANTES \(esperado FALHAR\)/ {n++} END {print n+0}')
TOTAL=$(printf '%s\n' "$OUT" | awk '/^(OK|FAIL) / {n++} END {print n+0}')
[ "$FALHAS_ANTES" = "$FALHAS_ANTES_ESPERADAS" ] && [ "$OK_ANTES" = 0 ] \
  || { echo "ERRO: na fase antes deviam falhar $FALHAS_ANTES_ESPERADAS (falharam $FALHAS_ANTES, passaram $OK_ANTES)"; exit 1; }
[ "$FALHAS_DEPOIS" = 0 ] || { echo "ERRO: $FALHAS_DEPOIS falha(s) fora do esperado"; exit 1; }
[ "$TOTAL" = "$ESPERADOS" ] || { echo "ERRO: esperava $ESPERADOS testes, rodaram $TOTAL"; exit 1; }
echo "SUITE: OK (falhou antes / passa depois / migração = oráculo / idempotente / 2 organizações + RLS desligada / zero aviso / invariante financeira / rollback = produção)"
