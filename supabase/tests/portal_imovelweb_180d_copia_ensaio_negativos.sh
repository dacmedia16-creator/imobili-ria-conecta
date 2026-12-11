#!/usr/bin/env bash
# t_dc641893 (devolução 1 do revisor): regressão da higiene de saída do ensaio em cópia descartável. NUNCA produção.
# Uso: DUMP=<backup .dump> bash supabase/tests/portal_imovelweb_180d_copia_ensaio_negativos.sh
# Roda o portal_imovelweb_180d_copia_ensaio.sh 6 vezes, com um "docker" de mentira à frente no PATH que repassa tudo ao
# docker real e só adultera a consulta auxiliar de information_schema.columns (contagem das colunas novas):
#   normal  -> sem adulteração: rc 0, "ENSAIO: OK" uma vez, nenhum marcador.
#   stdout  -> troca SÓ o stdout dessa consulta por um marcador fictício: rc != 0, marcador em NENHUM canal, sem OK.
#   stderr  -> stdout válido (10) + um NOTICE fictício em stderr: rc != 0, marcador em nenhum canal, sem OK.
#   fragmento -> (devolução 2) stdout válido "10\n" seguido de um fragmento fictício SEM newline, stderr vazio:
#               rc != 0, etapa colunas_novas.linhas, marcador em nenhum canal, sem OK.
#   fragmento_reconciliar -> stdout válido da contagem de reconciliação (restaurador) + fragmento sem newline: rc != 0.
#   fragmento_dado_real   -> stdout válido do roteiro de dado real (publicar) + fragmento sem newline: rc != 0.
# Em todos: nenhum contêiner com max.cartao=t_dc641893 sobra (cópia descartada). Saída: só rótulos e contagens.
set -euo pipefail
umask 077
export LC_ALL=C
: "${DUMP:?}"
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
DOCKER_REAL=$(command -v docker)
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
MARCA=MARCADOR_SINTETICO_NAO_PUBLICAR_$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
mkdir -p "$W/bin"
cat > "$W/bin/docker" <<EOF
#!/usr/bin/env bash
set -euo pipefail
if [[ \$1 == exec && " \$* " == *" -c select count(*) from information_schema.columns where table_schema="* ]]; then
  case "\${INJETAR:-nada}" in
    stdout) printf '%s\n' "$MARCA"; exit 0;;
    stderr) "$DOCKER_REAL" "\$@"; printf 'NOTICE:  %s\n' "$MARCA" >&2; exit 0;;
    fragmento) "$DOCKER_REAL" "\$@"; printf '%s' "$MARCA"; exit 0;;
  esac
fi
# Devolução 2: os outros dois caminhos que publicam saída de consulta sem passar pelo qv.
if [[ \$1 == exec && \${INJETAR:-nada} == fragmento_reconciliar && " \$* " == *" union all select 'portal_collection_runs'"* ]]; then
  "$DOCKER_REAL" "\$@"; printf '%s' "$MARCA"; exit 0
fi
if [[ \$1 == exec && \${INJETAR:-nada} == fragmento_dado_real && " \$* " == *" -v mig_corpo="* ]]; then
  rc=0; "$DOCKER_REAL" "\$@" || rc=\$?; printf '%s' "$MARCA"; exit \$rc
fi
exec "$DOCKER_REAL" "\$@"
EOF
chmod 700 "$W/bin/docker"
sobras() { "$DOCKER_REAL" ps -aq --filter "label=max.cartao=t_dc641893" | wc -l; }
[ "$(sobras)" = 0 ] || { echo "NEGATIVOS: FALHOU etapa=conteiner_previo"; exit 1; }
FALHAS=0
rodar() { local caso=$1 rc=0
  INJETAR=$caso PATH="$W/bin:$PATH" DUMP=$DUMP bash "$RAIZ/supabase/tests/portal_imovelweb_180d_copia_ensaio.sh" \
    > "$W/$caso.out" 2> "$W/$caso.err" || rc=$?
  local marca=0 ok veredito sob
  if grep -qF "$MARCA" "$W/$caso.out" "$W/$caso.err"; then marca=1; fi
  ok=$(grep -cx 'ENSAIO: OK' "$W/$caso.out" || true)
  veredito=$(grep -c '^ENSAIO: ' "$W/$caso.out" || true)
  sob=$(sobras)
  local etapa; etapa=$(sed -n 's/^ENSAIO: FALHOU etapa=\([a-z_.]*\)$/\1/p' "$W/$caso.out" | head -1)
  echo "caso=$caso rc=$rc marcador_em_algum_canal=$marca ensaio_ok=$ok vereditos=$veredito etapa=${etapa:--} conteineres_restantes=$sob"
  if [ "$caso" = nada ]; then
    [ "$rc" = 0 ] && [ "$ok" = 1 ] && [ "$veredito" = 1 ] && [ "$marca" = 0 ] && [ "$sob" = 0 ] && [ ! -s "$W/$caso.err" ] \
      || FALHAS=$((FALHAS + 1))
  else
    [ "$rc" != 0 ] && [ "$ok" = 0 ] && [ "$veredito" = 1 ] && [ "$marca" = 0 ] && [ "$sob" = 0 ] \
      && [ "$etapa" = "${2}" ] || FALHAS=$((FALHAS + 1))
  fi; }
rodar nada
rodar stdout colunas_novas.fora_do_padrao
rodar stderr colunas_novas.stderr
rodar fragmento colunas_novas.linhas
rodar fragmento_reconciliar restaurar
rodar fragmento_dado_real dado_real.saida_fragmento
if [ "$FALHAS" = 0 ]; then echo "NEGATIVOS: OK (6/6)"; exit 0; fi
echo "NEGATIVOS: FALHOU ($FALHAS de 6)"; exit 1
