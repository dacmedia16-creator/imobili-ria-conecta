# SPEC — CRM "+ Novo lead" com escolha do funil (Venda / Captação / Locação)

Cartão t_6845499e · pedido de Denis (12/12/2026) · repo `origin/main` 28de0b89 · **somente leitura; nada aplicado; banco de produção não lido.**
Maquete: `maquete.html` (celular 390 px, 3 botões).

## 1. Problema
"Novo lead" só cria lead no funil de Venda. Quem cadastra à mão um proprietário (Captação) ou um inquilino (Locação) precisa criar e depois trocar o funil (`crm_definir_funil`: dois passos, gera evento 'funil', e o aviso/distribuição já saiu).
Pedido: ao criar, escolher **Venda, Captação ou Locação**; o lead nasce direto no funil certo e aparece na aba certa.

Causa (confirmada no código): `public.lead_criar(_nome,_telefone,_email,_origem,_mensagem,_capture_id,_responsavel_id)` (corpo vigente em `supabase/migrations/20270304120000_crm_novo_lead_corretor.sql`) não recebe funil; o INSERT de `lead_inserir` usa o DEFAULT `'venda'` de `leads.funil`. `criarLead` (`src/lib/leads-db.ts:219`) e `NovoLeadDialog` não enviam funil.

## 2. Quem usa
Admin e gestor (diálogo completo) e corretor / team leader (diálogo "o lead fica com você") — os mesmos que já veem "+ Novo lead" hoje. Nada muda quanto a quem pode.

## 3. Regras de negócio
1. Três funis: `venda`, `captacao`, `locacao`. Etapa inicial `novo` é válida nos três (CHECK `leads_etapa_do_funil`) — não há etapa nova.
2. O lead é gravado com o funil escolhido **antes** de `lead_distribuir` / `lead_notificar` (aviso e rodízio saem já com o funil certo; nenhum evento 'funil' é criado, porque não houve troca).
3. Sem `_funil` na chamada = `'venda'` (quem chama hoje continua igual).
4. `_funil` fora dos três valores (inclusive NULL) → `22023 'Funil invalido'`, nada é criado.
5. "Próximo contato obrigatório" continua nos 3 funis (nada muda nessa regra).
6. Sem campo novo além da escolha do funil. Sem mudança de RLS, permissões, visibilidade ou leads existentes.

## 4. Decisões (ADR curto)
- **D1 (orquestrador)** `lead_criar` ganha `_funil text DEFAULT 'venda'` como **último** parâmetro. `DROP FUNCTION` da assinatura de 7 argumentos + `CREATE` da de 8, na mesma transação, para não existir sobrecarga (com sobrecarga o PostgREST responderia "ambíguo"). Alternativa descartada: `crm_definir_funil` depois do insert (não atômico, evento 'funil', aviso já enviado). Reversível (rollback abaixo).
- **D2 (verificado nesta spec)** Li o código das funções/gatilhos que rodam na criação: `zz_lead_ia_iniciar`/`lead_ia_iniciar`, `lead_ia_primeira_msg`, `lead_ia_liberado`, `lead_ia_status_saida`, `lead_distribuir`, `lead_notificar` e `lead_portal_aviso_enfileirar`: **nenhuma lê `funil`** (0 referências). Os gatilhos de `leads` são `AFTER INSERT` (IA), `AFTER UPDATE OF responsavel_id` (aviso de portal), `AFTER UPDATE OF anuncio_codigo, portal_transacao` e `BEFORE UPDATE OF etapa, responsavel_id` (arquivado): **nenhum dispara em `UPDATE OF funil`**. Logo a solução é: `lead_inserir` fica **intacta** (assinatura e corpo; tem 5 versões e é chamada por C2S, Grupo OLX, Chaves na Mão, Cliquei Mudei) e `lead_criar` faz `UPDATE public.leads SET funil = _funil WHERE id = _id` logo após o `lead_inserir`, na mesma transação, antes de distribuir/notificar. Sem GUC e sem parâmetro novo em `lead_inserir`. Se um dia um gatilho passar a ler `funil` no INSERT, esta decisão precisa ser refeita (o teste 20 só vigia a assinatura; a conferência de gatilhos que leem `funil` fica no PR: `grep -n funil` nas funções de INSERT).
- **D3** `NovoLeadDialog` recebe `funilInicial?: Funil` (padrão `'venda'`); `onCreated(funil)` devolve o funil escolhido.
- **D4** Fatia única (1 cartão): migration + leads-db + diálogo + CrmPagina + testes.
- **D5** Validação do funil depois do portão de papel (quem hoje recebe 42501 continua recebendo 42501; anon sem EXECUTE continua sem EXECUTE).
- **D6** `NovoLeadForm` ganha `funil?: Funil` (opcional, para não quebrar chamadores/testes existentes); `criarLead` **sempre** envia `_funil` (default `"venda"`).
- **D7** Sem `useEffect` de sincronização por aba: o diálogo guarda `funil` em estado próprio, reinicializado para `funilInicial` toda vez que `open` passa a `true`.

## 5. Dados / migration — **precisa de aprovação de Denis** (altera função em produção)
- Tabela: nenhuma. Só função `public.lead_criar`. Versão: **gerada por `fabrica.py proxima-migration`** (conferir também PRs abertos).
- Rollback: `docs/sql/rollback/<versão>_lead_criar_funil.rollback.sql` = `DROP` da de 8 argumentos + `CREATE` da de 7 com o corpo **literal** de `20270304120000_crm_novo_lead_corretor.sql` + `REVOKE/GRANT` igual.
- ACL de hoje (de `20261025120000_leads_piloto.sql:392`, nunca alterada depois): `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated, service_role`. O DROP apaga a ACL: **repetir os dois comandos na nova assinatura** e a suíte prova.

Esqueleto (o programador copia o corpo vigente literal e acrescenta só as linhas marcadas `-- NOVO`):
```sql
BEGIN;
DROP FUNCTION public.lead_criar(text, text, text, text, text, uuid, uuid);
CREATE FUNCTION public.lead_criar(_nome text, _telefone text, _email text, _origem text,
    _mensagem text DEFAULT NULL::text, _capture_id uuid DEFAULT NULL::uuid,
    _responsavel_id uuid DEFAULT NULL::uuid, _funil text DEFAULT 'venda'::text)   -- NOVO
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE ... (igual)
BEGIN
  IF NOT public.leads_gestor() THEN
    <portão de papel e demais checagens do ramo corretor — literais>
    IF _funil IS NULL OR _funil NOT IN ('venda','captacao','locacao') THEN          -- NOVO (depois do portão de papel)
      RAISE EXCEPTION 'Funil invalido' USING ERRCODE = '22023';
    END IF;
    ... (contato repetido, set_config, lead_inserir — literais)
    _id := public.lead_inserir(_org, _nome, _telefone, _email, _origem, _mensagem, NULL, _me, false, NULL, NULL);
    PERFORM set_config('app.lead_sem_ia', '', true);
    UPDATE public.leads SET responsavel_id = _me, ..., funil = _funil, updated_at = now() WHERE id = _id;  -- NOVO: funil = _funil no UPDATE que já existe
    ...
    RETURN _id;
  END IF;
  IF _funil IS NULL OR _funil NOT IN ('venda','captacao','locacao') THEN            -- NOVO
    RAISE EXCEPTION 'Funil invalido' USING ERRCODE = '22023';
  END IF;
  IF _responsavel_id IS NOT NULL AND NOT public.lead_pode_ser_responsavel(...) THEN ... (literal)
  _id := public.lead_inserir(...);                                                  -- literal
  UPDATE public.leads SET funil = _funil WHERE id = _id;                            -- NOVO (antes de distribuir/notificar)
  IF _responsavel_id IS NOT NULL THEN ... (literal) ELSE PERFORM public.lead_distribuir(...) END IF;
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.lead_criar(text,text,text,text,text,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_criar(text,text,text,text,text,uuid,uuid,text) TO authenticated, service_role;
COMMIT;
```
Atenção: o UPDATE de `funil` não passa `updated_at` extra no ramo gestor (igual ao resto do corpo). Não mexer em `lead_ia_iniciar`, `lead_c2s_aviso_texto`, `lead_inserir`, `crm_definir_funil`, RLS.

## 6. Telas e arquivos
| Arquivo | Mudança |
|---|---|
| `supabase/migrations/<versão>_lead_criar_funil.sql` | §5 |
| `docs/sql/rollback/<versão>_lead_criar_funil.rollback.sql` | §5 |
| `src/lib/leads.ts` | `NovoLeadForm` ganha `funil?: Funil` (importar tipo de `@/lib/crm`) |
| `src/lib/leads-db.ts` (`criarLead`, linha ~224) | `args._funil = f.funil ?? "venda"` — sempre presente, também para corretor/TL (que continuam **sem** `_responsavel_id`) |
| `src/components/leads/NovoLeadDialog.tsx` | prop `funilInicial?: Funil` (padrão `"venda"`); bloco "Tipo de lead" **no topo do formulário, antes de Nome**: 3 botões segmentados em `role="radiogroup"` (`aria-label="Tipo de lead"`), cada um `role="radio"` + `aria-checked`; rótulos **Venda / Captação / Locação**, subtítulo curto *comprador / proprietário / aluguel*; `onCreated: (funil: Funil) => void`; reinicia para `funilInicial` ao abrir |
| `src/components/crm/CrmPagina.tsx` (~linha 695) | `funilInicial={aba === "captacao" \|\| aba === "locacao" ? aba : "venda"}` (aba `fila` ou qualquer outra = Venda); `onCreated={(f) => { setAba(f); void carregar(); }}` |
| `src/components/leads/LeadsPagina.tsx` (~linha 572) | sem prop (padrão Venda); `onCreated` ignora o argumento — nada a mudar além de manter compilando |

Estados do diálogo: abre com o funil pré-marcado; o usuário pode trocar antes de salvar; ao salvar: toast "Lead cadastrado.", fecha, CRM vai para a aba do funil criado e recarrega. Erro de salvar: mantém o diálogo aberto com o funil escolhido (igual aos outros campos). "Você já tem esse lead" (PT409): abre o lead existente como hoje, sem trocar a aba.
Botões: altura mínima 56 px, 3 colunas iguais a 390 px, sem rolagem horizontal; selecionado = cor cheia + ✓ (não só cor). Ver `maquete.html`.

## 7. Experiência do corretor (teste de 7 itens)
Um toque a mais, no topo, já marcado certo pela aba em que ele está (na maioria das vezes não precisa tocar). Rótulos do dia a dia (comprador / proprietário / aluguel), sem termo técnico. Botões grandes para o dedo. Depois de salvar ele vê o lead na aba certa, sem caçar. Nenhum campo novo, nenhuma etapa nova.

## 8. Matriz de acesso (nada muda; cada célula tem teste)
Ação "criar lead em funil X" (`lead_criar`):
| Papel | venda | captação | locação | `_funil` inválido |
|---|---|---|---|---|
| admin / gestor | pode | pode | pode | 22023, nada criado |
| corretor da imobiliária | pode (fica com ele) | pode | pode | 22023, nada criado |
| team leader | pode | pode | pode | 22023 |
| outro papel (ex.: financeiro) | 42501 | 42501 | 42501 | 42501 (portão de papel vem antes) |
| gestor/corretor de **outra imobiliária** | cria só na **própria** org; não vê nem cria na org A | idem | idem | — |
| sem login (anon) | sem EXECUTE | sem EXECUTE | sem EXECUTE | sem EXECUTE |
| corretor com `_responsavel_id` de outro | 42501 como hoje (também com funil) | | | |

Dados exibidos: o diálogo não mostra dado de lead nenhum (só campos de entrada); a aba do CRM continua mostrando os mesmos leads pela mesma RLS (corretor só os dele; gestor/admin conforme hoje) — **vê / não vê não muda**, provado pelos T20–T21 e pelo teste de RLS existente. Ações editar/recusar/cancelar: não alteradas.

## 9. Critério de pronto (testes obrigatórios)
### 9.1 Suíte SQL — pelo kit (`runner-sql.sh`), banco descartável (`docker run --memory 1g --label max.cartao=$HERMES_KANBAN_TASK`), nada de dado real, só rótulo/ok/contagem
Arquivos: `supabase/tests/lead_criar_funil.sql` + `.catalogo.txt` (26 rótulos) + base fictícia (reusar `lead_criar_corretor_base.sql`, que chama `lead_criar` com 7 argumentos — continua válido pelo DEFAULT). Chamada: `runner-sql.sh suite.sql 26 catalogo.txt guarda.sql migration.sql rollback.sql migration.sql`.
**Total esperado: N = 26 = 9 positivos de criação/padrão (#1–9) + 7 negativos de funil/papel/login (#10–16) + 1 ACL positiva (#17) + 2 outra-imobiliária (#18–19) + 2 estruturais (#20–21) + 4 efeitos (#22–25) + 1 rollback (#26).**

| # | Rótulo | Tipo |
|---|---|---|
| 1–3 | gestor cria venda / captacao / locacao → `funil` certo e `etapa='novo'` | + |
| 4–6 | corretor cria venda / captacao / locacao → idem, responsável = ele | + |
| 7 | team leader cria locacao → funil locacao, etapa novo | + |
| 8 | gestor sem `_funil` → 'venda' (compat.) | + |
| 9 | corretor sem `_funil` → 'venda' | + |
| 10 | `_funil` NULL → 22023 | − |
| 11 | gestor `_funil` inválido → 22023 e **0 leads novos** | − |
| 12 | corretor `_funil` inválido → 22023 e 0 leads novos | − |
| 13 | corretor + `_responsavel_id` alheio + funil válido → 42501 e 0 leads | − |
| 14 | papel sem permissão (financeiro) + locacao → 42501 e 0 leads | − |
| 15 | anon **sem** EXECUTE na assinatura de 8 argumentos | − |
| 16 | chamada como anon/sem login → erro e 0 leads | − |
| 17 | authenticated e service_role **têm** EXECUTE; PUBLIC não | + |
| 18 | gestor da org B cria locacao → lead na org B; gestor/corretor da org A **não** o vê (0) e nada novo na org A | − |
| 19 | corretor da org B cria captacao → só na org B; contagem na org A inalterada | − |
| 20 | exatamente 1 `lead_criar` em `pg_proc` (sem sobrecarga) | estr. |
| 21 | SECURITY DEFINER + `proconfig` = search_path vazio, iguais aos de antes | estr. |
| 22 | gestor, locacao, com responsável: funil = locacao depois do aviso; 1 aviso (`lead_notificar`); **0 eventos 'funil'** | ef. |
| 23 | gestor, captacao, distribuição automática: `lead_distribuir` rodou e o funil segue captacao; 0 eventos 'funil' | ef. |
| 24 | corretor, locacao: sem `lead_conversas`/`lead_mensagens`, `sem_prazo = true`, 0 aviso, 0 evento 'funil' (igual ao venda de hoje) | ef. |
| 25 | lead de venda criado pelo gestor idêntico ao de antes (mesmos eventos: criado + atribuido/distribuição) — contagem de eventos por tipo igual à fotografia anterior | ef. |
| 26 | rollback → só a assinatura de 7 argumentos existe, md5 = corpo de 20270304120000, ACL igual; migration de novo → 8 argumentos | rb |
(Rótulos exatos entram no catálogo. O programador ajusta a numeração, não o total sem nova spec.)
Ajuste nas suítes antigas: `lead_criar_corretor.sql` (N10, N12) e `run-lead-criar-corretor.sh` citam a assinatura de 7 argumentos. Elas rodam só até a migration 20270304 (sem a nova), então continuam válidas como estão; se algum CI aplicar **todas** as migrations antes delas, trocar a assinatura citada pela de 8 — mantendo o total dessa suíte. Verificar e registrar no PR.

### 9.2 Vitest (total novo esperado: **20**) — teste da rota/componente real, sem copiar lógica
| Arquivo | Testes | Qtd |
|---|---|---|
| `src/components/leads/NovoLeadDialog.funil.test.tsx` | 3 botões Venda/Captação/Locação em `radiogroup`, cada um `role=radio`; sem prop → Venda marcada; `funilInicial="captacao"` pré-marca; `funilInicial="locacao"` pré-marca; salvar enviando venda / captacao / locacao → `criarLead` recebe `funil` certo (3 testes); corretor (`gestor=false`) vê os 3 e envia funil sem responsável; reabrir o diálogo volta a `funilInicial`; `onCreated` recebe o funil escolhido (não o inicial) | 10 |
| `src/lib/leads-criar-funil-payload.test.ts` | payload real do `db.rpc("lead_criar")` (cliente mockado): sem funil → `_funil:"venda"`; `funil:"locacao"` → `_funil:"locacao"`; corretor/TL → `_funil` presente e **chave `_responsavel_id` ausente** | 3 |
| `src/components/crm/CrmPagina.funil.test.tsx` | aba venda → `funilInicial="venda"`; clicar aba Captação → `"captacao"`; aba Locação → `"locacao"`; aba "Minha fila do dia" → `"venda"`; `onCreated("locacao")` troca para a aba Locação e chama `listarLeadsCrm` de novo | 5 |
| `src/components/leads/LeadsPagina.funil.test.tsx` | LeadsPagina abre o diálogo sem `funilInicial` (Venda) | 1 |
| `src/lib/leads-criar-funil-migration.test.ts` | estático: migration tem `DROP FUNCTION ...lead_criar(text, text, text, text, text, uuid, uuid)` + `CREATE`, `_funil text DEFAULT 'venda'` por último, SECURITY DEFINER, `search_path`, REVOKE/GRANT, 22023 e `UPDATE ... funil` antes de `lead_distribuir`/`lead_notificar` nos 2 ramos; rollback tem a assinatura antiga; `lead_inserir` **não** aparece como `CREATE` | 1 |
Os testes existentes (`NovoLeadDialog.*.test.tsx`, `CrmPagina.novo-lead.test.tsx`, `leads-criar-payload.test.ts`, `leads-novo-lead-corretor.test.ts`) continuam passando; ajustar só onde checam chaves exatas do payload (agora com `_funil`).
Cada "não vê/não pode" da matriz = testes 10–16, 18–19; cada "vê/pode" = 1–9, 17.
> Implementação (devolução 1 do revisor, 12/12): cada célula da §8 tem subcaso dentro dos mesmos rótulos, sem mudar o total. T07 = TL nos 3 funis; T12 = corretor e TL com inválido/NULL; T14 = financeiro nos 3 funis; T15 = financeiro com inválido/NULL; T16 = sem login (anon e authenticated sem sub) nos 3 funis + inválido; T18 = **gestor** da org B (papel `gestor`) nos 3 funis; T19 = corretor da org B nos 3 funis. A visibilidade pela RLS foi testada nos dois sentidos, com controle positivo. Cada negativa confere 0 leads novos depois de cada chamada.

### 9.3 Tela (celular)
Chrome 390 px (`pesado.sh`), dados fictícios, print das 3 opções (cada uma marcada), medindo no navegador real: cada botão ≥ 44×44 px, sem rolagem horizontal, ✓ visível. Print anexado ao PR. Jornada: abrir "+ Novo lead" na aba Locação → pré-marcada Locação → salvar → lead na aba Locação com etapa "Novo".

## 10. Casos de borda
- Aba "Minha fila do dia" (`fila`) ou estado vazio da fila → Venda.
- Duplo clique em Cadastrar: `busy` já impede (como hoje).
- Contato já existente do corretor → abre o lead dele (sem trocar aba); contato de outro → mensagem do banco, nada criado.
- Chamada antiga/cache de navegador sem `_funil` → 'venda'.
- Funil escolhido ≠ aba aberta: após salvar o CRM muda de aba (regra 3 do pedido).

## 11. Fora do escopo
Trocar funil de lead existente; campos novos; mudar texto da 1ª mensagem da IA por funil; RLS/permissões; `lead_inserir`; C2S/portais (já definem funil por transação); formulário da LeadsPagina além do padrão Venda.

## 12. Riscos
- **Migration em função de produção (DROP+CREATE): precisa de aprovação de Denis.** Janela mínima (mesma transação). Mitigação: suíte 26, rollback ensaiado em BEGIN…ROLLBACK, ACL repetida e testada.
- Front antigo em cache chamando a função nova: compatível (default venda).
- Front novo antes da migration: PostgREST rejeita `_funil` desconhecido → **ordem de publicação: migration primeiro, front depois** (mesmo PR; aplicar migration antes do deploy).
- Hotspot: `hotspot: NovoLeadDialog.tsx e CrmPagina.tsx — PR #418 (rascunho parado desde 25/11) mexe nos mesmos arquivos`. Só avisar; fatia segue a fila por área; conferir conflito no rebase.
- Se um gatilho novo passar a ler `funil` em `AFTER INSERT`, o UPDATE posterior não alcança (D2): refazer.

## 13. Perguntas em aberto (com recomendação; não bloqueiam)
1. A 1ª mensagem automática da IA ("Laís") para lead cadastrado pela gestão em Captação/Locação sai igual à de hoje (não lê funil)? **Recomendação:** manter igual nesta fatia; se Denis quiser texto por funil, abrir spec própria.
2. Rótulo do seletor "Imóvel de interesse (captação)" (gestor) em lead de Locação/Captação: manter como está. **Recomendação:** não mexer (sem campo/texto novo); revisar depois.
3. Lead que o corretor já tem (PT409) em outro funil: abrir o lead sem trocar aba. **Recomendação:** manter.
4. Rodízio/distribuição automática vale igual nos três funis (hoje `lead_distribuir` não filtra funil). **Recomendação:** manter igual.

---

## ADENDO — decisões de Denis em 12/12/2026 (cartão t_d0b4389b)

Texto literal de Denis: "1 - ia nao manda mensagem para leads cadastrados manualmente / 2 lead fica com quem
cadastrou" e "o Lead sempre fica com quem cadastro". Este adendo **substitui** §3 regra 2, D2 (na parte de
distribuir), §13 perguntas 1 e 4, os testes #23 e #25 de §9.1 e o critério de aceite 6 ("nada muda além do funil").
Vale para TODO lead criado pelo "+ Novo lead" (`lead_criar`), nos 3 funis, inclusive Venda. Leads de integração
(`lead_inserir` direto: C2S, Grupo OLX, Chaves na Mão, Cliquei Mudei, portais) continuam exatamente como hoje.

1. **Gestor/admin sem `_responsavel_id`:** o responsável é quem cadastrou; nasce aceito (`aceito_em = now()`),
   `sem_prazo = true`, evento 'atribuido' com a nota "Cadastrado manualmente — fica com quem cadastrou". Sem
   `lead_distribuir` (nem captador do imóvel, nem rodízio) e sem `lead_notificar`.
2. **Quem cadastrou não pode ser responsável** (`lead_pode_ser_responsavel` falso) e não escolheu responsável:
   erro `22023 'Escolha o corretor responsavel'`, nada criado. A tela mostra "Escolha o corretor responsável.".
3. **Com `_capture_id` e sem responsável:** fica com quem cadastrou, não vai ao captador; o vínculo com o imóvel
   (`capture_id`, `captador_id`, evento 'vinculo') continua gravado por `lead_inserir`.
4. **Gestor com `_responsavel_id` escolhido:** como hoje (escolhido, prazo de aceite, `lead_notificar`). O que acontece
   depois que o prazo vence fica fora do escopo.
5. **IA:** a marca da transação `app.lead_sem_ia` (já lida por `lead_ia_iniciar` desde 20270304) passa a valer nos dois
   ramos de `lead_criar`. A migration continua só em `lead_criar`; o gatilho não é tocado.
6. **Tela:** a opção vazia do seletor Responsável passa a ser "Fica comigo" (CRM e tela Leads, mesmo diálogo).
7. **Totais:** suíte SQL **37** = os 26 da §9.1 (com #23 e #25 trocados, ver abaixo) + 11 do adendo (A01–A11).
   Vitest novo **22** = os 20 da §9.2 + 1 no diálogo ("Fica comigo" + erro sem dono na tela) + 1 no payload (mensagem
   do erro sem dono).
   - #23 vira: gestor, captação, sem responsável → fica com o gestor, aceito, sem prazo, sem rodízio nem aviso,
     0 eventos 'funil'.
   - #25 vira: gestor com imóvel de interesse e sem responsável → fica com o gestor (não com o captador), vínculo
     gravado.
   - A01–A11: corretor/TL com e sem `_responsavel_id` (= ele mesmo), admin sem responsável, ninguém passou por
     `lead_distribuir`, 0 IA com a IA LIGADA em todos os leads manuais, marca da transação limpa depois, lead de
     integração entra na IA igual a antes (1/1/1 antes e depois), erro sem dono + controle positivo, e o critério 6
     revisto (funções vizinhas, RLS, gatilhos e leads existentes iguais; só `lead_criar` muda).
8. **Rollback:** volta ao corpo literal de 20270304120000 (gestor volta a distribuir e a IA volta a iniciar nos leads
   do gestor).
