#!/usr/bin/env bash
# Ordem de migrations (cartão t_56fe674e) numa ÚNICA transação revertida, em banco DESCARTÁVEL:
#   F1 aplicada (#543) -> rollback da F1 = produção (md5 d1694227…) -> F1 de novo (d1fcacac…)
#   -> 20270320120000 (TRAVA_DEVOLVER + AUTO_REGISTRA/AUTO_DESFEITA preservados) -> rollback = F1 (d1fcacac…).
#   Também prova que esta migration ABORTA se aplicada direto sobre produção sem a F1 (guarda de md5).
# Uso: F1_MIG=<arquivo da F1> F1_RB=<rollback da F1> PSQL="docker exec -i <container> psql -U supabase_admin -d postgres" \
#      [B1_MIG=<20270316 B1>] [ANTES_MIGS="<20270318> <20270319>"] bash supabase/tests/run-clicksign-cancelar-corrigir-sequencia.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
: "${PSQL:?defina PSQL (banco descartável; nunca produção)}"
: "${F1_MIG:?arquivo da migration F1 (#543)}"
: "${F1_RB:?arquivo de rollback da F1 (#543)}"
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
ACL="SELECT 'acl=' || coalesce(proacl::text,'') || ':' || pg_get_userbyid(proowner) || ':' || prosecdef::text
  FROM pg_proc WHERE oid = 'public.exclusive_transition(uuid,text,text)'::regprocedure;"

OUT=$({
  echo "BEGIN;"
  echo "$MD5"; echo "$ACL"
  strip "$F1_RB"; echo "\\echo [f1 rollback]"; echo "$MD5"
  echo "SAVEPOINT direto;"
  echo "\\set ON_ERROR_STOP 0"
  strip "$MIG"
  echo "\\set ON_ERROR_STOP 1"
  echo "ROLLBACK TO SAVEPOINT direto;"
  echo "$MD5"
  strip "$F1_MIG"; echo "\\echo [f1 aplicada]"; echo "$MD5"
  if [ -n "${B1_MIG:-}" ]; then strip "$B1_MIG"; echo "\\echo [b1 aplicada]"; fi
  # Migrations que entram entre a B1 e esta (ex.: #545 testemunhas 20270318/19), separadas por espaço.
  for extra in ${ANTES_MIGS:-}; do strip "$extra"; echo "\\echo [antes: $(basename "$extra")]"; done
  echo "$CHK"
  strip "$MIG"; echo "\\echo [t56 aplicada]"; echo "$MD5"; echo "$MARC"; echo "$ACL"; echo "$CHK"
  strip "$RB"; echo "\\echo [t56 rollback]"; echo "$MD5"; echo "$MARC"; echo "$ACL"; echo "$CHK"
  echo "ROLLBACK;"
} | $PSQL -X -q -At -v ON_ERROR_STOP=1 2>&1) || { echo "$OUT" | tail -20; echo "ERRO: psql falhou"; exit 1; }

echo "$OUT" | grep -E '^\[|^(md5=|marcas=|acl=|chk=)|exclusive_transition diferente' | sed 's/^/  /'
l() { echo "$OUT" | grep -E "^$1" | sed -n "${2}p"; }
falha() { echo "ERRO: $*"; exit 1; }
F1=d1fcacac1a2211676dd71f81e737baad; PROD=d1694227e1c42eae02d4eba80eadce4c
[ "$(l md5= 1)" = "md5=$F1" ] || falha "início não é F1"
[ "$(l md5= 2)" = "md5=$PROD" ] || falha "rollback da F1 não deu produção"
echo "$OUT" | grep -q 'exclusive_transition diferente da F1 conhecida' || falha "sobre produção sem F1 a migration deveria abortar"
[ "$(l md5= 3)" = "md5=$PROD" ] || falha "aborto mudou a função"
[ "$(l md5= 4)" = "md5=$F1" ] || falha "F1 não reaplicou"
[ "$(l marcas= 1)" = "marcas=true,true,true" ] || falha "t56 perdeu marca da F1 ou a trava"
[ "$(l md5= 6)" = "md5=$F1" ] || falha "rollback t56 não voltou para F1"
[ "$(l marcas= 2)" = "marcas=true,true,false" ] || falha "rollback t56 marcas"
[ "$(l acl= 1)" = "$(l acl= 2)" ] && [ "$(l acl= 1)" = "$(l acl= 3)" ] || falha "ACL/dono/security definer mudou"
C0="$(l chk= 1)"; C1="$(l chk= 2)"; C2="$(l chk= 3)"
case ",${C1#chk=}," in *,corrigir,*) ;; *) falha "CHECK da fila sem corrigir: $C1" ;; esac
[ "$C2" = "$C0" ] || falha "rollback não devolveu o CHECK anterior: $C2 vs $C0"
if [ -n "${B1_MIG:-}" ]; then
  case ",${C1#chk=}," in *,aprovada_papel,*) ;; *) falha "t56 apagou aprovada_papel do B1: $C1" ;; esac
  echo "  B1 (#544) incluído: CHECK preserva aprovada_papel"
fi
echo "OK: F1->rollback F1=produção; t56 sobre produção aborta; F1->t56 (marcas F1+trava) ->rollback=F1; ACL igual"
