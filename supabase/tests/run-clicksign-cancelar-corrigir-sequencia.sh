#!/usr/bin/env bash
# Ordem de migrations (cartão t_56fe674e) numa ÚNICA transação revertida, em banco DESCARTÁVEL:
#   F1 aplicada (#543) -> rollback da F1 = produção anterior (md5 d1694227…) -> F1 de novo (d1fcacac…)
#   -> [B1 #544 20270316] -> [#545 20270318/19] -> 20270320120000 (TRAVA_DEVOLVER + AUTO_REGISTRA/AUTO_DESFEITA
#   preservados) -> rollback = F1 (d1fcacac…).
#   Também prova que esta migration ABORTA se aplicada direto sobre a função sem a F1 (guarda de md5).
# Uso: F1_MIG=<arquivo da F1> F1_RB=<rollback da F1> PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" \
#      [B1_MIG=<20270316 B1>] [ANTES_MIGS="<20270318> <20270319>"] bash supabase/tests/run-clicksign-cancelar-corrigir-sequencia.sh
# PRIVACIDADE: nunca imprime texto vindo do banco. stdout e stderr do psql vão para arquivo temporário; na tela
# só saem códigos fixos, contagens e linhas de lista branca (marcadores, hashes, nomes de evento [a-z_]).
# Regressão com psql falso: src/lib/runners-cancelar-corrigir-sem-vazamento.test.ts.
set -euo pipefail
exec 2>/dev/null
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
[ -n "${PSQL:-}" ] || { echo "ERRO: defina PSQL (banco descartável; nunca produção)"; exit 2; }
[ -n "${F1_MIG:-}" ] || { echo "ERRO: defina F1_MIG (migration F1 #543)"; exit 2; }
[ -n "${F1_RB:-}" ] || { echo "ERRO: defina F1_RB (rollback da F1 #543)"; exit 2; }
V=20270320120000
MIG="$ROOT/supabase/migrations/${V}_captacao_cancelar_corrigir.sql"
RB="$ROOT/supabase/rollback/${V}_captacao_cancelar_corrigir.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
MD5="SELECT 'md5=' || md5(pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure));"
MARC="SELECT 'marcas=' || (pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure) ~ 'AUTO_REGISTRA')::text
  || ',' || (pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure) ~ 'AUTO_DESFEITA')::text
  || ',' || (pg_get_functiondef('public.exclusive_transition(uuid,text,text)'::regprocedure) ~ 'TRAVA_DEVOLVER')::text;"
CHK="SELECT 'chk=' || string_agg(m[1], ',' ORDER BY m[1]) FROM pg_constraint c,
  regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m WHERE c.conname = 'clicksign_whatsapp_fila_evento_check';"
ACL="SELECT 'acl=' || md5(coalesce(proacl::text,'') || ':' || pg_get_userbyid(proowner) || ':' || prosecdef::text)
  FROM pg_proc WHERE oid = 'public.exclusive_transition(uuid,text,text)'::regprocedure;"

OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
{
  echo "BEGIN;"
  echo "$MD5"; echo "$ACL"
  strip "$F1_RB"; echo "\\echo [f1 rollback]"; echo "$MD5"
  echo "SAVEPOINT direto;"
  echo "\\set ON_ERROR_STOP 0"
  strip "$MIG"
  echo "\\set ON_ERROR_STOP 1"
  echo "ROLLBACK TO SAVEPOINT direto;"
  echo "\\echo [aborto ok]"
  echo "$MD5"
  strip "$F1_MIG"; echo "\\echo [f1 aplicada]"; echo "$MD5"
  if [ -n "${B1_MIG:-}" ]; then strip "$B1_MIG"; echo "\\echo [b1 aplicada]"; fi
  # Migrations que entram entre a B1 e esta (ex.: #545 testemunhas 20270318/19), separadas por espaço.
  for extra in ${ANTES_MIGS:-}; do strip "$extra"; echo "\\echo [antes aplicada]"; done
  echo "$CHK"
  strip "$MIG"; echo "\\echo [t56 aplicada]"; echo "$MD5"; echo "$MARC"; echo "$ACL"; echo "$CHK"
  strip "$RB"; echo "\\echo [t56 rollback]"; echo "$MD5"; echo "$MARC"; echo "$ACL"; echo "$CHK"
  echo "\\echo [fim ok]"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$OUT" 2>&1 && rc=0 || rc=$?

falha() { echo "ERRO: $*"; exit 1; }
# Erro esperado: só o aborto da guarda (entre [f1 rollback] e [aborto ok]); qualquer outro reprova.
nerros="$(awk '/ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
nerros_fora="$(awk '$0=="[f1 rollback]" {on=1; next} $0=="[aborto ok]" {on=0; next} !on && /ERROR|psql:/ {n++} END {print n+0}' "$OUT")"
[ "$rc" = 0 ] || falha "erro_sql rc=$rc linhas_erro=$nerros (sem saída do banco)"
grep -qx '\[aborto ok\]' "$OUT" || falha "erro_sql: não chegou ao controle do aborto (linhas_erro=$nerros)"
[ "$nerros_fora" = 0 ] || falha "erro_sql rc=0 linhas_erro_fora_do_aborto=$nerros_fora (sem saída do banco)"
grep -qx '\[fim ok\]' "$OUT" || falha "não chegou ao fim"

awk '/^\[(f1 rollback|aborto ok|f1 aplicada|b1 aplicada|antes aplicada|t56 aplicada|t56 rollback|fim ok)\]$/ \
  || /^md5=[0-9a-f]+$/ || /^marcas=(true|false),(true|false),(true|false)$/ || /^acl=[0-9a-f]+$/ \
  || /^chk=[a-z_,]*$/' "$OUT" | sed 's/^/  /'
l() { grep -E "^$1" "$OUT" | sed -n "${2}p" || true; }
F1=d1fcacac1a2211676dd71f81e737baad; PROD=d1694227e1c42eae02d4eba80eadce4c
[ "$(l md5= 1)" = "md5=$F1" ] || falha "início não é F1"
[ "$(l md5= 2)" = "md5=$PROD" ] || falha "rollback da F1 não deu a função anterior"
grep -q 'exclusive_transition diferente da F1 conhecida' "$OUT" || falha "sem a F1 a migration deveria abortar"
[ "$(l md5= 3)" = "md5=$PROD" ] || falha "aborto mudou a função"
[ "$(l md5= 4)" = "md5=$F1" ] || falha "F1 não reaplicou"
[ "$(l marcas= 1)" = "marcas=true,true,true" ] || falha "t56 perdeu marca da F1 ou a trava"
[ "$(l md5= 6)" = "md5=$F1" ] || falha "rollback t56 não voltou para F1"
[ "$(l marcas= 2)" = "marcas=true,true,false" ] || falha "rollback t56 marcas"
{ [ "$(l acl= 1)" = "$(l acl= 2)" ] && [ "$(l acl= 1)" = "$(l acl= 3)" ]; } || falha "ACL/dono/security definer mudou"
C0="$(l chk= 1)"; C1="$(l chk= 2)"; C2="$(l chk= 3)"
case ",${C1#chk=}," in *,corrigir,*) ;; *) falha "CHECK da fila sem corrigir" ;; esac
[ "$C2" = "$C0" ] || falha "rollback não devolveu o CHECK anterior"
if [ -n "${B1_MIG:-}" ]; then
  case ",${C1#chk=}," in *,aprovada_papel,*) ;; *) falha "t56 apagou aprovada_papel do B1" ;; esac
  echo "  B1 (#544) incluído: CHECK preserva aprovada_papel"
fi
echo "OK: F1->rollback F1=anterior; t56 sem F1 aborta; F1->t56 (marcas F1+trava) ->rollback=F1; ACL igual"
