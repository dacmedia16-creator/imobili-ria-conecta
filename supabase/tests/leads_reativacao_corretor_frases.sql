-- t_7e41ecca: frases (reais sem nome/telefone e de borda) para lead_aquecer_corretor. Pré-requisito: temp _t do runner.
INSERT INTO _t (nome, ok, info)
SELECT 'corretor: "' || f || '" = ' || esp, public.lead_aquecer_corretor(f) = esp, public.lead_aquecer_corretor(f)::text
  FROM (VALUES
    ('Bom dia Victoria. Obrigado por sua mensagem. Sou seu colega, corretor, admirador da sua empresa Única Escolha. Se precisar de imóvel aqui me chame.', true),
    ('Sou corretor', true),
    ('sou corretora de imóveis', true),
    ('Sou seu colega', true),
    ('Sou da imobiliária Casa Boa', true),
    ('sou da Silva Imóveis', true),
    ('Trabalho com imóveis também', true),
    ('trabalho no ramo imobiliário', true),
    ('Meu CRECI é 12345', true),
    ('Se precisar de imóvel aqui me chame', true),
    ('Sou corretor, estou procurando casa para um cliente', true),
    -- NÃO é corretor
    ('Corretor?', false),
    ('Já tenho corretor', false),
    ('Meu corretor já está vendo', false),
    ('Sou corretor, mas estou procurando casa para mim', false),
    -- revisão PR #530: intenção para si vale mesmo com "cliente" em outro trecho
    ('Sou corretor, trabalho com imóveis e estou procurando casa para mim; meu cliente também quer apartamento', false),
    ('Sou corretora e estou procurando apartamento pra minha família, tenho clientes também', false),
    ('Sou corretor, procuro um terreno para uso próprio; meus clientes atendo à parte', false),
    ('Vou deixar pro ano que vem, obrigado', false),
    ('Se precisar de imóvel eu te procuro', false),
    ('Sim, ainda procuro', false),
    ('Estou em processo de compra. Mas to vendendo meu apto, se tiver interesse em fazer a captação me avisa', false),
    ('Pq vc está me chamando de Robaldo?', false),
    ('Boa tarde', false)
  ) v(f, esp);

INSERT INTO _t (nome, ok, info)
SELECT 'motivo_nao: "' || f || '" = ' || esp, public.lead_aquecer_motivo_nao(f) = esp, public.lead_aquecer_motivo_nao(f)
  FROM (VALUES ('Sou corretor', 'corretor'), ('Já comprei', 'ja_comprou'), ('desisti', 'desistiu'), ('não', 'sem_interesse')) v(f, esp);

-- resposta_tipo NÃO muda (adiar continua interesse = 'outro'/'sim', nunca 'nao').
INSERT INTO _t (nome, ok, info)
SELECT 'tipo (sem mudanca): "' || f || '" <> nao', public.lead_aquecer_resposta_tipo(f) <> 'nao', public.lead_aquecer_resposta_tipo(f)
  FROM (VALUES ('Vou deixar pro ano que vem, obrigado'), ('Mais pra frente eu vejo'), ('Sou corretor')) v(f);
