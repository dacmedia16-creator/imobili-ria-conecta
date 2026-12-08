# Gestão Diária — painel por corretor e subabas de Minha carreira (PR B)

Cartão t_15372fcf (fábrica t_36afb170, spec t_b020837b). Base: PR #535 (PR A, Gestão Diária).

## Decisões que valem (sem reabrir)

- **Denis 07/12:** admin/super_admin (broker/dono) **só acompanham**, não lançam. `podeVerMinhaCarreira` não muda.
- **Denis 08/12 (prevalece sobre a D5a da spec):**
  - **Minha carreira** mostra só os números da própria pessoa, para qualquer papel. **Não tem** subaba "Equipe"
    nem painel de equipe, nem para gestor/TL.
  - **Gestor/TL (e co-líder)** veem o painel por corretor em **/painel-equipe** ("Painel da Equipe"), só a própria
    equipe (mesma regra de `podeAcessarPainelEquipe` + `painel_equipe_equipes`).
  - **admin/super_admin** veem todas as equipes e "Empresa toda" em **Minha imobiliária**, só leitura.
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
| Subaba/painel de equipe em Minha carreira | não | não | não | não (sem a rota) | não | não | — | — |
| Painel em /painel-equipe | não (rota) | só a equipe dele | só a equipe dele | (já via o Painel da Equipe; sem "Empresa toda") | idem | não (rota) | só a própria org | — |
| Painel em Minha imobiliária | não (rota) | não (rota) | não (rota) | todas + "Empresa toda" | todas + "Empresa toda" | não (rota) | só a própria org | — |
| RPC com `_equipe_id` NULL | 42501 | só as próprias | só as próprias (sem equipe: vazio) | empresa toda | empresa toda | 42501 | só a própria org | 42501 |
| RPC com equipe alheia (mesma org) | 42501 | 42501 | 42501 | permitido | permitido | 42501 | — | 42501 |
| RPC com equipe de outra org | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 | 42501 |
| Botão de lançar (+1) no painel | não existe | não existe | não existe | não existe | não existe | — | — | — |

## Minha carreira em subabas (`?aba=`)

Gestão Diária (padrão) | Minha semana | Metas | Meu dinheiro | Conquistas | Meu Plano | Pendências e captações.
Nada foi removido: Minha semana = termômetro, próxima 1:1 e Diário completo; Pendências e captações = O que fazer
hoje, vouchers de fotos, Minhas captações e Oportunidades. O link antigo `?aba=mais` abre Minha semana.

## Testes

- SQL: `PSQL=... bash supabase/tests/run-gestao-diaria-painel.sh` (BEGIN…ROLLBACK, 62 asserções) e
  `bash supabase/tests/test-gestao-diaria-painel-mutacao.sh` (10 mutantes). Ensaio com dado real (só contagens):
  `supabase/tests/sim_unica_gestao_diaria_painel.sql`.
- Vitest: `src/components/gestao-diaria/PainelGestaoDiaria.test.tsx`,
  `src/routes/_authenticated/minha-carreira-abas.test.tsx`.
