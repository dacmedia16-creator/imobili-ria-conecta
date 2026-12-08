#!/usr/bin/env bash
# psql FALSO, versão "chamada N" (t_e0053841, revisão focada, comentários 3178/3179).
# Numera CADA invocação de psql feita por um runner (contador em $FAKE_DIR/n com flock, pois a concorrência
# abre sessões em paralelo) e registra em $FAKE_DIR/chamadas.log a linha "N rotulo" (rótulo fixo derivado do
# SQL recebido; nunca texto livre). Só a chamada FAKE_FALHAR_EM=N simula um erro do PostgreSQL com o
# MARCADOR 100% sintético; FAKE_FALHAR_EM=0 não falha nenhuma (serve para contar as chamadas).
#   FAKE_MODO=falha -> imprime o erro em stdout e stderr e sai 3 (ON_ERROR_STOP)
#   FAKE_MODO=rc0   -> imprime o erro em stdout e stderr e sai 0 (erro sem ON_ERROR_STOP)
#   FAKE_MODO=lixo  -> imprime só o marcador em stdout e sai 0 (resposta inválida a uma consulta)
# Chamadas sem erro respondem o mínimo para o runner passar por TODOS os ramos (aplicar migrations, rollback,
# ordem 4 do B1): banco descartável -> "sim"; consulta de uma linha terminando em "IS NULL;" ou
# "IS NOT NULL;" -> "t"; pg_stat_activity -> "1"; o resto -> nada, rc 0. Nunca toca em banco.
set -u
M="${MARCADOR:?}"
D="${FAKE_DIR:?}"
ENT="$(cat)"
tem() { printf '%s' "$ENT" | grep -q -- "$1"; }
rotulo() {
  if tem "max.banco_descartavel"; then echo preliminar_banco_descartavel
  elif tem "exclusive_auto_config') IS NULL"; then echo preliminar_543_no_banco
  elif tem "exclusive_capture_witnesses') IS NULL"; then echo preliminar_tabela_extras
  elif tem "to_regprocedure"; then echo preliminar_b1_no_banco
  elif tem "pg_stat_activity"; then echo espera_da_trava
  elif tem "CREATE TEMP TABLE antes"; then echo ensaio_dados_transacao
  elif tem "fp_pred"; then echo sequencia_transacao
  elif tem "fp_antes"; then echo suite_principal_transacao
  elif tem "DELETE FROM public.organizations"; then echo limpeza_fixture
  elif tem "exclusive_testemunhas_digitadas_sem_cpf.rollback\|DROP TABLE IF EXISTS public.exclusive_capture_witnesses"; then echo rollback_migrations
  elif tem "CREATE TABLE public.exclusive_capture_witnesses\|CREATE TABLE IF NOT EXISTS public.exclusive_capture_witnesses"; then echo aplicar_migrations
  elif tem "GRANT USAGE ON SCHEMA auth TO mt_1b_definer"; then echo grant_b1
  elif tem "exclusive_anexar_assinado_papel"; then echo sessao_papel
  elif tem "INSERT INTO public.clicksign_envelopes" && tem "jsonb_build_object"; then echo carga_fixture
  elif tem "INSERT INTO public.clicksign_envelopes"; then echo sessao_reserva
  elif tem "exclusive_testemunha_extra_"; then echo sessao_edicao
  elif tem "SET session_replication_role"; then echo ajuste_fixture
  elif tem "UPDATE public.profiles"; then echo ajuste_fixture
  elif tem "array_agg"; then echo conferencia_envelope
  elif tem "jsonb_build_array"; then echo leitura_signatarios
  elif tem "SELECT id FROM public.exclusive_capture_witnesses"; then echo leitura_id_extra
  elif tem "SELECT count(\*) FROM"; then echo contagem
  else echo outra; fi
}
exec 9>"$D/lock"
flock 9
N=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 ))
echo "$N" > "$D/n"
echo "$N $(rotulo)" >> "$D/chamadas.log"
flock -u 9
# Saída "aprovada" (só linhas da lista branca) das transações principais, para provar que, sem falha
# injetada, o runner sairia 0 e que o != 0 vem só da chamada que falhou.
aprovado_suite() { # $1 = rótulo do bloco, $2 = total
  echo "[$1]"; echo "TOTAL=$2 ok=$2 falhas=0"; for _ in $(seq 1 "$2"); do echo "ok    x"; done
}
aprovado() {
  case "$1" in
    sequencia_transacao)
      printf '%s\n' "[#543 aplicada]" "[#544 aplicada]" "[324 aplicada]" "[325 aplicada]" \
        "seq: gatilhos_reserva=clicksign_envelope_captacao_reserva,exclusive_capture_witnesses_envelope_ck"
      aprovado_suite nova 91
      printf '%s\n' "[rollback ok]" "rollback: diferentes=0" "rollback: faltando=0" "rollback: trava_b1=1" \
        "rollback: tabela=0" "[reaplicada ok]" ;;
    ensaio_dados_transacao)
      printf '%s\n' captacoes=5 com_pdf_ok_antes=1 dados_mudou=0 pdf_ok_mudou=0 testemunhas_mudou=0 \
        ok_virou_falso=0 ok_virou_verdadeiro_so_por_cpf=0 ok_virou_verdadeiro_outro_motivo=0 extras_lidos=5 ;;
    suite_principal_transacao)
      A="captador_creci_corretor clicksign_testemunhas_auto captacao_corretor_sem_creci creci_so_zeros_sem_creci"
      for s in $A; do aprovado_suite "antes $s" 2; done
      echo "[migration 324 ok]"; echo "[migration 325 ok]"; aprovado_suite nova 91
      for s in $A; do aprovado_suite "com $s" 2; done
      printf '%s\n' "[rollback ok]" "rollback: funcoes_diferentes=0" "rollback: funcoes_faltando=0" \
        "rollback: tabela=0" "rollback: gatilho=0"
      for s in $A; do aprovado_suite "depois $s" 2; done
      echo "[reaplicada ok]" ;;
  esac
}
if [ "${FAKE_FALHAR_EM:?}" != "$N" ]; then
  R="$(rotulo)"
  case "$R" in sequencia_transacao|ensaio_dados_transacao|suite_principal_transacao) aprovado "$R"; exit 0 ;; esac
  if tem "current_setting('max.banco_descartavel'"; then echo sim
  elif tem "pg_stat_activity"; then echo 1
  elif [ "$(printf '%s\n' "$ENT" | wc -l)" -le 1 ] && printf '%s' "$ENT" | grep -qE 'IS (NOT )?NULL;[[:space:]]*$'; then echo t
  fi
  exit 0
fi
if [ "${FAKE_MODO:-falha}" = lixo ]; then echo "$M"; exit 0; fi
# Injeções ISOLADAS (comentário 3210): resposta aprovada completa MAIS uma única linha extra. Sai 0.
#   seq_isolada      -> + cópia de "seq: gatilhos_reserva=" com sufixo sintético
#   rb_contraditorio -> + "rollback: diferentes=1" (contradiz o "=0" já presente)
#   total_contraditorio -> + "TOTAL=91 ok=90 falhas=1" (contradiz o TOTAL aprovado)
case "${FAKE_MODO:-falha}" in
  seq_isolada) aprovado "$(rotulo)"; echo "seq: gatilhos_reserva=clicksign_envelope_captacao_reserva,$M"; exit 0 ;;
  rb_contraditorio) aprovado "$(rotulo)"; echo "rollback: diferentes=1"; exit 0 ;;
  total_contraditorio) aprovado "$(rotulo)"; echo "TOTAL=91 ok=90 falhas=1"; exit 0 ;;
esac
# prefixo/misto (comentário 3191/decisão MAX): linhas que COMEÇAM como uma resposta válida (contagem, t/sim,
# TOTAL=, rollback:, seq:, marcador [..]) e terminam com o marcador sintético, em maiúsculas e minúsculas
# (o minúsculo cabe em listas brancas do tipo [a-z0-9_]). "prefixo" só devolve essas linhas; "misto" devolve
# a resposta aprovada normal MAIS essas linhas. Sai 0 (o psql não acusou erro).
m="$(printf '%s' "$M" | tr '[:upper:]' '[:lower:]')"
validas() {
  aprovado "$(rotulo)"
  printf '%s\n' 1 t sim ok captacoes=5 extras_lidos=5 dados_mudou=0 "TOTAL=91 ok=91 falhas=0" \
    "rollback: diferentes=0" "rollback: funcoes_diferentes=0" "rollback: tabela=0" \
    "seq: gatilhos_reserva=clicksign_envelope_captacao_reserva,exclusive_capture_witnesses_envelope_ck" \
    "[reaplicada ok]" "[nova]" "recusada:testemunhas_mudaram"
}
com_marcador() {
  while IFS= read -r l; do
    printf '%s\n' "$l=$M" "$l $M" "$l$M" "$l=$m" "$l,$m" "${l}_$m" "$l $m" "$l"$'\n'"$M"
  done
}
case "${FAKE_MODO:-falha}" in
  prefixo) validas | com_marcador; exit 0 ;;
  misto) aprovado "$(rotulo)"; validas | com_marcador; exit 0 ;;
esac
erro() {
  echo "psql:<stdin>:12: ERROR:  duplicate key value violates unique constraint $M"
  echo "ERROR:  $M"
  echo "DETAIL:  Key (email)=($M) already exists."
  echo "CONTEXT:  PL/pgSQL function x() line 3 at SQL statement $M"
  echo "LINE 1: SELECT '$M'"
  echo "HINT:  $M"
  echo "[$M]"
  echo "TOTAL=$M ok=$M falhas=$M"
  echo "rollback: $M=0"
  echo "seq: gatilhos_reserva=$M"
  echo "FALHA $M"
}
erro
erro >&2
[ "${FAKE_MODO:-falha}" = rc0 ] && exit 0
exit 3
