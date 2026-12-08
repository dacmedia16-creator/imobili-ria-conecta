#!/usr/bin/env bash
# B1 (cartão t_2f8dfddf): sobe a CÓPIA DESCARTÁVEL da produção do ADM MAX (container Supabase Postgres local, SEM REDE)
# a partir de um dump somente leitura, para a suíte, a concorrência e a simulação com dados reais (BEGIN…ROLLBACK).
# FALHA FECHADO: qualquer erro do pg_restore fora da lista CONHECIDOS, código de saída inesperado, objeto-chave
# ausente, bucket ausente ou função com md5 diferente do lido na produção => sai != 0 e NÃO marca o banco.
# Saída: só contagens e códigos (nenhum dado de cliente).
# Rodada 5: TODA chamada reportável ao cliente (docker/psql/pg_restore) passa por uma fronteira privada: stdout e stderr
# vão para arquivos em LOGDIR (700) e nunca são impressos. rc != 0, qualquer stderr ou stdout inesperado => rc=1 e só a
# mensagem fixa "ERRO copia: cliente falhou no ponto '<ponto>' (detalhes suprimidos)". No restore, o psql roda com
# ON_ERROR_STOP=0 e o stderr dele fica separado: cada linha tem de ser EXATAMENTE um aviso esperado (CONHECIDOS);
# qualquer outra => falha real de restauração. NOTICEs são silenciados na sessão (PGOPTIONS client_min_messages=warning).
# Uso: DUMP=/caminho/dump.dump bash supabase/tests/copia-descartavel-captacao-papel.sh
#      MD5_ESPERADO="fn:md5,fn:md5" (opcional; padrão = produção em 08/12/2026)
#      DOCKER=... (opcional; só o teste de privacidade troca por um cliente simulado)
# Remover no fim: docker rm -f -v b1-pg
set -euo pipefail
: "${DUMP:?defina DUMP (dump .dump somente leitura da produção)}"
[ -s "$DUMP" ] || { echo "ERRO copia: DUMP vazio ou inexistente"; exit 1; }
read -r -a D <<< "${DOCKER:-docker}"
C=${CONTAINER:-b1-pg}
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
MD5_ESPERADO=${MD5_ESPERADO:-"clicksign_capture_authorize:01326d6f18652383af457405215e5630,clicksign_whatsapp_pendentes:efcb7030ba549020c5c1d78b2e57ffcf,exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_register_document:2b142e479000c160739463ea18a05ef2"}
# Únicos erros tolerados no restore (linha exata do stderr do psql). A imagem já traz o schema public.
CONHECIDOS=('ERROR:  schema "public" already exists')
umask 077
# Logs: em LOGDIR (permissão 700) para diagnóstico local; nunca são impressos.
T=${LOGDIR:-$(mktemp -d)}; mkdir -p "$T"; chmod 700 "$T"
falha() { echo "ERRO copia: $*"; exit 1; }
cai() { falha "cliente falhou no ponto '$1' (detalhes suprimidos)"; }
# cx <ponto> <vazio|saida> cmd...  vazio = o stdout tem de ser vazio; saida = o stdout fica em "$T/cx-<ponto>.out" e o
# chamador confere o formato antes de usar. Sempre: rc != 0 ou stderr não vazio => falha fixa.
cx() {
  local ponto=$1 modo=$2 rc f
  shift 2
  f=$T/cx-${ponto// /_}
  set +e
  "$@" > "$f.out" 2> "$f.err"
  rc=$?
  set -e
  if [ "$rc" != 0 ] || [ -s "$f.err" ] || { [ "$modo" = vazio ] && [ -s "$f.out" ]; }; then cai "$ponto"; fi
}

"${D[@]}" rm -f -v "$C" > /dev/null 2>&1 || true # container ausente é o caso normal; nada é impresso
cx container saida "${D[@]}" run -d -q --name "$C" --network none --memory 4g -e POSTGRES_PASSWORD=somente-local \
  -v "$(dirname "$DUMP")":/b:ro "$IMG"
grep -qxE '[0-9a-f]{64}' "$T/cx-container.out" || cai container
OK=0
for _ in $(seq 1 90); do "${D[@]}" exec "$C" pg_isready -U postgres -h localhost > /dev/null 2>&1 && { OK=1; break; }; sleep 2; done
[ "$OK" = 1 ] || falha "Postgres do container não ficou pronto"
sleep "${ESPERA_PRONTO:-8}"
P=("${D[@]}" exec -i -e "PGOPTIONS=-c client_min_messages=warning" "$C" psql -X -U supabase_admin -h localhost -d postgres -q)
B="/b/$(basename "$DUMP")"
# Preparo: papel do definer, schemas auth/storage vêm do dump, academia existe antes.
cx preparo vazio "${P[@]}" -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mt_1b_definer') THEN CREATE ROLE mt_1b_definer NOLOGIN; END IF; END $$;
DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS storage CASCADE;
CREATE SCHEMA IF NOT EXISTS academia;
-- O dump só traz public/auth/storage; 4 políticas do storage (bucket da Academia) chamam estas 2 funções. Esboços que
-- NEGAM (false/NULL): as políticas são criadas fechadas e não tocam o bucket exclusive-captures.
CREATE OR REPLACE FUNCTION academia.is_platform() RETURNS boolean LANGUAGE sql STABLE AS 'SELECT false';
CREATE OR REPLACE FUNCTION academia.current_org() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
SQL
cx toc saida "${D[@]}" exec "$C" pg_restore -l "$B"
# TOC: só comentários ";…" ou entradas "<n>; <n> <n> …"; qualquer outra linha (ou TOC vazio) => falha sem ecoar.
[ "$(awk 'NF && !/^;/ && !/^[0-9]+; [0-9]+ [0-9]+ / {n++} END {print n+0}' "$T/cx-toc.out")" = 0 ] || cai toc
grep -qE '^[0-9]+; ' "$T/cx-toc.out" || cai toc
grep -v -E ' (ACL|DEFAULT ACL) ' "$T/cx-toc.out" > "$T/toc_noacl.lst" || true
grep -E '^;| (ACL|DEFAULT ACL) ' "$T/cx-toc.out" > "$T/toc_acl.lst" || true
cx "cp toc_noacl" vazio "${D[@]}" cp -q "$T/toc_noacl.lst" "$C:/tmp/toc_noacl.lst"
cx "cp toc_acl" vazio "${D[@]}" cp -q "$T/toc_acl.lst" "$C:/tmp/toc_acl.lst"
N=0
rodar() { # $1 = nome do passo; resto = argumentos do pg_restore. Logs ficam privados.
  local n=$1 L K TOL
  shift
  local -a sts
  set +e
  # -o /dev/null: resultados das consultas do restore (set_config/setval) não vão ao stdout; o stdout tem de ficar vazio.
  "${D[@]}" exec "$C" pg_restore "$@" -f - "$B" 2> "$T/$n.pgr" \
    | "${P[@]}" -v ON_ERROR_STOP=0 -o /dev/null > "$T/$n.log" 2> "$T/$n.err"
  sts=("${PIPESTATUS[@]}")
  set -e
  { [ "${sts[0]}" = 0 ] && [ ! -s "$T/$n.pgr" ]; } || cai "restore $n"
  [ "${sts[1]}" = 0 ] || cai "psql $n"
  # stderr do psql: só avisos esperados (linha exata); erro/aviso no stdout também derruba.
  # Rodada 6: "|| [ -n "$L" ]" processa também o fragmento final SEM newline (antes o read o descartava no EOF e um
  # diagnóstico com rc=0 passava). Fragmento fora da lista CONHECIDOS => falha, sem marca final nem COPIA OK.
  while IFS= read -r L || [ -n "$L" ]; do
    [ -z "$L" ] && continue
    TOL=0
    for K in "${CONHECIDOS[@]}"; do [ "$L" = "$K" ] && TOL=1; done
    [ "$TOL" = 1 ] || cai "psql $n"
    N=$((N + 1))
  done < "$T/$n.err"
  [ ! -s "$T/$n.log" ] || cai "psql $n"
}
rodar schema --section=pre-data -L /tmp/toc_noacl.lst
cx acl_reset vazio "${P[@]}" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE pg_catalog.pg_class SET relacl = NULL WHERE relnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
UPDATE pg_catalog.pg_proc SET proacl = NULL WHERE pronamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=pg_proc.oid AND d.deptype='e');
UPDATE pg_catalog.pg_attribute SET attacl = NULL WHERE attrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'auth'::regnamespace,'storage'::regnamespace));
UPDATE pg_catalog.pg_type SET typacl = NULL WHERE typnamespace = 'public'::regnamespace;
DELETE FROM pg_catalog.pg_default_acl WHERE defaclnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
SQL
rodar acl -L /tmp/toc_acl.lst
rodar dados --data-only --disable-triggers -L /tmp/toc_noacl.lst
rodar post --section=post-data -L /tmp/toc_noacl.lst
[ "$N" -le 1 ] || falha "conflitos conhecidos acima do esperado ($N)"
# Papéis de grupo iguais aos da produção (pg_auth_members lido em 08/12/2026): o dono das funções DEFINER herda
# authenticated (acesso a auth.uid()) e o postgres administra mt_1b_definer (é quem roda as migrations).
cx papeis vazio "${P[@]}" -v ON_ERROR_STOP=1 <<'SQL'
GRANT authenticated TO mt_1b_definer WITH INHERIT TRUE, SET FALSE;
GRANT mt_1b_definer TO postgres WITH ADMIN OPTION, INHERIT TRUE, SET TRUE;
SQL
cx publicacao vazio "${P[@]}" -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF; END $$;
SQL
# Conferência positiva: objetos, bucket, dados e md5 das funções = produção.
cx conferencia saida "${P[@]}" -At -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'CHK ' || (to_regclass('public.exclusive_captures') IS NOT NULL
  AND to_regclass('public.clicksign_envelopes') IS NOT NULL AND to_regclass('public.clicksign_whatsapp_fila') IS NOT NULL
  AND EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'exclusive-captures')
  AND (SELECT count(*) FROM public.exclusive_captures) > 0 AND (SELECT count(*) FROM storage.objects) > 0
  AND (SELECT count(*) FROM auth.users) > 0
  AND pg_has_role('mt_1b_definer', 'authenticated', 'USAGE') AND pg_has_role('postgres', 'mt_1b_definer', 'SET'))::text || '|' ||
  (SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_register_document', 'exclusive_aprovar_auto',
      'clicksign_whatsapp_pendentes', 'clicksign_capture_authorize'));
SQL
# Exatamente 1 linha "CHK <bool>|<md5s>"; qualquer outra coisa => falha sem ecoar.
grep -qxE 'CHK (true|false)\|[a-z_:0-9,]*' "$T/cx-conferencia.out" \
  && [ "$(awk 'NF {n++} END {print n+0}' "$T/cx-conferencia.out")" = 1 ] || cai conferencia
CHK=$(awk 'NF' "$T/cx-conferencia.out")
[ "${CHK%%|*}" = "CHK true" ] || falha "cópia incompleta (tabela, bucket ou dados ausentes)"
[ "${CHK#*|}" = "$MD5_ESPERADO" ] || falha "md5 das funções diferente da produção esperada"
cx "marca final" vazio "${P[@]}" -v ON_ERROR_STOP=1 -c "ALTER DATABASE postgres SET max.banco_descartavel = 'sim';"
echo "COPIA OK: container=$C sem_rede=sim conflitos_conhecidos=$N md5_producao=ok bucket=ok"
