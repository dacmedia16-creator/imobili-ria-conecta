#!/usr/bin/env bash
# Caução: comprovante de renda do locatário na pré-análise (migration 20270206120000, t_e5abad95) numa ÚNICA transação
# revertida (homologação ou clone, NUNCA produção). Aplica as bases da Locação que faltarem, põe as 11 funções com o
# texto de produção (o mesmo do rollback), cria 3 locações "de antes" (enviada à gestora, na Documentação e nunca
# enviada), tira a impressão digital, aplica a migration, roda a suíte nova e, como regressão, a suíte da pré-aprovação
# (20261124130000); desfaz a migration COM dados novos gravados e confere que o esquema voltou EXATAMENTE ao anterior e
# que as 11 funções voltaram ao texto de produção (md5). Por fim ROLLBACK: nada fica gravado.
# Uso: PGCONN="<conninfo da homologação>" bash supabase/tests/run-locacao-caucao-renda.sh
#      MIG=<outra migration> para o controle negativo (a suíte nova tem de falhar).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PGCONN="${PGCONN:?defina PGCONN (homologação ou clone, nunca produção)}"
case "$PGCONN" in *xvvymgurpchhlmbpjbgc*) echo "PRODUCAO RECUSADA"; exit 1;; esac
V=20270206120000
MIG="${MIG:-$ROOT/supabase/migrations/${V}_locacao_caucao_comprovante_renda.sql}"
RB="$ROOT/supabase/rollback/${V}_locacao_caucao_comprovante_renda.sql"
strip() { grep -v -E '^(BEGIN|COMMIT|ROLLBACK);\s*$' "$1"; }
FP="SELECT 'FP=' || md5(coalesce((SELECT string_agg(x, ',' ORDER BY x) FROM (
  SELECT 'fn:'||p.oid::regprocedure::text||':'||p.prosecdef::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a),'')||':'||coalesce(p.proconfig::text,'')||':'||md5(pg_get_functiondef(p.oid)) x
    FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind = 'f'
  UNION ALL SELECT 'rel:'||c.relname||':'||c.relrowsecurity::text||':'||coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(c.relacl) a),'') FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'col:'||table_name||'.'||column_name||':'||coalesce(column_default,'') FROM information_schema.columns WHERE table_schema='public'
  UNION ALL SELECT 'con:'||conrelid::regclass::text||'.'||conname||':'||md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'trg:'||tgrelid::regclass::text||'.'||tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text NOT LIKE 'pg_%'
  UNION ALL SELECT 'pol:'||schemaname||'.'||tablename||'.'||policyname||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) FROM pg_policies
  UNION ALL SELECT 'loc:'||id||':'||md5(row(l.*)::text) FROM public.locacoes l
  UNION ALL SELECT 'doc:'||id||':'||md5(row(d.*)::text) FROM public.locacao_documentos d) s),''));"
# md5 (pg_get_functiondef) das 11 funções em produção, lidas em 03/12/2026 (só leitura).
PROD="locacao_documento_preparar=6b672f141f7ace02a9c2c6dba0bb8367 locacao_documento_registrar=d6d58ebc982d7bd688036a74ef253a5f locacao_documento_remover=98392e9422c9ce9ca7e18b183fdad688 locacao_pre_faltando=a3b5aa38c112638f70daca40a44f94a3 locacao_pre_link_enviar=ab0312492859d85175e0dc13590e724b locacao_pre_link_ler=8c7ff2d3269c5821b1ea5728a99f7307 locacao_pre_link_preparar=422c4dce4a1576727bdb25fb69e6b0d5 locacao_pre_link_registrar=0573893312b1d819261f14dbc84eab22 locacao_pre_link_salvar=41177e7671a8d5a5147ac0d507122d73 locacao_pre_links_lista=6d4bef22cc14656d331a18f1c45578aa locacao_salvar_pre=e46bbb82048714815197f0bad79070da"
MD5="SELECT 'MD5 ' || CASE WHEN string_agg(p.proname || '=' || md5(pg_get_functiondef(p.oid)), ' ' ORDER BY p.proname) = '$PROD'
  THEN 'igual a produção' ELSE 'DIFERENTE de produção: ' || string_agg(p.proname || '=' || md5(pg_get_functiondef(p.oid)), ' ' ORDER BY p.proname) END
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('locacao_pre_faltando', 'locacao_salvar_pre',
  'locacao_documento_preparar', 'locacao_documento_registrar', 'locacao_documento_remover', 'locacao_pre_links_lista',
  'locacao_pre_link_ler', 'locacao_pre_link_salvar', 'locacao_pre_link_preparar', 'locacao_pre_link_registrar', 'locacao_pre_link_enviar');"
BASES=(
  "fn:public.so_locacao_ativo(uuid)|20261122120100_papel_locacao"
  "public.locacao_pre_links|20261124120000_locacao_cliente_preenche 20261124130000_locacao_pre_aprovacao"
  "public.locacao_config_sf_backup|20261129120000_locacao_seguro_fianca_sem_docs"
  "public.locacao_minutas|20261130120000_locacao_minuta_anexada"
  "public.locacao_anexos|20261201120000_locacao_modelos_contrato"
  "public.locacao_lancamentos|20261201150000_locacao_reuniao_16_11"
  "fn:public.locacao_tem_gas(public.locacoes)|20261211120000_locacao_boletos_condominio_gas"
  "fn:public.locacao_consultar_imovel(text)|20261211130000_locacao_consultar_imovel"
  "fn:public.locacao_contas_condominio(public.locacoes)|20261211150000_locacao_agua_gas_condominio"
  "public.locacao_docs_finais|20261214130000_locacao_documentos_finais"
  "public.locacao_parceiro_pagamento|20261214140000_locacao_parceiro_pagamento"
  "public.locacao_moradores|20261216120000_locacao_moradores_pacote"
  "col:locacoes.sem_administracao|20261217120000_locacao_sem_administracao"
)
{
  echo "BEGIN;"
  for b in "${BASES[@]}"; do
    rel="${b%%|*}"; migs="${b#*|}"
    case "$rel" in
      fn:*) q="SELECT to_regprocedure('${rel#fn:}') IS NOT NULL";;
      col:*) c="${rel#col:}"; q="SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='${c%%.*}' AND column_name='${c#*.}')";;
      *) q="SELECT to_regclass('$rel') IS NOT NULL";;
    esac
    tem=$(psql "$PGCONN" -X -At -c "$q")
    if [ "$tem" != "t" ]; then for m in $migs; do strip "$ROOT/supabase/migrations/$m.sql"; echo "\\echo [base $m]"; done; fi
  done
  # As 11 funções passam a ter o texto de produção (o mesmo do rollback): o rollback prova que volta ao que está no ar.
  strip "$RB" | sed -n '/^CREATE OR REPLACE FUNCTION/,/\$function\$;$/p'
  echo "$MD5"
  # Locações "de antes" (fictícias): OLD1 enviada à gestora e devolvida; OLD2 já na Documentação; NEW0 nunca enviada.
  cat <<'EOF'
INSERT INTO public.locacoes (id, organization_id, corretor_id, etapa, garantia, imovel_tipo, endereco, aluguel, condominio, iptu,
  candidato, ficha, devolvida)
SELECT v.id::uuid, '00000000-0000-4000-8000-000000000001', 'ebffaded-075c-493f-89e2-1d3d62901dc4', v.etapa, 'caucao', 'casa',
  'Rua Antiga Fictícia, 10', 2000, 0, 0,
  '{"cpf":"529.982.247-25","nome":"Antiga Fictícia","nascimento":"1990-01-01","telefone":"(15) 90000-0001","email":"antiga@exemplo.invalid","renda":"5000.00"}',
  '{"cep":"18035-120"}', v.dev
  FROM (VALUES ('7e000000-0000-4000-8000-0000000000a1', 'pre_analise', true), ('7e000000-0000-4000-8000-0000000000a2', 'documentacao', false),
               ('7e000000-0000-4000-8000-0000000000a3', 'pre_analise', false)) v(id, etapa, dev);
INSERT INTO public.locacao_eventos (organization_id, locacao_id, etapa, papel, descricao)
VALUES ('00000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000000a1', 'pre_analise', 'corretor', 'Pré-análise enviada à gestora');
EOF
  echo "$FP"
  strip "$MIG"
  echo "\\echo [migration ok]"
  echo "SAVEPOINT suite;"
  strip "$HERE/locacao-caucao-renda.sql"
  echo "RESET ROLE;"
  echo "ROLLBACK TO SAVEPOINT suite;"
  if [ "${SEM_REGRESSAO:-}" != "1" ]; then
    echo "SAVEPOINT regr;"
    # A suíte antiga é de antes do "tipo do imóvel" (20261201150000) e da exigência nova da caução: as locações dela
    # ganham tipo e ficam dispensadas, para provar que o resto do fluxo (e a caução dispensada) segue igual.
    strip "$HERE/locacao-pre-aprovacao.sql" | sed -e "s/^SELECT 'TOTAL=' || /SELECT 'TOTAL=' || 'REGRESSAO-PRE ' || /" \
      -e "/^INSERT INTO public.locacoes(id, organization_id, corretor_id, garantia) VALUES (pg_temp.id('B')/a UPDATE public.locacoes SET imovel_tipo = 'casa', pre_renda_dispensada = true WHERE id IN (SELECT v FROM ids);"
    echo "RESET ROLE;"
    echo "ROLLBACK TO SAVEPOINT regr;"
  fi
  # O rollback tem de funcionar COM tipo escolhido e comprovante anexado (os documentos ficam).
  echo "SAVEPOINT rbdados;"
  cat <<'EOF'
UPDATE public.locacoes SET pre_renda_tipo = 'holerites' WHERE id = '7e000000-0000-4000-8000-0000000000a3';
INSERT INTO public.locacao_documentos (organization_id, locacao_id, item, storage_path, nome_arquivo)
VALUES ('00000000-0000-4000-8000-000000000001', '7e000000-0000-4000-8000-0000000000a3', 'Comprovante de renda do locatário',
  '00000000-0000-4000-8000-000000000001/7e000000-0000-4000-8000-0000000000a3/11111111-1111-4111-8111-111111111111.pdf', 'h.pdf');
EOF
  strip "$RB"
  echo "SELECT CASE WHEN EXISTS (SELECT 1 FROM public.locacao_documentos WHERE locacao_id = '7e000000-0000-4000-8000-0000000000a3')
    AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'locacoes' AND column_name LIKE 'pre_renda%')
    THEN 'ok   rollback com comprovante anexado: colunas saem, documento fica na Documentação' ELSE 'FALHA rollback com dados' END;"
  echo "ROLLBACK TO SAVEPOINT rbdados;"
  strip "$RB"
  echo "\\echo [rollback ok]"
  echo "$FP"
  echo "$MD5"
  echo "ROLLBACK;"
} | psql "$PGCONN" -X -q -At -b -v ON_ERROR_STOP=1 2>&1 | grep -E "^\[(base|migration|rollback)|^(ok|FALHA|TOTAL=|FP=|MD5)|ERROR|LINE|DETAIL|CONTEXT|psql:|WARNING"
