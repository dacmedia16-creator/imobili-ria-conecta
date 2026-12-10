#!/usr/bin/env bash
# F6 caso 8 (t_76fcf7ef) — E2E na HOMOLOGAÇÃO do ADM MAX. Nunca produção.
# Passos: estado antes (md5) → aplica F1+F2+F2b+F3 numa transação (guarda de system_identifier na frente) →
# fixture sintética f6f60000-* → Vitest do caso 8 → limpa a fixture → desfaz F3..F1 → estado depois = antes.
# A limpeza e o desfazer rodam SEMPRE (trap), mesmo se o teste falhar.
# Uso: bash e2e/entrar-como-bloqueios/homolog.sh <pasta-de-saída>   (SQL e hpsql.sh em e2e/entrar-como-bloqueios/homolog/)
# Ao fim: RESTAURAR_F3=1 remove a recuperação da F3 (não destrutiva por desenho) só se drenada (homolog/restaurar_f3.sql).
# Saída: só passos, nomes de teste, contagens e md5 do estado; nenhum token, e-mail ou senha.
set -uo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
H="$1"; mkdir -p "$H"; Q="$RAIZ/e2e/entrar-como-bloqueios/homolog"
PSQL=(bash "$Q/hpsql.sh" -At -q)
ENVF="$HOME/.config/max/adm-max-homolog.env"
G="$RAIZ/supabase/tests/entrar_como_politica_guarda.sql"
UP=(20270329120000_entrar_como_politica 20270412120000_entrar_como_bloqueios 20270413120000_entrar_como_vinculo
    20270414120000_entrar_como_revogacao)
transacao() { # arquivos... → uma transação só, guarda na frente
  # A chave ENTRAR_COMO_LIDERES só existe no processo do Vitest (já encerrado); nenhum servidor da homologação a
  # liga. O rollback da F3 exige essa confirmação explícita na sessão.
  { echo "BEGIN;"; echo "SET client_min_messages = warning;"; cat "$G"; echo
    echo "SELECT set_config('entrar_como.chave_lideres', 'off', false);"
    for f in "$@"; do cat "$f"; echo; done; echo "COMMIT;"; } > "$H/tx.sql"
  "${PSQL[@]}" -f "$H/tx.sql" > /dev/null
}
ANTES="$("${PSQL[@]}" -f "$Q/estado.sql" | tr '\n' ' ')"
echo "estado_antes=$ANTES"
aplicado=0
desfazer() {
  "${PSQL[@]}" -f "$Q/limpar.sql" | sed 's/^/passo=/'
  if [ "$aplicado" = 1 ]; then
    transacao "$RAIZ/supabase/rollback/${UP[3]}.sql" "$RAIZ/supabase/rollback/${UP[2]}.sql" \
              "$RAIZ/supabase/rollback/${UP[1]}.sql" "$RAIZ/supabase/rollback/${UP[0]}.sql" \
      && echo "passo=desfazer F3..F1 ok" || echo "passo=desfazer FALHOU"
  fi
  DEPOIS="$("${PSQL[@]}" -f "$Q/estado.sql" | tr '\n' ' ')"
  echo "estado_depois=$DEPOIS"
  [ "$ANTES" = "$DEPOIS" ] && echo "estado_igual=sim" || echo "estado_igual=NAO"
  # O rollback da F3 é NÃO destrutivo por desenho (#3443): a recuperação (tabela de intenções, reconciliador e
  # cron) fica instalada. Compara o resto e conta o que sobrou da recuperação e as linhas dela.
  SEM="$("${PSQL[@]}" -f "$Q/estado_sem_recuperacao.sql" | head -1)"
  echo "estado_sem_recuperacao_f3=$SEM (antes=${ANTES%% *})"
  echo "recuperacao_f3_instalada=$("${PSQL[@]}" -c "SELECT (SELECT count(*) FROM pg_tables WHERE tablename = 'operational_impersonation_revogacao') || ' tabela, ' || (SELECT count(*) FROM cron.job WHERE jobname = 'impersonation-revogar') || ' cron, linhas=' || coalesce((SELECT count(*) FROM public.operational_impersonation_revogacao WHERE to_regclass('public.operational_impersonation_revogacao') IS NOT NULL), 0) || ', sessoes=' || (SELECT count(*) FROM public.operational_impersonation_sessions)" 2>&1)"
  if [ "${RESTAURAR_F3:-0}" = 1 ]; then
    "${PSQL[@]}" -f "$Q/restaurar_f3.sql" > /dev/null && echo "passo=recuperacao F3 removida (drenada)"
    echo "estado_final=$("${PSQL[@]}" -f "$Q/estado.sql" | tr '\n' ' ')"
  fi
  rm -f "$H/tx.sql"
}
trap desfazer EXIT
transacao "$RAIZ/supabase/migrations/${UP[0]}.sql" "$RAIZ/supabase/migrations/${UP[1]}.sql" \
          "$RAIZ/supabase/migrations/${UP[2]}.sql" "$RAIZ/supabase/migrations/${UP[3]}.sql" || exit 1
aplicado=1; echo "passo=aplicar F1+F2+F2b+F3 ok"
"${PSQL[@]}" -f "$Q/fixture.sql" | sed 's/^/passo=/' || exit 1
cd "$RAIZ"
set -a; . "$ENVF"; set +a
export ENSAIO_HOMOLOG_F6=1 ENSAIO_HOMOLOG_PSQL="$Q/hpsql.sh"
timeout 600 npx vitest run src/routes/_authenticated/perfil.bloqueio-como-outro.homolog.test.tsx \
  --reporter=verbose --reporter=json --outputFile.json="$H/caso8.json" > "$H/caso8.raw" 2>&1
echo "vitest_rc=$?"
if grep -qE "eyJ[A-Za-z0-9_-]{10,}|@example\.test|F6h-[0-9a-f]{8}-|refresh_token\":\"" "$H/caso8.raw"; then
  echo "privacidade=FALHOU"; else echo "privacidade=ok"; fi
grep -E "✓|×|↓|Tests " "$H/caso8.raw" | sed -E 's/ [0-9]+ms$//; s/^.*> //'
