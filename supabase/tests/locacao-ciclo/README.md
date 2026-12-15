# F1 — contrato de ciclo de Locação

Uma expansão de banco. Sem tela, assinador, worker ou ativação. Não executar em base compartilhada.

## Reproduzir na fábrica

Na raiz do checkout, com `HERMES_KANBAN_TASK` do cartão em execução, imagem Supabase PG17 já em cache e dependências locais:

```bash
F=/data/hermes-workspaces/max-tecnologia/fabrica
bash "$F/resumir.sh" python3 supabase/tests/locacao-ciclo/testar.py
bash "$F/resumir.sh" npm test -- src/lib/locacao-ciclo.route.test.ts
```

O script só aceita o contêiner novo que cria (rede none, 1 GiB, rótulo, nonce). Usa papéis da imagem, migrations e ACLs de Locação, funções originais de contexto sobre vizinhos reduzidos e sessões fictícias; não é um dump de produção. Compara dados, eventos e RPCs antes/depois, prova 28 esperas com `pg_blocking_pids` e lê os efeitos por novas conexões. O runner v3 externo inalterado exige o catálogo exato (20×16 + 8). A suíte de rota (20 + 6) usa `beforeLoad` da rota de detalhe (`guardLocacaoRoute`), chamadores RPC e cliente reais, interceptando somente HTTP. Não há handler de upload no caminho dessas chamadas. O teste de rede não prova autorização: o oráculo de autorização é o SQL.

A prova de legado roda as mesmas consultas e transições antes e depois da aplicação, com as portas vazias. `documento_ver`, `anexo_ver`, `minuta_ver`, `final_ver` e `pacote_preparar` mantêm suas autorizações inclusive em encerrada e arquivada. Consultar não autoriza registrar, emitir link, reservar nem reenviar. F2 deve preservar a leitura interna autorizada sem entregar uma URL pública reutilizável.

Nas filas legadas, `enviando` impede transições por 10 minutos desde a reserva do aviso (na ausência dela, desde a criação) ou a criação do envio de documento final. Não há mudança de status nem repetição automática. Isso **não** prova drenagem: as reservas privadas F1 não expiram por idade. Antes de ativar, comprovar que nenhum efeito externo pode sobreviver à janela sem reserva explícita.

## F3/F4 — contrato autenticado

- `locacao_lista` e `locacao_detalhe` acrescentam `ciclo` (não em `locacao_json`): `envio` = nunca/enviada/incerta, `primeiro_envio` e `arquivada_em` são instantes anuláveis, `arquivada`, `excluir`, `arquivar`, `reabrir`, `reabrir_pre` booleanos e `revisao` UUID opaco anulável. Sem data comprovada não inferir data. Sem capacidade não renderizar ação. Arquivada prevalece sobre encerrada, sem mudar a etapa. `locacao_consultar_imovel` separa `arquivadas` da contagem e dos códigos ativos, sem remover o imóvel da avaliação de disponibilidade.
- `locacao_excluir(id,revisao,confirmar,operacao)` exige o booleano JSON true; `locacao_arquivar(id,revisao,operacao)` e `locacao_reabrir(id,revisao,operacao)` usam UUIDs. Uma operação UUID nova por intenção, repetir **os mesmos** parâmetros se perder a resposta. Retorna `{ok,situacao,recibo}` para exclusão e `{ok,situacao,revisao,reativada}` para as demais. `locacao_recibo(recibo)` retorna apenas `{estado}` ao solicitante autorizado. Nunca reaplicar uma ação automaticamente com revisão nova. Após sucesso/replay recarregar lista e detalhe; em 42501 pedir atualização, sem confirmar existência.
- Em toda escrita operacional, inclusive RPC direta, usar `x-locacao-revisao` da intenção específica da aba, por requisição, nunca em header global. Mesmo com ações desligadas, após um ciclo a ausência também falha com 42501. Antes da ativação e sem ciclo, o legado sem header continua válido. P3 é `ativa/pre_analise/devolvida`; mostrar a orientação. A correção não envia. Reenvio explícito e decisão exigem revisão atual.
- Encadear somente pela `revisao_ficha` devolvida sob trava. Não confundir com a `revisao` numérica do texto. Sem sucessora, encerrar a intenção. Só então atualizar a tela; nunca reler para repetir ou concluir uma cadeia antiga. A revisão não autoriza: continuam valendo os papéis, a etapa e as validações originais.

| Entrada (prefixo `locacao_`) | Origem da intenção e limite |
| --- | --- |
| Criar / excluir, arquivar e reabrir | Nova ficha / argumentos próprios acima. |
| Pré, tipo, decisão, modos e convites, contrato, moradores, envio da documentação, montagem, texto, preparar/registrar/remover arquivos | `ciclo.revisao` da lista ou detalhe. Salvar → preparar → reservar → registrar: carregar cada sucessora. Guardar texto delega ao registro da minuta e devolve a versão após o vínculo. |
| Minuta do corretor, ações de Contratos e pós-assinatura, andamentos, agendamento, protocolo, lançamento, troca de garantia e pedidos | Mesma regra, inclusive ao resolver por ID do filho. Cancelamento pelo autor ainda visível; resolução conforme pendência. Retornos booleanos são terminais. |
| Dados para pagar parceiro | `parceiro_pag_ler.revisao_ficha` com parceria e permissão quando exigida, inclusive para Financeiro sem detalhe. Não se aplica a baixas, repasses nem manutenção independente de contrato. |
| Leituras internas | `*_ver` não autoriza escrita. Para o pacote, preparar e montar em privado, só entregar após `pacote_registrar` confirmar. Revalida o preparo e exige download e evento na mesma transação, sem avançar a revisão, inclusive encerrada ou arquivada. Falha em qualquer passo impede a entrega. |

## F2 — fronteira de efeitos

`upload`, `ia` e `assinatura` retornam também `revisao` (UUID da própria reserva). Exemplos: `leitura_preparar.revisao_ficha` → reserva IA → `leitura_gravar`; `final_registrar.revisao_ficha` ou intenção de reenvio → reserva assinatura → `final_reservar` (terminal, somente serviço). Propagar o UUID como header também no serviço. Ao drenar, `liberar` aceita a chave mesmo após uma disputa, mas só devolve `revisao_ficha` se o header ainda corresponde. Serializar lotes. Não usar `consultar` para substituir a intenção da aba.

Reenvio: o componente de finais a partir de Assinatura e `enviarFinalLocacao` já permitem solicitar ao destinatário do tipo, com telefone apto, inclusive a Staff no escopo. Não basta conseguir ler: exigir ficha ativa não arquivada, sessão apta, checagem autenticada do documento, canal, supressões e reserva privada com intervalos originais. O UUID não garante envio. Convites públicos seguem validade, segredo e ciclo; conclusões de filas seguem a reserva, não uma nova intenção.

`locacao_ciclo_servico(id,modo,chave)` é **somente service_role**, nunca pass-through do navegador. O serviço verifica a identidade, vínculo, escopo, etapa e finalidade pela porta original. `consultar` com chave nula dá a revisão para preparar a operação interna. Com id e revisão, `upload`, `download`, `ia`, `assinatura` ou `link` criam `{reserva}` antes de emitir. Guardar o vínculo autorização/finalidade no servidor. Revalidar acesso e chamar `consumir` com id e reserva também no uso. `liberar` só ao encerrar o efeito e drenar a autorização; sem expiração automática. Em crash reconciliar manualmente, não presumir cancelamento. Não expor reserva nem chave privilegiada.

Depois do commit, `limpar` com id e chave nulos reserva uma tarefa ou retorna null. Resposta privada `{reserva,prefixo}` inclui bucket `locacao-documentos/`, organização UUID e ficha UUID seguidas de barra. Usar API do bucket, percorrer todas as páginas e subpastas, revarrer após validade máxima **e** término de transferências; nunca confiar apenas em linhas de documentos. `falhou` ou `concluida` com id nulo e reserva atual; confirmar só após provar vazio. Tarefa em curso pode ser retomada após 30 min, reserva anterior não conclui. Alertar e repetir com espera limitada. Nada disso revoga por si só uma URL já assinada.

## F2A — avisos

`fila` (id e chave nulos) retorna lote interno de até 50 IDs com novos avisos válidos. Usar a reserva/conclusão vigente, conferir destinatário, preferência, vez, trava `LOCACAO_AVISOS_WHATSAPP` e resultado antes de transportar. `correcao_pre` só ao titular ativo mesmo sem papel corretor; `reenvio_pre` só à gestora por papel. Sem fallback. `retomar` com chave = id de aviso só para falha conhecida ainda válida (janela de 24 h). Não repetir resultado incerto. Não mexer na trava de finais. Não consumir por aba aberta.

## Condições de liberação e reversão

Portas privadas por organização ausentes/desligadas por padrão: `acoes`, `drenado`, `limpeza`, `avisos`. Não ativar antes de F2, F2A, F3, F4, autorização e auditoria de todos os acessos antigos. `drenado` exige prova de que não existem emissores antigos, URLs/transferências vivas sem reserva ou operações externas sem acompanhamento. Conferir ownership, ACLs, RLS, gatilhos, versões das RPCs e grafo completo. O recorte tem 24 FKs diretas e um pagamento indireto. Tecnologia precisa reconciliar as outras quatro referências externas informadas sem FK direta: qualquer tabela pública não mapeada com `locacao_id` impede a exclusão, mesmo vazia. Não contornar por flag.

Aplicação transacional bloqueia a tabela; se âncora ou contagem divergir, abortar e reconciliar. Antes do primeiro uso apenas, reversão em transação única (`psql -X -v ON_ERROR_STOP=1 -1 -f docs/sql/rollback/20270430120000_locacao_ciclo.rollback.sql`). Após uso, suspender ações e consumidores, guardar metadados, tarefas e proteções e corrigir para frente. Uma exclusão confirmada é irreversível. Sem merge ou deploy nesta etapa.
