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
# Rodada 5: resultados VÁLIDOS da suíte e da sequência (para os controles limpo/sujo). STUB_RUIDO_STDERR acrescenta uma
# linha no stderr com rc=0 (ex.: NOTICE junto de resultado válido); STUB_RUIDO_STDOUT acrescenta uma linha no stdout
# (ex.: CK de passo desconhecido). Os dois têm de derrubar o runner.
ruido() {
  [ -z "${STUB_RUIDO_STDOUT:-}" ] || echo "$STUB_RUIDO_STDOUT"
  [ -z "${STUB_RUIDO_STDERR:-}" ] || echo "$STUB_RUIDO_STDERR" >&2
  # Rodada 6: linha VAZIA extra no fim do stdout.
  [ "${STUB_LINHA_VAZIA:-}" != 1 ] || echo ""
}
case "$TUDO" in
  *suite.fase*)
    for i in $(seq 1 20); do echo "FAIL ANTES (esperado FALHAR) caso $i []"; done
    for i in $(seq 1 93); do echo "OK   caso $i []"; done
    echo "RESULTADO 93/113"
    ruido ;;
  *"set passo"*)
    P="enviado,finalizado,recusado,prazo_perto,aprovada_auto"
    echo "M15 ${STUB_M15:-true}" # t_06f1f22a: STUB_M15=false simula cópia sem a #543
    echo "CK producao_22 $P"
    [ "${STUB_LINHA_VAZIA_MEIO:-}" != 1 ] || echo "" # rodada 6: linha vazia interna
    echo "CK b1_23 $P,aprovada_papel"; echo "CK b1_23_de_novo $P,aprovada_papel"
    echo "CK rb_23 $P"
    ruido ;;
  *max.banco_descartavel*) echo sim ;;
  *"c.captor_id || ' '"*)
    for i in 1 2 3; do echo "0000000$i-0000-4000-8000-000000000000 1000000$i-0000-4000-8000-000000000000 2000000$i-0000-4000-8000-000000000000"; done ;;
  *"SELECT 'PAPEL '"*) echo "PAPEL ok" ;;
  *"SELECT 'RESERVA '"*) echo "RESERVA ok" ;;
  *"SELECT status || ' ' ||"*) echo "aprovada 0 true" ;;
esac
exit 0
