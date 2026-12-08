#!/usr/bin/env bash
# psql FALSO para a regressão "runner não vaza texto do banco" do #546 (t_56fe674e, revisão 3).
# Nunca toca em banco. Cada chamada lê o SQL do stdin e responde como o psql real responderia num caminho feliz,
# EXCETO na fronteira escolhida, onde injeta um MARCADOR 100% sintético ($MARCADOR):
#   FAKE_FALHAR=<etapa>  etapa onde injetar (ver etapa() abaixo); vazio = nenhuma
#   FAKE_MODO=falha      na etapa: linhas psql:/ERROR/DETAIL/CONTEXT/LINE/HINT com o marcador em stdout+stderr, sai 3
#   FAKE_MODO=rc0        idem, mas sai 0 (erro sem ON_ERROR_STOP)
#   FAKE_MODO=valor      na etapa: responde o marcador NO LUGAR do valor (sem ERROR), sai 0
#   FAKE_MODO=ruido      na etapa: resposta feliz + linhas extras com o marcador (ok/FALHA/[..]/NOTICE), sai 0
# Etapas: suite (runner principal), sequencia, pre_marca, pre_funcao, pre_fixture, fixture, envelope, s1, s2,
#         pos_hist, pos_status, pos_envio, limpeza, rollback_mig.
set -u
M="${MARCADOR:?}"
ENT="$(cat)"
tem() { printf '%s' "$ENT" | grep -qE "$1"; }
etapa() {
  # Runner de concorrência: 1ª linha "-- etapa:NOME" identifica a chamada sem adivinhar pelo SQL
  # (ex.: o DELETE da limpeza também cita exclusive_history e não pode cair em pos_hist).
  local marca
  marca="$(printf '%s\n' "$ENT" | head -n1 | sed -n 's/^-- etapa:\([a-z0-9_]*\)$/\1/p')"
  if [ -n "$marca" ]; then echo "$marca"; return; fi
  if tem "SAVEPOINT suite"; then echo suite
  elif tem "SAVEPOINT direto"; then echo sequencia
  elif tem "max.banco_descartavel"; then echo pre_marca
  elif tem "^SELECT to_regprocedure"; then echo pre_funcao
  elif tem "count\(\*\) FROM public.organizations"; then echo pre_fixture
  elif tem "INSERT INTO public.organizations"; then echo fixture
  elif tem "^SELECT id FROM public.clicksign_envelopes"; then echo envelope
  elif tem "'r1='"; then echo s1
  elif tem "'r2='"; then echo s2
  elif tem "FROM public.exclusive_history"; then echo pos_hist
  elif tem "^SELECT status FROM public.exclusive_captures"; then echo pos_status
  elif tem "last_event FROM public.clicksign_envelopes"; then echo pos_envio
  elif tem "DELETE FROM public.organizations"; then echo limpeza
  elif tem "^BEGIN;"; then echo rollback_mig
  else echo outra; fi
}
E="$(etapa)"
# FAKE_LOG (opcional): registra a etapa de cada chamada, em ordem, para a regressão conferir a classificação.
[ -n "${FAKE_LOG:-}" ] && echo "$E" >> "$FAKE_LOG"
F1=d1fcacac1a2211676dd71f81e737baad
PROD=d1694227e1c42eae02d4eba80eadce4c
SP='{"search_path=\"\""}'
feliz() {
  case "$E" in
    suite)
      echo "md5_et=$F1"; echo "novas=0"; echo "fp=abc"; echo "atrib=exclusive_transition:true:v:$SP:dono"
      echo "antes_existe=false"
      echo "psql:<stdin>:9: ERROR:  function public.clicksign_capture_cancel_authorize(uuid) does not exist"
      echo "[antes ok]"; echo "[migration ok]"
      echo "atrib=clicksign_capture_cancel_authorize:true:s:$SP:dono clicksign_capture_canceled_corrigir:true:v:$SP:dono exclusive_transition:true:v:$SP:dono"
      for i in $(seq 1 58); do echo "ok    caso $i"; done
      echo "TOTAL=58 ok=58 falhas=0"; echo "[rollback ok]"; echo "md5_et=$F1"; echo "novas=0"; echo "fp=abc"
      echo "[reaplicada ok]" ;;
    sequencia)
      echo "md5=$F1"; echo "acl=aa"; echo "[f1 rollback]"; echo "md5=$PROD"
      echo "psql:<stdin>:3: ERROR:  exclusive_transition diferente da F1 conhecida (d1fcacac…)"
      echo "[aborto ok]"; echo "md5=$PROD"; echo "[f1 aplicada]"; echo "md5=$F1"; echo "chk=aprovada,devolvida"
      echo "[t56 aplicada]"; echo "md5=novo"; echo "marcas=true,true,true"; echo "acl=aa"; echo "chk=aprovada,corrigir,devolvida"
      echo "[t56 rollback]"; echo "md5=$F1"; echo "marcas=true,true,false"; echo "acl=aa"; echo "chk=aprovada,devolvida"
      echo "[fim ok]" ;;
    pre_marca) echo sim ;;
    pre_funcao) echo t ;;
    pre_fixture) echo 0 ;;
    envelope) echo "e0000000-0000-4000-8000-000000000001" ;;
    s1) echo "r1=canceled"; sleep 2 ;;
    s2) echo "r2=already" ;;
    pos_hist) echo 1 ;;
    pos_status) echo devolvida ;;
    pos_envio) echo "canceled/corrigir" ;;
    *) : ;;
  esac
}
erro() {
  echo "psql:<stdin>:12: ERROR:  duplicate key value violates unique constraint $M"
  echo "ERROR:  $M"
  echo "DETAIL:  Key (email)=($M) already exists."
  echo "CONTEXT:  PL/pgSQL function x() line 3 at SQL statement $M"
  echo "LINE 1: SELECT '$M'"
  echo "HINT:  $M"
  echo "[$M]"
  echo "TOTAL=$M ok=$M falhas=$M"
  echo "FALHA $M"
}
if [ "$E" != "${FAKE_FALHAR:-}" ]; then feliz; exit 0; fi
case "${FAKE_MODO:-falha}" in
  falha) erro; erro >&2; exit 3 ;;
  rc0) erro; erro >&2; exit 0 ;;
  valor)
    case "$E" in
      s1) echo "r1=$M" ;; s2) echo "r2=$M" ;;
      suite) feliz | sed "s/^md5_et=.*/md5_et=$M/; s/^TOTAL=.*/TOTAL=$M/" ;;
      sequencia) feliz | sed "s/^chk=.*/chk=$M/; s/^md5=.*/md5=$M/" ;;
      *) echo "$M" ;;
    esac
    echo "$M" >&2; exit 0 ;;
  ruido)
    feliz; echo "ok    $M"; echo "FALHA $M"; echo "[$M]"; echo "NOTICE:  $M"; echo "WARNING:  $M" >&2; exit 0 ;;
esac
exit 0
