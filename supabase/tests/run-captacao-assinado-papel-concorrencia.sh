#!/usr/bin/env bash
# B1 rodada 2 (t_2f8dfddf): papel × Clicksign com CONCORRÊNCIA REAL (duas sessões/transações ao mesmo tempo) na CÓPIA
# DESCARTÁVEL da produção. A "reserva" é o INSERT 'sending' que a edge clicksign-send faz ANTES de chamar o provedor
# (provedor nunca é chamado aqui). Esta rotina GRAVA (COMMIT) na cópia: rodar por último e descartar o container.
#   Ordem 1: o papel trava a captação e aprova; a reserva chega durante a trava -> espera e é recusada (MXC01).
#   Ordem 2: a reserva trava a captação; o papel chega durante a trava -> espera e é recusado (P0001, envelope ativo).
#   Controle: sem a trava da reserva (gatilho neutralizado), a ordem 1 deixa os DOIS avançarem -> prova que o teste pega.
# Saída: só códigos e contagens. Falha (rc=1) se qualquer resultado for diferente do esperado.
# Uso: PSQL="docker exec -i b1-pg psql -X -U postgres -h localhost -d postgres -q -At -v ON_ERROR_STOP=1" bash …
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$DIR/../.." && pwd)
: "${PSQL:?defina PSQL}"
ESPERA=${ESPERA:-4}
MIG="$RAIZ/supabase/migrations/20270323120000_captacao_assinado_papel.sql"
falha() { echo "ERRO concorrencia: $*"; exit 1; }
# Rodada 4: toda chamada ao psql passa por pq (stderr capturado e descartado; cliente com falha => rc=1, só mensagem fixa).
. "$DIR/lib-psql-privado.sh" concorrencia
MARCA=$(echo "SELECT coalesce(current_setting('max.banco_descartavel', true), '');" | pq marca) || falha "psql falhou na marca"
[ "$MARCA" = "sim" ] || falha "banco sem a marca max.banco_descartavel=sim"
pq migration -c "SET client_min_messages = warning;" -f - < "$MIG" > /dev/null || falha "migration não aplicou na cópia"
# 3 captações reais em papel (mesmo critério da simulação). Os ids ficam só em variáveis (nunca impressos).
SEL=$(echo "SELECT c.id || ' ' || c.captor_id || ' ' || c.organization_id FROM public.exclusive_captures c
  WHERE NOT c.manual AND c.status = 'em_assinatura' AND c.archived_at IS NULL AND c.discarded_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.clicksign_envelopes e WHERE e.capture_id = c.id AND e.status IN ('sending','running'))
    AND NOT coalesce(public.exclusive_tem_assinado_valido(c.id), false)
    AND EXISTS (SELECT 1 FROM public.exclusive_documents d WHERE d.capture_id = c.id AND d.kind = 'gerado')
    AND (SELECT max(h.created_at) FROM public.exclusive_history h WHERE h.capture_id = c.id AND h.action = 'assinatura')
        >= timestamptz '2026-12-06 00:00:00-03' ORDER BY c.id;" | pq alvos) || falha "psql falhou na seleção de alvos"
# Cada linha tem de ser exatamente "uuid uuid uuid"; qualquer outra coisa => falha sem ecoar.
UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
[ "$(printf '%s\n' "$SEL" | awk -v u="^$UUID $UUID $UUID\$" 'NF && $0 !~ u {n++} END {print n+0}')" = 0 ] \
  || falha "seleção de alvos fora do formato (texto suprimido)"
mapfile -t ALVO < <(printf '%s\n' "$SEL" | awk 'NF')
[ "${#ALVO[@]}" -ge 3 ] || falha "precisa de 3 captações-alvo, achou ${#ALVO[@]}"

papel() { # $1 alvo "id captor org"; $2 segundos segurando a transação. Imprime "PAPEL <sqlstate|ok>".
  read -r T C O <<< "$1"
  pq papel <<SQL
SET client_min_messages = warning;
BEGIN;
SELECT set_config('request.jwt.claims', json_build_object('sub', '$C', 'role', 'authenticated', 'org_id', '$O')::text, true) \gset
SELECT set_config('request.jwt.claim.sub', '$C', true) \gset
SET LOCAL ROLE authenticated;
DO \$\$ DECLARE _p text := '$O/$T/' || gen_random_uuid() || '.pdf';
BEGIN
  INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('exclusive-captures', _p, '{"mimetype":"application/pdf"}'::jsonb);
  PERFORM public.exclusive_anexar_assinado_papel('$T', _p, 'contrato.pdf', (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1);
  PERFORM set_config('max.res', 'ok', true);
EXCEPTION WHEN others THEN PERFORM set_config('max.res', SQLSTATE, true);
END \$\$;
SELECT pg_sleep($2) \gset
SELECT 'PAPEL ' || current_setting('max.res');
COMMIT;
SQL
}
reserva() { # $1 alvo; $2 segundos segurando. Imprime "RESERVA <sqlstate|ok|zero>".
  read -r T C O <<< "$1"
  pq reserva <<SQL
SET client_min_messages = warning;
BEGIN;
SET LOCAL ROLE service_role;
DO \$\$ DECLARE _n int;
BEGIN
  INSERT INTO public.clicksign_envelopes (organization_id, capture_id, source_document_id, status, is_test, signers, created_by)
  SELECT c.organization_id, c.id, d.id, 'sending', false, '[]'::jsonb, c.captor_id
    FROM public.exclusive_captures c JOIN public.exclusive_documents d ON d.capture_id = c.id AND d.kind = 'gerado'
   WHERE c.id = '$T';
  GET DIAGNOSTICS _n = ROW_COUNT;
  PERFORM set_config('max.res', CASE WHEN _n = 1 THEN 'ok' ELSE 'zero' END, true);
EXCEPTION WHEN others THEN PERFORM set_config('max.res', SQLSTATE, true);
END \$\$;
SELECT pg_sleep($2) \gset
SELECT 'RESERVA ' || current_setting('max.res');
COMMIT;
SQL
}
estado() { # status, envelopes ativos, tem assinado
  read -r T _ _ <<< "$1"
  echo "SELECT status || ' ' || (SELECT count(*) FROM public.clicksign_envelopes WHERE capture_id = c.id AND status IN ('sending','running'))
    || ' ' || coalesce(public.exclusive_tem_assinado_valido(c.id), false)::text FROM public.exclusive_captures c WHERE c.id = '$T';" | pq estado
}
so_codigo() { # $1 arquivo. Exige 1 só linha não vazia "PAPEL|RESERVA <ok|zero|SQLSTATE>"; senão "INVALIDA".
  local n; n=$(awk 'NF {n++} END {print n+0}' "$1")
  if [ "$n" = 1 ] && grep -qE '^(PAPEL|RESERVA) (ok|zero|[0-9A-Z]{5})$' "$1"; then grep -E . "$1"; else echo INVALIDA; fi
}
so_estado() { # estado validado: "<status> <n> <true|false>" ou "INVALIDA"
  local e; e=$(estado "$1" 2>/dev/null) || e=""
  if printf '%s' "$e" | grep -qxE '[a-z_]+ [0-9]+ (true|false)'; then echo "$e"; else echo INVALIDA; fi
}
corrida() { # $1 primeiro (papel|reserva), $2 segundo, $3 alvo. Primeiro segura a trava; segundo chega 1 s depois.
  local f1 f2; f1=$(umask 077 && mktemp); f2=$(umask 077 && mktemp)
  "$1" "$3" "$ESPERA" > "$f1" 2> /dev/null & local p1=$!
  sleep 1
  local t0=$SECONDS
  "$2" "$3" 0 > "$f2" 2> /dev/null || true
  local espera=$((SECONDS - t0))
  wait "$p1" || true
  # Rodada 3: cada sessão tem de devolver EXATAMENTE 1 linha no formato fixo (código/SQLSTATE); senão, só "INVALIDA".
  local l1 l2; l1=$(so_codigo "$f1" PAPEL RESERVA); l2=$(so_codigo "$f2" PAPEL RESERVA)
  echo "$l1 | $l2 | esperou_trava=$([ "$espera" -ge 2 ] && echo sim || echo nao) | $(so_estado "$3")"
  rm -f "$f1" "$f2"
}
R1=$(corrida papel reserva "${ALVO[0]}")
R2=$(corrida reserva papel "${ALVO[1]}")
# Controle: sem a trava da reserva o teste TEM de enxergar os dois avançando.
echo "CREATE OR REPLACE FUNCTION public.clicksign_envelope_captacao_reserva_trg() RETURNS trigger LANGUAGE plpgsql
  SECURITY DEFINER SET search_path TO '' AS 'BEGIN RETURN NEW; END';" | pq controle > /dev/null || falha "psql falhou ao montar o controle"
R3=$(corrida papel reserva "${ALVO[2]}")
[ "$R1" = "PAPEL ok | RESERVA MXC01 | esperou_trava=sim | aprovada 0 true" ] || falha "ordem 1 fora do esperado"
[ "$R2" = "RESERVA ok | PAPEL P0001 | esperou_trava=sim | em_assinatura 1 false" ] || falha "ordem 2 fora do esperado"
# Sem a trava nova a reserva ainda espera (a FK capture_id pede FOR KEY SHARE na captação travada), mas depois AVANÇA:
# papel aprovado + envelope ativo = o defeito que a trava impede. O tempo de espera não importa aqui.
case "$R3" in
  "PAPEL ok | RESERVA ok | esperou_trava="*" | aprovada 1 true") ;;
  *) falha "controle sem trava não mostrou a corrida" ;;
esac
# Só imprime depois de as 3 linhas terem sido conferidas contra o formato e o valor esperado.
echo "ORDEM1 papel->reserva: $R1"
echo "ORDEM2 reserva->papel: $R2"
echo "CONTROLE sem trava: $R3"
echo "CONCORRENCIA OK: as duas ordens se excluem sob a mesma trava; sem a trava o teste detecta papel aprovado + envelope ativo"
