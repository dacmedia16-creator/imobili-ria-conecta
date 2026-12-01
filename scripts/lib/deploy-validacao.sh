# shellcheck shell=bash
# Validação pós-publicação do deploy:safe (t_a5fbac60). Carregado por scripts/deploy-safe.sh.
#
# Por quê: logo depois do deploy, a Cloudflare alterna por ~50 s entre a versão nova e a antiga.
# Nesse intervalo, pedaços (chunks) da versão nova dão 404 na antiga e o smoke reprovava uma versão
# saudável, gerando rollback falso (3 vezes em 01/12/2026). Por isso:
#   1. antes do smoke, espera o domínio entregar o index-*.js do build recém-publicado em N leituras seguidas;
#      se o limite estourar, a validação falha (e o deploy-safe faz o rollback de sempre);
#   2. se o smoke reprovar, repete uma única vez após ~60 s; reprovando de novo, falha (rollback).
# Quem chama precisa definir smoke_test e smoke_logado. Nada aqui publica ou reverte.

PROPAGACAO_LIMITE_S="${PROPAGACAO_LIMITE_S:-180}"
PROPAGACAO_LEITURAS="${PROPAGACAO_LEITURAS:-5}"
PROPAGACAO_INTERVALO_S="${PROPAGACAO_INTERVALO_S:-2}"
SMOKE_REPETIR_APOS_S="${SMOKE_REPETIR_APOS_S:-60}"

log_validacao() {
  echo "[validação $(date -u +%H:%M:%S)] $*" >&2
}

# Nome do arquivo de entrada (index-<hash>.js) do build. Exige exatamente um.
entrada_do_build() {
  local dir="$1" arquivos
  arquivos="$(find "${dir}/assets" -maxdepth 1 -type f -name 'index-*.js' -printf '%f\n' 2>/dev/null | sort)"
  if [[ -z "${arquivos}" || "$(printf '%s\n' "${arquivos}" | wc -l)" -ne 1 ]]; then
    echo "DEPLOY BLOQUEADO: esperava exatamente 1 index-*.js em ${dir}/assets, achei: ${arquivos:-nenhum}." >&2
    return 1
  fi
  printf '%s' "${arquivos}"
}

# 0 se a página inicial servida agora referencia a entrada nova.
versao_nova_no_ar() {
  local url="$1" entrada="$2" html
  # O HTML do app traz bytes nulos (streaming do SSR); tr remove para o bash não reclamar. pipefail mantém o erro do curl.
  html="$(set -o pipefail; curl --noproxy '*' --fail --silent --location --max-time 15 \
    -H 'cache-control: no-cache' "${url}/?deploy_check=$(date +%s%N)" 2>/dev/null | tr -d '\000')" || return 1
  grep -qF -- "/assets/${entrada}" <<<"${html}"
}

# Espera N leituras seguidas com a entrada nova, dentro do limite. Qualquer leitura antiga ou com erro zera a contagem.
esperar_versao_nova() {
  local url="$1" entrada="$2" seguidas=0 leituras=0 inicio=${SECONDS}
  log_validacao "Esperando a versão nova (${entrada}) se espalhar: ${PROPAGACAO_LEITURAS} leituras seguidas, limite ${PROPAGACAO_LIMITE_S}s."
  while (( SECONDS - inicio <= PROPAGACAO_LIMITE_S )); do
    leituras=$((leituras + 1))
    if versao_nova_no_ar "${url}" "${entrada}"; then
      seguidas=$((seguidas + 1))
      if (( seguidas >= PROPAGACAO_LEITURAS )); then
        log_validacao "Versão nova no ar em ${PROPAGACAO_LEITURAS} leituras seguidas após $((SECONDS - inicio))s (${leituras} leituras no total)."
        return 0
      fi
    else
      if (( seguidas > 0 )); then
        log_validacao "Leitura ${leituras}: ainda veio a versão antiga (ou erro); recomeçando a contagem."
      fi
      seguidas=0
    fi
    sleep "${PROPAGACAO_INTERVALO_S}"
  done
  log_validacao "A versão nova não se espalhou em ${PROPAGACAO_LIMITE_S}s (${leituras} leituras, última sequência ${seguidas})."
  return 1
}

rodada_smoke() {
  smoke_test && smoke_logado
}

# Espera a propagação e roda o smoke (com 1 repetição). 0 = aprovado; 1 = quem chama deve reverter.
validar_producao() {
  local url="$1" entrada="$2"
  esperar_versao_nova "${url}" "${entrada}" || return 1
  log_validacao "Smoke: 1ª rodada."
  if rodada_smoke; then
    return 0
  fi
  log_validacao "Smoke reprovou na 1ª rodada; repetindo uma vez em ${SMOKE_REPETIR_APOS_S}s antes de reverter."
  sleep "${SMOKE_REPETIR_APOS_S}"
  log_validacao "Smoke: 2ª rodada (última)."
  if rodada_smoke; then
    log_validacao "Smoke aprovou na 2ª rodada."
    return 0
  fi
  log_validacao "Smoke reprovou também na 2ª rodada."
  return 1
}
