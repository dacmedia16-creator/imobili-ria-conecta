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

## Rodada 4 — matriz de acesso das RPCs novas (correção excepcional autorizada pelo MAX Principal)

Revisão de TODOS os campos devolvidos pelas RPCs novas, comparados com a spec (§3.2, §3.5, §4, decisão 9):

| RPC / campo | Quem recebe | Base na spec |
|---|---|---|
| `locacao_trocas_ler.atual` (garantia, modelo, seguradora, tipo de caução) | quem vê a locação | mesmos dados que `locacao_detalhe` já entrega |
| `locacao_trocas_ler.minutas` (versão, garantia na geração, etiqueta) / `versao_minima` | quem vê a locação | `locacao_detalhe` já lista as minutas |
| `locacao_trocas_ler.trocas` (resumo: quem/quando/de→para/motivo) | contratos/admin, corretor da locação, gestora; **vistoria e demais: `[]`** | decisão 9 / §178 |
| `trocas[].campos_arquivados` | só contratos/admin (demais: null) | §178 |
| `locacao_trocas_ler.pedido_aberto` (motivo, modelo, nome do solicitante) | contratos/admin, corretor da locação, quem pediu; **gestora/vistoria/demais: null** | §3.5 ("Gestora/vistoria não veem") |
| `docs_arquivados` / `anexos_arquivados` | só contratos/admin (demais: `[]`) | §178 |
| `locacao_trocar_garantia_previa` | só contratos/admin (`locacao_troca_exige`); sem nome de arquivo nem nº de apólice | §3.2 |
| `locacao_trocar_garantia` | só contratos/admin; devolve ids, etapa e itens faltando | §3.2 |
| `locacao_troca_pedir` | só o corretor da locação; devolve id e nº de avisados | §3.5 |
| `locacao_troca_pedido_cancelar` | só quem pediu; **papel conferido antes do estado** (não revela se o pedido está aberto) | §3.5 |
| `locacao_troca_pedido_recusar` | só contratos/admin; **papel conferido antes do estado** | §3.5 |
| `locacao_avisos_reservar` (telefone) | só `service_role` (grant inalterado) | §3.5 |
| funções internas (`locacao_troca_*`, `locacao_aviso_contratos`, `locacao_tem_apolice`) | sem grant para `authenticated` | — |

Regressões SQL novas (falhavam antes 123/127, passam depois 127/127, clone `t22-pg`, transação desfeita, FP igual):
gestora `pedido_aberto` null; vistoria `pedido_aberto` null + sem trocas/arquivados; vistoria não recusa/descobre estado (42501);
quem não pediu não cancela/descobre estado (42501); positivas: corretor dono vê o pedido, contratos vê a faixa.
