#!/usr/bin/env bash
# Concorrência REAL (duas sessões psql) entre a reserva do envelope (edge clicksign-send, service_role) e
# a edição das testemunhas extras (RPC da tela), t_e0053841 / revisão 1 item 1. Sem Clicksign: só banco.
# Só roda em banco DESCARTÁVEL marcado (ALTER DATABASE postgres SET max.banco_descartavel = 'sim') e com as
# migrations 20270318120000 + 20270319120000 aplicadas (o runner aplica e desfaz dentro do próprio banco).
# Ordens provadas:
#   1a edição (adicionar) segura a trava -> reserva com a lista LIDA ANTES espera -> recusada (testemunhas_mudaram)
#   1b edição (remover) segura a trava   -> reserva com a lista antiga espera -> recusada (a removida não recebe)
#   2  reserva segura a trava            -> edição (remover) espera -> recusada (envelope em envio); envelope
#      reservado = exatamente as extras do momento da reserva
# Imprime só códigos e contagens (sem nome, e-mail ou telefone). Sai != 0 em qualquer divergência.
# Uso: PSQL="docker exec -i extras-conc-pg psql -U supabase_admin -d postgres" bash supabase/tests/run-captacao-testemunhas-extras-concorrencia.sh
set -euo pipefail
# Erro do PostgreSQL pode trazer dado pessoal: este runner nunca escreve em stderr (o psql de cada sessão
# vai para arquivo e só vira código curto) e o "obtido=" só mostra valores da lista branca [a-z0-9_:].
exec 2>/dev/null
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
    { strip "$ROOT/supabase/rollback/20270319120000_captacao_testemunhas_digitadas_sem_cpf.rollback.sql"
      strip "$ROOT/supabase/rollback/20270318120000_captacao_testemunhas_extras.rollback.sql"; } | Q >/dev/null 2>&1 \
      || { echo "ERRO: rollback das migrations falhou"; rc=1; }
  fi
  rm -rf "$TMPD"
  [ "$rc" = 0 ] || exit 1
}
trap limpar EXIT

# Migrations (se ainda não estão) + fixture fictícia commitada.
if [ "$(echo "SELECT to_regclass('public.exclusive_capture_witnesses') IS NULL;" | Q)" = "t" ]; then
  { echo "BEGIN;"; strip "$ROOT/supabase/migrations/20270318120000_captacao_testemunhas_extras.sql"
    strip "$ROOT/supabase/migrations/20270319120000_captacao_testemunhas_digitadas_sem_cpf.sql"; echo "COMMIT;"; } \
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
# Regex EXATA do valor INTEIRO (sem quebra de linha): número -> reconstruído; código -> só da lista fixa;
# qualquer outra coisa (inclusive contagem válida seguida de texto) -> texto_omitido. Nunca ecoa o valor lido.
seguro() {
  if [[ "$1" =~ ^[0-9]{1,9}$ ]]; then echo "$((10#$1))"
  else
    case "$1" in
      ok|t|f|recusada:testemunhas_mudaram|recusada:envelope_ativo|recusada:duplicidade|recusada:captacao_mudou|erro_inesperado) echo "$1" ;;
      *) echo "texto_omitido" ;;
    esac
  fi
}
check() { if [ "$2" = "$3" ]; then echo "ok    $1 ($2)"; else echo "FALHA $1: obtido=$(seguro "$2") esperado=$3"; erro=1; fi; }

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

# --- Ordem 3 (revisão 2): duas inclusões concorrentes do MESMO e-mail (uma digitada e outra com o e-mail
# atual de uma pessoa do sistema) se serializam pela trava da captação: só a primeira entra. ---
reabrir() { # libera a captação para edição: tira o envelope e volta a etapa (fixture fictícia)
  { echo "SET session_replication_role = replica;"
    echo "DELETE FROM public.clicksign_envelopes WHERE capture_id = '$CAP';"
    echo "UPDATE public.exclusive_captures SET status = '$1' WHERE id = '$CAP';"; } | Q >/dev/null
}
reabrir enviada
echo "UPDATE public.profiles SET email = 'dupla.c@exemplo.test' WHERE id = '$CO';" | Q >/dev/null
N0="$(conta "public.exclusive_capture_witnesses WHERE capture_id = '$CAP'")"
{ echo "BEGIN; $COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_adicionar('$CAP', NULL, 'Dupla Conc Exemplo', 'dupla.c@exemplo.test');"
  echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/3-a.out" 2>&1 &
PA=$!; sleep 0.5
{ echo "BEGIN; $COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_adicionar('$CAP', '$CO');"; echo "COMMIT;"; } \
  | Q > "$TMPD/3-b.out" 2>&1 &
PB=$!
check "3: 2ª inclusão esperou a trava da 1ª" "$(espera_bloqueio)" 1
wait $PA || true; wait $PB || true
dup() { if grep -q "outra testemunha extra" "$1"; then echo "recusada:duplicidade"; else codigo "$1"; fi; }
check "3: 1ª inclusão (digitada)" "$(dup "$TMPD/3-a.out")" ok
check "3: 2ª inclusão (cadastro com o mesmo e-mail atual)" "$(dup "$TMPD/3-b.out")" recusada:duplicidade
check "3: só uma linha nova" "$(conta "public.exclusive_capture_witnesses WHERE capture_id = '$CAP'")" "$((N0 + 1))"
echo "SET session_replication_role = replica; DELETE FROM public.exclusive_capture_witnesses WHERE capture_id = '$CAP' AND email = 'dupla.c@exemplo.test';
  UPDATE public.profiles SET email = 'otavio.c@exemplo.test' WHERE id = '$CO';" | Q >/dev/null

# --- Ordem 4 (revisão 2, #544 + #545): as DUAS travas da reserva convivem. Com o B1 aplicado, o gatilho
# clicksign_envelope_captacao_reserva (papel) roda antes de exclusive_capture_witnesses_envelope_ck (extras),
# ambos com FOR UPDATE na mesma captação: sem deadlock e cada recusa com o seu código. ---
if [ "$(echo "SELECT to_regprocedure('public.exclusive_anexar_assinado_papel(uuid,text,text,date)') IS NOT NULL;" | Q)" = "t" ]; then
  CR=c4000000-0000-4000-8000-000000000005
  # Ambiente descartável: o dono das funções do B1 (mt_1b_definer) precisa ler auth.uid(), como no runner principal.
  echo "GRANT USAGE ON SCHEMA auth TO mt_1b_definer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO mt_1b_definer; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mt_1b_definer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO mt_1b_definer;" | Q >/dev/null
  COMO_CR="SET ROLE authenticated; SELECT set_config('request.jwt.claims', json_build_object('sub', '$CR', 'role', 'authenticated', 'org_id', '$ORG')::text, false), set_config('request.jwt.claim.sub', '$CR', false);"
  PAPEL_SQL="DO \$\$ DECLARE _p text := '$ORG/$CAP/' || gen_random_uuid() || '.pdf';
    BEGIN INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('exclusive-captures', _p, '{\"mimetype\":\"application/pdf\"}'::jsonb);
    PERFORM public.exclusive_anexar_assinado_papel('$CAP', _p, 'contrato.pdf', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1); END \$\$;"
  papel_cod() { if grep -q "MXC01\|clicksign_reserva_captacao" "$1"; then echo "recusada:captacao_mudou";
    elif grep -q "não pode ser anexado agora" "$1"; then echo "recusada:envelope_ativo"; else codigo "$1"; fi; }
  # 4a: papel segura a trava e aprova; a reserva (lista de extras CORRETA) espera -> MXC01 (não testemunhas_mudaram).
  reabrir em_assinatura
  ATUAL="$(ler_signers)"
  { echo "BEGIN; $COMO_CR"; echo "$PAPEL_SQL"; echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/4a-p.out" 2>&1 &
  PP=$!; sleep 0.5
  reservar_sql "$ATUAL" | Q > "$TMPD/4a-s.out" 2>&1 &
  PS=$!
  check "4a: reserva esperou a trava do papel" "$(espera_bloqueio)" 1
  wait $PP || true; wait $PS || true
  check "4a: papel" "$(papel_cod "$TMPD/4a-p.out")" ok
  check "4a: reserva depois do papel" "$(papel_cod "$TMPD/4a-s.out")" recusada:captacao_mudou
  check "4a: envelopes criados" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP'")" 0
  # 4b: reserva segura a trava (com as duas checagens); papel espera -> recusado (envelope ativo).
  { echo "SET session_replication_role = replica;"
    echo "DELETE FROM public.exclusive_documents WHERE capture_id = '$CAP' AND kind = 'assinado';"
    echo "UPDATE public.exclusive_captures SET signed_on = NULL WHERE id = '$CAP';"; } | Q >/dev/null
  reabrir em_assinatura
  ATUAL="$(ler_signers)"
  { echo "BEGIN;"; reservar_sql "$ATUAL"; echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/4b-s.out" 2>&1 &
  PS=$!; sleep 0.5
  { echo "BEGIN; $COMO_CR"; echo "$PAPEL_SQL"; echo "COMMIT;"; } | Q > "$TMPD/4b-p.out" 2>&1 &
  PP=$!
  check "4b: papel esperou a trava da reserva" "$(espera_bloqueio)" 1
  wait $PS || true; wait $PP || true
  check "4b: reserva" "$(papel_cod "$TMPD/4b-s.out")" ok
  check "4b: papel depois da reserva" "$(papel_cod "$TMPD/4b-p.out")" recusada:envelope_ativo
  check "4b: envelopes ativos" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP' AND status = 'sending'")" 1
  # 4c: com as duas travas, a reserva com lista de extras antiga ainda é recusada pelo código das extras.
  reabrir enviada  # edição de extras só antes de em_assinatura
  ANTIGA="$(ler_signers)"
  { echo "BEGIN; $COMO_G"; echo "SELECT 1 FROM public.exclusive_testemunha_extra_adicionar('$CAP', NULL, 'Quarta Conc Exemplo', 'quarta.c@exemplo.test');"
    echo "SELECT pg_sleep(2); COMMIT;"; } | Q > "$TMPD/4c-e.out" 2>&1 &
  PE=$!; sleep 0.5
  reservar_sql "$ANTIGA" | Q > "$TMPD/4c-s.out" 2>&1 &
  PS=$!
  check "4c: reserva esperou a trava da edição" "$(espera_bloqueio)" 1
  wait $PE || true; wait $PS || true
  check "4c: edição (adicionar)" "$(codigo "$TMPD/4c-e.out")" ok
  check "4c: reserva com lista antiga (B1 ativo)" "$(papel_cod "$TMPD/4c-s.out")" recusada:testemunhas_mudaram
  check "4c: envelopes criados" "$(conta "public.clicksign_envelopes WHERE capture_id = '$CAP'")" 0
  check "4: nenhum deadlock" "$(grep -l 'deadlock' "$TMPD"/4*.out 2>/dev/null | wc -l)" 0
  ORDENS=6
else
  echo "aviso: B1 (#544) não aplicado neste banco; ordem 4 pulada"
  ORDENS=4
fi

[ "$erro" = 0 ] || { echo "RESULTADO: REPROVADO"; exit 1; }
echo "RESULTADO: APROVADO ($ORDENS ordens concorrentes)"
