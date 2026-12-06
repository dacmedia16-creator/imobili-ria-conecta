#!/usr/bin/env bash
# Lote A (t_d4b69854): aviso Clicksign de VENDA sem usuário logado + sincronizar_* sem RLS. Migration 20270217120000.
# Roda na HOMOLOGAÇÃO (ou clone), numa ÚNICA transação DESFEITA no fim (ROLLBACK). Nunca produção.
# Nenhum WhatsApp/e-mail é enviado e nada é chamado na Clicksign: a fila e o sino só são gravados e lidos.
#   1) pré-requisitos que a produção já tem (20270205120000 e espelho verbatim de 5 funções de produção);
#   2) impressão digital A + fixture sintética org A × org B (guarda o "antes": destinos sem usuário etc.);
#   3) migration -> suíte (a..e) -> rollback -> impressão digital == A e md5 == produção -> reaplica -> ROLLBACK.
# Controle negativo: SEM_MIGRATION=1 roda a suíte SEM a migration e TEM de dar FALHAS (reprodução do defeito).
# Uso: PSQL="bash <hw.sh>" bash supabase/tests/run-clicksign-aviso-venda-sem-usuario.sh
#   (hw.sh = psql da homologação lendo SQL do stdin; recusa outro banco)
# REGRESSAO=1: depois, roda as suítes antigas (clicksign_avisos/venda/auditoria e as 3 de ocorrência) sem e com a
# migration na mesma base e exige nenhuma falha nova.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (homologação/clone lendo SQL do stdin; nunca produção)}"
V=20270217120000_clicksign_aviso_venda_sem_usuario
MIG="$ROOT/supabase/migrations/$V.sql"
RB="$ROOT/supabase/rollback/$V.rollback.sql"
P0205="$ROOT/supabase/migrations/20270205120000_ocorrencia_fonte_dos_valores.sql"
ESPELHO="$HERE/clicksign_aviso_venda_sem_usuario_espelho_producao.sql"
ESPERADOS=${ESPERADOS:-27}
# md5(pg_get_functiondef) em PRODUÇÃO em 06/12/2026 (antes da migration): o rollback tem de voltar a eles.
MD5_PROD="clicksign_aviso_destinos=32b5d08a1c865a447cf4bc415a5a3581,sincronizar_comissao_ocorrencia_em_analise=0be99c440c6439aa3380fc5d4f83ff78,sincronizar_ocorrencia_antes_financeiro=71cd5e520a8e282ca1254a9f8731f6a4"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
FP="SELECT 'FP: ' || md5(string_agg(p.oid::regprocedure::text || ':' || pg_get_userbyid(p.proowner) || ':' || p.prosecdef::text
    || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':' || md5(pg_get_functiondef(p.oid)), ','
    ORDER BY p.oid::regprocedure::text)) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('clicksign_aviso_destinos', 'sincronizar_ocorrencia_antes_financeiro',
                    'sincronizar_comissao_ocorrencia_em_analise', 'sale_corretores', 'sale_responsaveis');"
MD5="SELECT 'MD5: ' || string_agg(p.proname || '=' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('clicksign_aviso_destinos',
    'sincronizar_ocorrencia_antes_financeiro', 'sincronizar_comissao_ocorrencia_em_analise');"
OUT="$(
{
  echo "BEGIN;"
  # Colunas que produção já tem e a homologação pode não ter (mesmo pré-requisito de run-clicksign-avisos.sh).
  echo "ALTER TABLE public.exclusive_captures ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;"
  echo "ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS exclusive_capture_id uuid;"
  # Produção já tem a 20270205120000 (corpo de sincronizar_ocorrencia_antes_financeiro = md5 71cd5e52…).
  echo "SELECT to_regprocedure('public.sincronizar_base_financeira_ocorrencia(uuid)') IS NOT NULL AS need_0205 \\gset"
  echo "\\if :need_0205"
  echo "SELECT to_regprocedure('public.eh_so_locacao(uuid)') IS NULL AS need_loc \\gset"
  echo "\\if :need_loc"
  echo "CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS \$f\$ SELECT false \$f\$;"
  echo "\\endif"
  strip "$P0205"
  echo "\\echo [pre: 20270205120000 aplicada só nesta transação]"
  echo "\\endif"
  strip "$ESPELHO"
  echo "$MD5"
  echo "$FP"
  strip "$HERE/clicksign_aviso_venda_sem_usuario_fixture.sql"
  if [[ "${SEM_MIGRATION:-}" == "1" ]]; then
    echo "\\echo [CONTROLE NEGATIVO: sem a migration $V]"
    strip "$HERE/clicksign_aviso_venda_sem_usuario.sql"
  else
    strip "$MIG"
    echo "\\echo [migration ok]"
    strip "$HERE/clicksign_aviso_venda_sem_usuario.sql"
    echo "RESET ROLE;"
    strip "$RB"
    echo "\\echo [rollback ok]"
    echo "$MD5"
    echo "$FP"
    strip "$MIG"
    echo "\\echo [reaplicada ok]"
  fi
  echo "ROLLBACK;"
  echo "\\echo [rollback da transação ok]"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -v "NOTICE:" | grep -E "^\[|^(ok|FALHA|TOTAL=|FP:|MD5:)|ERROR|LINE|DETAIL|CONTEXT|psql:" || true
)"
echo "$OUT"
echo "$OUT" | grep -q "^TOTAL=" || { echo "FALHA suíte não terminou"; exit 1; }
if echo "$OUT" | grep -qE "ERROR|psql:"; then echo "FALHA erro do psql"; exit 1; fi
TOTAL=$(echo "$OUT" | sed -n 's/^TOTAL=\([0-9]*\) .*/\1/p')
[[ "$TOTAL" == "$ESPERADOS" ]] || { echo "FALHA esperava $ESPERADOS testes, vieram $TOTAL"; exit 1; }
if [[ "${SEM_MIGRATION:-}" == "1" ]]; then
  echo "$OUT" | grep -qE "^FALHA" || { echo "FALHA controle negativo sem falhas (o teste não reproduz o defeito)"; exit 1; }
  echo "[controle negativo ok: a suíte falha sem a migration]"
  exit 0
fi
if echo "$OUT" | grep -qE "^FALHA|FALHAS=[1-9]"; then exit 1; fi
[[ "$(echo "$OUT" | grep -c '^FP: ')" == "2" ]] || { echo "FALHA impressão digital não apareceu 2x"; exit 1; }
[[ "$(echo "$OUT" | grep '^FP: ' | sort -u | wc -l)" == "1" ]] || { echo "FALHA rollback não volta ao estado anterior"; exit 1; }
[[ "$(echo "$OUT" | grep -c "^MD5: $MD5_PROD\$")" == "2" ]] || { echo "FALHA corpo antes/depois do rollback diferente de produção"; exit 1; }
echo "[rollback volta ao estado e aos corpos de produção]"


if [[ "${REGRESSAO:-0}" == "1" ]]; then
  # Suítes antigas, cada uma rodada DUAS vezes na mesma base (estado de produção: 20270205120000 + espelho):
  # SEM e COM esta migration. Exigência: nenhuma falha nova (a lista de FALHA com a migration ⊆ sem ela) e mesmo
  # TOTAL. Falhas que já existem sem a migration são do teste antigo frente à produção e aparecem como "pré-existente".
  prep() {
    echo "BEGIN;"
    echo "ALTER TABLE public.exclusive_captures ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;"
    echo "ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS exclusive_capture_id uuid;"
    # Homologação: vendas de teste antigas têm codigo_interno fora do formato que a CHECK NOT VALID
    # sales_codigo_interno_formato exige em todo UPDATE (clicksign_venda.sql quebra nisso mesmo sem esta migration).
    # As suítes de ocorrência usam o CNPJ fictício 00000000000191, que uma org de teste da homologação já tem.
    # Só nesta transação e sem gatilhos: esses códigos e esse CNPJ vão para NULL.
    echo "SET LOCAL session_replication_role = replica;"
    echo "UPDATE public.sales SET codigo_interno = NULL WHERE codigo_interno !~ '^[0-9]{9}-[0-9]{1,3}\$';"
    echo "UPDATE public.organizations SET cnpj = NULL WHERE cnpj = '00000000000191';"
    echo "SET LOCAL session_replication_role = origin;"
    echo "SELECT to_regprocedure('public.eh_so_locacao(uuid)') IS NULL AS need_loc \\gset"
    echo "\\if :need_loc"
    echo "CREATE FUNCTION public.eh_so_locacao(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS \$f\$ SELECT false \$f\$;"
    echo "\\endif"
    echo "SELECT to_regprocedure('public.sincronizar_base_financeira_ocorrencia(uuid)') IS NOT NULL AS need_0205 \\gset"
    echo "\\if :need_0205"
    strip "$P0205"
    echo "\\endif"
    strip "$ESPELHO"
  }
  roda() { # $1 = suíte, $2 = com|sem
    {
      prep
      [[ "$2" == "com" ]] && strip "$MIG"
      strip "$HERE/$1.sql"
      echo "ROLLBACK;"
    } | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1 | grep -v "NOTICE:" | grep -E "^(FALHA|TOTAL=)|ERROR|psql:" || true
  }
  for SUITE in clicksign_avisos clicksign_venda clicksign_auditoria ocorrencia_fonte_dos_valores ocorrencia_preserva_previsao comissao_analise_financeiro; do
    SEM="$(roda "$SUITE" sem)"; COM="$(roda "$SUITE" com)"
    TS="$(echo "$SEM" | grep '^TOTAL=' || true)"; TC="$(echo "$COM" | grep '^TOTAL=' || true)"
    NOVAS="$(comm -13 <(echo "$SEM" | grep '^FALHA' | sort) <(echo "$COM" | grep '^FALHA' | sort))"
    PRE="$(echo "$SEM" | grep -c "^FALHA" || true)"
    echo "[$SUITE] sem migration: $TS | com migration: $TC | falhas novas: $( [[ -z "$NOVAS" ]] && echo 0 || echo "$NOVAS" | wc -l ) | pré-existentes: $PRE"
    echo "$SEM" | grep "^FALHA" | sed "s/^/    pré-existente (já falha sem a migration): /" || true
    [[ -n "$TC" ]] || { echo "FALHA $SUITE não terminou com a migration"; echo "$COM"; exit 1; }
    if echo "$COM" | grep -qE "ERROR|psql:"; then echo "$COM"; exit 1; fi
    [[ -z "$NOVAS" ]] || { echo "FALHA $SUITE: falha nova com a migration:"; echo "$NOVAS"; exit 1; }
    # Mesmo número de testes com e sem a migration.
    [[ "$(echo "$TS" | grep -oE '[0-9]+' | tail -1)" == "$(echo "$TC" | grep -oE '[0-9]+' | tail -1)" || "$(echo "$TS" | grep -oE '^TOTAL=[0-9]+')" == "$(echo "$TC" | grep -oE '^TOTAL=[0-9]+')" ]] \
      || { echo "FALHA $SUITE: TOTAL diferente"; exit 1; }
  done
  echo "[regressão ok: nenhuma falha nova nas suítes antigas]"
fi
