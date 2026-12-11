#!/usr/bin/env bash
# Ensaio com dado real (t_7ee27bc3) numa CÓPIA descartável do backup de produção (container sem rede), numa transação
# DESFEITA. Passos: fingerprint inicial (conexão 1) -> BEGIN -> ensaio 'antes' -> CORPO da migration (linhas BEGIN;/
# COMMIT; removidas e contadas: 1 de cada) -> ensaio 'depois' -> ROLLBACK -> fingerprint final em NOVA conexão = inicial.
# Saída: só "chave=valor" (contagens, booleanos, md5). stderr do psql vai para arquivo privado e não é exibido.
# Uso: PSQL="docker exec -i <copia> psql -U supabase_admin -h localhost -d postgres" bash <este>
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL (cópia descartável; nunca produção)}"
case "$PSQL" in *xvvymgurpchhlmbpjbgc*) echo "Recusado: produção"; exit 1 ;; esac
MIG="$RAIZ/supabase/migrations/20270417130000_leads_reativacao_pediu_pessoa_whats.sql"
E="$DIR/leads_reativacao_pediu_pessoa_dado_real.sql"
T=$(mktemp -d); chmod 700 "$T"; trap 'rm -rf "$T"' EXIT
falha() { echo "ENSAIO: FALHOU ($1)"; exit 1; }

FP="SELECT 'fp=' || md5(concat_ws('|',
  md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure)),
  md5(pg_get_functiondef('public.lead_reativo_aviso_texto(uuid)'::regprocedure)),
  (SELECT count(*) FROM public.lead_avisos_corretor),
  (SELECT md5(string_agg(id::text || status || evento || user_id::text, ',' ORDER BY id)) FROM public.lead_avisos_corretor),
  (SELECT count(*) FROM public.notifications),
  (SELECT md5(string_agg(id::text || estado || coalesce(motivo_fim, '-'), ',' ORDER BY id)) FROM public.lead_conversas)));"
fp() { echo "$FP" | $PSQL -X -q -At -v ON_ERROR_STOP=1 > "$T/fp.out" 2> "$T/fp.err" || falha "fingerprint"; [ ! -s "$T/fp.err" ] || falha "fingerprint stderr"; grep -E '^fp=[0-9a-f]{32}$' "$T/fp.out" || falha "fingerprint formato"; }

INI=$(fp)
NB=$(grep -cxE 'BEGIN;' "$MIG"); NC=$(grep -cxE 'COMMIT;' "$MIG")
[ "$NB" = 1 ] && [ "$NC" = 1 ] || falha "migration sem exatamente 1 BEGIN; e 1 COMMIT;"
grep -vxE '(BEGIN|COMMIT);' "$MIG" > "$T/corpo.sql"
! grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START TRANSACTION|END)[[:space:]]*;' "$T/corpo.sql" || falha "sobrou comando de transação no corpo"
{
  echo "BEGIN;"; echo "SET client_min_messages = warning;"
  echo "\\set parte antes"; cat "$E"
  cat "$T/corpo.sql"
  echo "SELECT 'migration.md5_passar=' || md5(pg_get_functiondef('public.lead_ia_passar(uuid,text,text)'::regprocedure));"
  echo "\\set parte depois"; cat "$E"
  echo "ROLLBACK;"
} > "$T/script.sql"
set +e
$PSQL -X -q -At -v ON_ERROR_STOP=1 < "$T/script.sql" > "$T/out" 2> "$T/err"
RC=$?
set -e
[ "$RC" = 0 ] || falha "psql rc=$RC (detalhes suprimidos)"
[ ! -s "$T/err" ] || falha "stderr não vazio (detalhes suprimidos)"
# Toda linha do stdout tem de ser chave=valor seguro (sem espaço livre que possa ser texto de cliente).
! grep -vE '^$|^(antes|depois|migration)\.[a-z0-9_]+=[A-Za-z0-9/_-]+$' "$T/out" > /dev/null || falha "linha fora do formato (não exibida)"
FIM=$(fp)
echo "linhas_begin_removidas=$NB linhas_commit_removidas=$NC"
echo "inicial.$INI"
grep -v '^$' "$T/out"
echo "final_nova_conexao.$FIM"
[ "$INI" = "$FIM" ] || falha "fingerprint final diferente do inicial: a transação não foi desfeita"
grep -qx 'antes.avisos_total=0' "$T/out" || falha "antes: esperado 0 aviso"
grep -qx 'depois.avisos_reativacao_pendentes_para_responsavel=1' "$T/out" || falha "depois: esperado 1 aviso reativacao pendente"
grep -qx 'depois.reservar_devolve=1' "$T/out" || falha "depois: reservar não devolveu o aviso"
grep -qx 'depois.texto_linha2_e_pediu_corretor=true' "$T/out" || falha "depois: texto sem a linha 🙋"
echo "ENSAIO: OK (antes 0 aviso / depois 1 aviso reativacao ao responsável com a linha 🙋 / cópia intacta)"
