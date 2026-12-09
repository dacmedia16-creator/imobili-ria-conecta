#!/usr/bin/env bash
# F2b sob concorrência (cartão t_aa17eb0f): DUAS conexões de verdade, sobrepostas, no mesmo padrão do
# run-entrar-como-concorrencia.sh da F1. SÓ em container Docker DESCARTÁVEL sem rede: recusa qualquer outro
# alvo ANTES de escrever. Grava montagem + F1 + F2 + F2b de forma permanente NO CONTAINER.
# Uso: bash supabase/tests/run-entrar-como-vinculo-concorrencia.sh <container>
#
# Sincronização determinística (sem espera fixa): T1 recebe os comandos por um FIFO e fica com a transação
# aberta; o runner só segue quando VÊ cada etapa:
#   barreira 1: T1 já executou a chamada (marcador no stdout de T1) e segura a trava;
#   barreira 2: T2 está PARADO esperando essa trava (pg_stat_activity wait_event_type=Lock e
#               pg_blocking_pids(T2) contém T1); só então o runner manda COMMIT a T1.
# Cada barreira tem limite de 20 s (laço de consulta); se não aparecer, o caso FALHA. Cada conexão termina com
# um marcador DEPOIS do COMMIT: sem ele (erro, entrada não lida, cliente caído) o caso FALHA.
# Casos (TOTAL=8):
#   K1 restore x expirar (restore primeiro): final 'ended', prova consumida 1 vez, sessão Auth apagada.
#   K2 expirar x restore (expirar primeiro): restore ok; final 'expired', prova consumida 1 vez.
#   K3 restore x restore (replay simultâneo): T2 => 'ja_usada'.
#   K4 bind x bind na mesma reserva com sids diferentes: T2 => 'status_invalido'; 1 só vínculo.
#   K5 reserva x reserva do MESMO alvo por líderes diferentes: T2 espera a trava do D9 e => 'alvo_ocupado';
#      1 só linha aberta para o alvo.
#   K6 cancelar x nova reserva do mesmo ator/alvo: T2 espera e => 'ok'; a 1ª fica 'failed', a 2ª 'pending',
#      e um login normal do mesmo alvo continua existindo.
#   K7 bind x exclusão da sessão Auth (bind primeiro): o DELETE espera o commit do vínculo (FOR KEY SHARE);
#      final 'active' com o sid e a prova gravados.
#   K8 exclusão da sessão Auth x bind (exclusão primeiro): o vínculo espera, vê a sessão sumida e =>
#      'sid_invalido'; a reserva continua 'pending' sem sid e sem prova.
# Saída: só nome do caso, ok/FALHA, códigos fixos validados e contagens. Nunca stderr do cliente.
set -euo pipefail
export LC_ALL=C
pare() { echo "RESULTADO: FALHOU ($1)"; exit 1; }
[ "$#" -eq 1 ] || pare "uso: run-entrar-como-vinculo-concorrencia.sh <container descartavel>"
C="$1"
case "$C" in '' | *[!A-Za-z0-9_.-]*) pare "nome de container invalido" ;; esac
REDE="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C" 2>/dev/null)" || pare "container inexistente"
[ "$REDE" = "none" ] || pare "container com rede"
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
P=(docker exec -i -e PGOPTIONS=-cclient_min_messages=warning "$C" psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate)
SID="$("${P[@]}" -c "select system_identifier from pg_control_system()" 2>/dev/null)" || pare "banco inacessivel"
case "$SID" in '' | *[!0-9]*) pare "identificador do banco invalido" ;; esac
[ "$SID" != "7678069749886157684" ] || pare "identificador da homologacao"
for f in "$DIR/entrar_como_politica_montagem.sql" "$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql" \
         "$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql" \
         "$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql"; do
  [ -f "$f" ] && [ -r "$f" ] || pare "arquivo de entrada ausente"
done

T="$(mktemp -d)"
T1PID=""
limpa() { if [ -n "$T1PID" ]; then kill "$T1PID" 2>/dev/null || [ $? -ne 0 ]; fi; rm -rf "$T"; }
trap limpa EXIT
# Montagem permanente (só neste container): colunas Auth que faltam na imagem local, fixtures, F1, F2, F2b.
# Cada leitura é conferida antes de chamar o cliente (arquivo truncado/ilegível = falha fixa).
{
  echo "BEGIN;"
  echo "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text UNIQUE, ADD COLUMN IF NOT EXISTS email_change_token_new text,
          ADD COLUMN IF NOT EXISTS email_change_token_current text, ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint,
          ADD COLUMN IF NOT EXISTS phone_change text, ADD COLUMN IF NOT EXISTS phone_change_token text,
          ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz;"
  sed -e 's/pg_temp\.u(/ecp_u(/g; s/pg_temp\.t(/ecp_t(/g' \
      -e 's/^CREATE FUNCTION ecp_u/CREATE FUNCTION public.ecp_u/; s/^CREATE FUNCTION ecp_t/CREATE FUNCTION public.ecp_t/' \
      -e 's/^GRANT EXECUTE ON FUNCTION ecp_u(text), ecp_t(text).*$//' "$DIR/entrar_como_politica_montagem.sql"
  cat "$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
  cat "$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql"
  cat "$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql"
  echo "COMMIT;"
} >"$T/montagem.sql" 2>/dev/null || pare "leitura da montagem"
grep -q "impersonation_vincular" "$T/montagem.sql" || pare "montagem incompleta"
"${P[@]}" <"$T/montagem.sql" >/dev/null 2>&1 || pare "montagem no container"

q() { "${P[@]}" -c "$1" 2>/dev/null; }
SVC="SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);"
svc() { "${P[@]}" -c "$SVC" -c "$1" 2>/dev/null | tail -n 1; }
uuid_ok() { [[ "$1" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; }
motivo() { grep -oE '"motivo": "[a-z_]+"' "$1" | tail -n 1 | sed -E 's/.*: "([a-z_]+)"/\1/' | grep -E '^[a-z_]{1,30}$' || echo "-"; }
espera_ate() { # <teste> -> 0 se virou verdadeiro em até 20 s (laço de consulta, não espera fixa)
  local i
  for ((i = 0; i < 200; i++)); do
    eval "$1" && return 0
    sleep 0.1
  done
  return 1
}
# Reserva de líder -> id validado (falha de montagem = mensagem fixa).
reserva() {
  local id
  id="$(svc "SELECT public.impersonation_reservar(public.ecp_u('$1'), public.ecp_u('$2')) ->> 'sessao_id'")" || true
  uuid_ok "$id" || pare "montagem do caso: reserva"
  echo "$id"
}
auth_sess() { q "INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (md5('ecv-k-$1')::uuid, public.ecp_u('$2'), now(), now())" >/dev/null || pare "montagem do caso: sessao Auth"; }
# Sessão vinculada (ator, alvo, chave). Prova = sha256('ecv-k-<chave>').
vinculada() {
  auth_sess "$3" "$2"
  local id
  id="$(reserva "$1" "$2")"
  [ "$(svc "SELECT public.impersonation_vincular('$id', md5('ecv-k-$3')::uuid, public.ecp_u('$2'), sha256(convert_to('ecv-k-$3', 'UTF8'))) ->> 'motivo'")" = ok ] \
    || pare "montagem do caso: vinculo"
  echo "$id"
}
vence() { # traz o prazo para agora (expires_at é imutável pelo gatilho da F1: só no container descartável)
  q "BEGIN; SET LOCAL session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET expires_at = now() WHERE id = '$1'; COMMIT;" >/dev/null || pare "montagem do caso: prazo"
}
consumir() { echo "SELECT public.impersonation_retorno_consumir('$1', sha256(convert_to('ecv-k-$2', 'UTF8')));"; }

# corrida <sql T1> <sql T2> [papel T2]: T1 aberta por FIFO; barreiras observáveis; COMMIT de T1 só depois de
# T2 esperar. T2 roda como service_role, ou como supabase_admin quando papel T2 = admin (DELETE em auth.sessions,
# o que o GoTrue faz no logout).
corrida() {
  [ -n "$1" ] && [ -n "$2" ] || pare "comando vazio"
  rm -f "$T/fifo" "$T/o1" "$T/o2" "$T/e1" "$T/e2"; mkfifo "$T/fifo"
  "${P[@]}" <"$T/fifo" >"$T/o1" 2>"$T/e1" &
  T1PID=$!
  exec 7>"$T/fifo"
  echo "SET application_name = 'ecv_t1'; BEGIN; $SVC" >&7
  echo "$1" >&7
  echo "SELECT 'ECV_T1_PRONTO';" >&7
  B1=0; B2=0
  espera_ate "grep -q '^ECV_T1_PRONTO$' '$T/o1'" && B1=1
  local pre2="$SVC"
  [ "${3:-svc}" = admin ] && pre2=""
  { echo "SET application_name = 'ecv_t2'; BEGIN; $pre2"; echo "$2"; echo "COMMIT;"; echo "SELECT 'ECV_T2_FIM';"; } \
    | "${P[@]}" >"$T/o2" 2>"$T/e2" &
  local p2=$!
  espera_ate "[ \"\$(q \"select exists (select 1 from pg_stat_activity t2, pg_stat_activity t1
               where t2.application_name = 'ecv_t2' and t1.application_name = 'ecv_t1'
                 and t2.wait_event_type = 'Lock' and t1.pid = any (pg_blocking_pids(t2.pid)))\")\" = t ]" && B2=1
  echo "COMMIT;" >&7 2>/dev/null || true
  echo "SELECT 'ECV_T1_FIM';" >&7 2>/dev/null || true
  exec 7>&-
  set +e
  wait "$T1PID"; RC1=$?
  wait "$p2"; RC2=$?
  set -e
  T1PID=""
}
pass=0; fail=0
verifica() { if [ "$2" = 1 ]; then echo "ok    $1"; pass=$((pass + 1)); else echo "FALHA $1"; fail=$((fail + 1)); fi; }
sim() { "$@" && echo 1 || echo 0; }
cond() { [ "$RC1" = 0 ] && [ "$RC2" = 0 ] && [ "$B1" = 1 ] && [ "$B2" = 1 ] && [ ! -s "$T/e1" ] && [ ! -s "$T/e2" ] \
           && grep -q '^ECV_T1_FIM$' "$T/o1" && grep -q '^ECV_T2_FIM$' "$T/o2"; }
est() { q "select status || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id and t.consumido_em is not null)
              || '|' || (select count(*) from auth.sessions a where a.id = s.auth_session_id) from public.operational_impersonation_sessions s where s.id = '$1'"; }

# K1: restore primeiro, expirar espera.
S="$(vinculada ges cor_g k1)"; vence "$S"
corrida "$(consumir "$S" k1)" "SELECT 'expirou=' || public.impersonation_expirar();"
M1="$(motivo "$T/o1")"; X2="$(grep -oE '^expirou=[0-9]+$' "$T/o2" | tail -n 1 || echo -)"; E="$(est "$S")"
verifica "K1 restore x expirar (restore primeiro): barreiras=$B1$B2 restore=$M1 $X2 final=$E" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$X2" = expirou=0 ] && [ "$E" = "ended|1|0" ]')"

# K2: expirar primeiro, restore espera.
S="$(vinculada tl cor_t k2)"; vence "$S"
corrida "SELECT 'expirou=' || public.impersonation_expirar();" "$(consumir "$S" k2)"
X1="$(grep -oE '^expirou=[0-9]+$' "$T/o1" | tail -n 1 || echo -)"; M2="$(motivo "$T/o2")"; E="$(est "$S")"
verifica "K2 expirar x restore (expirar primeiro): barreiras=$B1$B2 $X1 restore=$M2 final=$E" \
  "$(sim eval 'cond && [ "$X1" = expirou=1 ] && [ "$M2" = ok ] && [ "$E" = "expired|1|0" ]')"

# K3: replay simultâneo da mesma prova.
S="$(vinculada tl2 sub_g k3)"
corrida "$(consumir "$S" k3)" "$(consumir "$S" k3)"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"; E="$(est "$S")"
verifica "K3 restore x restore (replay simultaneo): barreiras=$B1$B2 T1=$M1 T2=$M2 final=$E" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = ja_usada ] && [ "$E" = "ended|1|0" ]')"

# K4: dois binds na mesma reserva, sids diferentes do mesmo alvo.
auth_sess k4a cor_o; auth_sess k4b cor_o
S="$(reserva tl2 cor_o)"
corrida "SELECT public.impersonation_vincular('$S', md5('ecv-k-k4a')::uuid, public.ecp_u('cor_o'), sha256(convert_to('k4a', 'UTF8')));" \
        "SELECT public.impersonation_vincular('$S', md5('ecv-k-k4b')::uuid, public.ecp_u('cor_o'), sha256(convert_to('k4b', 'UTF8')));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
V="$(q "select status || '|' || (auth_session_id = md5('ecv-k-k4a')::uuid) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id) from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K4 bind x bind na mesma reserva: barreiras=$B1$B2 T1=$M1 T2=$M2 final=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = status_invalido ] && [ "$V" = "active|true|1" ]')"

# Libera tl2 (K4 ficou ativo): devolução normal pela prova do vencedor.
[ "$(svc "SELECT public.impersonation_retorno_consumir('$S', sha256(convert_to('k4a', 'UTF8'))) ->> 'motivo'")" = ok ] \
  || pare "montagem do caso K5"

# K5: reserva x reserva do MESMO alvo (aux_t: tl é auxiliar e tl2 é líder da equipe 'aux').
corrida "SELECT public.impersonation_reservar(public.ecp_u('tl'), public.ecp_u('aux_t'));" \
        "SELECT public.impersonation_reservar(public.ecp_u('tl2'), public.ecp_u('aux_t'));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
N="$(q "select count(*) || '|' || count(*) filter (where actor_user_id = public.ecp_u('tl'))
          from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status in ('pending','active')")"
verifica "K5 reserva x reserva do mesmo alvo: barreiras=$B1$B2 T1=$M1 T2=$M2 abertas|do_1o=$N" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = alvo_ocupado ] && [ "$N" = "1|1" ]')"
S5="$(q "select id from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status = 'pending'")"
uuid_ok "$S5" || pare "montagem do caso K6"

# K6: cancelar x nova reserva do mesmo ator/alvo (falha de emissão e nova tentativa); login normal do alvo.
auth_sess k6n aux_t
corrida "SELECT public.impersonation_cancelar_reserva('$S5', public.ecp_u('tl'));" \
        "SELECT public.impersonation_reservar(public.ecp_u('tl'), public.ecp_u('aux_t'));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
V="$(q "select (select status from public.operational_impersonation_sessions where id = '$S5') || '|' ||
          (select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status = 'pending' and id <> '$S5')
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k6n')::uuid)")"
verifica "K6 cancelar x nova reserva: barreiras=$B1$B2 T1=$M1 T2=$M2 1a|novas|login=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = ok ] && [ "$V" = "failed|1|1" ]')"

# K7: bind primeiro; o DELETE da sessão Auth (logout do GoTrue, como supabase_admin) espera o commit.
auth_sess k7 cor_g
S="$(reserva ges cor_g)"
corrida "SELECT public.impersonation_vincular('$S', md5('ecv-k-k7')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k7', 'UTF8')));" \
        "DELETE FROM auth.sessions WHERE id = md5('ecv-k-k7')::uuid; SELECT 'apagou';" admin
M1="$(motivo "$T/o1")"; D2="$(grep -c '^apagou$' "$T/o2" || true)"
V="$(q "select status || '|' || (auth_session_id = md5('ecv-k-k7')::uuid) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id)
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k7')::uuid) from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K7 bind x exclusao da sessao Auth (bind primeiro): barreiras=$B1$B2 bind=$M1 delete_esperou=$D2 final=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$D2" = 1 ] && [ "$V" = "active|true|1|0" ]')"
# libera ges/cor_g para o K8 (devolução normal pela prova; funciona com a sessão Auth já apagada)
[ "$(svc "$(consumir "$S" k7)" | grep -oE '"motivo": "[a-z_]+"' | head -n 1)" = '"motivo": "ok"' ] || pare "montagem do caso K8"

# K8: exclusão primeiro; o bind espera, vê a sessão sumida e recusa sem gravar.
auth_sess k8 cor_g
S="$(reserva ges cor_g)"
corrida_admin_primeiro() {
  rm -f "$T/fifo" "$T/o1" "$T/o2" "$T/e1" "$T/e2"; mkfifo "$T/fifo"
  "${P[@]}" <"$T/fifo" >"$T/o1" 2>"$T/e1" &
  T1PID=$!
  exec 7>"$T/fifo"
  echo "SET application_name = 'ecv_t1'; BEGIN;" >&7
  echo "$1" >&7
  echo "SELECT 'ECV_T1_PRONTO';" >&7
  B1=0; B2=0
  espera_ate "grep -q '^ECV_T1_PRONTO$' '$T/o1'" && B1=1
  { echo "SET application_name = 'ecv_t2'; BEGIN; $SVC"; echo "$2"; echo "COMMIT;"; echo "SELECT 'ECV_T2_FIM';"; } \
    | "${P[@]}" >"$T/o2" 2>"$T/e2" &
  local p2=$!
  espera_ate "[ \"\$(q \"select exists (select 1 from pg_stat_activity t2, pg_stat_activity t1
               where t2.application_name = 'ecv_t2' and t1.application_name = 'ecv_t1'
                 and t2.wait_event_type = 'Lock' and t1.pid = any (pg_blocking_pids(t2.pid)))\")\" = t ]" && B2=1
  echo "COMMIT;" >&7 2>/dev/null || true
  echo "SELECT 'ECV_T1_FIM';" >&7 2>/dev/null || true
  exec 7>&-
  set +e
  wait "$T1PID"; RC1=$?
  wait "$p2"; RC2=$?
  set -e
  T1PID=""
}
corrida_admin_primeiro "DELETE FROM auth.sessions WHERE id = md5('ecv-k-k8')::uuid; SELECT 'apagou';" \
  "SELECT public.impersonation_vincular('$S', md5('ecv-k-k8')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k8', 'UTF8')));"
D1="$(grep -c '^apagou$' "$T/o1" || true)"; M2="$(motivo "$T/o2")"
V="$(q "select status || '|' || (auth_session_id is null) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id)
          from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K8 exclusao da sessao Auth x bind (exclusao primeiro): barreiras=$B1$B2 delete=$D1 bind=$M2 final=$V" \
  "$(sim eval 'cond && [ "$D1" = 1 ] && [ "$M2" = sid_invalido ] && [ "$V" = "pending|true|0" ]')"

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 8 ]
