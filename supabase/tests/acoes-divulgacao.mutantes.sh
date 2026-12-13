#!/usr/bin/env bash
# Prova de que a suíte acoes-divulgacao.sql FALHA DE VERDADE (t_e807de10). Cada mutante altera uma cópia temporária
# da migration/rollback (ou acrescenta uma política aberta) e roda o MESMO runner do kit; o mutante só "morre" se o
# runner sair com código ≠ 0 e sem "RESULTADO: OK". Controle: arquivos originais = rc 0 e 25/25.
# Uso: PSQL_BASE="docker exec -i pg-<cartão> psql -U supabase_admin -d postgres" bash supabase/tests/acoes-divulgacao.mutantes.sh
# Banco local descartável; nada fica gravado (o runner desfaz tudo).
set -euo pipefail
export LC_ALL=C
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_BASE:?defina PSQL_BASE (banco local descartável; nunca produção)}"
KIT="${KIT:-/data/hermes-workspaces/max-tecnologia/fabrica/kit-testes/runner-sql.sh}"
MIG="$RAIZ/supabase/migrations/20270425120000_feedback_acoes_divulgacao.sql"
RB="$RAIZ/supabase/rollback/20270425120000_feedback_acoes_divulgacao.sql"
T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT

# rodar <nome> <migration> <rollback> [extra.sql]  -> imprime "rc=<n> <última linha>"
rodar() {
  local nome="$1" m="$2" r="$3" extra="${4:-}" rc=0
  local args=("$DIR/acoes-divulgacao.montagem.sql" "$m")
  [ -n "$extra" ] && args+=("$extra")
  PSQL="$PSQL_BASE -v mig64=$(base64 -w0 "$m") -v rb64=$(base64 -w0 "$r")" bash "$KIT" \
    "$DIR/acoes-divulgacao.sql" 25 "$DIR/acoes-divulgacao.catalogo.txt" "${args[@]}" >"$T/out" 2>&1 || rc=$?
  echo "$rc" >"$T/rc.$nome"
  printf '%-34s rc=%s  %s  falhas=%s\n' "$nome" "$rc" "$(tail -n 1 "$T/out")" \
    "$(grep -c '^FALHA ' "$T/out" || [ $? -eq 1 ])"
}
# sub <origem> <destino> <sed-expr>: aplica a troca e exige que ela tenha mudado o arquivo.
sub() { sed -E "$3" "$1" >"$2"; if cmp -s "$1" "$2"; then echo "mutante sem efeito: $3" >&2; exit 1; fi; }

mkdir -p "$T/m"
rodar controle "$MIG" "$RB"

sub "$MIG" "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "s/'rede',//"
rodar m1_sem_rede "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "$RB"

sub "$MIG" "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "s/BETWEEN 1 AND 60/BETWEEN 1 AND 61/"
rodar m2_qual_61 "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "$RB"

sub "$MIG" "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "s/<= 200/<= 201/"
rodar m3_obs_201 "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "$RB"

sub "$MIG" "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "s/canal <> 'outro' OR canal_descricao IS NOT NULL/true/"
rodar m4_outro_sem_qual "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "$RB"

sub "$MIG" "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "s/'outro'\)\),/'outro','tiktok')),/"
rodar m5_canal_extra "$T/m/20270425120000_feedback_acoes_divulgacao.sql" "$RB"

sub "$RB" "$T/m/rb.sql" "s/IF _tipo_novo > 0 OR _texto > 0 THEN/IF false THEN/"
rodar m6_rollback_sem_recusa "$MIG" "$T/m/rb.sql"

sub "$RB" "$T/m/rb.sql" "s/OR _texto > 0 //"
rodar m7_rollback_ignora_texto "$MIG" "$T/m/rb.sql"

sub "$RB" "$T/m/rb.sql" "s/^  DROP COLUMN IF EXISTS observacao;/  DROP COLUMN IF EXISTS canal_descricao;/; s/^  DROP COLUMN IF EXISTS canal_descricao,/  ADD COLUMN IF NOT EXISTS zz int,/"
rodar m8_rollback_deixa_coluna "$MIG" "$T/m/rb.sql"

sub "$RB" "$T/m/rb.sql" "s/CHECK \(canal IN \('meta', 'google', 'outro'\)\)/CHECK (canal IN ('meta', 'google', 'outro', 'placa'))/"
rodar m9_rollback_check_largo "$MIG" "$T/m/rb.sql"

printf '%s\n' "CREATE POLICY zz_mutante_aberta ON public.listing_paid_traffic_entries FOR ALL TO authenticated USING (true) WITH CHECK (true);" \
  "DROP POLICY org_isolation ON public.listing_paid_traffic_entries;" >"$T/m/abre.sql"
rodar m10_rls_aberta "$MIG" "$RB" "$T/m/abre.sql"

printf '%s\n' "DROP POLICY usuario_ativo ON public.listing_paid_traffic_entries;" \
  "DROP POLICY listing_paid_traffic_responsavel ON public.listing_paid_traffic_entries;" \
  "CREATE POLICY zz_mutante_org ON public.listing_paid_traffic_entries FOR ALL TO authenticated USING (true) WITH CHECK (true);" >"$T/m/org.sql"
rodar m11_so_org "$MIG" "$RB" "$T/m/org.sql"

# Sem login (anon real): GRANT indevido a anon; e GRANT + política aberta a anon (leitura e escrita de fato).
printf '%s\n' "GRANT SELECT, INSERT, UPDATE ON public.listing_paid_traffic_entries TO anon;" >"$T/m/anon_grant.sql"
rodar m12_anon_grant "$MIG" "$RB" "$T/m/anon_grant.sql"
printf '%s\n' "GRANT SELECT, INSERT, UPDATE ON public.listing_paid_traffic_entries TO anon;" \
  "CREATE POLICY zz_mutante_anon ON public.listing_paid_traffic_entries FOR ALL TO anon USING (true) WITH CHECK (true);" >"$T/m/anon_aberto.sql"
rodar m13_anon_aberto "$MIG" "$RB" "$T/m/anon_aberto.sql"

vivos=0
[ "$(cat "$T/rc.controle")" = 0 ] || { echo "CONTROLE FALHOU"; exit 1; }
for f in "$T"/rc.m*; do [ "$(cat "$f")" != 0 ] || { echo "MUTANTE VIVO: $(basename "$f" | cut -c4-)"; vivos=$((vivos + 1)); }; done
n=$(ls "$T"/rc.m* | wc -l)
echo "mutantes mortos: $((n - vivos))/$n; controle rc=0"
[ "$vivos" -eq 0 ]
