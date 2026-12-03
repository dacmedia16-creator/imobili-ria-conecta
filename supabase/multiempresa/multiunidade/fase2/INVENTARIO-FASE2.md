# Multiunidade — Fase 2 (servidor usa a unidade ATIVA) — t_40749e8f

Autorizado por Denis em 02/12/2026 ("pode a fase 2"). Empilhada sobre a Fase 1 (PR #472, head dd45953e).
**Sem produção:** nada aplicado no banco real, sem merge e sem deploy de Edge. Fase 1 + Fase 2 são publicadas juntas, e só com "pode publicar".
Decisão (a): `admins_liberam` continua `false` (só o dono da plataforma libera a 2ª unidade). Não há atalho para ligar a opção (testado na suíte da Fase 2).

## Como o inventário foi feito
1. **Código (src + supabase/functions):** `grep` de `resolveActiveOrg`, `organization_members`, `select("organization_id")`, `app_metadata` e `rpc("current_org_id")`.
2. **Banco (cópia com M1–M8):** `inv.sql` / `dumpfn.sql` listam as 116 funções que leem `organization_members` ou `profiles` junto com `organization_id`. Um roteiro de apoio (fora do repositório desde a Fase 3) procura três padrões de risco: (A) `SELECT organization_id INTO` da pessoa que chama; (B) `profiles.organization_id = _org` usado como prova de que quem age pertence à unidade, o que só vale para a unidade de origem; (C) `organization_members` lido sem filtro de unidade.

## Pontos que resolvem a unidade: antes e depois

| # | Ponto | Antes | Depois | Teste |
|---|---|---|---|---|
| S1 | `src/lib/org-scope.ts` `resolveActiveOrg` (usado por `resolveCallerScope` → `team.functions`, `admin-users.functions` (callerContext); e por `loadCallerActor` → `createAgencyUser`/`setAgencyUserRole`) | `organization_members ... .maybeSingle()`: com 2 vínculos dá **erro** e a pessoa fica sem acesso às telas de Usuários e Equipe | Lê todos os vínculos ativos. Com 1 unidade ativa, devolve essa unidade (**idêntico**, nem consulta a sessão). Com 2 ou mais, pergunta `current_org_id` com o JWT de quem chama (mt_ctx_org: sessão → última usada → origem) e confere se a unidade está entre os vínculos ativos. Sem JWT, com erro ou com unidade fora dos vínculos: **falha fechada**. Nunca usa "o primeiro vínculo". | vitest `org-scope.test.ts` (7 novos; 3 vermelhos antes) + SQL S1 |
| S1b | `createAgencyUser` / `setAgencyUserRole` / `loadCallerActor` (`user-management.server.ts`) e as chamadas em `admin-users.functions.ts` | Não recebiam o JWT de quem chama | Recebem `caller` (parâmetro opcional; o super-admin no contexto da plataforma continua igual via `actorOverride`) | coberto por S1 |
| S2 | `cadastro_equipe_destino(_actor,_org,_role)` (banco, chamada pelo cadastro de usuário) | Exigia `profiles.organization_id = _org`: gestor na 2ª unidade **não cadastrava** ali | Exige vínculo ativo em `_org` (já existia) + pessoa ativa. Com 1 unidade, vínculo e perfil coincidem em 489/489 pessoas reais (conferido), então a regra fica idêntica | SQL S2 (vermelho antes) |
| S3 | `carreira_plano_admin_log(_org,...)` (histórico do Meu Plano) | Na 2ª unidade, o autor ficava **NULO** | Autor registrado se houver vínculo ativo em `_org`. A linha nasce na unidade ativa e nada vai para a outra | SQL S3 (vermelho antes) |
| S4 | `carreira_plano_reabrir` (mesma prova no histórico) | idem S3 | idem S3 | SQL S4 (vermelho antes) |
| E1 | Edge `conta-max-bridge/core.ts` `bridgeOrgGate` (login pela Conta MAX) | `.maybeSingle()`: com 2 vínculos dava erro e **barrava o login** | Lê todos os vínculos ativos. Ticket com unidade precisa ser uma das unidades ativas da pessoa. Sem unidade no ticket, informa a origem. A unidade de trabalho continua sendo a da sessão (banco). Com 1 unidade: idêntico | vitest `conta-max-bridge-gate.test.ts` (3 novos; 3 vermelhos antes) |

## Pontos conferidos e mantidos (já seguros para 2 unidades)
- **RPCs com o JWT da pessoa** (`current_org_id`, `user_org`, `has_role`, gatilho `mt_1b_set_org`, todas as políticas RLS): já usam `mt_ctx_org`, ajustado na Fase 1 (M4/M5/M7). Isso cobre `captacao-remover-documento`, `agency-profile*`, `storage-org`, `leads-db`, `mural-module`, `agency-brand`, `oportunidades`, `AppShell` e as Edges `clicksign-*`, que autorizam por RPC com o JWT do usuário.
- **Edge `porta-sistemas/logic.ts`**: já filtra `organization_id = mapa.adm_org_id`. A pessoa entra no satélite da unidade mapeada se tiver vínculo ativo nela. Correto com 2 unidades.
- **Edge `suporte-satelite`** e **`support_ticket_origem_exec`**: chamados de satélite. Lá a pessoa tem uma só identidade, a de origem (M8: satélites usam a unidade de origem, decisão da Fase 0 sobre Fase 4). O chamado fica na unidade de origem. Mantido por desenho; é revisto na Fase 4 (satélites).
- **`sync-satelites`, `sync_estado_desejado`, `email_boas_vindas_dados`**: ajustados na M8 da Fase 1 (unidade de origem).
- **Rotinas por agência** (`exclusive-expiry-alerts`, `room-reservation-reminders`, `avisos-exclusividade`, `oportunidades-alerts`): percorrem as unidades pelos módulos, não pela pessoa. Não são afetadas.
- **`sale-notifications`, `clicksign-webhook`, `locacao-ia`, `leads-ia`**: a unidade vem do registro (venda, envelope, documento ou RLS), não da pessoa.
- **`platform-users.server` `platformActorFor`, `platform-organizations.server`**: ferramentas do dono da plataforma. A unidade do alvo vem do perfil (origem), e o desenho é da plataforma. A Fase 3 (tela) decide se vai mostrar a 2ª unidade ali.
- **`ai-indisponivel.server`**: avisa os donos da plataforma na unidade de origem deles. Não é afetado.
- **`mt_pc_author_scope`**: já aceita vínculo ativo (M5).
- **`mt_2a_*`, `handle_new_user`, `mt_require_org_new_user`** (app_metadata): travados pela M8 para quem tem 2 unidades.

## Desfazer
- Código: reverter os commits desta branch (o PR é um rascunho empilhado no #472).
- Banco: `supabase/rollback/20270201120800_multiunidade_m9_servidor_unidade_ativa.rollback.sql` devolve as 3 funções à definição original, que foi lida da cópia de produção.
