#!/usr/bin/env bash
# Concorrência REAL (duas sessões psql) entre a reserva do envelope (edge clicksign-send, service_role) e
# a edição das testemunhas extras (RPC da tela), t_e0053841 / revisão 1 item 1. Sem Clicksign: só banco.
# Só roda em banco DESCARTÁVEL marcado (ALTER DATABASE postgres SET max.banco_descartavel = 'sim') e com as
# migrations 20270313120000 + 20270314120000 aplicadas (o runner aplica e desfaz dentro do próprio banco).
# Ordens provadas:
#   1a edição (adicionar) segura a trava -> reserva com a lista LIDA ANTES espera -> recusada (testemunhas_mudaram)
#   1b edição (remover) segura a trava   -> reserva com a lista antiga espera -> recusada (a removida não recebe)
#   2  reserva segura a trava            -> edição (remover) espera -> recusada (envelope em envio); envelope
#      reservado = exatamente as extras do momento da reserva
# Imprime só códigos e contagens (sem nome, e-mail ou telefone). Sai != 0 em qualquer divergência.
# Uso: PSQL="docker exec -i extras-conc-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras-concorrencia.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL="${PSQL:?defina PSQL (banco DESCARTÁVEL; nunca produção)}"
Q() { $PSQL -X -q -At -v ON_ERROR_STOP=1 "$@"; }
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
falha() { echo "ERRO concorrencia: $*"; exit 1; }
[ "$(echo "SELECT current_setting('max.banco_descartavel', true);" | Q)" = "sim" ] \
  || falha "banco sem a marca max.banco_descartavel=sim (recusado)"

CAP=c4000000-0000-4000-8000-00000000cafe
ORG=c4000000-0000-4000-8000-0000000000c0
G=c4000000-0000-4000-8000-000000000002
CO=c4000000-0000-4000-8000-000000000007
TMPD="$(mktemp -d "${TMPDIR:-/tmp}/conc.XXXXXX")"
limpar() {
  local rc=0
  { echo "SET session_replication_role = replica;"
    echo "DELETE FROM public.clicksign_envelopes WHERE capture_id = '$CAP';"
    echo "DELETE FROM public.exclusive_capture_witnesses WHERE capture_id = '$CAP';"
    echo "DELETE FROM public.exclusive_history WHERE capture_id = '$CAP';"
    echo "DELETE FROM public.exclusive_documents WHERE capture_id = '$CAP';"
    echo "DELETE FROM public.exclusive_captures WHERE id = '$CAP';"
    echo "DELETE FROM public.exclusive_units WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.clicksign_org_settings WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.team_members WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.teams WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.user_roles WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.organization_members WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.profiles WHERE organization_id = '$ORG';"
    echo "DELETE FROM auth.users WHERE id::text LIKE 'c4000000-%';"
    echo "DELETE FROM public.organization_modules WHERE organization_id = '$ORG';"
    echo "DELETE FROM public.organizations WHERE id = '$ORG';"
  } | Q >/dev/null 2>&1 || { echo "ERRO: limpeza da fixture falhou"; rc=1; }
  if [ "${APLICADA:-0}" = 1 ]; then
    { strip "$ROOT/supabase/rollback/20270314120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql"
      strip "$ROOT/supabase/rollback/20270313120000_captacao_testemunhas_extras.rollback.sql"; } | Q >/dev/null 2>&1 \
      || { echo "ERRO: rollback das migrations falhou"; rc=1; }
  fi
  rm -rf "$TMPD"
  [ "$rc" = 0 ] || exit 1
}
trap limpar EXIT

# Migrations (se ainda não estão) + fixture fictícia commitada.
if [ "$(echo "SELECT to_regclass('public.exclusive_capture_witnesses') IS NULL;" | Q)" = "t" ]; then
  { echo "BEGIN;"; strip "$ROOT/supabase/migrations/20270313120000_captacao_testemunhas_extras.sql"
    strip "$ROOT/supabase/migrations/20270314120000_captacao_testemunhas_digitadas_sem_cpf.sql"; echo "COMMIT;"; } \
    | Q >/dev/null 2>"$TMPD/mig.err" || falha "migrations não aplicaram ($(grep -c ERROR "$TMPD/mig.err") erros)"
  APLICADA=1
fi
Q -f - < "$HERE/captacao_testemunhas_extras_concorrencia_fixture.sql" >/dev/null 2>"$TMPD/fix.err" \
  || falha "fixture não carregou ($(grep -c ERROR "$TMPD/fix.err") erros)"

COMO_G="SET ROLE authenticated; SELECT set_config('request.jwt.claims', json_build_object('sub', '$G', 'role', 'authenticated')::text, false), set_config('request.jwt.claim.sub', '$G', false);"
# Signatários como a edge monta (sha256 do e-mail), com a lista de extras LIDA AGORA.
SIGNERS_SQL="SELECT jsonb_build_array(
  jsonb_build_object('papel','proprietario_1','nome','P','email_sha256',encode(sha256(convert_to('ana.c@exemplo.test','UTF8')),'hex')),
  jsonb_build_object('papel','testemunha','nome','T1','email_sha256',encode(sha256(convert_to('gina.c@exemplo.test','UTF8')),'hex')),
  jsonb_build_object('papel','testemunha','nome','T2','email_sha256',encode(sha256(convert_to('tiago.c@exemplo.test','UTF8')),'hex')))
  || coalesce((SELECT jsonb_agg(jsonb_build_object('papel','testemunha','nome','X',
     'email_sha256', encode(sha256(convert_to(e.x->>'email','UTF8')),'hex')) ORDER BY e.n)
   FROM jsonb_array_elements(public.exclusive_testemunhas_extras_envio('$CAP')) WITH ORDINALITY e(x, n)), '[]'::jsonb);"
ler_signers() { echo "SET ROLE service_role; $SIGNERS_SQL" | Q; }
reservar_sql() {
  echo "SET ROLE service_role; INSERT INTO public.clicksign_envelopes (organization_id, origem, capture_id, source_document_id, status, is_test, signers, created_by)
    SELECT '$ORG', 'captacao', '$CAP', (SELECT id FROM public.exclusive_documents WHERE capture_id = '$CAP' AND kind = 'gerado' LIMIT 1),
    'sending', true, '$1'::jsonb, '$G';"
}
# Código curto do resultado de uma sessão (nunca a mensagem livre).
codigo() {
  if grep -q "testemunhas_mudaram" "$1"; then echo "recusada:testemunhas_mudaram"
  elif grep -q "em envio ou em assinatura" "$1"; then echo "recusada:envelope_ativo"
  elif grep -q "ERROR" "$1"; then echo "erro_inesperado"
  else echo "ok"; fi
}
conta() { echo "SELECT count(*) FROM $1;" | Q; }
espera_bloqueio() { # confirma que a 2ª sessão está mesmo esperando a trava (não passou direto)
  for _ in $(seq 1 30); do
    n="$(echo "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database();" | Q)"
    [ "$n" -ge 1 ] && { echo 1; return; }
    sleep 0.2
  done
  echo 0
}
erro=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1 ($2)"; else echo "FALHA $1: obtido=$2 esperado=$3"; erro=1; fi; }

# --- Ordem 1a: edição (adicionar) segura a trava; reserva com a lista lida antes espera e é recusada ---
ANTIGA="$(ler_signers)"
{ echo "BEGIN; $COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_adicionar('$CAP', NULL, 'Nova Conc Exemplo', 'nova.c@exemplo.test');"
  echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/1a-e.out" 2>&1 &
PE=$!; sleep 0.5
reservar_sql "$ANTIGA" | Q > "$TMPD/1a-s.out" 2>&1 &
PS=$!
check "1a: reserva esperou a trava da edição" "$(espera_bloqueio)" 1
wait $PE || true; wait $PS || true
check "1a: edição (adicionar)" "$(codigo "$TMPD/1a-e.out")" ok
check "1a: reserva com lista antiga" "$(codigo "$TMPD/1a-s.out")" recusada:testemunhas_mudaram
check "1a: envelopes criados" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP'")" 0
check "1a: extras gravadas" "$(conta "public.exclusive_capture_witnesses WHERE capture_id = '$CAP'")" 2

# --- Ordem 1b: edição (remover) segura a trava; a removida não pode receber o link ---
ANTIGA="$(ler_signers)"
XID="$(echo "SELECT id FROM public.exclusive_capture_witnesses WHERE capture_id = '$CAP' ORDER BY ordem LIMIT 1;" | Q)"
{ echo "BEGIN; $COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_remover('$CAP', '$XID');"
  echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/1b-e.out" 2>&1 &
PE=$!; sleep 0.5
reservar_sql "$ANTIGA" | Q > "$TMPD/1b-s.out" 2>&1 &
PS=$!
check "1b: reserva esperou a trava da edição" "$(espera_bloqueio)" 1
wait $PE || true; wait $PS || true
check "1b: edição (remover)" "$(codigo "$TMPD/1b-e.out")" ok
check "1b: reserva com a removida" "$(codigo "$TMPD/1b-s.out")" recusada:testemunhas_mudaram
check "1b: envelopes criados" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP'")" 0
check "1b: extras gravadas" "$(conta "public.exclusive_capture_witnesses WHERE capture_id = '$CAP'")" 1

# --- Ordem 2: reserva segura a trava; a edição espera e é recusada (envelope em envio) ---
ATUAL="$(ler_signers)"
XID="$(echo "SELECT id FROM public.exclusive_capture_witnesses WHERE capture_id = '$CAP' ORDER BY ordem LIMIT 1;" | Q)"
{ echo "BEGIN;"; reservar_sql "$ATUAL"; echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/2-s.out" 2>&1 &
PS=$!; sleep 0.5
{ echo "$COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_remover('$CAP', '$XID');"; } | Q > "$TMPD/2-e.out" 2>&1 &
PE=$!
check "2: edição esperou a trava da reserva" "$(espera_bloqueio)" 1
wait $PS || true; wait $PE || true
check "2: reserva com a lista atual" "$(codigo "$TMPD/2-s.out")" ok
check "2: edição depois da reserva" "$(codigo "$TMPD/2-e.out")" recusada:envelope_ativo
check "2: envelopes criados" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP' AND status = 'sending'")" 1
check "2: extras gravadas (intactas)" "$(conta "public.exclusive_capture_witnesses WHERE capture_id = '$CAP'")" 1
check "2: testemunhas 3+ do envelope = extras de agora" "$(echo "SELECT (SELECT array_agg(s.v->>'email_sha256' ORDER BY s.n) FROM public.clicksign_envelopes e,
  jsonb_array_elements(e.signers) WITH ORDINALITY s(v, n) WHERE e.capture_id = '$CAP' AND s.v->>'papel' = 'testemunha')[3:]
  = (SELECT array_agg(encode(sha256(convert_to(w.email, 'UTF8')), 'hex') ORDER BY w.ordem) FROM public.exclusive_capture_witnesses w WHERE w.capture_id = '$CAP');" | Q)" t

[ "$erro" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO (3 ordens concorrentes, 16 verificações)"
