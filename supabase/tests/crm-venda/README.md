# CRM Venda — contrato e provas da F1

Na raiz do repositório, no host da fábrica, defina `HERMES_KANBAN_TASK` com o cartão executor e `DUMP` com o caminho local do catálogo de referência anterior a Arquivar Venda (identificador `t_581c2bbe-20261213T181023Z.dump`). O laboratório **não lê dados de tabelas**: `pg_restore --schema-only -n public`, com donos, grants e erro fatal; o arquivo não entra no contêiner. Operações com `session_replication_role=replica` servem somente à montagem de fixtures sintéticas. Todas as chamadas de produto usam os gatilhos ativos. O bootstrap da imagem precisa de `not_after` em `auth.sessions`; a migration de Arquivo verifica a versão dos helpers de origem por hash. Não apontar para bases compartilhadas.

```bash
bash /data/hermes-workspaces/max-tecnologia/fabrica/resumir.sh bash supabase/tests/crm-venda/laboratorio.sh
```

- Cria Supabase PostgreSQL 17.6.1.165 sem rede, 1 GB, com rótulo do cartão, removido ao sair. Necessita Docker, `rg`, `pg_restore` compatível e Python 3, sem driver adicional.
- `kit.sh`: runner SQL v3 inalterado da fábrica. **104** = P/W/G/D × 22 + S01–16; `catalogo.txt` expandido. `antes.sql` e `expansao.sql` fotografam o legado; `suspenso.sql` fica entre a suspensão e a reabilitação. `matriz.sql` exige todos os subcasos por papel (inclusive anon real), SQLSTATE e estado após cada tentativa; `regras.sql` inclui a massa dos dois homônimos e a virada SP; `volume.sql` mede a resposta inteira. O runner desfaz tudo, inclusive a substituição do relógio civil e a montagem isolada de um estado histórico que o CHECK atual impede. Regressão separada: Arquivo, **123**.
- `concorrencia.py`: fora da transação do kit, valida os campos dos logs e os pares de correlação; A executa sem confirmar, B espera por A (`pg_blocking_pids`), outra conexão verifica estado após commit. Transferência, duas primeiras marcas, arquivo nas duas ordens, suspensão e revogação do CRM. Falta de espera, retorno ou estado diferente interrompe a prova.

## Consumidores

Respostas escalares JSONB, sem paginação tabular. `crm_venda_quadro()` → `{hoje_sp,total,itens}`: campos de `CRM_LEAD_COLS` mais `arquivado_em` (nulo), `imovel_interesse`, `temperatura`, `revisao` e `pode_classificar`. `hoje_sp` e `proximo_contato_em` são datas civis `AAAA-MM-DD` (contato pode ser nulo); instantes em UTC ISO 8601, com fração de até seis casas. **Devolver `atribuido_em` literal**, inclusive nulo: passar por `Date` pode perder microssegundos. Colunas opcionais presentes com nulo, não omitidas. Releitura obrigatória após perda de resposta ou mudança de contexto.

`crm_venda_temperatura_definir(_lead uuid, _temperatura text, _revisao bigint, _atribuido_em timestamptz)` → `{lead_id,temperatura,revisao}`. `quente`, `morno`, `frio` ou `null` explícito. Revisão inteira segura, zero sem linha; limpar não apaga a versão. `22023` domínio, `42501` acesso, `40001` conflito: atualizar antes de nova intenção. Não há argumentos opcionais: omissão ou nomes extras não resolvem a função (SQL `42883`); formato impossível de converter pode ser recusado pelo transporte/tipo antes da chamada.

`crm_venda_quentes_por_corretor(_transacao text)` → `{hoje_sp,total_grupos,grupos}`. `todos` ou `venda`; cada grupo contém só `responsavel_id,quentes,atrasados_quentes,sem_proximo_quentes`. Não chamar para Locação. Sem nome, dados de contato ou detalhes no agregado. As views auxiliares são INVOKER, fora de `public`; não expor schemas auxiliares no PostgREST.

## Voltar sem perda

Retirar as telas consumidoras primeiro. A rotina em `docs/sql/rollback/20270429120000_crm_venda_temperaturas.rollback.sql` espera as escritas e revoga os acessos novos. Mantém estrutura, RLS, vínculos, valores e revisões. Revalidar a matriz e reaplicar **só os acessos** pelo arquivo `.reativar.sql` da mesma pasta antes de devolver as telas. Não reexecutar o DDL inicial nem apagar histórico. Operação fora do laboratório requer aprovação separada.
