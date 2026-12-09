#!/usr/bin/env bash
# F2b sob concorrência (cartão t_aa17eb0f): DUAS transações de verdade, sobrepostas, no mesmo padrão do
# run-entrar-como-concorrencia.sh da F1. SÓ em container Docker DESCARTÁVEL sem rede (recusa qualquer outro
# alvo antes de escrever). Grava montagem + F1 + F2 + F2b de forma permanente NO CONTAINER.
# Uso: bash supabase/tests/run-entrar-como-vinculo-concorrencia.sh <container>
#
# Sincronização determinística (sem espera fixa): T1 recebe os comandos por um FIFO e fica com a transação
# aberta; o runner só segue quando VÊ cada etapa:
#   barreira 1: T1 já executou a chamada (marcador no stdout de T1) e segura a trava da linha;
#   barreira 2: T2 está PARADO esperando essa trava (pg_stat_activity wait_event_type=Lock e
#               pg_blocking_pids(T2) contém T1); só então o runner manda COMMIT a T1.
# Cada barreira tem limite de 20 s (laço de consulta); se não aparecer, o caso FALHA.
# Casos (TOTAL=4):
#   K1 restore x expirar (restore primeiro): T1 consome a prova; T2 roda impersonation_expirar()
#      => T2 vence 0 linhas; final 'ended', prova consumida 1 vez.
#   K2 expirar x restore (expirar primeiro): T1 vence a sessão; T2 consome a prova => ok; final 'expired',
#      prova consumida 1 vez, sessão Auth do alvo apagada.
#   K3 restore x restore (replay simultâneo): T1 consome; T2 consome a mesma prova => 'ja_usada'.
#   K4 bind x bind na mesma reserva com sids diferentes: T1 vincula; T2 => 'status_invalido'; 1 só vínculo.
# Saída: só nome do caso, ok/FALHA, códigos fixos e contagens.
set -euo pipefail
C="${1:?uso: run-entrar-como-vinculo-concorrencia.sh <container descartável>}"
case "$C" in *[!A-Za-z0-9_.-]*) echo "nome de container inválido" >&2; exit 1 ;; esac
[ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C")" = "none" ] || { echo "Recusado: container com rede." >&2; exit 1; }
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
P=(docker exec -i -e PGOPTIONS=-cclient_min_messages=warning "$C" psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate)
SID="$("${P[@]}" -c "select system_identifier from pg_control_system()")"
[ "$SID" != "7678069749886157684" ] || { echo "Recusado: identificador da homologação." >&2; exit 1; }

T="$(mktemp -d)"
T1PID=""
limpa() { [ -z "$T1PID" ] || kill "$T1PID" 2>/dev/null || [ $? -ne 0 ]; rm -rf "$T"; }
trap limpa EXIT
# Montagem permanente: colunas Auth que faltam na imagem local, fixtures, F1, F2, F2b.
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
} | "${P[@]}" >/dev/null

q() { "${P[@]}" -c "$1"; }
SVC="SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);"
svc() { "${P[@]}" -c "$SVC" -c "$1" | tail -n 1; }
motivo() { grep -oE '"motivo": "[a-z_]+"' "$1" | tail -n 1 | sed -E 's/.*: "([a-z_]+)"/\1/' | grep -E '^[a-z_]+$' || echo "-"; }
espera_ate() { # <teste> -> 0 se virou verdadeiro em até 20 s (laço de consulta, não espera fixa)
  local i
  for ((i = 0; i < 200; i++)); do
    eval "$1" && return 0
    sleep 0.1
  done
  return 1
}
# Prepara uma sessão vinculada (ator, alvo, chave) e devolve o id. Prova = sha256('ecv-k-<chave>').
vinculada() {
  q "INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (md5('ecv-k-$3')::uuid, public.ecp_u('$2'), now(), now())" >/dev/null
  local id
  id="$(svc "SELECT public.impersonation_reservar(public.ecp_u('$1'), public.ecp_u('$2')) ->> 'sessao_id'")"
  [ "$(svc "SELECT public.impersonation_vincular('$id', md5('ecv-k-$3')::uuid, public.ecp_u('$2'), sha256(convert_to('ecv-k-$3', 'UTF8'))) ->> 'motivo'")" = ok ] \
    || { echo "montagem do caso $3 falhou" >&2; exit 1; }
  echo "$id"
}
vence() { # traz o prazo para agora (expires_at é imutável pelo gatilho da F1: só no container descartável)
  q "BEGIN; SET LOCAL session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET expires_at = now() WHERE id = '$1'; COMMIT;" >/dev/null
}
consumir() { echo "SELECT public.impersonation_retorno_consumir('$1', sha256(convert_to('ecv-k-$2', 'UTF8')));"; }

# corrida <sql T1> <sql T2>: T1 aberta por FIFO; barreiras observáveis; COMMIT de T1 só depois de T2 esperar.
corrida() {
  rm -f "$T/fifo"; mkfifo "$T/fifo"
  "${P[@]}" <"$T/fifo" >"$T/o1" 2>"$T/e1" &
  T1PID=$!
  exec 7>"$T/fifo"
  echo "SET application_name = 'ecv_t1'; BEGIN; $SVC" >&7
  echo "$1" >&7
  echo "SELECT 'ECV_T1_PRONTO';" >&7
  B1=0; B2=0
  espera_ate "grep -q ECV_T1_PRONTO '$T/o1'" && B1=1
  { echo "SET application_name = 'ecv_t2'; BEGIN; $SVC"; echo "$2"; echo "COMMIT;"; } \
    | "${P[@]}" >"$T/o2" 2>"$T/e2" &
  local p2=$!
  espera_ate "[ \"\$(q \"select exists (select 1 from pg_stat_activity t2, pg_stat_activity t1
               where t2.application_name = 'ecv_t2' and t1.application_name = 'ecv_t1'
                 and t2.wait_event_type = 'Lock' and t1.pid = any (pg_blocking_pids(t2.pid)))\")\" = t ]" && B2=1
  echo "COMMIT;" >&7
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
cond() { [ "$RC1" = 0 ] && [ "$RC2" = 0 ] && [ "$B1" = 1 ] && [ "$B2" = 1 ] && [ ! -s "$T/e1" ] && [ ! -s "$T/e2" ]; }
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
q "INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES
     (md5('ecv-k-k4a')::uuid, public.ecp_u('cor_o'), now(), now()), (md5('ecv-k-k4b')::uuid, public.ecp_u('cor_o'), now(), now())" >/dev/null
S="$(svc "SELECT public.impersonation_reservar(public.ecp_u('tl2'), public.ecp_u('cor_o')) ->> 'sessao_id'")"
corrida "SELECT public.impersonation_vincular('$S', md5('ecv-k-k4a')::uuid, public.ecp_u('cor_o'), sha256(convert_to('k4a', 'UTF8')));" \
        "SELECT public.impersonation_vincular('$S', md5('ecv-k-k4b')::uuid, public.ecp_u('cor_o'), sha256(convert_to('k4b', 'UTF8')));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
V="$(q "select status || '|' || (auth_session_id = md5('ecv-k-k4a')::uuid) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id) from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K4 bind x bind na mesma reserva: barreiras=$B1$B2 T1=$M1 T2=$M2 final=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = status_invalido ] && [ "$V" = "active|true|1" ]')"

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 4 ]
