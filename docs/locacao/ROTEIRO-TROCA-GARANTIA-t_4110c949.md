# Roteiro manual §8.2 (itens 1–8 e 7b) — troca de garantia/modelo (t_4110c949)

Ambiente: clone local isolado (Postgres 17 Supabase, container `t22-pg`), **uma única transação revertida**
(`BEGIN … ROLLBACK`). Nada em produção: a migration **não** foi aplicada em produção; homologação Supabase está em
20261129 (sem a fila de avisos), por isso o ensaio usa o clone. Locação fictícia `R1`; pessoas escolhidas por papel
dentro da transação; nenhum nome/telefone no log. A trava `LOCACAO_AVISOS_WHATSAPP` fica desligada: os avisos só
ficam `pendente` na fila, nada é enviado.

Como rodar de novo:

```bash
PSQL="docker exec -i t22-pg psql -U postgres" bash supabase/tests/run-locacao-troca-garantia.sh
# controle negativo (tem de FALHAR):
MIG=/dev/null PSQL="docker exec -i t22-pg psql -U postgres" bash supabase/tests/run-locacao-troca-garantia.sh
```

O roteiro está em `supabase/tests/locacao-troca-roteiro.sql`: cada passo chama, com o papel certo, as **mesmas RPCs
que a tela chama** (`locacao_trocas_ler`, `locacao_trocar_garantia_previa`, `locacao_trocar_garantia`,
`locacao_troca_pedir`, `locacao_detalhe`). O que aparece na tela (botões, diálogo, faixa, etiqueta) é conferido nos
testes de tela `src/lib/locacao-troca-tela.test.ts` e `src/lib/locacao-troca-minuta-etiqueta.test.ts`.

| Passo | Conferido | Resultado |
|---|---|---|
| 1 | Contratos abre R1 em Minuta, Seguro-fiança (Porto), v1 enviada | ok |
| 2 | Prévia → Fiador: faltam docs do fiador, volta à Documentação devolvida, v1 vira histórico; nada gravado | ok |
| 3 | Confirmar: evento no histórico; apólice no grupo arquivado; nenhum arquivo some; link do fiador não gerado; v1 com etiqueta "gerada com a garantia anterior (Seguro-fiança (Porto))" | ok (4 checagens) |
| 4 | Corretor: 1 aviso `devolvida` pendente só para ele; envia docs do fiador; Montagem de fiador sem seguradora/nº de apólice | ok (3) |
| 5 | Volta para Seguro-fiança (Porto): apólice Porto reativada, nº volta, link do fiador invalidado, nada apagado | ok |
| 6 | Só modelo: Porto → Pottencial + residencial → comercial: apólice Porto deixa de valer (pendente), exige v2; v1 etiquetada, v2 sem etiqueta | ok (2) |
| 7 | Corretor e gestora recusados (42501); pós-assinatura recusada (22023) | ok (3) |
| 7b | Corretor pede Seguro-fiança → Fiador: evento; `troca_pedida` pendente para contratos (3, nunca o corretor); clicar de novo não cria linha; faixa para a Larissa; atendido pela troca; `devolvida` só se faltar documento | ok (6) |
| 8 | Assinatura com envio registrado: bloqueado com a mensagem | ok |

Execução (04/12/2026, head deste PR): `TOTAL=118 ok=118 falhas=0` (96 da suíte + 22 do roteiro); impressão digital
do banco igual antes/depois do rollback; controle negativo `MIG=/dev/null` falha.

Regressões da 1ª devolução do revisor (mesma suíte, contra a migration do head anterior `a47ad988`):
`TOTAL=96 ok=85 falhas=11` — falham, entre outras, "Porto → Pottencial: sem apólice valendo (trava das chaves
volta)" e "v1 (Porto → Tokio, mesma garantia): etiqueta da combinação anterior". Com a correção: 96/96.

## 3ª rodada (devolução 2 do revisor: autorização em `locacao_trocas_ler`)

`docs_arquivados` e `anexos_arquivados` passam a vir preenchidos só para contratos/admin (os demais recebem `[]`),
como já era com `campos_arquivados`. Quatro casos novos na suíte, logo depois da troca Porto → Pottencial (apólice
AP-1 arquivada): contratos recebe a apólice arquivada com nº; corretor e gestora recebem o resumo das trocas sem
`docs_arquivados`, `anexos_arquivados`, `campos_arquivados` e sem o nº AP-1 em parte nenhuma da resposta; admin (sem
papel contratos) recebe tudo.

- Antes da correção (mesma suíte, migration do head `fd707c7b`): `TOTAL=122 ok=120 falhas=2` — falham "corretor: sem
  docs_arquivados…" e "gestora: vê o resumo, sem docs_arquivados…".
- Depois: `TOTAL=122 ok=122 falhas=0`; impressão digital igual após o rollback; `MIG=/dev/null` falha.
- Outras rotas: a tela só lê arquivados por `locacao_trocas_ler` (`lerTrocasGarantia`); `locacao_detalhe` lista só
  documentos/anexos com `arquivado_troca_id IS NULL`; a prévia (que devolve itens/tipos arquivados, sem nome de
  arquivo nem nº) exige papel contratos; as tabelas `locacao_documentos`/`locacao_anexos` não têm acesso direto para
  `authenticated`.
