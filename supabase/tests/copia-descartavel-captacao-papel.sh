#!/usr/bin/env bash
# B1 (cartão t_2f8dfddf): sobe a CÓPIA DESCARTÁVEL da produção do ADM MAX (container Supabase Postgres local, SEM REDE)
# a partir de um dump somente leitura, para a suíte, a concorrência e a simulação com dados reais (BEGIN…ROLLBACK).
# FALHA FECHADO: qualquer erro do pg_restore fora da lista CONHECIDOS, código de saída inesperado, objeto-chave
# ausente, bucket ausente ou função com md5 diferente do lido na produção => sai != 0 e NÃO marca o banco.
# Saída: só contagens e códigos (nenhum dado de cliente).
# Uso: DUMP=/caminho/dump.dump bash supabase/tests/copia-descartavel-captacao-papel.sh
#      MD5_ESPERADO="fn:md5,fn:md5" (opcional; padrão = produção em 08/12/2026)
# Remover no fim: docker rm -f -v b1-pg
set -euo pipefail
: "${DUMP:?defina DUMP (dump .dump somente leitura da produção)}"
[ -s "$DUMP" ] || { echo "ERRO copia: DUMP vazio ou inexistente"; exit 1; }
C=${CONTAINER:-b1-pg}
IMG=public.ecr.aws/supabase/postgres:17.6.1.165
MD5_ESPERADO=${MD5_ESPERADO:-"clicksign_capture_authorize:01326d6f18652383af457405215e5630,clicksign_whatsapp_pendentes:efcb7030ba549020c5c1d78b2e57ffcf,exclusive_aprovar_auto:50b7daac6679a136851101d599d5af43,exclusive_register_document:2b142e479000c160739463ea18a05ef2"}
# Únicos erros tolerados (linha exata). A imagem já traz o schema public.
CONHECIDOS=('ERROR:  schema "public" already exists')
umask 077
# Logs do restore: em LOGDIR (permissão 700) para diagnóstico; nunca são impressos inteiros.
T=${LOGDIR:-$(mktemp -d)}; mkdir -p "$T"; chmod 700 "$T"
falha() { echo "ERRO copia: $*"; exit 1; }

docker rm -f -v "$C" >/dev/null 2>&1 || true
docker run -d --name "$C" --network none --memory 4g -e POSTGRES_PASSWORD=somente-local \
  -v "$(dirname "$DUMP")":/b:ro "$IMG" >/dev/null
OK=0
for _ in $(seq 1 90); do docker exec "$C" pg_isready -U postgres -h localhost >/dev/null 2>&1 && { OK=1; break; }; sleep 2; done
[ "$OK" = 1 ] || falha "Postgres do container não ficou pronto"
sleep 8
P="docker exec -i $C psql -X -U supabase_admin -h localhost -d postgres -q"
B="/b/$(basename "$DUMP")"
# Preparo: papel do definer, schemas auth/storage vêm do dump, academia existe antes.
$P -v ON_ERROR_STOP=1 > "$T/pre.log" 2>&1 <<'SQL' || falha "preparo falhou"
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
docker exec "$C" pg_restore -l "$B" > "$T/toc_all.lst" 2> "$T/toc.err" || falha "pg_restore -l falhou"
grep -v -E ' (ACL|DEFAULT ACL) ' "$T/toc_all.lst" > "$T/toc_noacl.lst"
grep -E '^;| (ACL|DEFAULT ACL) ' "$T/toc_all.lst" > "$T/toc_acl.lst"
docker cp "$T/toc_noacl.lst" "$C:/tmp/toc_noacl.lst"; docker cp "$T/toc_acl.lst" "$C:/tmp/toc_acl.lst"
rodar() { # $1 = nome do passo; resto = argumentos do pg_restore. Logs ficam privados.
  local n=$1; shift
  local -a sts
  set +e
  docker exec "$C" pg_restore "$@" -f - "$B" 2> "$T/$n.pgr" | $P -v ON_ERROR_STOP=0 > "$T/$n.log" 2>&1
  sts=("${PIPESTATUS[@]}")
  set -e
  [ "${sts[0]}" = 0 ] && [ "${sts[1]}" = 0 ] || { echo "ERRO copia: restore $n rc=${sts[0]}/${sts[1]}"; return 1; }
  [ ! -s "$T/$n.pgr" ] || { echo "ERRO copia: restore $n stderr não esperado"; return 1; }
}
rodar schema --section=pre-data -L /tmp/toc_noacl.lst || falha "schema"
$P -v ON_ERROR_STOP=1 > "$T/acl_reset.log" 2>&1 <<'SQL' || falha "acl_reset falhou"
UPDATE pg_catalog.pg_class SET relacl = NULL WHERE relnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
UPDATE pg_catalog.pg_proc SET proacl = NULL WHERE pronamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace)
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=pg_proc.oid AND d.deptype='e');
UPDATE pg_catalog.pg_attribute SET attacl = NULL WHERE attrelid IN (SELECT oid FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'auth'::regnamespace,'storage'::regnamespace));
UPDATE pg_catalog.pg_type SET typacl = NULL WHERE typnamespace = 'public'::regnamespace;
DELETE FROM pg_catalog.pg_default_acl WHERE defaclnamespace IN ('public'::regnamespace, 'auth'::regnamespace, 'storage'::regnamespace);
SQL
rodar acl -L /tmp/toc_acl.lst || falha "acl"
rodar dados --data-only --disable-triggers -L /tmp/toc_noacl.lst || falha "dados"
rodar post --section=post-data -L /tmp/toc_noacl.lst || falha "post"
N=0
for f in schema acl dados post; do
  while IFS= read -r L; do
    [ -z "$L" ] && continue
    TOL=0; for K in "${CONHECIDOS[@]}"; do [ "$L" = "$K" ] && TOL=1; done
    [ "$TOL" = 1 ] || falha "erro não autorizado no passo $f (detalhes suprimidos)"
    N=$((N + 1))
  done < <(grep -E 'ERROR|FATAL' "$T/$f.log" || true)
done
[ "$N" -le 1 ] || falha "conflitos conhecidos acima do esperado ($N)"
# Papéis de grupo iguais aos da produção (pg_auth_members lido em 08/12/2026): o dono das funções DEFINER herda
# authenticated (acesso a auth.uid()) e o postgres administra mt_1b_definer (é quem roda as migrations).
$P -v ON_ERROR_STOP=1 > /dev/null 2>&1 <<'SQL' || falha "papéis de grupo"
GRANT authenticated TO mt_1b_definer WITH INHERIT TRUE, SET FALSE;
GRANT mt_1b_definer TO postgres WITH ADMIN OPTION, INHERIT TRUE, SET TRUE;
SQL
$P -v ON_ERROR_STOP=1 > /dev/null 2>&1 <<'SQL' || falha "publicação realtime"
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF; END $$;
SQL
# Conferência positiva: objetos, bucket, dados e md5 das funções = produção.
CHK=$(echo "SELECT (to_regclass('public.exclusive_captures') IS NOT NULL
  AND to_regclass('public.clicksign_envelopes') IS NOT NULL AND to_regclass('public.clicksign_whatsapp_fila') IS NOT NULL
  AND EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'exclusive-captures')
  AND (SELECT count(*) FROM public.exclusive_captures) > 0 AND (SELECT count(*) FROM storage.objects) > 0
  AND (SELECT count(*) FROM auth.users) > 0
  AND pg_has_role('mt_1b_definer', 'authenticated', 'USAGE') AND pg_has_role('postgres', 'mt_1b_definer', 'SET'))::text || '|' ||
  (SELECT string_agg(p.proname || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.proname) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('exclusive_register_document', 'exclusive_aprovar_auto',
      'clicksign_whatsapp_pendentes', 'clicksign_capture_authorize'));" | $P -At -v ON_ERROR_STOP=1 2>/dev/null) || falha "conferência"
[ "${CHK%%|*}" = "true" ] || falha "cópia incompleta (tabela, bucket ou dados ausentes)"
[ "${CHK#*|}" = "$MD5_ESPERADO" ] || falha "md5 das funções diferente da produção esperada"
echo "ALTER DATABASE postgres SET max.banco_descartavel = 'sim';" | $P -v ON_ERROR_STOP=1 >/dev/null 2>&1 || falha "marca"
echo "COPIA OK: container=$C sem_rede=sim conflitos_conhecidos=$N md5_producao=ok bucket=ok"
