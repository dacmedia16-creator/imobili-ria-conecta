# Saída reconstruída dos runners auxiliares da F2b (cartão t_aa17eb0f). Carregado com `source`.
# Nada lido do banco ou do cliente é impresso cru: cada canal é PARSEADO e REEMITIDO a partir de um vocabulário
# fixo. Qualquer coisa fora dele vira "?" (o valor rejeitado nunca é ecoado). Testado por
# supabase/tests/teste-runners-entrar-como-vinculo.sh (um negativo por canal).

# motivo <arquivo de saída de uma conexão> -> último motivo da RPC, só se for de um código conhecido.
ecv_motivo_valido() {
  case "$1" in
    ok | parametros | so_lider | sem_permissao | alvo_ocupado | em_cadeia | prova_invalida | sessao_inexistente | \
      alvo_divergente | status_invalido | sem_validade | prazo_vencido | sid_invalido | sid_em_uso | org_divergente | \
      nao_e_sua | ja_encerrada | sem_prova | ja_usada | fora_da_janela) return 0 ;;
  esac
  return 1
}
motivo() {
  local m
  m="$(grep -oE '"motivo": "[a-z_]{1,30}"' "$1" 2>/dev/null | tail -n 1 | sed -E 's/.*: "([a-z_]+)"/\1/')" || m=""
  if ecv_motivo_valido "$m"; then printf '%s\n' "$m"; else printf '?\n'; fi
}
# expirou <arquivo> -> "expirou=N" (N inteiro de até 3 dígitos) ou "?".
expirou() {
  local x
  x="$(grep -oE '^expirou=[0-9]{1,3}$' "$1" 2>/dev/null | tail -n 1)" || x=""
  case "$x" in expirou=[0-9] | expirou=[0-9][0-9] | expirou=[0-9][0-9][0-9]) printf '%s\n' "$x" ;; *) printf '?\n' ;; esac
}
# conta_linha <arquivo> <marcador> -> quantas linhas exatamente iguais ao marcador (0..9), ou "?".
conta_linha() {
  local n
  n="$(grep -cxF -- "$2" "$1" 2>/dev/null)" || n="${n:-0}"
  case "$n" in [0-9]) printf '%s\n' "$n" ;; *) printf '?\n' ;; esac
}
# campos <valor "a|b|c"> -> cada campo reemitido do vocabulário (status, booleano, contagem 0..999); senão "?".
campos() {
  local v="$1" f out="" IFS='|'
  case "$v" in '' | *[!a-z0-9\|]*) printf '?\n'; return 0 ;; esac
  # shellcheck disable=SC2086
  set -- $v
  [ "$#" -ge 1 ] && [ "$#" -le 6 ] || { printf '?\n'; return 0; }
  for f in "$@"; do
    case "$f" in
      pending | active | ended | failed | expired | true | false | t | f) ;;
      [0-9] | [0-9][0-9] | [0-9][0-9][0-9]) ;;
      *) printf '?\n'; return 0 ;;
    esac
    out="${out:+$out|}$f"
  done
  printf '%s\n' "$out"
}
# sqlstate <arquivo de stderr> -> código SQLSTATE (5 caracteres [0-9A-Z]) da 1ª linha de erro, ou "?".
sqlstate() {
  local s
  s="$(grep -oE '(ERROR|ERRO):  [0-9A-Z]{5}$' "$1" 2>/dev/null | head -n 1 | grep -oE '[0-9A-Z]{5}$')" || s=""
  case "$s" in [0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z][0-9A-Z]) printf '%s\n' "$s" ;; *) printf '?\n' ;; esac
}
