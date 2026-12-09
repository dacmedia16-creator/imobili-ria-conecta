#!/usr/bin/env bash
# D9 sob concorrência (t_0d1e3876, revisão 1 do PR #550): DUAS transações de verdade, em paralelo.
# SÓ em container Docker DESCARTÁVEL sem rede (recusa qualquer outro alvo antes de escrever).
# Uso: bash supabase/tests/run-entrar-como-concorrencia.sh <container>
# Grava montagem + migration de forma permanente NO CONTAINER (por isso ele precisa ser descartável).
# Casos (TOTAL=3), cada um: T1 grava/ativa e segura a transação 3 s; T2 começa durante a espera.
#   C1 cadeia na inserção: T1 gestor->corretor A; T2 mesmo gestor->corretor B  => T2 42501, 1 sessão.
#   C2 mesmo alvo:        T1 TL->corretor da equipe-filha; T2 plataforma no mesmo alvo => T2 23505, 1 sessão.
#   C3 cadeia na ativação: duas pending do mesmo TL em alvos diferentes (estado que a inserção já impede;
#      aqui forçado com o gatilho desligado); T1 ativa a 1ª e T2 a 2ª ao mesmo tempo => as duas 42501,
#      nenhuma active (falha fechada: a ativação revalida a cadeia, inclusive contra pending).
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

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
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

ins() { # ator alvo -> SQL de INSERT (servidor)
  echo "INSERT INTO public.operational_impersonation_sessions (organization_id, actor_user_id, target_user_id, status)
        SELECT p.organization_id, public.ecp_u('$1'), p.id, 'pending' FROM public.profiles p WHERE p.id = public.ecp_u('$2');"
}
corrida() { # nome, sql T1, sql T2 -> grava rc/sqlstate de T2 em $T/t2
  { echo "BEGIN; SET ROLE service_role;"; echo "$2"; echo "SELECT pg_sleep(3); COMMIT;"; } | "${P[@]}" >"$T/o1" 2>"$T/e1" &
  local pid=$!
  sleep 1
  set +e
  { echo "BEGIN; SET ROLE service_role;"; echo "$3"; echo "COMMIT;"; } | "${P[@]}" >"$T/o2" 2>"$T/e2"
  RC2=$?
  wait "$pid"; RC1=$?
  set -e
  S1="$(awk 'match($0, /ERROR: +[0-9A-Z]{5}$/) { c = substr($0, RSTART + RLENGTH - 5, 5) } END { print (c == "" ? "-" : c) }' "$T/e1")"
  S2="$(awk 'match($0, /ERROR: +[0-9A-Z]{5}$/) { c = substr($0, RSTART + RLENGTH - 5, 5) } END { print (c == "" ? "-" : c) }' "$T/e2")"
}
q() { "${P[@]}" -c "$1"; }
pass=0; fail=0
verifica() { if [ "$2" = 1 ]; then echo "ok    $1"; pass=$((pass + 1)); else echo "FALHA $1"; fail=$((fail + 1)); fi; }

corrida C1 "$(ins ges cor_g)" "$(ins ges sub_g)"
N="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('ges')")"
verifica "C1 cadeia na insercao concorrente: T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, sessoes do gestor=$N" \
  "$([ "$RC1" = 0 ] && [ "$RC2" != 0 ] && [ "$S2" = 42501 ] && [ "$N" = 1 ] && echo 1 || echo 0)"

corrida C2 "$(ins tl2 sub_g)" "$(ins plat_p sub_g)"
N="$(q "select count(*) from public.operational_impersonation_sessions where target_user_id = public.ecp_u('sub_g')")"
verifica "C2 mesmo alvo concorrente: T1 rc=$RC1, T2 rc=$RC2 SQLSTATE=$S2, sessoes no alvo=$N" \
  "$([ "$RC1" = 0 ] && [ "$RC2" != 0 ] && [ "$S2" = 23505 ] && [ "$N" = 1 ] && echo 1 || echo 0)"

# C3: o TL (tl) com duas pending gravadas uma de cada vez com o gatilho desligado
# (simula duas inserções que já passaram), e as duas ativações correm juntas.
q "ALTER TABLE public.operational_impersonation_sessions DISABLE TRIGGER trg_02_impersonation_validade;
   INSERT INTO public.operational_impersonation_sessions (id, organization_id, actor_user_id, target_user_id, status, expires_at)
   SELECT md5('ecp-c3-' || x)::uuid, p.organization_id, public.ecp_u('tl'), p.id, 'pending', now() + interval '30 minutes'
     FROM unnest(ARRAY['cor_t','aux_t']) x JOIN public.profiles p ON p.id = public.ecp_u(x);
   ALTER TABLE public.operational_impersonation_sessions ENABLE TRIGGER trg_02_impersonation_validade;" >/dev/null
at() { echo "UPDATE public.operational_impersonation_sessions SET status = 'active', started_at = now() WHERE id = md5('ecp-c3-$1')::uuid;"; }
corrida C3 "$(at cor_t)" "$(at aux_t)"
N="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('tl') and status = 'active'")"
P2="$(q "select count(*) from public.operational_impersonation_sessions where actor_user_id = public.ecp_u('tl') and status = 'pending'")"
verifica "C3 cadeia na ativacao concorrente: T1 rc=$RC1 SQLSTATE=$S1, T2 rc=$RC2 SQLSTATE=$S2, ativas=$N, pending=$P2" \
  "$([ "$RC1" != 0 ] && [ "$S1" = 42501 ] && [ "$RC2" != 0 ] && [ "$S2" = 42501 ] && [ "$N" = 0 ] && [ "$P2" = 2 ] && echo 1 || echo 0)"

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 3 ]
