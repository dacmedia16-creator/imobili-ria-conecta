-- t_467ba5ff: frases reais (07/12, sem nome/telefone) e casos de borda. Pré-requisito: temp _t criada pelo runner.
-- Coluna "fase": classificação da 1ª resposta (lead_aquecer_resposta_tipo), "neutra" (cumprimento) e "desist"
-- (já comprei depois do interesse).
INSERT INTO _t (nome, ok, info)
SELECT 'tipo: "' || f || '" = ' || esp, public.lead_aquecer_resposta_tipo(f) = esp, public.lead_aquecer_resposta_tipo(f)
  FROM (VALUES
    -- recusas que antes viravam "outro" (= interesse)
    ('Obrigada não mais', 'nao'),
    ('obrigado, não mais', 'nao'),
    ('não mais, obrigada', 'nao'),
    ('Não obrigado', 'nao'),
    ('não mais', 'nao'),
    ('Não preciso', 'nao'),
    ('já tenho', 'nao'),
    ('Já resolvi', 'nao'),
    ('No momento não', 'nao'),
    ('Oi', 'outro'),
    ('Oiê, por enquanto não', 'nao'),
    ('Bom dia, não estamos mais a procura, obrigada', 'nao'),
    ('Desculpe, já finalizei a compra', 'nao'),
    ('Boa tarde, por ora, dei um tempo nas buscas. Agradeço a atenção.', 'nao'),
    ('Eu agradeço sua atenção. Para o momento não pretendo adquirir um imóvel. Obrigado', 'nao'),
    ('Olá bom dia nao estou mais mto obrigada e desculpa', 'nao'),
    ('Já encontrei um', 'nao'),
    ('Ja encontrei obg', 'nao'),
    -- continuam como antes
    ('Sim, ainda estou procurando!', 'sim'),
    ('Ainda estou', 'sim'),
    ('Já comprei, obrigado', 'nao'),
    ('não', 'nao'),
    ('Boa tarde', 'outro'),
    ('Qual valor', 'outro'),
    ('Pq vc está me chamando de Robaldo?', 'outro'),
    -- não pode virar "não" (falso negativo custa um cliente)
    ('não preciso de financiamento, tenho o dinheiro', 'outro'),
    ('já tenho a entrada', 'outro'),
    ('por enquanto não achei nada, ainda procuro', 'sim'),
    ('agora não posso falar, me chama a noite', 'outro'),
    ('Ainda não comprei', 'sim'),
    -- revisão do PR #529: intenção de busca explícita no mesmo texto ganha de "já comprei"
    ('estou procurando casa, apartamento já comprei', 'sim'),
    ('Apartamento já comprei, mas ainda procuro uma casa', 'sim'),
    ('já comprei um, agora quero comprar outro para investir', 'sim'),
    ('Já comprei, não estou procurando', 'nao'),
    ('não estou mais procurando, já encontrei', 'nao'),
    ('Já encontrei, não procuro mais', 'nao'),
    ('não quero comprar, já tenho casa', 'nao'),
    ('Não estou procurando', 'nao')
  ) v(f, esp);

INSERT INTO _t (nome, ok, info)
SELECT 'neutra: "' || f || '" = ' || esp, public.lead_aquecer_neutra(f) = esp, public.lead_aquecer_neutra(f)::text
  FROM (VALUES
    ('Boa tarde', true), ('Oi, boa tarde!!', true), ('Olá', true), ('Olax', false), ('bom dia', true),
    ('Oi, estou bem e você ?', true), ('Quem é?', true), ('Ok', true), ('Obrigada', true),
    ('Olá! Bem vindo(a) à Novo Frescor , meu nome é Vivian , como posso ajudar? 🙂', true),
    ('‎by Lilian Vasconcelos agradece seu contato. Como podemos ajudar?', true),
    ('Ola, tudo bem?', true), ('Bom dia Victoria', true),
    ('Qual valor', false), ('Qual casa seria?', false), ('Imóvel na Francisco Xavier de Barros', false),
    ('Me liguem', false), ('Pq vc está me chamando de Robaldo?', false)
  ) v(f, esp);

INSERT INTO _t (nome, ok, info)
SELECT 'desist: "' || f || '" = ' || esp, public.lead_aquecer_desistencia(f) = esp, public.lead_aquecer_desistencia(f)::text
  FROM (VALUES
    ('Já encontrei um', true), ('Desculpe, já finalizei a compra', true), ('Comprei no pizza um sobrado', false),
    ('não estamos mais a procura', true), ('desisti', true), ('Ainda não comprei', false), ('Não quero', false),
    ('Estava vendo um AP no Cecília mas não deu certo', false), ('No momento não', false), ('SAIR', false),
    ('estou procurando casa, apartamento já comprei', false), ('já encontrei, não estou mais procurando', true)
  ) v(f, esp);
