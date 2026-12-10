#!/usr/bin/env bash
# F2b sob concorrência (cartão t_aa17eb0f): DUAS conexões de verdade, sobrepostas, no mesmo padrão do
# run-entrar-como-concorrencia.sh da F1. SÓ em container Docker DESCARTÁVEL sem rede: recusa qualquer outro
# alvo ANTES de escrever. Grava montagem + F1 + F2 + F2b de forma permanente NO CONTAINER.
# Uso: bash supabase/tests/run-entrar-como-vinculo-concorrencia.sh <container>
#
# Montagem (revisão 2): cada etapa (printf/sed/cat de CADA entrada) é um comando simples com o status
# conferido logo em seguida; qualquer falha = mensagem fixa e o cliente de DDL NUNCA é chamado.
# Saída (revisão 2): nada lido do banco/cliente é impresso cru. Motivos, contagens, estados e SQLSTATE passam
# por run-entrar-como-vinculo-saida.sh, que reemite só valores de um vocabulário fixo ("?" para o resto).
#
# Sincronização determinística (sem espera fixa): T1 recebe os comandos por um FIFO e fica com a transação
# aberta; o runner só segue quando VÊ cada etapa:
#   barreira 1: T1 já executou a chamada (marcador no stdout de T1) e segura a trava;
#   barreira 2: T2 está PARADO esperando essa trava (pg_stat_activity wait_event_type=Lock e
#               pg_blocking_pids(T2) contém T1); só então o runner manda COMMIT a T1.
# Cada barreira tem limite de 20 s (laço de consulta); se não aparecer, o caso FALHA. Cada conexão termina com
# um marcador DEPOIS do COMMIT: sem ele (erro, entrada não lida, cliente caído) o caso FALHA (no K9 o erro de
# T2 é o resultado esperado e é conferido pelo SQLSTATE reconstruído).
# Casos (TOTAL=10):
#   K1 restore x expirar (restore primeiro): final 'ended', prova consumida 1 vez, sessão Auth apagada.
#   K2 expirar x restore (expirar primeiro): restore ok; final 'expired', prova consumida 1 vez.
#   K3 restore x restore (replay simultâneo): T2 => 'ja_usada'.
#   K4 bind x bind na mesma reserva com sids diferentes: T2 => 'status_invalido'; 1 só vínculo.
#   K5 reserva x reserva do MESMO alvo por líderes diferentes: T2 espera a trava do D9 e => 'alvo_ocupado'.
#   K6 cancelar x nova reserva do mesmo ator/alvo: T2 espera e => 'ok'; a 1ª 'failed', a 2ª 'pending',
#      e um login normal do mesmo alvo continua existindo.
#   K7 bind x exclusão da sessão Auth (bind primeiro): o DELETE espera o commit do vínculo (FOR KEY SHARE).
#   K8 exclusão da sessão Auth x bind (exclusão primeiro): o vínculo espera, vê a sessão sumida e =>
#      'sid_invalido'; a reserva continua 'pending' sem sid e sem prova.
#   K9 ROLLBACK x bind (rollback primeiro, já com as travas): o bind espera; depois do commit do rollback ele
#      falha (objeto da F2b não existe mais, SQLSTATE fixo) e nada grava: reserva 'pending' sem sid, sessão
#      Auth dela intacta, F2b removida, fingerprints F1/F2 iguais aos de antes. Depois a F2b é reaplicada.
#   K10 bind x ROLLBACK (bind primeiro, ainda sem commit): o rollback espera, ENXERGA o vínculo, o encerra
#      ('ended', ended_at) e apaga a sessão Auth dele; login independente do mesmo alvo intacto; nenhum
#      vínculo aberto; F2b removida; fingerprints F1/F2 iguais.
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
SAIDA="$DIR/run-entrar-como-vinculo-saida.sh"
MONT="$DIR/entrar_como_politica_montagem.sql"
F1="$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql"
F2="$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql"
MIG="$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql"
RB="$RAIZ/supabase/rollback/20270413120000_entrar_como_vinculo.sql"
for f in "$SAIDA" "$MONT" "$F1" "$F2" "$MIG" "$RB"; do
  [ -f "$f" ] && [ -r "$f" ] || pare "arquivo de entrada ausente"
done
# shellcheck source=run-entrar-como-vinculo-saida.sh
source "$SAIDA" 2>/dev/null || pare "leitura da saida"
P=(docker exec -i -e PGOPTIONS=-cclient_min_messages=warning "$C" psql -U supabase_admin -d postgres -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate)
SID="$("${P[@]}" -c "select system_identifier from pg_control_system()" 2>/dev/null)" || pare "banco inacessivel"
case "$SID" in '' | *[!0-9]*) pare "identificador do banco invalido" ;; esac
[ "$SID" != "7678069749886157684" ] || pare "identificador da homologacao"

T="$(mktemp -d)" || pare "pasta temporaria"
T1PID=""
limpa() { if [ -n "$T1PID" ]; then kill "$T1PID" 2>/dev/null || [ $? -ne 0 ]; fi; rm -rf "$T"; }
trap limpa EXIT

# Montagem permanente (só neste container): colunas Auth que faltam na imagem local, fixtures, F1, F2, F2b.
# Cada etapa é um comando simples; o status de CADA uma é conferido antes da próxima (nada de grupo com
# `|| pare`, que desliga o errexit dentro dele). Só depois de todas darem 0 o cliente de DDL é chamado.
M="$T/montagem.sql"
etapa() { # <comando...>: anexa a saída em $M; status != 0 => pare (o cliente ainda não foi chamado)
  local rc=0
  "$@" >>"$M" 2>/dev/null || rc=$?
  [ "$rc" = 0 ] || pare "leitura da montagem"
}
: >"$M" 2>/dev/null || pare "leitura da montagem"
etapa printf '%s\n' "BEGIN;"
etapa printf '%s\n' "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone text UNIQUE, ADD COLUMN IF NOT EXISTS email_change_token_new text,
  ADD COLUMN IF NOT EXISTS email_change_token_current text, ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint,
  ADD COLUMN IF NOT EXISTS phone_change text, ADD COLUMN IF NOT EXISTS phone_change_token text,
  ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz;"
etapa sed -e 's/pg_temp\.u(/ecp_u(/g; s/pg_temp\.t(/ecp_t(/g' \
  -e 's/^CREATE FUNCTION ecp_u/CREATE FUNCTION public.ecp_u/; s/^CREATE FUNCTION ecp_t/CREATE FUNCTION public.ecp_t/' \
  -e 's/^GRANT EXECUTE ON FUNCTION ecp_u(text), ecp_t(text).*$//' "$MONT"
etapa cat "$F1"
etapa cat "$F2"
etapa cat "$MIG"
etapa printf '%s\n' "COMMIT;"
grep -q "impersonation_vincular" "$M" 2>/dev/null || pare "montagem incompleta"
# O rollback também é lido e conferido AGORA (antes de qualquer escrita no banco).
RBSQL="$(cat "$RB" 2>/dev/null)" || pare "leitura do rollback"
case "$RBSQL" in *'LOCK TABLE public.operational_impersonation_sessions IN EXCLUSIVE MODE'*) ;; *) pare "rollback incompleto" ;; esac
rc=0; "${P[@]}" <"$M" >/dev/null 2>&1 || rc=$?
[ "$rc" = 0 ] || pare "montagem no container"

q() { "${P[@]}" -c "$1" 2>/dev/null; }
SVC="SET ROLE service_role; SELECT set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false);"
svc() { "${P[@]}" -c "$SVC" -c "$1" 2>/dev/null | tail -n 1; }
uuid_ok() { [[ "$1" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]]; }
espera_ate() { # <teste> -> 0 se virou verdadeiro em até 20 s (laço de consulta, não espera fixa)
  local i
  for ((i = 0; i < 200; i++)); do
    eval "$1" && return 0
    sleep 0.1
  done
  return 1
}
estq() { local v; v="$(q "$1")" || v=""; campos "$v"; } # consulta de estado -> campos reconstruídos
# Fingerprint F1/F2: md5 do conjunto (funções impersonation_* da F1/F2, hook, user_org, is_lead_of e gatilhos
# entrar_como*). Só o md5 é comparado; nada disso é impresso.
FP_SQL="select md5(coalesce(string_agg(x, '|' order by x), '')) from (
  select p.proname || ':' || md5(pg_get_functiondef(p.oid)) x from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and (p.proname like 'impersonation%' or p.proname in ('login_so_google_hook', 'user_org', 'is_lead_of'))
     and p.proname not in ('impersonation_reservar', 'impersonation_vincular', 'impersonation_cancelar_reserva',
                           'impersonation_retorno_consumir', 'impersonation_retorno_hash')
  union all
  select t.tgrelid::regclass::text || ':' || t.tgname || ':' || md5(pg_get_triggerdef(t.oid)) from pg_trigger t
   where not t.tgisinternal and t.tgname like 'entrar_como%') s"
fp() { local v; v="$(q "$FP_SQL")" || v=""; [[ "$v" =~ ^[0-9a-f]{32}$ ]] && echo "$v" || echo "-"; }
FP0="$(fp)"
[ "$FP0" != "-" ] || pare "fingerprint inicial"
f2b_existe() {
  estq "select (to_regclass('public.operational_impersonation_retorno') is not null)::text || '|' || count(*)
          from pg_proc where pronamespace = 'public'::regnamespace and proname in ('impersonation_reservar',
          'impersonation_vincular', 'impersonation_cancelar_reserva', 'impersonation_retorno_consumir', 'impersonation_retorno_hash')"
}

# Reserva de líder -> id validado (falha de montagem = mensagem fixa).
reserva() {
  local id
  id="$(svc "SELECT public.impersonation_reservar(public.ecp_u('$1'), public.ecp_u('$2')) ->> 'sessao_id'")" || id=""
  uuid_ok "$id" || pare "montagem do caso: reserva"
  echo "$id"
}
auth_sess() { q "INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (md5('ecv-k-$1')::uuid, public.ecp_u('$2'), now(), now())" >/dev/null || pare "montagem do caso: sessao Auth"; }
# Sessão vinculada (ator, alvo, chave). Prova = sha256('ecv-k-<chave>').
vinculada() {
  auth_sess "$3" "$2"
  local id m
  id="$(reserva "$1" "$2")"
  m="$(svc "SELECT public.impersonation_vincular('$id', md5('ecv-k-$3')::uuid, public.ecp_u('$2'), sha256(convert_to('ecv-k-$3', 'UTF8'))) ->> 'motivo'")" || m=""
  [ "$m" = ok ] || pare "montagem do caso: vinculo"
  echo "$id"
}
vence() { # traz o prazo para agora (expires_at é imutável pelo gatilho da F1: só no container descartável)
  q "BEGIN; SET LOCAL session_replication_role = replica; UPDATE public.operational_impersonation_sessions SET expires_at = now() WHERE id = '$1'; COMMIT;" >/dev/null || pare "montagem do caso: prazo"
}
consumir() { echo "SELECT public.impersonation_retorno_consumir('$1', sha256(convert_to('ecv-k-$2', 'UTF8')));"; }

# corrida <sql T1> <sql T2> [papel T1] [papel T2]: papel = svc (service_role, padrão) ou admin (supabase_admin:
# o DELETE em auth.sessions que o GoTrue faz no logout, ou o rollback). T1 aberta por FIFO; barreiras
# observáveis; COMMIT de T1 só depois de T2 esperar.
corrida() {
  [ -n "$1" ] && [ -n "$2" ] || pare "comando vazio"
  rm -f "$T/fifo" "$T/o1" "$T/o2" "$T/e1" "$T/e2"; mkfifo "$T/fifo" || pare "fifo"
  "${P[@]}" <"$T/fifo" >"$T/o1" 2>"$T/e1" &
  T1PID=$!
  exec 7>"$T/fifo"
  local pre1="$SVC" pre2="$SVC"
  [ "${3:-svc}" = admin ] && pre1=""
  [ "${4:-svc}" = admin ] && pre2=""
  echo "SET application_name = 'ecv_t1'; BEGIN; $pre1" >&7
  echo "$1" >&7
  echo "SELECT 'ECV_T1_PRONTO';" >&7
  B1=0; B2=0
  espera_ate "grep -q '^ECV_T1_PRONTO$' '$T/o1'" && B1=1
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
           && [ "$(conta_linha "$T/o1" ECV_T1_FIM)" = 1 ] && [ "$(conta_linha "$T/o2" ECV_T2_FIM)" = 1 ]; }
est() {
  estq "select status || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id and t.consumido_em is not null)
          || '|' || (select count(*) from auth.sessions a where a.id = s.auth_session_id) from public.operational_impersonation_sessions s where s.id = '$1'"
}

# K1: restore primeiro, expirar espera.
S="$(vinculada ges cor_g k1)"; vence "$S"
corrida "$(consumir "$S" k1)" "SELECT 'expirou=' || public.impersonation_expirar();"
M1="$(motivo "$T/o1")"; X2="$(expirou "$T/o2")"; E="$(est "$S")"
verifica "K1 restore x expirar (restore primeiro): barreiras=$B1$B2 restore=$M1 $X2 final=$E" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$X2" = expirou=0 ] && [ "$E" = "ended|1|0" ]')"

# K2: expirar primeiro, restore espera.
S="$(vinculada tl cor_t k2)"; vence "$S"
corrida "SELECT 'expirou=' || public.impersonation_expirar();" "$(consumir "$S" k2)"
X1="$(expirou "$T/o1")"; M2="$(motivo "$T/o2")"; E="$(est "$S")"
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
V="$(estq "select status || '|' || (auth_session_id = md5('ecv-k-k4a')::uuid) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id) from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K4 bind x bind na mesma reserva: barreiras=$B1$B2 T1=$M1 T2=$M2 final=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = status_invalido ] && [ "$V" = "active|true|1" ]')"

# Libera tl2 (K4 ficou ativo): devolução normal pela prova do vencedor.
[ "$(svc "SELECT public.impersonation_retorno_consumir('$S', sha256(convert_to('k4a', 'UTF8'))) ->> 'motivo'")" = ok ] \
  || pare "montagem do caso K5"

# K5: reserva x reserva do MESMO alvo (aux_t: tl é auxiliar e tl2 é líder da equipe 'aux').
corrida "SELECT public.impersonation_reservar(public.ecp_u('tl'), public.ecp_u('aux_t'));" \
        "SELECT public.impersonation_reservar(public.ecp_u('tl2'), public.ecp_u('aux_t'));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
N="$(estq "select count(*) || '|' || count(*) filter (where actor_user_id = public.ecp_u('tl'))
          from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status in ('pending','active')")"
verifica "K5 reserva x reserva do mesmo alvo: barreiras=$B1$B2 T1=$M1 T2=$M2 abertas|do_1o=$N" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = alvo_ocupado ] && [ "$N" = "1|1" ]')"
S5="$(q "select id from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status = 'pending'")" || S5=""
uuid_ok "$S5" || pare "montagem do caso K6"

# K6: cancelar x nova reserva do mesmo ator/alvo (falha de emissão e nova tentativa); login normal do alvo.
auth_sess k6n aux_t
corrida "SELECT public.impersonation_cancelar_reserva('$S5', public.ecp_u('tl'));" \
        "SELECT public.impersonation_reservar(public.ecp_u('tl'), public.ecp_u('aux_t'));"
M1="$(motivo "$T/o1")"; M2="$(motivo "$T/o2")"
V="$(estq "select (select status from public.operational_impersonation_sessions where id = '$S5') || '|' ||
          (select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('aux_t') and status = 'pending' and id <> '$S5')
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k6n')::uuid)")"
verifica "K6 cancelar x nova reserva: barreiras=$B1$B2 T1=$M1 T2=$M2 1a|novas|login=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$M2" = ok ] && [ "$V" = "failed|1|1" ]')"

# K7: bind primeiro; o DELETE da sessão Auth (logout do GoTrue, como supabase_admin) espera o commit.
auth_sess k7 cor_g
S="$(reserva ges cor_g)"
corrida "SELECT public.impersonation_vincular('$S', md5('ecv-k-k7')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k7', 'UTF8')));" \
        "DELETE FROM auth.sessions WHERE id = md5('ecv-k-k7')::uuid; SELECT 'apagou';" svc admin
M1="$(motivo "$T/o1")"; D2="$(conta_linha "$T/o2" apagou)"
V="$(estq "select status || '|' || (auth_session_id = md5('ecv-k-k7')::uuid) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id)
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k7')::uuid) from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K7 bind x exclusao da sessao Auth (bind primeiro): barreiras=$B1$B2 bind=$M1 delete_esperou=$D2 final=$V" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$D2" = 1 ] && [ "$V" = "active|true|1|0" ]')"
# libera ges/cor_g para o K8 (devolução normal pela prova; funciona com a sessão Auth já apagada)
[ "$(svc "$(consumir "$S" k7)" | grep -oE '"motivo": "[a-z_]+"' | head -n 1)" = '"motivo": "ok"' ] || pare "montagem do caso K8"

# K8: exclusão primeiro; o bind espera, vê a sessão sumida e recusa sem gravar.
auth_sess k8 cor_g
S="$(reserva ges cor_g)"
corrida "DELETE FROM auth.sessions WHERE id = md5('ecv-k-k8')::uuid; SELECT 'apagou';" \
  "SELECT public.impersonation_vincular('$S', md5('ecv-k-k8')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k8', 'UTF8')));" admin svc
D1="$(conta_linha "$T/o1" apagou)"; M2="$(motivo "$T/o2")"
V="$(estq "select status || '|' || (auth_session_id is null) || '|' || (select count(*) from public.operational_impersonation_retorno t where t.sessao_id = s.id)
          from public.operational_impersonation_sessions s where s.id = '$S'")"
verifica "K8 exclusao da sessao Auth x bind (exclusao primeiro): barreiras=$B1$B2 delete=$D1 bind=$M2 final=$V" \
  "$(sim eval 'cond && [ "$D1" = 1 ] && [ "$M2" = sid_invalido ] && [ "$V" = "pending|true|0" ]')"

# K9: rollback primeiro (segura as travas até o commit); o bind da reserva pendente do K8 espera e falha.
auth_sess k9 cor_g
corrida "$RBSQL
SELECT 'ECV_RB';" \
  "SELECT public.impersonation_vincular('$S', md5('ecv-k-k9')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k9', 'UTF8')));" admin svc
ST2="$(sqlstate "$T/e2")"; RBOK="$(conta_linha "$T/o1" ECV_RB)"; FIM2="$(conta_linha "$T/o2" ECV_T2_FIM)"
V="$(estq "select status || '|' || (auth_session_id is null) || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k9')::uuid)
          from public.operational_impersonation_sessions s where s.id = '$S'")"
F2B="$(f2b_existe)"; FP9="$(fp)"; [ "$FP9" = "$FP0" ] && FPOK9=1 || FPOK9=0
verifica "K9 rollback x bind (rollback primeiro): barreiras=$B1$B2 rollback=$RBOK bind_sqlstate=$ST2 bind_confirmou=$FIM2 final=$V f2b=$F2B fp_f1f2_igual=$FPOK9" \
  "$(sim eval '[ "$RC1" = 0 ] && [ "$RC2" != 0 ] && [ "$B1" = 1 ] && [ "$B2" = 1 ] && [ ! -s "$T/e1" ] \
     && [ "$(conta_linha "$T/o1" ECV_T1_FIM)" = 1 ] && [ "$RBOK" = 1 ] && [ "$FIM2" = 0 ] && [ "$ST2" != "?" ] \
     && [ "$V" = "pending|true|1" ] && [ "$F2B" = "false|0" ] && [ "$FPOK9" = 1 ]')"

# Reaplica a F2b (mesmo arquivo, conferido na montagem) para o K10 e libera ges/cor_g pela própria RPC.
rc=0; "${P[@]}" <"$MIG" >/dev/null 2>&1 || rc=$?
[ "$rc" = 0 ] || pare "reaplicar a F2b"
[ "$(svc "SELECT public.impersonation_cancelar_reserva('$S', public.ecp_u('ges')) ->> 'motivo'")" = ok ] || pare "montagem do caso K10"

# K10: bind primeiro (ainda sem commit); o rollback espera, enxerga o vínculo e o encerra/revoga.
auth_sess k10 cor_g; auth_sess k10n cor_g
S="$(reserva ges cor_g)"
corrida "SELECT public.impersonation_vincular('$S', md5('ecv-k-k10')::uuid, public.ecp_u('cor_g'), sha256(convert_to('ecv-k-k10', 'UTF8')));" \
  "$RBSQL
SELECT 'ECV_RB';" svc admin
M1="$(motivo "$T/o1")"; RBOK="$(conta_linha "$T/o2" ECV_RB)"
V="$(estq "select status || '|' || (auth_session_id = md5('ecv-k-k10')::uuid) || '|' || (ended_at is not null)
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k10')::uuid)
          || '|' || (select count(*) from auth.sessions where id = md5('ecv-k-k10n')::uuid)
          || '|' || (select count(*) from public.operational_impersonation_sessions o where o.status in ('pending','active') and o.auth_session_id is not null and not o.legado)
          from public.operational_impersonation_sessions s where s.id = '$S'")"
F2B="$(f2b_existe)"; FP10="$(fp)"; [ "$FP10" = "$FP0" ] && FPOK10=1 || FPOK10=0
verifica "K10 bind x rollback (bind primeiro): barreiras=$B1$B2 bind=$M1 rollback=$RBOK final|sid|ended_at|auth|login_indep|abertos=$V f2b=$F2B fp_f1f2_igual=$FPOK10" \
  "$(sim eval 'cond && [ "$M1" = ok ] && [ "$RBOK" = 1 ] && [ "$V" = "ended|true|true|0|1|0" ] && [ "$F2B" = "false|0" ] && [ "$FPOK10" = 1 ]')"

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 10 ]
