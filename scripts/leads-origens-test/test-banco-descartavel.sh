#!/usr/bin/env bash
# Teste NEGATIVO/POSITIVO do banco-descartavel.sh (t_9da5244f, revisão 2): o setup tem de FALHAR FECHADO.
# Não usa Docker de verdade nem banco: põe no PATH um `docker` simulado que responde a rm/run/pg_isready/psql e
# faz o `pg_restore` devolver a saída e o código pedidos em cada caso. Verifica o código de saída e se a frase
# "banco descartável pronto" aparece (só pode aparecer quando o restore teve apenas conflitos conhecidos).
# Uso: bash scripts/leads-origens-test/test-banco-descartavel.sh   (sai 0 só se todos os casos passarem)
set -uo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
ALVO="$DIR/banco-descartavel.sh"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
: > "$T/backup.dump"
cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
# docker simulado: só o necessário para o banco-descartavel.sh.
case "$1" in
  rm|run) exit 0 ;;
  exec)
    shift
    [ "${1:-}" = "-i" ] && shift
    shift # nome do container
    case "$1" in
      pg_isready) exit 0 ;;
      psql)
        SQL=$(cat)
        if printf '%s' "$SQL" | grep -q 'max_schema_ok'; then echo "${FAKE_SCHEMA:-t}"; fi
        exit 0 ;;
      pg_restore)
        [ -n "${FAKE_SAIDA:-}" ] && printf '%b' "$FAKE_SAIDA" >&2
        exit "${FAKE_RC:-0}" ;;
    esac ;;
esac
echo "docker simulado: comando inesperado: $*" >&2
exit 97
FAKE
chmod +x "$T/bin/docker"

PERMITIDO='pg_restore: error: could not execute query: ERROR:  schema "public" already exists\nCommand was: CREATE SCHEMA public;\n\n\npg_restore: warning: errors ignored on restore: 1\n'
NAO_AUT='pg_restore: error: could not execute query: ERROR:  relation "public.leads" does not exist\nCommand was: ALTER TABLE public.leads ADD CONSTRAINT x;\n\npg_restore: warning: errors ignored on restore: 1\n'
OUTRO_EXISTE='pg_restore: error: could not execute query: ERROR:  function "lead_inserir" already exists with same argument types\nCommand was: CREATE FUNCTION public.lead_inserir();\n\npg_restore: warning: errors ignored on restore: 1\n'
MISTO='pg_restore: error: could not execute query: ERROR:  schema "public" already exists\nCommand was: CREATE SCHEMA public;\n\npg_restore: error: could not execute query: ERROR:  type "x" does not exist\nCommand was: CREATE TABLE public.y (a x);\n\npg_restore: warning: errors ignored on restore: 2\n'
CONTAGEM='pg_restore: error: could not execute query: ERROR:  schema "public" already exists\nCommand was: CREATE SCHEMA public;\n\npg_restore: warning: errors ignored on restore: 3\n'
FATAL='pg_restore: error: could not open input file "/b/backup.dump": No such file or directory\n'

N=0; F=0
caso() { # caso <nome> <rc esperado: 0|nao0> <pronto esperado: sim|nao> <FAKE_RC> <FAKE_SAIDA> [FAKE_SCHEMA]
  local nome=$1 rc_esp=$2 pronto_esp=$3 out rc pronto
  out=$(PATH="$T/bin:$PATH" DUMP="$T/backup.dump" ESPERA=0 FAKE_RC="$4" FAKE_SAIDA="$5" FAKE_SCHEMA="${6:-t}" \
        bash "$ALVO" 2>&1); rc=$?
  if printf '%s' "$out" | grep -q 'banco descartável pronto'; then pronto=sim; else pronto=nao; fi
  N=$((N + 1))
  local rc_ok=nao
  if [ "$rc_esp" = 0 ]; then [ "$rc" = 0 ] && rc_ok=sim; else [ "$rc" != 0 ] && rc_ok=sim; fi
  if [ "$rc_ok" = sim ] && [ "$pronto" = "$pronto_esp" ]; then
    echo "OK   BD$N $nome [rc=$rc pronto=$pronto]"
  else
    F=$((F + 1)); echo "FAIL BD$N $nome [rc=$rc pronto=$pronto; esperado rc=$rc_esp pronto=$pronto_esp]"
    printf '%s\n' "$out" | sed 's/^/     | /' | tail -8
  fi
}

caso "restore limpo (rc 0, sem saída) => pronto"                          0    sim 0 ""
caso "só o conflito conhecido (schema public já existe, rc 1) => pronto"  0    sim 1 "$PERMITIDO"
caso "rc 1 SEM nenhuma saída => falha, sem 'pronto'"                      nao0 nao 1 ""
caso "rc 2 SEM nenhuma saída => falha, sem 'pronto'"                      nao0 nao 2 ""
caso "erro não autorizado (relation does not exist) => falha"            nao0 nao 1 "$NAO_AUT"
caso "outro 'already exists' (função) não é tolerado => falha"           nao0 nao 1 "$OUTRO_EXISTE"
caso "conflito conhecido + erro não autorizado => falha"                 nao0 nao 1 "$MISTO"
caso "contagem 'errors ignored' diferente dos erros lidos => falha"      nao0 nao 1 "$CONTAGEM"
caso "erro fatal de leitura do backup => falha"                          nao0 nao 1 "$FATAL"
caso "rc 0 mas com linha de erro na saída => falha"                      nao0 nao 0 "$NAO_AUT"
caso "conflito conhecido mas código inesperado (rc 2) => falha"          nao0 nao 2 "$PERMITIDO"
caso "restore 'ok' mas schema incompleto (objetos-chave faltando) => falha" nao0 nao 1 "$PERMITIDO" f

echo "RESULTADO BANCO-DESCARTAVEL: $((N - F))/$N"
[ "$F" = 0 ]
