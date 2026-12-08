#!/usr/bin/env bash
# S13 (concorrência REAL) do "Cancelar envio e corrigir" (cartão t_56fe674e): DUAS sessões do Postgres chamam
# clicksign_capture_canceled_corrigir para o MESMO envio ao mesmo tempo (duas abas). Tem de sair exatamente
# 1 'canceled' + 1 'already', 1 linha de histórico e a captação devolvida.
# Precisa de dados GRAVADOS (COMMIT) visíveis às duas sessões: só roda em banco DESCARTÁVEL com a marca
# max.banco_descartavel=sim (scripts/leads-origens-test/banco-descartavel.sh). A fixture fictícia é apagada no fim.
# Uso: PSQL_CONC="docker exec -i <container> psql -U supabase_admin -d postgres" bash supabase/tests/run-clicksign-cancelar-corrigir-concorrencia.sh
# PRIVACIDADE: nunca imprime texto vindo do banco. TODA chamada ao psql (preflight, fixture, sessões, consultas
# pós-teste e limpeza) grava stdout+stderr em arquivo; na tela só saem códigos fixos e valores que passam por
# lista branca ([a-z0-9_/=]). Regressão com psql falso: src/lib/runners-cancelar-corrigir-sem-vazamento.test.ts.
set -euo pipefail
exec 2>/dev/null
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PSQL_CONC="${PSQL_CONC:-${PSQL:-}}"
[ -n "$PSQL_CONC" ] || { echo "ERRO: defina PSQL_CONC (psql do banco DESCARTÁVEL lendo SQL do stdin)"; exit 2; }
MIG="$ROOT/supabase/migrations/20270326120000_captacao_cancelar_corrigir.sql"
RB="$ROOT/supabase/rollback/20270326120000_captacao_cancelar_corrigir.sql"
TMPD=$(mktemp -d)
APLICOU=0
FIXTURE=0
falha() { echo "ERRO: $*"; exit 1; }
# Valor curto vindo do banco só é usado se passar na lista branca; senão vira "texto_omitido".
seguro() { if printf '%s' "$1" | grep -qxE '[a-z0-9_/=-]{0,64}'; then printf '%s' "$1"; else printf 'texto_omitido'; fi; }
# q ETAPA: roda o SQL do stdin; saída inteira em $TMPD/ETAPA.out. Erro do psql ou linha ERROR -> código fixo.
# A 1ª linha enviada é o comentário SQL "-- etapa:ETAPA" (inofensivo no psql): identifica cada chamada de forma
# inequívoca para o psql falso da regressão.
q() {
  local etapa="$1" rc=0
  { echo "-- etapa:$etapa"; cat; } | $PSQL_CONC -X -q -At -v ON_ERROR_STOP=1 > "$TMPD/$etapa.out" 2>&1 || rc=$?
  if [ "$rc" != 0 ] || grep -qE 'ERROR|psql:' "$TMPD/$etapa.out"; then
    echo "q_falhou:$etapa:rc=$rc" > "$TMPD/$etapa.err"
    return 1
  fi
  return 0
}
# v ETAPA: valor de uma linha da última consulta, já filtrado pela lista branca.
v() { seguro "$(head -n1 "$TMPD/$1.out" | tr -d '\r')"; }

# Teardown obrigatório (limpeza da fixture + rollback da migration). Roda UMA vez: no fim do caminho feliz
# (antes do OK) ou no trap de saída. Devolve != 0 se qualquer passo falhar; cada falha vira código fixo.
TEARDOWN_FEITO=0
limpar() {
  local rl=0
  [ "$TEARDOWN_FEITO" = 1 ] && return 0
  TEARDOWN_FEITO=1
  if [ "$FIXTURE" = 1 ]; then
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
    DELETE FROM public.organizations WHERE id = '$ORG';" | q limpeza || { echo "ERRO: limpeza_fixture_falhou"; rl=1; }
  fi
  # Se esta execução aplicou a migration, desfaz (o banco volta como estava). Roda mesmo se a limpeza falhou.
  # Usa o SQL de rollback JÁ preparado e validado antes de aplicar a migration ($RB_SQL); nada é lido aqui.
  if [ "$APLICOU" = 1 ]; then
    if [ -s "$RB_SQL" ]; then
      q rollback_mig < "$RB_SQL" || { echo "ERRO: rollback_migration_falhou"; rl=1; }
    else
      echo "ERRO: rollback_migration_falhou"; rl=1
    fi
  fi
  return "$rl"
}
# Saída: preserva a falha anterior (rc != 0); se tudo tinha passado e o teardown falhar, sai 4.
ao_sair() {
  local rc=$? rl=0
  set +e
  limpar || rl=$?
  rm -rf "$TMPD"
  if [ "$rc" = 0 ] && [ "$rl" != 0 ]; then rc=4; fi
  exit "$rc"
}
trap ao_sair EXIT

# --- rollback preparado e validado ANTES de qualquer chamada ao psql (revisão 5) ---
# Arquivo ausente, ilegível, vazio ou sem SQL depois de tirar BEGIN/COMMIT -> código fixo, sai != 0, sem OK e
# sem enviar nada ao cliente SQL. Assim a migration nunca é aplicada sem um rollback pronto para rodar.
RB_SQL="$TMPD/rollback_preparado.sql"
preparar_rollback() {
  [ -f "$RB" ] && [ -r "$RB" ] && [ -s "$RB" ] || return 1
  local corpo
  corpo="$(grep -v -E '^(BEGIN|COMMIT);[[:space:]]*$' "$RB")" || return 1
  printf '%s' "$corpo" | grep -q '[^[:space:]]' || return 1
  { echo "BEGIN;"; printf '%s\n' "$corpo"; echo "COMMIT;"; } > "$RB_SQL" || return 1
  [ -s "$RB_SQL" ]
}
preparar_rollback || { echo "ERRO: rollback_sql_indisponivel"; exit 5; }

ORG=c0cc0000-0000-4000-8000-0000000000a0
U=c0cc0000-0000-4000-8000-000000000001
CAP=c0cc0000-0000-4000-8000-0000000000c1

# --- preflight ---
echo "SELECT current_setting('max.banco_descartavel', true);" | q pre_marca || falha "preflight_marca"
[ "$(v pre_marca)" = "sim" ] || falha "banco sem a marca max.banco_descartavel=sim — recusado"
echo "SELECT to_regprocedure('public.clicksign_capture_canceled_corrigir(uuid,uuid,text)') IS NULL;" | q pre_funcao \
  || falha "preflight_funcao"
case "$(v pre_funcao)" in t) APLICOU=1 ;; f) ;; *) falha "preflight_funcao: resposta inesperada" ;; esac
echo "SELECT count(*) FROM public.organizations WHERE id = '$ORG';" | q pre_fixture || falha "preflight_fixture"
[ "$(v pre_fixture)" = "0" ] || falha "fixture já existe; recrie o banco descartável"

# --- migration (se ainda não aplicada) + fixture fictícia GRAVADA ---
FIXTURE=1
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
} | q fixture || falha "fixture_ou_migration (sem saída do banco)"
echo "SELECT id FROM public.clicksign_envelopes WHERE capture_id = '$CAP';" | q envelope || falha "consulta_envelope"
ENV="$(v envelope)"
printf '%s' "$ENV" | grep -qxE '[0-9a-f-]{36}' || falha "consulta_envelope: id inesperado"

# --- duas sessões: a 1 pega as travas (FOR UPDATE) e segura 3 s; a 2 chega no meio e tem de esperar ---
sessao() {
  echo "BEGIN; SET LOCAL ROLE service_role;
    SELECT 'r$1=' || public.clicksign_capture_canceled_corrigir('$ENV', '$U', 'Valor do imóvel errado');
    SELECT pg_sleep($2); COMMIT;" | q "s$1"
}
sessao 1 3 &
P1=$!
sleep 1
T0=$(date +%s)
sessao 2 0 &
P2=$!
wait "$P1" || falha "sessão_1 (sem saída do banco)"
wait "$P2" || falha "sessão_2 (sem saída do banco)"
ESPEROU=$(( $(date +%s) - T0 ))
R1="$(seguro "$(grep -o 'r1=[a-z_]*' "$TMPD/s1.out" | head -n1 || true)")"
R2="$(seguro "$(grep -o 'r2=[a-z_]*' "$TMPD/s2.out" | head -n1 || true)")"

# --- consultas pós-teste ---
echo "SELECT count(*) FROM public.exclusive_history WHERE capture_id = '$CAP' AND action = 'clicksign_cancelado';" \
  | q pos_hist || falha "consulta_historico"
echo "SELECT status FROM public.exclusive_captures WHERE id = '$CAP';" | q pos_status || falha "consulta_status"
echo "SELECT status || '/' || last_event FROM public.clicksign_envelopes WHERE id = '$ENV';" | q pos_envio \
  || falha "consulta_envio"
HIST="$(v pos_hist)"; ST="$(v pos_status)"; EST="$(v pos_envio)"
echo "  sessão 1: $R1 · sessão 2: $R2 · sessão 2 esperou ~${ESPEROU}s · histórico=$HIST · captação=$ST · envio=$EST"
[ "$R1" = "r1=canceled" ] || falha "sessão 1 deveria cancelar"
[ "$R2" = "r2=already" ] || falha "sessão 2 deveria receber already"
[ "$ESPEROU" -ge 1 ] || falha "sessão 2 não esperou a trava da sessão 1 (não houve concorrência real)"
[ "$HIST" = "1" ] || falha "histórico diferente de 1"
[ "$ST" = "devolvida" ] || falha "captação deveria estar devolvida"
[ "$EST" = "canceled/corrigir" ] || falha "envio deveria estar canceled/corrigir"
# OK só depois de a limpeza e o rollback terminarem com sucesso.
limpar || { echo "ERRO: teardown_falhou"; exit 4; }
echo "OK: concorrência real (2 sessões) -> 1 canceled + 1 already, 1 histórico"
