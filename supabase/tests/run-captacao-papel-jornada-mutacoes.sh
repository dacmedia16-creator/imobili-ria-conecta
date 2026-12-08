#!/usr/bin/env bash
# B1 rodada 3 (t_2f8dfddf): prova que o teste da jornada pela página real (exclusividades-assinatura-jornada.test.tsx)
# PEGA a ligação desligada. Cada mutação desliga um chamador efetivo, roda o teste e exige que ele FALHE; o arquivo
# original é restaurado sempre (trap), e no fim o teste tem de PASSAR de novo sem mutação.
#   M1 onManual da rota (a escolha "Manual – papel" não chama exclusive_transition)
#   M2 envio do diálogo da Clicksign (o botão "Enviar para assinatura" não chama sendToClicksign)
#   M3 onEnviar do cartão "Anexar contrato assinado" (não chama anexarAssinadoPapel)
#   M4 o cartão de papel não aparece na rota (condição desligada)
# Saída: só o código de cada mutação e o resultado. rc=1 se alguma mutação passar despercebida.
set -euo pipefail
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ"
TESTE=src/routes/_authenticated/exclusividades-assinatura-jornada.test.tsx
ROTA='src/routes/_authenticated/exclusividades.$id.tsx'
ENVIO=src/components/exclusividades/ClicksignEnvio.tsx
BK=$(mktemp -d)
cp "$ROTA" "$BK/rota"; cp "$ENVIO" "$BK/envio"
restaura() { cp "$BK/rota" "$ROTA"; cp "$BK/envio" "$ENVIO"; }
trap 'restaura; rm -rf "$BK"' EXIT
roda() { npx vitest run "$TESTE" > /dev/null 2>&1; }
muta() { # $1 código, $2 arquivo, $3 de, $4 para
  restaura
  grep -qF -- "$3" "$2" || { echo "ERRO mutacoes: trecho da $1 não encontrado"; exit 1; }
  local s; s=$(cat "$2")
  printf '%s\n' "${s/"$3"/"$4"}" > "$2" # troca literal da 1ª ocorrência
  if roda; then echo "$1 PASSOU_DESPERCEBIDA"; FALHOU=1; else echo "$1 detectada"; fi
}
FALHOU=0
muta M1 "$ROTA" 'onManual={() => action("assinatura")}' 'onManual={async () => undefined}'
muta M2 "$ENVIO" 'onClick={() => void enviar()}' 'onClick={() => undefined}'
muta M3 "$ROTA" 'await anexarAssinadoPapel(id, arquivo, data);' 'void arquivo; void data;'
muta M4 "$ROTA" '{step === "revisao" &&
            mostraCartaoPapel({' '{false &&
            mostraCartaoPapel({'
restaura
roda || { echo "ERRO mutacoes: o teste não passa sem mutação"; exit 1; }
echo "SEM_MUTACAO passa"
[ "$FALHOU" = 0 ] || { echo "ERRO mutacoes: alguma ligação desligada passou despercebida"; exit 1; }
echo "MUTACOES OK: 4/4 ligações desligadas derrubam o teste da jornada"
