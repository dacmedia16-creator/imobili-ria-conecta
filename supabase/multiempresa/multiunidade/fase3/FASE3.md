# Multiunidade — Fase 3 (tela: seletor + liberação da 2ª unidade) — t_bd292506

Autorizado por Denis em 02/12/2026 ("Pode fazer a fase 3"). Empilhada sobre a Fase 2 (PR #474, head 11ef5d2a), que está sobre a Fase 1 (PR #472).
**Sem produção:** nada aplicado no banco real, sem merge e sem deploy. A publicação das Fases 1 a 3 depende de "pode publicar" de Denis no tópico 6238.
Decisão de Denis: só o **dono da plataforma** libera a 2ª unidade. `admins_liberam` continua `false`; não existe botão nem atalho para ligá-lo.

## O que muda na tela
| # | Ponto | Antes | Depois | Teste |
|---|---|---|---|---|
| T1 | Seletor de unidade (`SeletorUnidade` no menu lateral, `src/lib/unidade-ativa.ts`) | não existia | Aparece **só** para quem tem 2+ unidades ativas (`minhas_unidades()`), fora do "Entrar como" e do contexto da plataforma. Mostra o nome completo da unidade atual. A troca usa `trocar_unidade` (registrada em `user_org_context_actions`) e só recarrega se o banco confirmar a unidade pedida. Antes de recarregar, limpa o estado da lista de vendas guardado no navegador. Se houver Meu Plano não salvo, a troca é recusada para não gravar na unidade nova. Com 1 unidade, ou com erro/banco sem a função, nada aparece | vitest `unidade-ativa.test.ts` + SQL T1/T5/T6 |
| T2 | Liberação (`Usuários da plataforma` → botão "Unidades", `UnidadesDialog`) | só por SQL | Diálogo na tela do dono da plataforma (rota já guardada por `guardPlatformRoute`): mostra unidades **do mesmo grupo**, situação (origem / liberada / não liberada), papéis, **quem liberou e quando** e histórico GRANT/REVOKE. Nenhum papel vem marcado, e o botão só habilita com ao menos 1 papel. Retirar pede confirmação e é recuperável (o vínculo fica inativo e pode ser liberado de novo) | vitest `platform-units.test.ts` + SQL T2–T4/T7 |
| T3 | Servidor (`platform-units.server.ts` / `.functions.ts`) | — | `assertPlatformAdmin` (falha fechada) **e** a RPC chamada com o JWT de quem age, para o banco conferir de novo e gravar o ator. Papéis vazios são recusados antes do banco. O dono não libera para si mesmo | vitest |
| M10 | `grant_second_unit` (banco) | `_roles` nulo = **copiava os papéis da origem** (incluindo admin) | `_roles` nulo/vazio = erro `22023` "Escolha os papeis…". Nada é copiado | SQL T2a/T2b/T7e (vermelhos sem a M10) |
| P1 | `Usuários da plataforma` (`platform-users.server`), ponto deixado "por desenho" no INVENTARIO-FASE2 | só a unidade de origem | Mostra "também em <unidade>" para quem tem 2ª unidade ativa. As ações de papel/ativar/editar desta tela continuam na **origem**; a 2ª unidade é gerida em "Unidades" | vitest existente + tela |

Fica para a Fase 4: suporte de satélite (`suporte-satelite`/`support_ticket_origem_exec`) e satélites Visita/Estudo.

## Ajustes vindos da revisão "tentar provar que está errado"
- **Outras abas:** a unidade vale para a sessão de login inteira, então todas as abas abertas usam a mesma. Quando uma aba troca de unidade, ela avisa as outras pelo evento `storage`, e elas recarregam já na unidade nova, sem dado da anterior na tela.
- **Meu Plano não salvo:** a troca agora é bloqueada com qualquer fila pendente do Meu Plano, incluindo a de quem está editando o plano de outra pessoa.
- **2ª unidade suspensa ou que saiu do grupo:** continua aparecendo na lista, para que sempre dê para retirá-la.
- **Ação sem dono identificado:** se não houver perfil de quem fez a liberação, a tela mostra "Desconhecido" e não atribui a ação ao dono da plataforma.
- **Erro inesperado do banco:** a tela mostra uma mensagem genérica, sem o texto técnico do banco.
- **Menos consultas:** o menu do computador e o do celular usam a mesma consulta `minhas_unidades` em cada carregamento da página.
- **Fica como está, por decisão:** no banco, `mu_pode_liberar` ainda aceita "admin ativo das duas unidades" quando `admins_liberam` = true. É o interruptor que Denis vai ligar pessoalmente no futuro. Hoje ele está false, e a tela/servidor só aceitam o dono da plataforma.

## Conferido e mantido
- Os papéis da tela (`auth.tsx`, `loadMyAccess`) leem `user_roles` com a RLS `org_isolation` (unidade atual): na 2ª unidade, só os papéis dela (SQL T5g/T5h/T5j).
- Caches em memória (`platform-context`, `route-access`, react-query) somem com a recarga completa depois da troca.

## Desfazer
- Código: reverter os commits desta branch (PR em rascunho empilhado no #474).
- Banco: `supabase/rollback/20270201120900_multiunidade_m10_papeis_obrigatorios.rollback.sql` devolve `grant_second_unit` à definição da M3.

## Limpeza (pedido do revisor da Fase 2)
Foram retirados do repositório os roteiros de apoio que citavam o container ou as pastas locais: `gen.py`, `ensaio.sh`, `up3.sh`, `s1.sh`, `iso_todos.sh`, `fase2/gen9.py`, `fase2/inv3.py` e `fase2/suites.sh`. Eles foram guardados fora do repositório, junto das evidências das tarefas. Ficaram os SQL de apoio, que não citam nada local.
