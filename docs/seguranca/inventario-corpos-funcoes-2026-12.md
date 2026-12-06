# Inventário de corpos de funções sem fonte no repo (A1-05) — 06/12/2026

Lote B1 (cartões t_89181a4f / t_4ad3bce7). Só leitura: produção lida com SELECT no endpoint read-only; nenhum corpo foi alterado.

## Critério

- Universo: as **1404** funções dos schemas `public` e `academia` em produção (lista completa com md5 em `supabase/multiempresa/baseline/md5-funcoes-prod-2026-12-06.txt`).
- Fora da comparação: **188** funções de extensão ou em C/internal (não vêm de migration do projeto).
- Uma função "tem fonte" quando o corpo (`prosrc`, espaços colapsados) aparece literalmente em algum `.sql` de `supabase/migrations/` ou `supabase/multiempresa/migrations/` do commit 5899cd2b. Segunda tentativa: ignorando comentários `--`.
- Resultado: **1174** casam direto, **2** casam sem comentários (`concluir_lancamento`, `enforce_user_roles_self_update_lock`) e **40 não casam com nenhuma fonte**.
- O md5 de `pg_get_functiondef` (que inclui cabeçalho, `SET`, `SECURITY DEFINER`) fica registrado por função na fotografia; a comparação com o repo usa o `prosrc`, porque o texto do `CREATE` nas migrations nunca é byte a byte igual ao que o Postgres devolve em `pg_get_functiondef`.

### Por que 40 e não 37 (t_8e7fc98c)

- O t_8e7fc98c tirava da lista o que aparecia em **qualquer** SQL do repo (`migrations_arquivo/`, `tests/`). Aqui a regra do cartão é mais estrita: só contam `supabase/migrations` + `supabase/multiempresa/migrations`. Por isso entram 5 que antes saíam: `bloquear_avanco_com_previsao_incompleta`, `validar_percentual_valor_comissao_lancamento`, `sync_occurrence_commissions` (corpo em `migrations_arquivo/`), `can_view_sale` e `link_conta_max_identity_by_email` (corpo em `migrations_arquivo/`/`tests/`, reescrita multiempresa).
- Saem 2 falsos positivos (`concluir_lancamento`, `enforce_user_roles_self_update_lock`, que batem sem comentários) e `relatorio_ocorrencias_concluidas`, que agora casa literalmente com uma migration do repo.
- A lista do t_8e7fc98c dizia "14" Academia, mas nomeava 15; aqui são 15.

## Resumo por classe

| Classe | Qtde | O que quer dizer |
|---|---|---|
| Academia | 15 | Schema `academia`, criado pelo repo `academiaunicamax` (`supabase/adm/`), fora do histórico do ADM. Corpo bate exato com aquele repo. |
| Multiempresa aplicada à mão | 15 | Definidas ou reescritas (`pg_get_functiondef` + `regexp_replace`) por `supabase/multiempresa/migrations/*`, aplicadas pelo `apply-migrations.sh` e **não registradas** em `schema_migrations` (19 de 23 fora do histórico). |
| Gerada dinamicamente | 5 | Reescritas por `regexp_replace` dentro de migration **registrada** de `supabase/migrations`; o corpo final não existe literal em arquivo, mas é reproduzível rodando a migration. |
| Aplicada à mão (migrations_arquivo) | 3 | Corpo de produção só existe em `supabase/migrations_arquivo/` (versão que não está em `schema_migrations`). Subclasse de "aplicada à mão", separada para não misturar com multiempresa. |
| Sem fonte | 2 | Nenhuma definição em nenhum repo nem no histórico git. DDL salvo em `supabase/multiempresa/baseline/`. |
| **Total** | **40** | |

## Academia (15)

| Função | SD | Dono | EXECUTE authenticated | md5 `pg_get_functiondef` | Fonte provável |
|---|---|---|---|---|---|
| `academia."current_role"()` | não | postgres | sim | `4aa4e588ab914ede1b81e13a5b87531e` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.can_manage_org(uuid)` | não | postgres | sim | `0f8106d33ef69be120f8273b7489b6b7` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.current_org()` | não | postgres | sim | `e97d8788cde6f78836089bd6b08b6223` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.is_platform()` | não | postgres | sim | `f2e698c567e731e8b7f7f366a8d8ab6c` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.is_platform_admin(uuid)` | sim | postgres | sim | `ba58ddac01f7b39dd1ff8d8caa8a97ba` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.legacy_org_id()` | não | postgres | sim | `58ec0e822eb594a663328c668ca77734` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.list_org_people()` | sim | postgres | sim | `b3dc0f0e2bdd0eb02bdf52ae93566714` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.managed_org()` | não | postgres | sim | `dc543b9c3b7bc6341d548d3815395fe2` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.my_context()` | sim | postgres | sim | `4d748ba75e6cf704ef9412e0a40850df` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.my_history()` | sim | postgres | sim | `1c74b180fc3cc6b874b1e1c9228f9bd3` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.my_led_team_member_ids()` | sim | postgres | sim | `b5db2325e8db6a2454c5988efb13b4e4` | repo academiaunicamax `supabase/adm/20261006030000_academia_team_progress.sql` (origin/main eda440b) |
| `academia.purge_orphans()` | sim | postgres | não | `adaf2f99d5032e6cf545171eccd39f74` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.team_progress_overview()` | sim | postgres | sim | `01775dbf95221398e135b9536c10faf4` | repo academiaunicamax `supabase/adm/20261006140000_academia_team_progress_overview.sql` (origin/main eda440b) |
| `academia.tg_enrollment_org()` | sim | postgres | não | `088f23874649a6aeeea3932cec2645cb` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |
| `academia.user_role(uuid)` | sim | postgres | sim | `dd94c14fbb0d9217ddf75dd2a8a5c5db` | repo academiaunicamax `supabase/adm/20261001120000_academia_schema.sql` (origin/main eda440b) |

## Multiempresa aplicada à mão (15)

| Função | SD | Dono | EXECUTE authenticated | md5 `pg_get_functiondef` | Fonte provável |
|---|---|---|---|---|---|
| `can_edit_sale_as_co_leader(uuid)` | sim | postgres | sim | `484bf8c1902c6d65e2346e80aa4394bd` | reescrita por `regexp_replace` em `migrations/20260924010000_juridico_certidoes_fora_da_etapa.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260909213000_co_leader_sale_operations.sql` |
| `can_manage_sale_as_co_leader(uuid)` | sim | postgres | sim | `e0631d49fff3bea9e9ff28205f73e012` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260909213000_co_leader_sale_operations.sql` |
| `can_read_principal_sale_as_co_leader(uuid)` | sim | postgres | sim | `6e2453b06b46a8199ea33ab80129bf2c` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`; último `CREATE FUNCTION` literal: `migrations/20260908202500_co_leader_read_principal_sales.sql` |
| `can_upload_juridico_certidao(uuid)` | sim | postgres | sim | `ea405095316233e67266bb2df545b6a1` | reescrita por `regexp_replace` em `migrations/20260924010000_juridico_certidoes_fora_da_etapa.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260924010000_juridico_certidoes_fora_da_etapa.sql` |
| `can_view_sale(uuid,uuid)` | sim | postgres | sim | `04d719c0b57cdac4e381298b2a90d78e` | reescrita por `regexp_replace` em `multiempresa/20260929110000_mt_upgrade_atribuicao.sql`, `migrations/20261002000002_mt_platform_context.sql`, `multiempresa/20261002000002_mt_platform_context.sql`; último `CREATE FUNCTION` literal: `migrations/20260929100000_atribuicao_participantes.sql`; corpo de produção em `20260709150955_f2bc80d9-218f-466c-b7af-31c47cbd1a36.sql` (migrations_arquivo) |
| `exclusive_actor_active(uuid)` | sim | postgres | sim | `bcc77fbc905795d8c8210fb3d74d1f05` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260925100000_exclusive_captures.sql` |
| `exclusive_is_manager(uuid,uuid)` | sim | postgres | sim | `b5ec93ea60894bb82981bbe68bb8e693` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260925100000_exclusive_captures.sql` |
| `insert_sale_document(uuid,text,text,text,text,doc_status,text,text)` | sim | mt_1b_definer | sim | `9f8b7d2498be082cd40360665056adce` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`, `migrations/20260924010000_juridico_certidoes_fora_da_etapa.sql`, `multiempresa/20260928020000_mt_fase1c_storage.sql`; último `CREATE FUNCTION` literal: `migrations/20260807144149_insert_sale_document_rpc.sql` |
| `is_lead_of(uuid,uuid)` | sim | postgres | sim | `68ab52246304a24048642d95f7ac6032` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`, `multiempresa/20260928110000_mt_fase2g_desempenho_contexto.sql`; último `CREATE FUNCTION` literal: `multiempresa/20260928000000_mt_fase1a_fundacao.sql`; corpo de produção em `20260630234432_402b303f-6c36-4705-8df5-ca347531757b.sql` (migrations_arquivo) |
| `is_sale_locked(uuid)` | sim | postgres | sim | `7565fca32b256381144a5e80ba64ffd6` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`, `migrations/20260924010000_juridico_certidoes_fora_da_etapa.sql`, `multiempresa/20260928010000_mt_fase1b_escopo.sql`; último `CREATE FUNCTION` literal: `migrations/20260719004119_005_full_schema_dump.sql`; corpo de produção em `20260702035842_868455b0-6ede-4512-824c-cc1dc77565e0.sql` (migrations_arquivo) |
| `leads_team_or_parent(uuid,uuid)` | sim | postgres | sim | `148c951ac6bb66ada35146ed4ed9d9c4` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`; último `CREATE FUNCTION` literal: `migrations/20260804112650_add_team_co_leaders.sql` |
| `link_conta_max_identity_by_email(text,text)` | sim | postgres | não | `6c4e0c1036b3451c4be67b4e4bd1ad72` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`; corpo de produção em `20260831140500_fix_conta_max_link_uuid.sql` (migrations_arquivo) |
| `platform_cancel_sale(uuid,text)` | sim | postgres | sim | `a0a745a1325211dc7746f6c0abd8e8f6` | reescrita por `regexp_replace` em `multiempresa/20260929110000_mt_upgrade_atribuicao.sql`, `migrations/20261002000002_mt_platform_context.sql`, `multiempresa/20261002000002_mt_platform_context.sql`; último `CREATE FUNCTION` literal: `multiempresa/20260928100000_mt_fase2f_excluir_cancelar_venda.sql` |
| `sees_own_team_leader(uuid,uuid)` | sim | postgres | sim | `04af72c9eb43a541bb39ccfb1ef00892` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`; último `CREATE FUNCTION` literal: `migrations/20260804112650_add_team_co_leaders.sql` |
| `sees_team(uuid,uuid)` | sim | postgres | sim | `2dc1c1398174747586c5ea6d5f4d520c` | reescrita por `regexp_replace` em `multiempresa/20260928010000_mt_fase1b_escopo.sql`; último `CREATE FUNCTION` literal: `migrations/20260722022731_fix_teams_rls_recursion.sql` |

## Gerada dinamicamente (5)

| Função | SD | Dono | EXECUTE authenticated | md5 `pg_get_functiondef` | Fonte provável |
|---|---|---|---|---|---|
| `archive_sale_document(uuid)` | sim | mt_1b_definer | sim | `c12068929b891f076b879adaf8d07686` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`; último `CREATE FUNCTION` literal: `migrations/20260804232927_archive_sale_document_rpc.sql` |
| `calcular_distribuicao_venda(sales)` | não | postgres | sim | `f72696913f7def6899f8426c3d4e3a57` | reescrita por `regexp_replace` em `migrations/20260827203000_remax_valor_reais_fonte_oficial.sql`, `migrations/20260827204000_parceria_valor_reais_fonte_oficial.sql`, `migrations/20260923160000_corrige_residuos_financeiros.sql`; último `CREATE FUNCTION` literal: `migrations/20260923160000_corrige_residuos_financeiros.sql` |
| `change_sale_status(uuid,text,text)` | sim | mt_1b_definer | sim | `501e3efbfa05f8006df35204ad677aaa` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`; último `CREATE FUNCTION` literal: `migrations/20260823000000_auto_create_occurrence_on_financial_flow.sql`; corpo de produção em `20260831202000_bloqueia_comissao_manual_conflitante_ao_financeiro.sql` (migrations_arquivo) |
| `enforce_sale_comissao_lock()` | não | postgres | sim | `6339665f9ef2e6bcf7bca750b24853b2` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`; último `CREATE FUNCTION` literal: `migrations/20260805190110_percentual_remax.sql` |
| `update_contrato_pendencia(uuid,text,boolean)` | sim | mt_1b_definer | sim | `2c947a6174bc4c339e69a5abda75b063` | reescrita por `regexp_replace` em `migrations/20260909213000_co_leader_sale_operations.sql`; último `CREATE FUNCTION` literal: `migrations/20260804111516_team_leader_error_message_wording.sql` |

## Aplicada à mão (migrations_arquivo) (3)

| Função | SD | Dono | EXECUTE authenticated | md5 `pg_get_functiondef` | Fonte provável |
|---|---|---|---|---|---|
| `bloquear_avanco_com_previsao_incompleta()` | não | postgres | sim | `7b85c21f4e1e4f15ef7df28152e39a2a` | corpo de produção em `20260824010000_bloqueia_previsao_recebimento_incompleta.sql` (migrations_arquivo) |
| `sync_occurrence_commissions(uuid)` | não | postgres | sim | `8840fe53c125b8fbba51674f008142e0` | último `CREATE FUNCTION` literal: `migrations/20260827200000_comissao_valor_reais_fonte_oficial.sql`; corpo de produção em `20261005150000_sync_comissao_ignora_lado_externo_zerado.sql` (migrations_arquivo) |
| `validar_percentual_valor_comissao_lancamento()` | não | postgres | sim | `caa5f3d22067f4747a9440529bd60d0a` | corpo de produção em `20260824000000_lancamento_percentual_valor_consistentes.sql` (migrations_arquivo) |

## Sem fonte (2)

| Função | SD | Dono | EXECUTE authenticated | md5 `pg_get_functiondef` | Fonte provável |
|---|---|---|---|---|---|
| `record_user_preview_event(uuid,text)` | sim | mt_1b_definer | sim | `712d9ed56f6b1f07ed1cc21a7dcfc1b8` | nenhuma definição em repo/histórico git; só aparece em listas de REVOKE/backup (`mt_pc_backup`). DDL salvo em `supabase/multiempresa/baseline/` |
| `rls_auto_enable()` | sim | postgres | sim | `6998ea6b4c2480f5d2e34b5dcf3f8d36` | nenhuma definição em repo/histórico git; só aparece em listas de REVOKE/backup (`mt_pc_backup`). DDL salvo em `supabase/multiempresa/baseline/` |

## As 2 sem fonte: quem usa

### `public.record_user_preview_event(uuid,text)`
- DDL atual: `supabase/multiempresa/baseline/record_user_preview_event.sql` (md5 `712d9ed56f6b1f07ed1cc21a7dcfc1b8`). SECURITY DEFINER, dono `mt_1b_definer`, EXECUTE para `authenticated` e `service_role` (anon revogado em `20261223120000_revoke_anon_funcoes.sql`).
- O que faz: se quem chama é `super_admin` (em qualquer org, sem filtro de organização), grava `started`/`ended` em `public.user_preview_audit` com o alvo informado.
- **pg_depend**: nenhum objeto depende dela. **Policies**: nenhuma cita. **Gatilhos/event triggers**: nenhum. **Outras funções/views**: nenhuma cita.
- **grep no repo (5899cd2b)**: nenhuma chamada em `src/` nem em `supabase/functions/` (só o tipo gerado em `src/integrations/supabase/types.ts`). Aparece apenas em listas de REVOKE/backup: `20261223120000_revoke_anon_funcoes.sql` (+ rollback), `20261002000002_mt_platform_context.sql` (cópia de segurança em `mt_pc_backup`) e `multiempresa/historico/item6_registrar.sql`. Docs: `docs/seguranca/anon-funcoes-inventario.md`, `secdef-anon-2026-10.md`.
- Uso real: `public.user_preview_audit` tem **0 linhas** em produção (contagem agregada, 06/12/2026).
- Conclusão: sem chamador conhecido. Candidata a REVOKE de `authenticated` (A1-09) em cartão próprio; nada muda neste PR.

### `public.rls_auto_enable()`
- DDL atual: `supabase/multiempresa/baseline/rls_auto_enable.sql` (md5 `6998ea6b4c2480f5d2e34b5dcf3f8d36`). SECURITY DEFINER, dono `postgres`, `search_path=pg_catalog`.
- **pg_depend**: o event trigger `ensure_rls` (`ddl_command_end`, tags `CREATE TABLE`, `CREATE TABLE AS`, `SELECT INTO`, habilitado) depende dela. Liga RLS automaticamente em toda tabela nova do schema `public`.
- **Policies/gatilhos/views/funções**: nenhum outro uso.
- **grep no repo**: só `20260923171800_revoke_execute_anon_operational_functions.sql` (REVOKE de anon). Origem provável: recurso do painel da Supabase ("RLS automático").
- Conclusão: em uso (rede de proteção de RLS). Não remover; versionar no baseline futuro. EXECUTE para `authenticated` é inócuo (função `event_trigger` não pode ser chamada direto), mas pode ser revogado no mesmo cartão do A1-09.

## Próximo passo (fora deste cartão)

Baseline multiempresa completo montado do zero num banco descartável, conferido contra a fotografia de md5. Ver proposta no handoff do t_4ad3bce7.
