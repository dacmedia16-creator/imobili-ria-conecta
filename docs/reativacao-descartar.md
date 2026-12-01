# Reativação — botão "Descartar" (t_bc62f5dc, Denis 01/12/2026)

## O que faz
- Na página **Reativação**, cada lead de **"Responderam com interesse"** tem o botão **Descartar**.
- A confirmação pede o **motivo da perda** (a mesma lista do "Perdido" do lead) e uma observação opcional.
- Ao confirmar: o lead vai para a etapa **Perdido** com o motivo, sai de "Responderam com interesse" e aparece em
  "Sem interesse / pediram para sair" como **"Descartado · <motivo>"**. A assistente para de responder.
- O lead **continua no Reativo**: não vai para corretor, não vai para o banco de leads e segue oculto para os outros.

## Quem pode
- Só o **dono do Reativo** (`lead_config.reativo_dono_id`), o mesmo que distribui. A trava é no banco
  (`lead_reativo_descartar` → `lead_reativo_e_dono`). Outro admin, gestor ou corretor recebe "sem permissão".

## Se o cliente descartado escrever de novo (dentro dos 30 dias ou depois)
1. A mensagem **é gravada** na conversa (nada se perde).
2. O lead **volta para "Responderam com interesse"** (etapa "Novo", sem motivo de perda).
3. O dono recebe um **aviso no sino**: "Cliente descartado escreveu de novo".
4. A assistente **não responde sozinha**: o dono decide se distribui ou descarta de novo.
- Exceção: se a mensagem for um pedido para sair (SAIR), o lead **continua descartado** e vale a regra atual de SAIR.

## Motivos de perda
A migration cria os 7 motivos padrão (`leads_preparar_org`) só na imobiliária com Reativo configurado e **sem nenhum
motivo** (Única Escolha em 01/12: 0 motivos). Onde já houver motivos, nada muda.

## Desfazer
- Banco: `docs/sql/rollback/20270118120000_leads_reativo_descartar.rollback.sql` (devolve os descartados ainda no
  Reativo para "Novo", tira a RPC e o gatilho e volta a `lead_reativo_pagina` antiga; os motivos ficam).
- Site: revert do PR + `npx wrangler rollback` para a versão anterior.

## Testes
- `src/lib/leads-reativo-descartar.test.ts` (agrupamento, etiqueta, tela, migration).
- `PSQL="bash <hq.sh> -" PREREQ=1 bash supabase/tests/run-leads-reativo-descartar.sh` (homologação; falha antes /
  passa depois / rollback).
