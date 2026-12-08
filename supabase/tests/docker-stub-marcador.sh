#!/usr/bin/env bash
# B1 rodada 5 (t_2f8dfddf): docker SIMULADO para o teste de privacidade de copia-descartavel-captacao-papel.sh (nenhum
# container nem banco é usado). Mesma convenção do psql-stub-marcador.sh: se args+stdin contiverem $STUB_PONTO (texto
# literal), registra o acerto em $STUB_HIT e injeta $STUB_MARCA conforme $STUB_MODO (rc1 | stderr | stdout).
# Fora do ponto, responde como um docker/psql/pg_restore sadio, inclusive o único aviso tolerado do restore
# ('schema "public" already exists') no stderr do psql do passo schema. Se o SQL recebido pelo psql contiver o
# marcador (vindo de um pg_restore com texto livre), age como o psql real: erro de sintaxe no stderr citando o texto.
set -u
ENTRADA=""
case " $* " in *" -i "*) ENTRADA=$(cat) ;; esac
TUDO="$* $ENTRADA"
# Rodada 6: STUB_PONTO_2 só VIGIA (registra o acerto, sem injetar) — prova que um passo posterior não foi alcançado.
if [ -n "${STUB_PONTO_2:-}" ] && [[ "$TUDO" == *"$STUB_PONTO_2"* ]]; then echo vigia >> "$STUB_HIT"; fi
if [ -n "${STUB_PONTO:-}" ] && [[ "$TUDO" == *"$STUB_PONTO"* ]]; then
  echo x >> "$STUB_HIT"
  case "$STUB_MODO" in
    rc1) echo "$STUB_MARCA"; echo "$STUB_MARCA" >&2; exit 1 ;;
    stderr) echo "$STUB_MARCA" >&2; exit 0 ;;
    stdout) echo "$STUB_MARCA"; exit 0 ;;
    stderr_semnl) printf '%s' "$STUB_MARCA" >&2; exit 0 ;; # rodada 6: fragmento sem newline no EOF, rc=0
  esac
fi
if [[ "$*" == *" psql "* ]] && [ -n "${STUB_MARCA:-}" ] && [[ "$ENTRADA" == *"$STUB_MARCA"* ]]; then
  echo "ERROR:  syntax error at or near \"$STUB_MARCA\"" >&2
  [[ "$*" == *"ON_ERROR_STOP=1"* ]] && exit 3
  exit 0
fi
case "$*" in
  "run "*) printf '%064d\n' 0 ;;
  *" pg_restore -l "*)
    echo ";"
    echo "; Archive created at 2026-12-08 04:51:40 UTC"
    echo "101; 1259 16400 TABLE public exclusive_captures postgres"
    echo "102; 0 0 ACL - SCHEMA public pg_database_owner"
    ;;
  *" pg_restore "*)
    A="$*"
    echo "-- RESTORE_SQL ${A#* pg_restore }"
    ;;
  *" psql "*)
    case "$ENTRADA" in
      *"RESTORE_SQL --section=pre-data"*) echo 'ERROR:  schema "public" already exists' >&2 ;;
      *"SELECT 'CHK '"*)
        echo "CHK true|${MD5_ESPERADO:-clicksign_capture_authorize:01326d6f18652383af457405215e5630,clicksign_whatsapp_pendentes:efcb7030ba549020c5c1d78b2e57ffcf,exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_register_document:2b142e479000c160739463ea18a05ef2}"
        ;;
    esac
    ;;
esac
exit 0
