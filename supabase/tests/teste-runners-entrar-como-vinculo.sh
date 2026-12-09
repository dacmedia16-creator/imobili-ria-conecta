#!/usr/bin/env bash
# Teste dos runners AUXILIARES da F2b (cartão t_aa17eb0f, revisão 2 do PR #566). Não toca banco nenhum:
# docker, sed e cat são SIMULADOS por scripts numa pasta temporária no início do PATH.
#   A) Montagem do runner de concorrência: para CADA entrada (montagem, F1, F2, F2b, rollback), o leitor
#      (sed/cat) produz saída e DEPOIS falha (rc=19). O runner tem de sair com mensagem fixa, rc=1, sem ecoar o
#      conteúdo produzido, e o cliente de DDL (docker exec ... psql com stdin) NUNCA pode ser chamado.
#      Controle: com os leitores reais o cliente de DDL É chamado (o simulador responde e o runner segue).
#   B) Canais de saída (run-entrar-como-vinculo-saida.sh): um negativo isolado por canal (motivo, expirou,
#      conta_linha, campos, sqlstate) com conteúdo hostil marcado; a função devolve "?" e o marcador não aparece.
#      E um positivo por canal (valor do vocabulário reemitido igual).
#   C) Ensaio GoTrue: entradas ruins (URL malformada, porta/caminho/usuário/esquema fora, nome de container ruim,
#      sem argumentos, sem segredo) => uma linha fixa "RESULTADO: FALHOU (...)", rc=1, stderr vazio, sem traceback
#      e sem ecoar a entrada.
# Saída: só nome do caso e ok/FALHA. Uso: bash supabase/tests/teste-runners-entrar-como-vinculo.sh
set -uo pipefail
export LC_ALL=C
DIR="$(cd "$(dirname "$0")" && pwd)"
RAIZ="$(cd "$DIR/../.." && pwd)"
T="$(mktemp -d)" || { echo "RESULTADO: FALHOU (pasta temporaria)"; exit 1; }
trap 'rm -rf "$T"' EXIT
MARCA="ECV_HOSTIL_$RANDOM$RANDOM"
pass=0; fail=0
verifica() { if [ "$2" = 1 ]; then echo "ok    $1"; pass=$((pass + 1)); else echo "FALHA $1"; fail=$((fail + 1)); fi; }

# ---- simuladores
mkdir -p "$T/bin"
REAL_SED="$(command -v sed)"; REAL_CAT="$(command -v cat)"
cat >"$T/bin/docker" <<EOF
#!/usr/bin/env bash
# docker simulado: inspect => rede none; psql -c => identificador fictício; psql por stdin (DDL) => registra.
for a in "\$@"; do
  case "\$a" in inspect) echo none; exit 0 ;; esac
done
for a in "\$@"; do
  case "\$a" in *system_identifier*) echo 1234567890; exit 0 ;; esac
done
for a in "\$@"; do
  case "\$a" in -c) exit 0 ;; esac
done
echo chamado >>"$T/ddl"
"$REAL_CAT" >/dev/null
exit 0
EOF
for leitor in sed cat; do
  real="$REAL_SED"; [ "$leitor" = cat ] && real="$REAL_CAT"
  cat >"$T/bin/$leitor" <<EOF
#!/usr/bin/env bash
# $leitor simulado: se o arquivo alvo (\$ECV_FALHA) estiver nos argumentos, produz saída hostil e falha (19).
for a in "\$@"; do
  if [ -n "\${ECV_FALHA:-}" ] && [ "\$a" = "\$ECV_FALHA" ]; then echo "$MARCA impersonation_vincular"; exit 19; fi
done
exec "$real" "\$@"
EOF
done
chmod +x "$T/bin/"*

RUN="$DIR/run-entrar-como-vinculo-concorrencia.sh"
roda_conc() { # <arquivo que falha ou vazio> -> rc, saída e se o DDL foi chamado
  rm -f "$T/ddl"
  OUT="$(ECV_FALHA="$1" PATH="$T/bin:$PATH" bash "$RUN" ecv-simulado 2>"$T/err")"; RC=$?
  DDL=0; [ -f "$T/ddl" ] && DDL=1
}
# A) uma falha de leitura efetiva por entrada
for par in "montagem:$DIR/entrar_como_politica_montagem.sql:leitura da montagem" \
           "F1:$RAIZ/supabase/migrations/20270329120000_entrar_como_politica.sql:leitura da montagem" \
           "F2:$RAIZ/supabase/migrations/20270412120000_entrar_como_bloqueios.sql:leitura da montagem" \
           "F2b:$RAIZ/supabase/migrations/20270413120000_entrar_como_vinculo.sql:leitura da montagem" \
           "rollback:$RAIZ/supabase/rollback/20270413120000_entrar_como_vinculo.sql:leitura do rollback"; do
  nome="${par%%:*}"; resto="${par#*:}"; arq="${resto%%:*}"; msg="${resto#*:}"
  roda_conc "$arq"
  ok=0
  [ "$RC" = 1 ] && [ "$OUT" = "RESULTADO: FALHOU ($msg)" ] && [ "$DDL" = 0 ] && [ ! -s "$T/err" ] \
    && ! grep -q "$MARCA" <<<"$OUT" && ok=1
  verifica "A concorrencia: leitor de '$nome' falha (rc=19 depois de produzir saida) => saida fixa, cliente de DDL nao chamado" "$ok"
done
# controle: leitores reais => o cliente de DDL É chamado (prova que o simulador detectaria a chamada)
roda_conc ""
verifica "A controle: leitores reais => cliente de DDL chamado pelo runner" "$([ "$DDL" = 1 ] && echo 1 || echo 0)"

# B) canais de saída
# shellcheck source=run-entrar-como-vinculo-saida.sh
source "$DIR/run-entrar-como-vinculo-saida.sh"
canal() { # <nome> <saida obtida> <esperado>
  local ok=0
  [ "$2" = "$3" ] && ! grep -q "$MARCA" <<<"$2" && ok=1
  verifica "B canal $1" "$ok"
}
printf '{"ok": false, "motivo": "%s"}\n' "$MARCA" >"$T/m1"
canal "motivo: valor fora do vocabulario => ?" "$(motivo "$T/m1")" "?"
printf '{"ok": true, "motivo": "ok"}\n' >"$T/m2"
canal "motivo: valor do vocabulario reemitido" "$(motivo "$T/m2")" "ok"
printf 'expirou=1%s\nexpirou=99999\n' "$MARCA" >"$T/x1"
canal "expirou: valor hostil/fora da faixa => ?" "$(expirou "$T/x1")" "?"
printf 'expirou=1\n' >"$T/x2"
canal "expirou: valor valido reemitido" "$(expirou "$T/x2")" "expirou=1"
printf 'apagou\napagou%s\n' "$MARCA" >"$T/c1"
canal "conta_linha: so linha exata conta (hostil ignorada)" "$(conta_linha "$T/c1" apagou)" "1"
canal "conta_linha: arquivo ausente => 0" "$(conta_linha "$T/nao-existe" apagou)" "0"
canal "campos: campo hostil => ?" "$(campos "ended|$MARCA|1")" "?"
canal "campos: separador/espaco injetado => ?" "$(campos "ended|1 $MARCA")" "?"
canal "campos: estado valido reemitido" "$(campos "ended|true|1|0")" "ended|true|1|0"
printf 'ERROR:  42883\nERROR:  %s\n' "$MARCA" >"$T/s1"
canal "sqlstate: codigo valido reemitido" "$(sqlstate "$T/s1")" "42883"
printf 'ERROR:  funcao %s nao existe\n' "$MARCA" >"$T/s2"
canal "sqlstate: mensagem livre => ?" "$(sqlstate "$T/s2")" "?"

# C) ensaio GoTrue: entradas ruins
G="$DIR/ensaio-gotrue-entrar-como-vinculo.py"
gt() { # <rotulo> <env segredo> <args...>
  local rot="$1" seg="$2"; shift 2
  local out err rc ok=0
  out="$(ENSAIO_JWT_SECRET="$seg" PATH="$T/bin:$PATH" python3 -I "$G" "$@" 2>"$T/gerr")"; rc=$?
  err="$(cat "$T/gerr")"
  [ "$rc" = 1 ] && [ -z "$err" ] && [ "$(wc -l <<<"$out")" = 1 ] && [[ "$out" =~ ^RESULTADO:\ FALHOU\ \([a-zA-Z_\ :\<\>.-]+\)$ ]] \
    && ! grep -q "$MARCA" <<<"$out" && ! grep -qi traceback <<<"$out$err" && ok=1
  verifica "C gotrue: $rot => linha fixa, rc=1, stderr vazio, sem eco" "$ok"
}
gt "URL malformada (colchete)" x "http://[$MARCA" pgx
gt "URL com porta invalida" x "http://10.0.0.1:99$MARCA" pgx
gt "URL publica" x "http://8.8.8.8:9999" pgx
gt "URL https" x "https://10.0.0.1:9999" pgx
gt "URL com caminho" x "http://10.0.0.1:9999/$MARCA" pgx
gt "URL com usuario" x "http://$MARCA@10.0.0.1:9999" pgx
gt "URL com outra porta" x "http://10.0.0.1:8080" pgx
gt "container com nome ruim" x "http://10.0.0.1:9999" "pg;$MARCA"
gt "sem argumentos" x
gt "sem segredo JWT" "" "http://10.0.0.1:9999" pgx

echo "TOTAL=$((pass + fail)) ok=$pass falhas=$fail"
[ "$fail" = 0 ] && [ "$((pass + fail))" = 27 ]
