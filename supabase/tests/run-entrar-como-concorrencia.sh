#!/usr/bin/env bash
# D9 sob concorrência (t_0d1e3876, revisões 1 e 2 do PR #550): DUAS transações de verdade, sobrepostas.
# SÓ em container Docker DESCARTÁVEL sem rede (recusa qualquer outro alvo antes de escrever).
# Uso: bash supabase/tests/run-entrar-como-concorrencia.sh <container>
# Grava montagem + migration de forma permanente NO CONTAINER (por isso ele precisa ser descartável).
#
# Sincronização DETERMINÍSTICA (sem espera fixa): T1 recebe os comandos por um FIFO e fica com a transação
# aberta; o runner só segue quando VÊ no catálogo cada etapa:
#   barreira 1: T1 já gravou/ativou e SEGURA a trava por pessoa (pg_locks: advisory concedido ao pid de T1);
#   barreira 2: T2 está PARADO esperando essa trava (pg_stat_activity: wait_event_type=Lock, wait_event=advisory,
#               e pg_blocking_pids(T2) contém T1);
#   só então o runner manda COMMIT a T1 e T2 continua.
# Cada barreira tem limite de 20 s (laço de consulta); se não aparecer, o caso FALHA (nunca passa por tempo).
# Casos (TOTAL=5):
#   C1 cadeia na inserção:  T1 gestor->corretor A; T2 mesmo gestor->corretor B   => T2 42501, 1 sessão.
#   C2 mesmo alvo:          T1 TL->corretor da equipe-filha; T2 plataforma no mesmo alvo => T2 23505, 1 sessão.
#   C3 estado inconsistente (SEQUENCIAL, sem sobreposição): duas pending do mesmo TL gravadas com o gatilho
#      desligado; ativar cada uma => 42501 nas duas, nenhuma active (a ativação revalida contra pending).
#   C4 ativação sobreposta: T1 ATIVA (pending -> active) a sessão do TL no corretor da equipe dele; T2, ao
#      mesmo tempo, tenta outra sessão do mesmo TL => T2 espera a trava, depois 42501; final: 1 active, 0 nova.
#   C5 plataforma x plataforma no mesmo alvo (sessões novas da plataforma também no D9) => T2 23505, 1 sessão.
# Saída: só nome do caso, ok/FALHA, SQLSTATE e contagens.
set -euo pipefail
C="${1:?uso: run-entrar-como-concorrencia.sh <container descartável>}"
case "$C" in *[!A-Za-z0-9_.-]*) echo "nome de container inválido" >&2; exit 1 ;; esac
[ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$C")" = "none" ] || { echo "Recusado: container com rede." >&2; exit 1; }
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
P=(docker exec -i "$C" psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate)
SID="$("${P[@]}" -c "select system_identifier from pg_control_system()")"
[ "$SID" != "7678069749886157684" ] || { echo "Recusado: identificador da homologação." >&2; exit 1; }

T="$(mktemp -d)"
T1PID=""
limpa() { [ -z "$T1PID" ] || kill "$T1PID" 2>/dev/null || [ $? -ne 0 ]; rm -rf "$T"; }
trap limpa EXIT
# Montagem permanente (sem BEGIN/ROLLBACK): fixtures + migration. Funções pg_temp viram public.ecp_u.
{
  echo "BEGIN;"
  echo "SET client_min_messages = warning;"
  sed -e 's/pg_temp\.u(/ecp_u(/g; s/pg_temp\.t(/ecp_t(/g' \
      -e 's/^CREATE FUNCTION ecp_u/CREATE FUNCTION public.ecp_u/; s/^CREATE FUNCTION ecp_t/CREATE FUNCTION public.ecp_t/' \
      -e 's/^GRANT EXECUTE ON FUNCTION ecp_u(text), ecp_t(text).*$//' "$DIR/entrar_como_politica_montagem.sql"
  cat "$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
  echo "COMMIT;"
} | "${P[@]}" >/dev/null

q() { "${P[@]}" -c "$1"; }
ins() { # ator alvo -> SQL de INSERT (servidor)
  echo "INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status)
        SELECT p.organization_id, public.ecp_u('$1'), p.id, 'pending' FROM public.profiles p WHERE p.id = public.ecp_u('$2');"
}
sqlstate() { awk 'match($0, /ERROR: +[0-9A-Z]{5}$/) { c = substr($0, RSTART + RLENGTH - 5, 5) } END { print (c == "" ? "-" : c) }' "$1"; }
espera_ate() { # <sql que devolve t/f> -> 0 se virou 't' em até 20 s (laço de consulta, não espera fixa)
  local i
  for ((i = 0; i < 200; i++)); do
    [ "$(q "$1")" = t ] && return 0
    sleep 0.1
  done
  return 1
}

# corrida <sql T1> <sql T2>: T1 aberta por FIFO; barreiras observáveis; COMMIT de T1 só depois de T2 esperar.
corrida() {
  rm -f "$T/fifo"; mkfifo "$T/fifo"
  "${P[@]}" <"$T/fifo" >"$T/o1" 2>"$T/e1" &
  T1PID=$!
  exec 7>"$T/fifo"
  echo "SET application_name = 'ecp_t1'; BEGIN; SET ROLE service_role;" >&7
  echo "$1" >&7
  echo "SELECT 'T1 gravou';" >&7
  B1=0; B2=0
  espera_ate "select exists (select 1 from pg_stat_activity a join pg_locks l on l.pid = a.pid
               where a.application_name = 'ecp_t1' and l.locktype = 'advisory' and l.granted)" && B1=1
  { echo "SET application_name = 'ecp_t2'; BEGIN; SET ROLE service_role;"; echo "$2"; echo "COMMIT;"; } \
    | "${P[@]}" >"$T/o2" 2>"$T/e2" &
  local p2=$!
  espera_ate "select exists (select 1 from pg_stat_activity t2, pg_stat_activity t1
               where t2.application_name = 'ecp_t2' and t1.application_name = 'ecp_t1'
                 and t2.wait_event_type = 'Lock' and t2.wait_event = 'advisory'
                 and t1.pid = any (pg_blocking_pids(t2.pid)))" && B2=1
  echo "COMMIT;" >&7
  exec 7>&-
  set +e
  wait "$T1PID"; RC1=$?
  wait "$p2"; RC2=$?
  set -e
  T1PID=""
  S1="$(sqlstate "$T/e1")"; S2="$(sqlstate "$T/e2")"
}
pass=0; fail=0
verifica() { if [ "$2" = 1 ]; then echo "ok    $1"; pass=$((pass + 1)); else echo "FALHA $1"; fail=$((fail + 1)); fi; }
sim() { "$@" && echo 1 || echo 0; }
cond() { [ "$RC1" = 0 ] && [ "$B1" = 1 ] && [ "$B2" = 1 ] && [ "$RC2" != 0 ]; }

corrida "$(ins ges cor_g)" "$(ins ges sub_g)"
N="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('ges')")"
verifica "C1 cadeia na insercao sobreposta: barreiras=$B1$B2 T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, sessoes do gestor=$N" \
  "$(sim eval 'cond && [ "$S2" = 42501 ] && [ "$N" = 1 ]')"

corrida "$(ins tl2 sub_g)" "$(ins plat_p sub_g)"
N="$(q "select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('sub_g')")"
verifica "C2 mesmo alvo sobreposto: barreiras=$B1$B2 T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, sessoes no alvo=$N" \
  "$(sim eval 'cond && [ "$S2" = 23505 ] && [ "$N" = 1 ]')"

# C3 (sequencial): estado inconsistente forçado com o gatilho desligado; ativações uma depois da outra.
q "ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02_impersonation_validade;
   INSERT INTO public.operational_impersonation_sessions (id, organization_id, actor_user_id, target_user_id, status, expires_at)
   SELECT md5('ecp-c3-' || x)::uuid, p.organization_id, public.ecp_u('tl'), p.id, 'pending', now() + interval '30 minutes'
     FROM unnest(ARRAY['cor_t','aux_t']) x JOIN public.profiles p ON p.id = public.ecp_u(x);
   ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02_impersonation_validade;" >/dev/null
at() { echo "BEGIN; SET ROLE service_role; UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now() WHERE id = md5('ecp-c3-$1')::uuid; COMMIT;"; }
set +e
echo "$(at cor_t)" | "${P[@]}" >/dev/null 2>"$T/e1"; RC1=$?
echo "$(at aux_t)" | "${P[@]}" >/dev/null 2>"$T/e2"; RC2=$?
set -e
S1="$(sqlstate "$T/e1")"; S2="$(sqlstate "$T/e2")"
N="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('tl') and status = 'active'")"
P2="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('tl') and status = 'pending'")"
verifica "C3 estado inconsistente, ativacao sequencial: rc=$RC1/$RC2 SQLSTATE=$S1/$S2, ativas=$N, pending=$P2" \
  "$(sim eval '[ "$RC1" != 0 ] && [ "$S1" = 42501 ] && [ "$RC2" != 0 ] && [ "$S2" = 42501 ] && [ "$N" = 0 ] && [ "$P2" = 2 ]')"
q "DELETE FROM public.operational_impersonation_sessions WHERE id IN (md5('ecp-c3-cor_t')::uuid, md5('ecp-c3-aux_t')::uuid)" >/dev/null

# C4: sessão pending legítima do TL (livre após C3) no corretor da equipe dele (cor_t). T1 ATIVA; T2 tenta outra do TL.
q "BEGIN; SET ROLE service_role; $(ins tl cor_t) COMMIT;" >/dev/null
corrida "UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now()
           WHERE actor_user_id = public.ecp_u('tl') AND target_user_id = public.ecp_u('cor_t') AND status = 'pending';" \
        "$(ins tl aux_t)"
A="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('tl') and target_user_id = public.ecp_u('cor_t') and status = 'active'")"
N="$(q "select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t')")"
verifica "C4 ativacao sobreposta: barreiras=$B1$B2 T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, ativa=$A, sessoes novas no 2o alvo=$N" \
  "$(sim eval 'cond && [ "$S2" = 42501 ] && [ "$A" = 1 ] && [ "$N" = 0 ]')"

# C5: duas plataformas no mesmo alvo (fin_a, sem sessão aberta aqui).
corrida "$(ins plat_g fin_a)" "$(ins plat_t fin_a)"
N="$(q "select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('fin_a')")"
verifica "C5 plataforma x plataforma no mesmo alvo: barreiras=$B1$B2 T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, sessoes no alvo=$N" \
  "$(sim eval 'cond && [ "$S2" = 23505 ] && [ "$N" = 1 ]')"

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 5 ]
