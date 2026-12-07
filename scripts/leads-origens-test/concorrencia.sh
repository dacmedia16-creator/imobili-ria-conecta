#!/usr/bin/env bash
# S5 da Cliquei Mudei (t_9da5244f, SPEC t_44f532fc §9/§10): CONCORRÊNCIA REAL. Duas sessões/transações do Postgres
# recebem o MESMO originLeadId ao mesmo tempo. Tem de sair exatamente 1 lead, 1 resultado 'ok' + 1 'duplicado'
# (nessa ordem quando a sessão 1 pega a trava primeiro) e no máximo 1 aviso WhatsApp na fila.
# Precisa de dados GRAVADOS (COMMIT) visíveis às duas sessões, por isso NÃO roda na homologação: só no banco
# descartável de banco-descartavel.sh (container sem rede, só schema de produção, dados fictícios). Recusa qualquer
# banco sem a marca max.banco_descartavel=sim.
# Uso: PSQL_CONC="docker exec -i leads-conc-pg psql -U supabase_admin -d postgres" bash scripts/leads-origens-test/concorrencia.sh
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL_CONC:?defina PSQL_CONC (psql do banco DESCARTÁVEL lendo SQL do stdin)}"
MIG3="$RAIZ/supabase/migrations/20270303120000_leads_cliqueimudei.sql"
ESPERADOS_CONC=${ESPERADOS_CONC:-14}
TMPD=$(mktemp -d)
q() { $PSQL_CONC -X -q -At -v ON_ERROR_STOP=1; }
sem_tx() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);[[:space:]]*$' "$1"; }
RES=()
ok() { if [ "$2" = "t" ]; then RES+=("OK   $1 [$3]"); else RES+=("FAIL $1 [$3]"); fi; }

[ "$(echo "SELECT current_setting('max.banco_descartavel', true);" | q)" = "sim" ] \
  || { echo "ERRO: banco sem a marca max.banco_descartavel=sim — recusado (nunca rodar fora do banco descartável)"; exit 1; }
[ "$(echo "SELECT count(*) FROM public.organizations WHERE id = 'a2c00000-0000-4000-8000-0000000000a0';" | q)" = "0" ] \
  || { echo "ERRO: fixture já existe; recrie o banco descartável (banco-descartavel.sh)"; exit 1; }

A="a2c00000-0000-4000-8000-0000000000a0"
TOK="cmA_$(printf 'm%.0s' $(seq 1 40))"
# Fixture fictícia GRAVADA (base.sql da suíte) + migration da Cliquei Mudei + link da Cliquei Mudei e aviso WhatsApp ligados.
{
  echo "BEGIN;"
  cat "$DIR/base.sql"
  sem_tx "$MIG3"
  echo "INSERT INTO public.lead_origens (organization_id, origem, token_hash, token_em, desde)
        VALUES ('$A', 'cliqueimudei', encode(extensions.digest('$TOK', 'sha256'), 'hex'), now(), now())
        ON CONFLICT (organization_id, origem) DO UPDATE SET token_hash = EXCLUDED.token_hash, token_em = now();"
  echo "UPDATE public.lead_config SET portal_aviso_whats = true WHERE organization_id = '$A';"
  echo "COMMIT;"
} | q > "$TMPD/fixture.log" 2>&1 || { grep -v NOTICE "$TMPD/fixture.log"; echo "ERRO: fixture/migration"; exit 1; }
ok "S5c base: receptor criado e link gravado (dados fictícios, banco descartável)" \
  "$(echo "SELECT to_regprocedure('public.lead_cliqueimudei_receber(text,jsonb)') IS NOT NULL AND EXISTS (SELECT 1 FROM public.lead_origens WHERE organization_id = '$A' AND origem = 'cliqueimudei' AND token_hash IS NOT NULL);" | q)" ok

payload() { # $1 originLeadId, $2 ordem (a = manual, b = chaves invertidas)
  if [ "$2" = a ]; then echo "{\"leadOrigin\":\"Leads4Sales\",\"originLeadId\":\"$1\",\"name\":\"Cliente Ficticio Conc\",\"ddd\":\"15\",\"phone\":\"900031$3\",\"clientListingId\":\"IMOB-CONC\"}"
  else echo "{\"clientListingId\":\"IMOB-CONC\",\"phone\":\"900031$3\",\"ddd\":\"15\",\"name\":\"Cliente Ficticio Conc\",\"originLeadId\":\"$1\"}"; fi
}
espera() { # espera até a consulta $1 devolver t (máx. ~15 s)
  for _ in $(seq 1 150); do [ "$(echo "$1" | q)" = "t" ] && return 0; sleep 0.1; done; return 1
}
sessao() { # $1 nome, $2 SQL antes, $3 payload, $4 SQL depois (na MESMA transação, antes do COMMIT)
  { echo "SET application_name = '$1';"; echo "BEGIN;"; echo "$2"
    echo "SELECT public.lead_cliqueimudei_receber('$TOK', '$3'::jsonb)->>'r';"; echo "$4"; echo "COMMIT;"; } \
    | q > "$TMPD/$1.out" 2>&1
}
ESPERANDO="SELECT count(*) FROM pg_stat_activity WHERE application_name = '%s' AND wait_event_type = 'Lock' AND wait_event = 'advisory'"
# shellcheck disable=SC2059
contas() { # leads, avisos, recebimentos ok/duplicado do originLeadId/telefone $1/$2
  echo "SELECT (SELECT count(*) FROM public.leads WHERE organization_id = '$A' AND origem = 'cliqueimudei' AND externo_id = '$1')
    || '|' || (SELECT count(*) FROM public.lead_avisos_corretor v JOIN public.leads l ON l.id = v.lead_id WHERE l.organization_id = '$A' AND l.externo_id = '$1' AND v.evento = 'portal')
    || '|' || (SELECT count(*) FROM public.leads WHERE organization_id = '$A' AND telefone = '15900031$2');" | q
}

# C1 — PORTÃO: as duas sessões abrem a transação e ficam presas no mesmo portão; o portão abre e as duas chamam o
# receptor no mesmo instante (uma com as chaves do JSON em outra ordem). O portão é uma trava exclusiva de sessão
# (5050501) segurada por uma 3ª conexão; as sessões pedem a mesma trava compartilhada e esperam; derrubar a 3ª conexão
# solta as duas ao mesmo tempo.
echo "SET application_name = 'cm_portao_hold'; SELECT pg_advisory_lock(5050501); SELECT pg_sleep(600);" | q > /dev/null 2>&1 &
PORTAO=$!
espera "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = 5050501 AND granted)" || { echo "ERRO: portão"; exit 1; }
sessao cm_c1_s1 "SELECT pg_advisory_xact_lock_shared(5050501);" "$(payload L4S-CONC-1 a 01)" "" & P1=$!
sessao cm_c1_s2 "SELECT pg_advisory_xact_lock_shared(5050501);" "$(payload L4S-CONC-1 b 01)" "" & P2=$!
if espera "SELECT (SELECT count(*) FROM pg_stat_activity WHERE application_name IN ('cm_c1_s1', 'cm_c1_s2') AND wait_event_type = 'Lock' AND wait_event = 'advisory') = 2"; then JUNTAS=t; else JUNTAS=f; fi
ok "S5c C1: as 2 sessões estavam abertas e presas juntas no portão antes de chamar o receptor" "$JUNTAS" "2 sessões"
echo "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'cm_portao_hold';" | q > /dev/null
wait $PORTAO 2>/dev/null || true
wait $P1; wait $P2
R1=$(grep -E '^(ok|duplicado|juntado|token|invalido|limite|modulo|sem_contato)$' "$TMPD/cm_c1_s1.out" || echo erro)
R2=$(grep -E '^(ok|duplicado|juntado|token|invalido|limite|modulo|sem_contato)$' "$TMPD/cm_c1_s2.out" || echo erro)
PAR=$(printf '%s\n%s\n' "$R1" "$R2" | sort | paste -sd, -)
ok "S5c C1: resultados = exatamente 1 ok + 1 duplicado (sem erro, sem juntado)" "$([ "$PAR" = "duplicado,ok" ] && echo t || echo f)" "$PAR"
IFS='|' read -r NL NA NT <<< "$(contas L4S-CONC-1 01)"
ok "S5c C1: exatamente 1 lead com o originLeadId" "$([ "$NL" = 1 ] && echo t || echo f)" "$NL"
ok "S5c C1: no máximo 1 aviso WhatsApp portal (aviso ligado: exatamente 1)" "$([ "$NA" = 1 ] && echo t || echo f)" "$NA"
ok "S5c C1: 1 lead com o telefone (nenhum lead duplicado por outro caminho)" "$([ "$NT" = 1 ] && echo t || echo f)" "$NT"

# C2 — DETERMINÍSTICO: a sessão 1 grava o lead e segura a transação aberta (sem COMMIT); a sessão 2 chega com o mesmo
# originLeadId e TEM de ficar parada na trava por imobiliária (wait_event advisory) até a 1 terminar -> 'duplicado'.
sessao cm_c2_s1 "" "$(payload L4S-CONC-2 a 02)" "SELECT pg_sleep(3);" & P1=$!
espera "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'cm_c2_s1' AND query LIKE '%pg_sleep%' AND state = 'active')" \
  && S1SEGURA=t || S1SEGURA=f
ok "S5c C2: sessão 1 já recebeu e segura a transação aberta" "$S1SEGURA" "pg_sleep"
VIA1=$(echo "SELECT count(*) FROM public.leads WHERE externo_id = 'L4S-CONC-2';" | q)
ok "S5c C2: lead da sessão 1 ainda invisível às outras sessões (sem COMMIT)" "$([ "$VIA1" = 0 ] && echo t || echo f)" "$VIA1"
sessao cm_c2_s2 "" "$(payload L4S-CONC-2 b 02)" "" & P2=$!
espera "SELECT ($(printf "$ESPERANDO" cm_c2_s2)) = 1" && PRESA=t || PRESA=f
ok "S5c C2: sessão 2 ficou parada na trava da imobiliária (wait_event advisory) enquanto a 1 estava aberta" "$PRESA" "advisory"
wait $P1; wait $P2
R1=$(grep -E '^[a-z_]+$' "$TMPD/cm_c2_s1.out" | head -1 || true); R2=$(grep -E '^[a-z_]+$' "$TMPD/cm_c2_s2.out" | head -1 || true)
ok "S5c C2: sessão 1 = ok" "$([ "$R1" = ok ] && echo t || echo f)" "$R1"
ok "S5c C2: sessão 2 (chaves em outra ordem) = duplicado" "$([ "$R2" = duplicado ] && echo t || echo f)" "$R2"
IFS='|' read -r NL NA NT <<< "$(contas L4S-CONC-2 02)"
ok "S5c C2: exatamente 1 lead e 1 aviso WhatsApp portal" "$([ "$NL" = 1 ] && [ "$NA" = 1 ] && echo t || echo f)" "$NL lead / $NA aviso"
CT=$(echo "SELECT total || '|' || ultimo_resultado FROM public.lead_origens WHERE organization_id = '$A' AND origem = 'cliqueimudei';" | q)
ok "S5c contador da origem: total 2 (só ok/juntado contam), último = duplicado" "$([ "$CT" = '2|duplicado' ] && echo t || echo f)" "$CT"
RB=$(echo "SELECT string_agg(resultado || '=' || n, ',' ORDER BY resultado) FROM (SELECT resultado, count(*) n FROM public.lead_portal_recebimentos WHERE organization_id = '$A' AND origem = 'cliqueimudei' GROUP BY 1) s;" | q)
ok "S5c recebimentos gravados: 2 ok + 2 duplicado" "$([ "$RB" = 'duplicado=2,ok=2' ] && echo t || echo f)" "$RB"

printf '%s\n' "${RES[@]}"
N=${#RES[@]}; NOK=$(printf '%s\n' "${RES[@]}" | grep -c '^OK ' || true)
echo "RESULTADO CONCORRÊNCIA $NOK/$N (ESPERADOS_CONC=$ESPERADOS_CONC)"
[ "$NOK" = "$N" ] || { echo "ERRO: $((N - NOK)) falha(s) na concorrência"; exit 1; }
[ "$N" = "$ESPERADOS_CONC" ] || { echo "ERRO: esperava $ESPERADOS_CONC testes de concorrência, rodaram $N"; exit 1; }
echo "SUITE CONCORRÊNCIA: OK"
