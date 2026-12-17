# Reativação · F1 (6238)

**Não publicar ou ativar.** A migration não cria nenhum titular, lista, prova, canal, reserva ou agendamento. Não habilita primeiras. Fechar a passagem antiga impede que o executor antigo prepare primeiras da Reativação da imobiliária histórica inclusive pela lista comum. O lembrete e as outras imobiliárias continuam no mesmo fluxo. O delta estrito exige o corpo conhecido da migration `20270124120000` ou o já protegido. Diferença no alvo exige parar e revisar.

## Contrato

- Só o titular da rodada e da configuração, ativo na imobiliária histórica e no contexto certo, com sessão válida e não emprestada, pode chamar as três RPCs autenticadas. Nenhum papel concede acesso. O cadastro privado de Denis é independente da configuração. Sem ele, nem o titular configurado abre a seleção.
- `lead_reativo_lote_previa(_ids uuid[])`: vazia só lista; se apta, guarda uma revisão opaca do conjunto exato e devolve `revisao`, textos e destinatários. Não é reserva. Impedimento, troca de sessão, data civil ou revisão invalidada: conferir de novo, nunca confirmar automaticamente. Tratar `42501` como sem acesso. Não reutilizar a prévia ao fechar ou trocar de contexto.
- `lead_reativo_lote_iniciar(_revisao uuid)`: a trava de configuração é a do preparo; há ainda trava por rodada, dois domínios de contato e unicidade em cada chave. A mesma revisão recupera o selo; outro conjunto não pode ser iniciado. `lead_reativo_lote_estado()` separa contagens e motivo sem expor o número dos chips. Perda de resposta: reler, não repetir o efeito. `preparo` não é pausa; a F2 deve registrar a falha em transação independente após 57014.
- O schema privado é **contrato de evidência, não fonte nova**. Sem confirmação de autoridade para a coorte exata original, arquivo vigente da C2S da Única, vigência do evento e da base de contato, histórico integral (inclusive destinos antigos), corte e total conciliado independente, saúde, canal oficial e correspondência exata dos textos aprovados, manter fechado. Não popular a partir do placar. Um prazo inventado para uma cópia local não prova vigência. A autoridade responsável deve invalidar o atestado ao mudar o estado. Não há leitor externo, importador ou concessão ao cliente para alimentar essas relações.
- Na F1 `executor_pronto()` é fechado e `saida` é privada. Só o laboratório substitui a capacidade **no descartável**. A F2 precisa conectar o executor atualizado ao contrato interno, mantendo bloqueada a versão antiga, e provar o modelo no adaptador antes de qualquer liberação. `saida` precisa ser consumida e confirmada no banco imediatamente antes do efeito externo, não no começo da rodada. Sem consumo positivo, zero chamadas. Nenhum 201 isolado comprova aceite. Nunca abrir a chave para o cliente. Não aplicar uma modificação operacional junto da F1.
- Rollback lógico `docs/sql/rollback/20270502120000_reativo_lote.rollback.sql`: retira RPCs do cliente sem desfazer o teto ou apagar a seleção. Não restaurar o preparador anterior. Não existe estorno de mensagem.

## Repetição exclusivamente local

Em máquina da fábrica, na raiz do repo, com id do cartão corrente no ambiente e a imagem local. O comando exige contêiner novo, rede `none` e memória de 1 GiB. Não há credenciais nem transporte.

```bash
set -euo pipefail
: "${HERMES_KANBAN_TASK:?}"
n=pg-$HERMES_KANBAN_TASK
docker run --pull never -d --network none --memory 1g --label max.cartao="$HERMES_KANBAN_TASK" --name "$n" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine
trap 'docker rm -f "$n"' EXIT
until docker exec "$n" pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done
python3 -B supabase/tests/reativo-lote/laboratorio.py
npx vitest run src/lib/leads-reativo-lote.route.test.ts
```

Laboratório: tabelas recortadas, sessão, papéis e contexto simulados, nome da imobiliária e frase do imóvel sintéticos. Funções da lista em `laboratorio.py` extraídas do repositório, incluindo guarda de sessão, dono, módulo, elegibilidade, texto e preparo reais. Não prova todas as políticas, gatilhos, autenticação GoTrue ou desempenho da instalação real. A matriz roda os privilégios do recurso em PostgreSQL; o teste de rota prova o transporte PostgREST do supabase-js com respostas simuladas, não substitui o teste do servidor.

O controle pré-migration precisa produzir a reserva indevida; depois, o mesmo teste não pode produzir nenhuma. A base `carga` é cópia da fixture local vazia de provas. Mede o cenário R2 (2.072 e 3.272 fictícios, três chips livres e um pausado), disputa por duas conexões, cancela em `pg_sleep` após débito e reverte/reaplica com selo povoado. Sem esses resultados, o kit não roda. A suíte principal usa a outra base e termina em rollback. Catálogo SQL: 20×5 + 10 = 110. Rota: 20×5 = 100. F2 e F3 são entregas posteriores; nenhuma jornada de navegador ou chamada a provedor nesta fatia.
