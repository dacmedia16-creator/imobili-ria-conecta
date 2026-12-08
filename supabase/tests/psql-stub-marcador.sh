#!/usr/bin/env bash
# B1 rodada 4 (t_2f8dfddf): psql SIMULADO para o teste de privacidade dos runners (nenhum banco é usado).
# Lê o SQL do stdin. Se args+SQL contiverem $STUB_PONTO (texto literal), registra o acerto em $STUB_HIT e injeta o
# marcador sintético $STUB_MARCA conforme $STUB_MODO:
#   rc1    -> marcador no stdout E no stderr, sai 1 (cliente falhou)
#   stderr -> marcador só no stderr, sai 0 (diagnóstico com rc 0)
#   stdout -> marcador só no stdout, sai 0 (texto livre no resultado)
# Fora do ponto, devolve respostas mínimas plausíveis para o runner chegar até o ponto seguinte.
set -u
SQL=$(cat)
TUDO="$* $SQL"
if [ -n "${STUB_PONTO:-}" ] && [[ "$TUDO" == *"$STUB_PONTO"* ]]; then
  echo x >> "$STUB_HIT"
  case "$STUB_MODO" in
    rc1) echo "$STUB_MARCA"; echo "$STUB_MARCA" >&2; exit 1 ;;
    stderr) echo "$STUB_MARCA" >&2; exit 0 ;;
    stdout) echo "$STUB_MARCA"; exit 0 ;;
  esac
fi
case "$TUDO" in
  *max.banco_descartavel*) echo sim ;;
  *"c.captor_id || ' '"*)
    for i in 1 2 3; do echo "0000000$i-0000-4000-8000-000000000000 1000000$i-0000-4000-8000-000000000000 2000000$i-0000-4000-8000-000000000000"; done ;;
  *"SELECT 'PAPEL '"*) echo "PAPEL ok" ;;
  *"SELECT 'RESERVA '"*) echo "RESERVA ok" ;;
  *"SELECT status || ' ' ||"*) echo "aprovada 0 true" ;;
esac
exit 0
