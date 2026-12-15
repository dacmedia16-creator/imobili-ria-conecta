# Reativação · F2 (6238) — executor protege as primeiras

**Não publicar ou ativar.** `executor_pronto()` continua `false`: nenhuma primeira de Reativação da Única sai
enquanto não houver prova de canal oficial e modelo (fatia própria). Esta fatia só conecta o executor ao contrato.

## O que muda

- **F2a · migration `20270503120000_reativo_executor.sql` (aditiva):**
  - `reativo_lote.barrado(lead)`: lead da Reativação da Única ainda sem primeira real do aquecimento e sem
    mensagem do cliente. A fila comum/antiga passa a excluí-lo em 6 entradas (por âncora exata; se o corpo
    mudou, a migration para): `lead_ia_iniciar` (gatilho), `lead_ia_primeira_auto_proximo`,
    `lead_ia_reengajar_reservar`, `lead_ia_toque15_elegivel` (usada por `lead_ia_toque15_candidatas`),
    `lead_ia_espera_preparar`, `lead_ia_envio_reservar`. Quem já recebeu a primeira real ou já escreveu
    segue igual (respostas e conversas preservadas).
  - `lead_reativo_saida(_envio)` (só service_role): autorização atômica e única antes do transporte. Delegada
    a `reativo_lote.saida()` da F1 (titular, organização, destino, canal, modelo, texto exato, arquivo, janela de
    seis meses, base, supressões, histórico, reserva própria). Lead comum e lembrete: `{exige:false}`. Envio
    desconhecido ou primeira de Reativação fora do lote: `{exige:true, ok:false}`.
  - `lead_reativo_conciliar(_envio,_resposta,_provedor_id,_em)`: grava `recusado`/`sem_id`/`incerto`/`aceito`/
    `entregue` só depois da saída autorizada; aceite exige ID e hora; entrega só do mesmo ID; nunca rebaixa,
    nunca estorna, nunca libera reenvio.
  - `lead_reativo_preparo_falhou(_codigo)`: `57014`/`preparo` em transação própria após o preparo desfeito;
    bloqueia a rodada (`impedimento='preparo'`) sem débito.
- **F2b · executor** (`leads-aquecer.ts`, `leads-ia-retorno.server.ts`, `leads-ia-canal.ts`): mesmo fluxo
  `aquecerUmaRodada → lead_aquecer_preparar_chips → [saída] → adaptador → [conciliação] → lead_aquecer_resultado`.
  Sem resposta positiva (inclusive sem a RPC), zero transporte. Incerteza (timeout/rede) fica comprometida em
  `enviando`, sem resultado `falhou` e sem reenvio. Logs JSON só com operação, id do envio, organização,
  resultado e duração.

## Reversão

`docs/sql/rollback/20270503120000_reativo_executor.rollback.sql`: mantém `executor_pronto()=false`, retira a
conciliação e o registro de preparo do service_role e **mantém** o filtro da fila comum, o selo, as reservas, as
respostas e o histórico. Não restaura nenhum legado capaz de enviar primeiras. O código TS sem a RPC falha fechado.

## Repetição exclusivamente local

```bash
set -euo pipefail
: "${HERMES_KANBAN_TASK:?}"
n=pg-$HERMES_KANBAN_TASK
docker run --pull never -d --network none --memory 1g --label max.cartao="$HERMES_KANBAN_TASK" --name "$n" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine
trap 'docker rm -f "$n"' EXIT
until docker exec "$n" pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done
python3 -B supabase/tests/reativo-executor/laboratorio.py
npx vitest run src/lib/leads-reativo-executor.route.test.ts
```

O laboratório reusa o da F1 sem alterá-lo, acrescenta as entradas legadas reais extraídas das migrations, prova o
RED (`antes.sql`: a fila comum escolhe e reserva a primeira sem lote) e o GREEN depois da F2a, ensaia
aplica → reverte → reaplica, roda a regressão F1 (SQL 110) e a suíte F2 (SQL 110 = 20×5 + 10) pelo kit.
Rota: 104 = 20×5 + 4, cliente supabase-js real, RPCs reais (`depsAquecerRpc`), banco e provedor fictícios.
