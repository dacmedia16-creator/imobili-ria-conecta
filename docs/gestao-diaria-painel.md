# Gestão Diária — painel por corretor e subabas de Minha carreira (PR B)

Cartão t_15372fcf (fábrica t_36afb170, spec t_b020837b). Base: PR #535 (PR A, Gestão Diária).

## Decisões que valem (sem reabrir)

- **Denis 07/12:** admin/super_admin (broker/dono) **só acompanham**, não lançam. `podeVerMinhaCarreira` não muda.
- **Denis 08/12 (prevalece sobre a D5a da spec):**
  - **Minha carreira** não ganha o painel novo (`gestao_diaria_painel`) nem subaba "Equipe", para nenhum papel.
    **Exceção legada, que não muda:** a subaba "Minha semana" mantém o **Diário completo** de antes. Para
    gestor/TL, ele já tinha o botão "Diário da equipe" / "Equipe: feito x meta" (`carreira_diario_equipe` /
    `EquipeMetas`), quando o Diário está habilitado. Esse bloco não é o painel novo: não foi criado nem ampliado
    aqui, e continua filtrado por `papeisNaCarreira` (admin/super_admin não herdam a visão de equipe ali).
  - **Gestor/TL (e co-líder)** veem o painel por corretor em **/painel-equipe** ("Painel da Equipe"), só a própria
    equipe (`painel_equipe_equipes` + a RPC). O co-líder tem papel gestor/TL; o vínculo em `team_co_leaders` é
    conferido no banco.
  - **admin/super_admin** veem o painel novo **só em Minha imobiliária**, com todas as equipes e "Empresa toda",
    só leitura. Em /painel-equipe, continuam entrando na tela antiga como antes (a guarda da rota não muda), mas
    **sem** o bloco novo, nem quando acumulam gestor/TL (`mostraPainelNoPainelEquipe`).
  - Sem botão de lançar nos painéis. Ninguém vê mais do que hoje. Financeiro continua sem acesso.

## Banco: `gestao_diaria_painel(_mes date, _equipe_id uuid DEFAULT NULL)`

Migration `20270310120000_gestao_diaria_painel.sql` (acima da main `20270308` e do PR #535 `20270309`; a
`20270306` da spec ficaria abaixo delas). Só cria a função; nada de produção é alterado.

- `plpgsql STABLE SECURITY DEFINER SET search_path TO ''` (padrão de `meu_diario_contagens`); `REVOKE` de
  `PUBLIC, anon`; `GRANT` a `authenticated, service_role`.
- Permissão = `metas_equipe_escopo(_equipe_id)` (regra de produção de "Metas das equipes"), checada **antes** do
  mês. Mês: do atual (SP) até 12 meses atrás; fora disso `22023`.
- Atividades: `carreira_diario` do mês (tipo antigo `visita` fora). Captação: critério de `meu_diario_contagens`.
  Venda: soma de `lados` de `metas_equipe_realizado` no mês. Equipe = a vigente hoje.
- Rollback: `supabase/rollback/20270310120000_gestao_diaria_painel.sql` (DROP + registro da versão).

## Matriz de acesso

| Item | corretor | TL | gestor | admin | super_admin | financeiro | outra org | anon |
|---|---|---|---|---|---|---|---|---|
| Painel novo em Minha carreira | não | não | não | não (sem a rota) | não | não | — | — |
| Diário completo legado (Minha semana) | só o próprio | botão de equipe legado | botão de equipe legado | — | — | — | — | — |
| Painel novo em /painel-equipe | não (rota) | só a equipe dele (co-líder: a que co-lidera) | só a equipe dele | não (tela antiga sim) | não (tela antiga sim) | não (rota) | só a própria org | — |
| Painel em Minha imobiliária | não (rota) | não (rota) | não (rota) | todas + "Empresa toda" | todas + "Empresa toda" | não (rota) | só a própria org | — |
| RPC com `_equipe_id` NULL | 42501 | só as próprias | só as próprias (sem equipe: vazio) | empresa toda | empresa toda | 42501 | só a própria org | 42501 |
| RPC com equipe alheia (mesma org) | 42501 | 42501 | 42501 | permitido | permitido | 42501 | — | 42501 |
| RPC com equipe de outra org | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 |
| Botão de lançar (+1) no painel | não existe | não existe | não existe | não existe | não existe | — | — | — |

## Leitura completa (teto do PostgREST)

A tela lê a RPC em páginas de 1000 linhas (`max_rows` do PostgREST), com ordem estável igual à da função:
`equipe_nome` (nulos por último), `nome`, `user_id`. A leitura só para quando uma página vem menor que 1000.
Se qualquer página falhar, a tela mostra o erro e **nenhum** total, tabela ou cartão, para não exibir um subtotal
como se fosse o total (`lerPainelCompleto` em `src/lib/gestao-diaria-painel.ts`).

## Minha carreira em subabas (`?aba=`)

Gestão Diária (padrão) | Minha semana | Metas | Meu dinheiro | Conquistas | Meu Plano | Pendências e captações.
Nada foi removido: Minha semana = termômetro, próxima 1:1 e Diário completo; Pendências e captações = O que fazer
hoje, vouchers de fotos, Minhas captações e Oportunidades. O link antigo `?aba=mais` abre Minha semana.

## Testes

- SQL: `PSQL=... bash supabase/tests/run-gestao-diaria-painel.sh` (BEGIN…ROLLBACK, 68 asserções, com co-líder via `team_co_leaders` e controle sem o vínculo) e
  `bash supabase/tests/test-gestao-diaria-painel-mutacao.sh` (10 mutantes). Ensaio com dado real (só contagens):
  `supabase/tests/sim_unica_gestao_diaria_painel.sql`.
- Vitest: `src/components/gestao-diaria/PainelGestaoDiaria.test.tsx` (inclui 1.001 linhas e falha da 2ª página),
  `src/routes/_authenticated/painel-gestao-diaria-rotas.test.tsx` (guarda executada e página renderizada por
  papel, nos dois pontos de entrada, mais o menu), `src/routes/_authenticated/minha-carreira-abas.test.tsx`.
