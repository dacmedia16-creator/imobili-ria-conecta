#!/usr/bin/env bash
# Aviso de VÉSPERA da coleta (domingo e quarta, 18h BRT): confere as sessões dos 4 portais.
# Desde 15/10/2026 os 4 portais ficam no Chrome 9224 (onde Denis loga). Zap: garantir-zap.mjs só confere
# (relogin Google desligado no 9224; sessão caída = código 2 = aviso a Denis).
# Imovelweb, Chaves na Mão e Cliquei Mudei: só leitura (plano C, decisões de Denis 12/10: Imovelweb e Chaves na Mão
# são e-mail e senha, sem relogin pelo Google; garantir-imovelweb-login.mjs e garantir-chavesnamao-login.mjs ficam só
# como arquivo, sem uso). Cliquei Mudei: token fixo de 60 h.
# Imprime SOMENTE se algum portal precisar de Denis (saída vazia = sem aviso).
# Nunca imprime token, cookie ou e-mail. Log técnico em vespera-portais.log.
# Teste: VESPERA_SIMULAR=expirado (Imovelweb, Chaves na Mão e Cliquei Mudei simulados como caídos; mensagem marcada TESTE)
#        VESPERA_SIMULAR=ok       (todos os passos simulados como OK; não deve imprimir nada)
# Nenhum modo de teste desloga ou altera as sessões reais.
set -uo pipefail
cd "$(dirname "$0")"
LOG=vespera-portais.log
SIM="${VESPERA_SIMULAR:-}"
# Próxima coleta: segunda 09:00 UTC (06h BRT) ou quinta 11:00 UTC (08h BRT).
case "$(date -u +%u)" in
  7|1) ATE=$(date -u -d 'next monday 09:00' +%FT%TZ) ;;
  *)   ATE=$(date -u -d 'next thursday 11:00' +%FT%TZ) ;;
esac
echo "$(date -Is) VESPERA_INICIO proxima_coleta=$ATE${SIM:+ SIMULACAO=$SIM}" >> "$LOG"
PRECISA=()
# Estado no ADM MAX: só em checagem REAL. A task server-side envia o WhatsApp aos admins da organização.
registrar() {
  [ -n "$SIM" ] && return 0
  python3 portal-connection-status.py "$@" >> "$LOG" 2>&1 || echo "$(date -Is) STATUS_NAO_REGISTRADO portal=$1" >> "$LOG"
}
# 06/11/2026 (t_99de21a0): nova "execução" no proxy (zera o teto por execução; o teto diário continua valendo).
[ -z "$SIM" ] && { pkill -USR2 -f '^node proxy-chavesnamao.mjs' 2>/dev/null || true; }
# 15/10/2026: os 4 portais ficam no Chrome 9224 (janela do Chaves na Mão, onde Denis loga; proxy BR 8899).
# Sobe proxy+Chrome ANTES de qualquer checagem.
if [ -n "$SIM" ]; then OKP=1; else if timeout 150 bash garantir-chavesnamao.sh >> "$LOG" 2>&1; then OKP=1; else OKP=0; fi; fi
if [ "$OKP" = 0 ]; then
  PRECISA+=("• Proxy BR ou Chrome dos portais (9224) não subiu: não deu para conferir Zap, Imovelweb, Cliquei Mudei nem Chaves na Mão.")
fi
# --- Zap --- (no 9224 o relogin pelo Google fica desligado: sessão caída = código 2, Denis loga)
if [ -n "$SIM" ]; then R=0; elif [ "$OKP" = 1 ]; then timeout 120 node garantir-zap.mjs >> "$LOG" 2>&1; R=$?; else R=skip; fi
if [ "$R" = 2 ]; then registrar zap disconnected; PRECISA+=("• Zap/Canal Pro: a sessão caiu. Entrar pelo VNC na janela do Chaves na Mão (Chrome 9224), no Canal Pro, e conferir a lista de anúncios.")
elif [ "$R" = 0 ]; then registrar zap connected
elif [ "$R" != skip ]; then PRECISA+=("• Zap/Canal Pro: não consegui conferir a sessão (código $R). Vale abrir o Canal Pro pelo VNC na janela do Chaves na Mão e ver se está logado.")
fi
# --- Chaves na Mão ---
# Plano C (Denis 12/10): só checagem, sem relogin pelo Google (entra em conta pessoal sem anúncios).
case "$SIM" in
  expirado) CS="expirado sessão caída (SIMULADO)"; R=1 ;;
  ok)       CS="ativo (simulado)"; R=0 ;;
  *) if [ "$OKP" = 1 ]; then CS=$(timeout 90 node checar-sessao-chavesnamao.mjs 2>&1); R=$?; else CS=""; R=skip; fi ;;
esac
[ -n "$CS" ] && echo "$(date -Is) CNM_SESSAO $CS" >> "$LOG"
if [ "$R" = skip ]; then :
elif [ "$R" = 1 ]; then registrar chavesnamao disconnected; PRECISA+=("• Chaves na Mão: ${CS#expirado }. Entrar pelo VNC no Chrome do Chaves na Mão, na conta ANUNCIANTE da RE/MAX com e-mail e senha (não usar o botão Google). Confira se aparece 'Meus anúncios' com os imóveis.")
elif [ "$R" = 0 ]; then registrar chavesnamao connected
elif [ "$R" != 0 ]; then PRECISA+=("• Chaves na Mão: não consegui conferir a sessão (${CS#erro }). Vale abrir o Chrome do Chaves na Mão pelo VNC e ver se está logado.")
fi
# --- Conferência só leitura: Imovelweb e Cliquei Mudei ---
case "$SIM" in
  expirado) CHK="CAIU imovelweb sessão não encontrada (SIMULADO)
CAIU cliqueimudei login vence antes da coleta (SIMULADO)" ;;
  ok)       CHK="OK imovelweb (simulado)
OK cliqueimudei (simulado)" ;;
  *)        if [ "$OKP" = 1 ]; then CHK=$(timeout 150 node checar-sessoes.mjs "$ATE" 2>&1); else CHK=""; fi ;;
esac
[ -n "$CHK" ] && echo "$CHK" | sed "s/^/$(date -Is) /" >> "$LOG"
while IFS= read -r L; do
  case "$L" in
    "OK imovelweb"*) registrar imovelweb connected ;;
    "CAIU imovelweb sessão"*) registrar imovelweb disconnected; PRECISA+=("• Imovelweb: ${L#CAIU imovelweb }. Entrar pelo VNC na janela do Chaves na Mão (Chrome 9224), no Imovelweb, na conta REMAX ÚNICA ESCOLHA com e-mail e senha (não usar o botão Google).") ;;
    "CAIU imovelweb"*) PRECISA+=("• Imovelweb: ${L#CAIU imovelweb }. Não foi possível conferir; abrir o portal pelo VNC.") ;;
    "CAIU cliqueimudei sem sessão"*|"CAIU cliqueimudei sessão recusada"*) registrar cliqueimudei disconnected; PRECISA+=("• Cliquei Mudei: ${L#CAIU cliqueimudei }. Entrar pelo VNC na janela do Chaves na Mão (Chrome 9224), no painel do Cliquei Mudei (e-mail e senha).") ;;
    "CAIU cliqueimudei"*) PRECISA+=("• Cliquei Mudei: ${L#CAIU cliqueimudei }. Não foi possível conferir; abrir o portal pelo VNC.") ;;
    "VENCE cliqueimudei"*|"OK cliqueimudei"*)
      if [[ "$L" =~ exp=([0-9T:Z.-]+) ]] && [ "${BASH_REMATCH[1]}" != - ]; then registrar cliqueimudei connected "${BASH_REMATCH[1]}"; else registrar cliqueimudei connected; fi
      [[ "$L" == VENCE* ]] && PRECISA+=("• Cliquei Mudei: ${L#* login }. Renovar no portal antes da próxima coleta.")
      ;;
  esac
done <<< "$CHK"
# 06/11/2026 (t_99de21a0): fecha (about:blank) a aba do Chaves na Mão e avisa se o proxy bateu no teto de consumo.
if [ -z "$SIM" ]; then
  echo "$(date -Is) $(timeout 30 node fechar-aba-chavesnamao.mjs 2>&1)" >> "$LOG"
  if grep -q '"teto_atingido":true' proxy-chavesnamao.estado.json 2>/dev/null; then
    MT=$(grep -o '"motivo":"[^"]*"' proxy-chavesnamao.estado.json | cut -d'"' -f4)
    echo "$(date -Is) TETO_ATINGIDO $MT" >> "$LOG"
    PRECISA+=("• Proxy do Chaves na Mão: bateu no teto de consumo ($MT). Ele parou de gastar o pacote Decodo para evitar consumo em segundo plano. Avise o MAX para conferir o proxy-chavesnamao.log antes de liberar.")
  fi
fi
echo "$(date -Is) VESPERA_FIM pendencias=${#PRECISA[@]}${SIM:+ SIMULACAO=$SIM}" >> "$LOG"
# Produção E simulação imprimem: a saída do cron 40c134504722 continua sendo o aviso à equipe MAX
# (proxy/Chrome fora do ar, falha de checagem, teto do proxy pago e sessões caídas). Enquanto a reconexão
# for feita pela equipe MAX no Chrome 9224, o aviso por imobiliária (registrar → fila ADM MAX) é ADICIONAL.
# Teste: src/lib/portal-monitor-vespera.test.ts.
if [ "${#PRECISA[@]}" -gt 0 ]; then
  DIAS=(domingo segunda terça quarta quinta sexta sábado)
  QUANDO="${DIAS[$(TZ=America/Sao_Paulo date -d "$ATE" +%w)]} $(TZ=America/Sao_Paulo date -d "$ATE" '+%d/%m às %Hh')"
  [ -n "$SIM" ] && echo "🧪 TESTE — mensagem simulada, nenhuma sessão real caiu. Pode ignorar."
  echo "🔑 Véspera da coleta dos portais ($QUANDO): preciso do seu login antes:"
  printf '%s\n' "${PRECISA[@]}"
  echo "Sem isso, a coleta roda com os outros portais e esse sai como 'sem atualização nesta semana'."
fi
exit 0
