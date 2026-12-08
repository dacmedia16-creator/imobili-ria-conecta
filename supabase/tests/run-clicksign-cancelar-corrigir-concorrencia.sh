#!/usr/bin/env bash
# S13 (concorrência REAL) do "Cancelar envio e corrigir" (cartão t_56fe674e): DUAS sessões do Postgres chamam
# clicksign_capture_canceled_corrigir para o MESMO envio ao mesmo tempo (duas abas). Tem de sair exatamente
# 1 'canceled' + 1 'already', 1 linha de histórico e a captação devolvida.
# Precisa de dados GRAVADOS (COMMIT) visíveis às duas sessões: só roda em banco DESCARTÁVEL com a marca
# max.banco_descartavel=sim (scripts/leads-origens-test/banco-descartavel.sh). A fixture fictícia é apagada no fim.
# Uso: PSQL_CONC="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-clicksign-cancelar-corrigir-concorrencia.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
: "${PSQL_CONC:?defina PSQL_CONC (psql do banco DESCARTÁVEL lendo SQL do stdin)}"
MIG="$ROOT/supabase/migrations/20270317120000_captacao_cancelar_corrigir.sql"
RB="$ROOT/supabase/rollback/20270317120000_captacao_cancelar_corrigir.sql"
APLICOU=0
[ "$(echo "SELECT to_regprocedure('public.clicksign_capture_canceled_corrigir(uuid,uuid,text)') IS NULL;" | $PSQL_CONC -X -q -At)" = "t" ] && APLICOU=1
q() { $PSQL_CONC -X -q -At -v ON_ERROR_STOP=1; }
falha() { echo "ERRO: $*"; exit 1; }
[ "$(echo "SELECT current_setting('max.banco_descartavel', true);" | q)" = "sim" ] \
  || falha "banco sem a marca max.banco_descartavel=sim — recusado"
ORG=c0cc0000-0000-4000-8000-0000000000a0
U=c0cc0000-0000-4000-8000-000000000001
CAP=c0cc0000-0000-4000-8000-0000000000c1
[ "$(echo "SELECT count(*) FROM public.organizations WHERE id = '$ORG';" | q)" = "0" ] \
  || falha "fixture já existe; recrie o banco descartável"
TMPD=$(mktemp -d)
limpar() {
  echo "SET session_replication_role = replica;
    DELETE FROM public.clicksign_whatsapp_fila WHERE envelope_id IN (SELECT id FROM public.clicksign_envelopes WHERE capture_id = '$CAP');
    DELETE FROM public.clicksign_avisos WHERE envelope_id IN (SELECT id FROM public.clicksign_envelopes WHERE capture_id = '$CAP');
    DELETE FROM public.notifications WHERE exclusive_capture_id = '$CAP';
    DELETE FROM public.exclusive_history WHERE capture_id = '$CAP';
    DELETE FROM public.clicksign_envelopes WHERE capture_id = '$CAP';
    DELETE FROM public.exclusive_documents WHERE capture_id = '$CAP';
    DELETE FROM public.exclusive_captures WHERE id = '$CAP';
    DELETE FROM public.user_roles WHERE user_id = '$U'; DELETE FROM public.organization_members WHERE user_id = '$U';
    DELETE FROM public.profiles WHERE id = '$U'; DELETE FROM auth.users WHERE id = '$U';
    DELETE FROM public.clicksign_org_settings WHERE organization_id = '$ORG';
    DELETE FROM public.organization_modules WHERE organization_id = '$ORG';
    DELETE FROM public.organizations WHERE id = '$ORG';" | q >/dev/null 2>&1 || echo "aviso: limpeza da fixture falhou"
  # Se esta execução aplicou a migration, desfaz (o banco volta como estava).
  if [ "${APLICOU:-0}" = 1 ]; then
    { echo "BEGIN;"; grep -v -E '^(BEGIN|COMMIT);[[:space:]]*$' "$RB"; echo "COMMIT;"; } | q >/dev/null 2>&1 \
      || echo "aviso: rollback da migration falhou"
  fi
  rm -rf "$TMPD"
}
trap limpar EXIT

# Migration (se ainda não aplicada) + fixture fictícia GRAVADA.
{
  echo "BEGIN;"
  if [ "$APLICOU" = 1 ]; then
    grep -v -E '^(BEGIN|COMMIT);[[:space:]]*$' "$MIG"
  fi
  echo "SET LOCAL session_replication_role = replica;
  INSERT INTO public.organizations (id, slug, nome, status, cnpj, cor_primaria, cor_secundaria)
    VALUES ('$ORG', 'teste-corrigir-conc', 'Imobiliária Exemplo Conc', 'ativa', '00000000000191', '#112233', '#445566');
  INSERT INTO public.organization_modules (organization_id, module, enabled) VALUES ('$ORG', 'captacao_exclusiva', true);
  INSERT INTO auth.users (id) VALUES ('$U');
  INSERT INTO public.profiles (id, nome, email, ativo, organization_id) VALUES ('$U', 'Gestor Exemplo', 'g@exemplo.test', true, '$ORG');
  INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES ('$ORG', '$U', true);
  INSERT INTO public.user_roles (user_id, role, organization_id) VALUES ('$U', 'gestor', '$ORG');
  INSERT INTO public.exclusive_captures (id, captor_id, created_by, template, status, form_data, broker_name, organization_id, manual)
    VALUES ('$CAP', '$U', '$U', 'campolim', 'em_assinatura', '{}', 'Gestor Exemplo', '$ORG', false);
  INSERT INTO public.exclusive_documents (id, capture_id, kind, owner_index, storage_path, file_name, uploaded_by, organization_id)
    VALUES (gen_random_uuid(), '$CAP', 'gerado', 0, '$ORG/$CAP/g.pdf', 'g.pdf', '$U', '$ORG');
  INSERT INTO public.clicksign_envelopes (organization_id, origem, capture_id, source_document_id, envelope_key, document_key,
      status, is_test, created_by, signers)
    SELECT '$ORG', 'captacao', '$CAP', d.id, 'env-conc', 'doc-conc', 'running', true, '$U', '[]'
    FROM public.exclusive_documents d WHERE d.capture_id = '$CAP';"
  echo "COMMIT;"
} | q > "$TMPD/fixture.log" 2>&1 || { cat "$TMPD/fixture.log"; falha "fixture/migration"; }
ENV=$(echo "SELECT id FROM public.clicksign_envelopes WHERE capture_id = '$CAP';" | q)

# Sessão 1 pega as travas (FOR UPDATE) e segura 3 s antes de confirmar; a sessão 2 chega no meio e tem de esperar.
sessao() {
  echo "BEGIN; SET LOCAL ROLE service_role;
    SELECT 'r$1=' || public.clicksign_capture_canceled_corrigir('$ENV', '$U', 'Valor do imóvel errado');
    SELECT pg_sleep($2); COMMIT;" | q
}
sessao 1 3 > "$TMPD/s1.out" 2>&1 &
P1=$!
sleep 1
T0=$(date +%s)
sessao 2 0 > "$TMPD/s2.out" 2>&1 &
P2=$!
wait "$P1" || { cat "$TMPD/s1.out"; falha "sessão 1"; }
wait "$P2" || { cat "$TMPD/s2.out"; falha "sessão 2"; }
ESPEROU=$(( $(date +%s) - T0 ))
R1=$(grep -o 'r1=.*' "$TMPD/s1.out"); R2=$(grep -o 'r2=.*' "$TMPD/s2.out")
HIST=$(echo "SELECT count(*) FROM public.exclusive_history WHERE capture_id = '$CAP' AND action = 'clicksign_cancelado';" | q)
ST=$(echo "SELECT status FROM public.exclusive_captures WHERE id = '$CAP';" | q)
EST=$(echo "SELECT status || '/' || last_event FROM public.clicksign_envelopes WHERE id = '$ENV';" | q)
echo "  sessão 1: $R1 · sessão 2: $R2 · sessão 2 esperou ~${ESPEROU}s · histórico=$HIST · captação=$ST · envio=$EST"
[ "$R1" = "r1=canceled" ] || falha "sessão 1 deveria cancelar"
[ "$R2" = "r2=already" ] || falha "sessão 2 deveria receber already"
[ "$ESPEROU" -ge 1 ] || falha "sessão 2 não esperou a trava da sessão 1 (não houve concorrência real)"
[ "$HIST" = "1" ] || falha "histórico duplicado ($HIST)"
[ "$ST" = "devolvida" ] || falha "captação deveria estar devolvida"
[ "$EST" = "canceled/corrigir" ] || falha "envio deveria estar canceled/corrigir"
echo "OK: concorrência real (2 sessões) -> 1 canceled + 1 already, 1 histórico"
