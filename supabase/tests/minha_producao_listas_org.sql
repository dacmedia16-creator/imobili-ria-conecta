-- Asserções da suíte run-minha-producao-listas-org.sh (PR2a, t_19dc1a2c). HOMOLOGAÇÃO, transação DESFEITA pelo runner.
-- Pré-requisito: minha_producao_listas_org_base.sql (fixture + helpers). Só contagens e chaves fictícias.
-- O runner roda este arquivo DUAS vezes: FASE=antes (corpos de produção de hoje) e FASE=depois (migration aplicada).
-- Na fase "antes", os testes de comportamento novo levam o prefixo "ANTES (esperado FALHAR)" e precisam falhar.
DO $$
DECLARE
  _fase text := current_setting('suite.fase');
  _px text := CASE WHEN current_setting('suite.fase') = 'antes' THEN 'ANTES (esperado FALHAR) ' ELSE '' END;
  r jsonb; r2 jsonb; e jsonb; _k text; _ok boolean; _info text;
  esperado_prod jsonb := '{"C1":{"v":2,"c":15000,"cc":15000},"L1":{"v":1,"c":500,"cc":0},"IN":{"v":1,"c":300,"cc":0},
                           "CO":{"v":1,"c":800,"cc":0},"SE":{"v":1,"c":5000,"cc":5000},"G1":{"v":1,"c":200,"cc":0}}';
BEGIN
  -- ===================== D1: Minha produção soma todos os papéis =====================
  r := pg_temp.prod('AA');
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'D1: soma lider, indicador e coordenador alem de captador e vendedor',
    r ? 'L1' AND r ? 'IN' AND r ? 'CO' AND r ? 'G1', r::text);
  IF _fase = 'depois' THEN
    INSERT INTO _t (nome, ok, info) VALUES ('D1: numeros exatos por pessoa (admin de A)', r = esperado_prod, r::text);
    INSERT INTO _t (nome, ok, info) VALUES ('D1: 2 papeis na mesma venda (C1 captador+vendedor em V1) = 1 venda, soma as 2 comissoes',
      (r->'C1'->>'v')::int = 2 AND (r->'C1'->>'c')::numeric = 15000, (r->'C1')::text);
    INSERT INTO _t (nome, ok, info) VALUES ('D1: indicador sem cadastro (user_id nulo) e org B fora',
      NOT (r ? 'outro') AND NOT (r ? 'CB'), (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(r) k));
    INSERT INTO _t (nome, ok, info) VALUES ('D1: comissao_como_corretor = so captacao/venda (coluna Como corretor)',
      (r->'C1'->>'cc')::numeric = 15000 AND (r->'L1'->>'cc')::numeric = 0 AND (r->'SE'->>'cc')::numeric = 5000, r::text);
  END IF;
  -- ranking = detalhe = Meu Realizado (mesma pessoa, mesmo período)
  _ok := true; _info := '';
  FOREACH _k IN ARRAY ARRAY['C1', 'L1', 'IN', 'CO', 'SE', 'G1'] LOOP
    e := pg_temp.det('AA', _k); r2 := pg_temp.real(_k);
    _info := _info || _k || ' rk=' || coalesce(r->_k->>'c', '-') || '/' || coalesce(r->_k->>'v', '-')
             || ' det=' || (e->>'c') || '/' || (e->>'n') || ' mr=' || coalesce(r2->>'c', r2::text) || '/' || coalesce(r2->>'v', '') || '; ';
    _ok := _ok AND (r->_k->>'c')::numeric IS NOT DISTINCT FROM (e->>'c')::numeric
               AND (r->_k->>'c')::numeric IS NOT DISTINCT FROM (r2->>'c')::numeric
               AND (r->_k->>'v')::int IS NOT DISTINCT FROM (e->>'n')::int
               AND (r->_k->>'v')::int IS NOT DISTINCT FROM (r2->>'v')::int;
  END LOOP;
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'D1: numero do ranking = numero do detalhe = Meu Realizado (6 pessoas)', _ok, _info);

  -- ===================== D3: ranking de equipes com "Sem equipe" fecha a conta =====================
  e := pg_temp.equipes('AA');
  INSERT INTO _t (nome, ok, info) VALUES ('D3: linha sem_equipe presente, equipe TA e coordenacao (corpo de producao)',
    e->'linhas' @> '{"TA":{"v":2,"c":15500},"sem_equipe":{"v":2,"c":5500},"coordenacao_lancamento":{"v":1,"c":800}}'
      AND NOT (e->'linhas' ? 'outra'), (e->'linhas')::text);
  INSERT INTO _t (nome, ok, info) VALUES ('D3: soma das linhas de equipe = soma das pessoas do ranking de equipes',
    (e->>'soma_linhas')::numeric = (e->>'soma_pessoas')::numeric, (e->>'soma_linhas') || ' = ' || (e->>'soma_pessoas'));
  INSERT INTO _t (nome, ok, info) VALUES (_px || 'D3: soma das linhas de equipe = soma da Minha producao',
    (e->>'soma_linhas')::numeric = (SELECT sum((v->>'c')::numeric) FROM jsonb_each(r) x(k, v)),
    (e->>'soma_linhas') || ' x ' || coalesce((SELECT sum((v->>'c')::numeric) FROM jsonb_each(r) x(k, v))::text, '0'));

  -- ===================== Matriz 9 (PR2a): quem vê o quê =====================
  IF _fase = 'depois' THEN
    r2 := pg_temp.prod('C2');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: corretor sem venda (C2) nao ve producao de ninguem', r2 = '{}', r2::text);
    r2 := pg_temp.det('C2', 'C1');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: corretor (C2) pedindo o detalhe do C1 = zero linhas', (r2->>'n')::int = 0, r2::text);
    r2 := pg_temp.prod('SE');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: corretor SE nao ve as vendas de outros (C1, L1, IN, CO fora) e o proprio = Meu Realizado',
      NOT (r2 ?| ARRAY['C1', 'L1', 'IN', 'CO']) AND (r2->'SE'->>'c')::numeric = (pg_temp.real('SE')->>'c')::numeric, r2::text);
    r2 := pg_temp.prod('L1');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: TL (L1) ve a propria producao (lider) = Meu Realizado dele',
      (r2->'L1'->>'c')::numeric = (pg_temp.real('L1')->>'c')::numeric AND (r2->'L1'->>'v')::int = (pg_temp.real('L1')->>'v')::int,
      coalesce((r2->'L1')::text, 'sem linha') || ' mr=' || pg_temp.real('L1')::text);
    r2 := pg_temp.prod('L2');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: TL de outra equipe (L2) nao ve a producao da equipe TA', NOT (r2 ?| ARRAY['C1', 'L1']), r2::text);
    r2 := pg_temp.equipes('L2');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: TL de outra equipe (L2) nao ve a linha da equipe TA', NOT coalesce(r2->'linhas' ? 'TA', false), r2::text);
    r2 := pg_temp.equipes('L1');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: TL da equipe (L1) ve a linha da propria equipe TA', coalesce(r2->'linhas' ? 'TA', false), (r2->'linhas')::text);
    r2 := pg_temp.equipes('C1');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: corretor (C1) nao recebe ranking de equipes', r2 = 'null'::jsonb OR r2 ? 'erro', r2::text);
    r2 := pg_temp.prod('LA');
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: so-Locacao nao ve producao', r2 = '{}' OR r2 ? 'erro', r2::text);
    r2 := pg_temp.prod('BA');
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de B ve so a producao de B (CB 2 papeis = 1 venda, 14000)',
      r2 = '{"CB":{"v":1,"c":14000,"cc":14000}}', r2::text);
    r2 := pg_temp.det('BA', 'C1');
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de B pedindo o detalhe do C1 (org A) = zero', (r2->>'n')::int = 0, r2::text);

    -- ========== SPEC 9.1 (devolução do revisor): comissão de terceiros que a RLS deixa ler NÃO sai pela RPC ==========
    -- Controle: as pessoas abaixo ENXERGAM pela RLS as comissões dos outros participantes das vendas em que estão.
    -- Sem o filtro AUTZ_9_1 (MUTACAO=2) os negativos seguintes caem.
    r2 := pg_temp.rpc('C1', 'SELECT to_jsonb(count(DISTINCT user_id)) FROM public.occurrence_commissions WHERE user_id IS NOT NULL');
    INSERT INTO _t (nome, ok, info) VALUES ('controle 9.1: corretor C1 le pela RLS comissoes de outros participantes das vendas dele',
      (r2::text)::int > 1, r2::text);
    r2 := pg_temp.rpc('L1', format('SELECT to_jsonb(count(*)) FROM public.occurrence_commissions WHERE user_id = %L', pg_temp.id('IN')));
    INSERT INTO _t (nome, ok, info) VALUES ('controle 9.1: TL L1 le pela RLS a comissao do indicador IN (venda da equipe)',
      (r2::text)::int > 0, r2::text);
    -- Ranking: cada papel recebe só a própria linha (corretor, coordenação, gestor sem equipe) ou a própria + liderados (TL).
    r2 := pg_temp.prod('C1');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking: corretor C1 recebe so a propria linha (L1, IN, CO das vendas dele fora)',
      r2 = jsonb_build_object('C1', r->'C1'), r2::text);
    r2 := pg_temp.prod('CO');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking: coordenacao CO recebe so a propria linha (C1 da V2 fora)',
      r2 = jsonb_build_object('CO', r->'CO'), r2::text);
    -- G1 (gestor sem equipe) e IN (indicador) não enxergam as vendas V3/V1 pela RLS (can_view_sale, regra que já existe e
    -- que este PR NÃO amplia): recebem {} exato, sem linha de SE/C1/L1.
    r2 := pg_temp.prod('G1');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking: gestor sem equipe G1 nao recebe SE da V3 (RLS ja nao mostra a venda: {})',
      r2 = '{}', r2::text);
    r2 := pg_temp.prod('IN');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking: indicador IN nao recebe C1/L1 da V1 (RLS ja nao mostra a venda: {})',
      r2 = '{}', r2::text);
    r2 := pg_temp.prod('L1');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking: TL L1 recebe a propria + a da equipe (C1); IN (fora da equipe) nao',
      r2 = jsonb_build_object('C1', r->'C1', 'L1', r->'L1'), r2::text);
    -- Detalhe com _corretor_id alheio: zero linhas para quem não lidera a pessoa nem é admin/financeiro.
    _info := '';
    FOREACH _k IN ARRAY ARRAY['C1>L1', 'C1>IN', 'C1>CO', 'IN>C1', 'CO>C1', 'SE>G1', 'G1>SE', 'L1>IN', 'L1>SE', 'L2>C1', 'LA>C1', 'C2>C1']
    LOOP
      r2 := pg_temp.det(split_part(_k, '>', 1), split_part(_k, '>', 2));
      _info := _info || _k || '=' || coalesce(r2->>'n', r2::text) || ' ';
      INSERT INTO _t (nome, ok, info) VALUES ('9.1 detalhe: ' || _k || ' (alvo de outra pessoa) = zero linhas',
        (r2->>'n')::int = 0, r2::text);
    END LOOP;
    -- Positivos: a própria pessoa, o líder do corretor (equipe) e admin.
    e := pg_temp.det('L1', 'C1');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 detalhe: TL L1 ve o detalhe do C1 (equipe TA) = ranking',
      (e->>'n')::int = (r->'C1'->>'v')::int AND (e->>'c')::numeric = (r->'C1'->>'c')::numeric, e::text);
    e := pg_temp.det('CO', 'CO');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 detalhe: coordenacao CO ve o proprio detalhe = ranking (1 venda, 800)',
      (e->>'n')::int = 1 AND (e->>'c')::numeric = 800, e::text);
    e := pg_temp.det('C1', 'C1');
    INSERT INTO _t (nome, ok, info) VALUES ('9.1 detalhe: corretor C1 ve o proprio detalhe = ranking (2 vendas, 15000)',
      (e->>'n')::int = 2 AND (e->>'c')::numeric = 15000, e::text);
    -- Financeiro (papel criado só neste bloco desfeito): org inteira, como o admin.
    DECLARE _fp jsonb; _fd jsonb;
    BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO auth.users (id) VALUES ('a2c00000-0000-4000-8000-0000000000f1');
      INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
        VALUES ('a2c00000-0000-4000-8000-0000000000f1', 'Pessoa Ficticia FI', 'producao-fi@exemplo.test', true, pg_temp.id('A'));
      INSERT INTO public.organization_members (organization_id, user_id, ativo)
        VALUES (pg_temp.id('A'), 'a2c00000-0000-4000-8000-0000000000f1', true);
      INSERT INTO public.user_roles (user_id, role, organization_id)
        VALUES ('a2c00000-0000-4000-8000-0000000000f1', 'financeiro', pg_temp.id('A'));
      SET LOCAL session_replication_role = origin;
      INSERT INTO _ids VALUES ('FI', 'a2c00000-0000-4000-8000-0000000000f1');
      _fp := pg_temp.prod('FI'); _fd := pg_temp.det('FI', 'SE');
      RAISE EXCEPTION 'desfaz_fi';
    EXCEPTION WHEN raise_exception THEN
      INSERT INTO _t (nome, ok, info) VALUES ('9.1 ranking/detalhe: financeiro de A ve a org A (= admin), detalhe do SE = ranking',
        _fp = r AND (_fd->>'c')::numeric = (r->'SE'->>'c')::numeric, _fp::text || ' ' || _fd::text);
    END;
  END IF;

  -- ===================== D10: list_active_* só a organização atual =====================
  r := jsonb_build_object('corretores', pg_temp.lista('AA', 'list_active_corretores'),
                          'gestores', pg_temp.lista('AA', 'list_active_gestores'),
                          'team_leaders', pg_temp.lista('AA', 'list_active_team_leaders'),
                          'users', pg_temp.lista('AA', 'list_active_users'));
  -- Com a RLS ligada, a política org_isolation de profiles já escondia B (antes e depois): é regressão, não reprodução.
  INSERT INTO _t (nome, ok, info) VALUES ('2 orgs (RLS ligada): list_active_* do admin de A sem nenhuma pessoa de outra org',
    NOT (r::text LIKE '%outro:%') AND NOT (r::text ~ '"(BA|CB|GB|LB|NB)"'),
    (SELECT string_agg(k || '=' || jsonb_array_length(v), ' ') FROM jsonb_each(r) x(k, v)));
  -- RLS desligada no teste: só o filtro dentro da função (SECURITY DEFINER) segura. Antes do PR2a: vaza B (falha).
  BEGIN
    ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.user_roles DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.teams DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.organization_members DISABLE ROW LEVEL SECURITY;
    r2 := jsonb_build_object('corretores', pg_temp.lista('AA', 'list_active_corretores'),
                             'gestores', pg_temp.lista('AA', 'list_active_gestores'),
                             'team_leaders', pg_temp.lista('AA', 'list_active_team_leaders'),
                             'users', pg_temp.lista('AA', 'list_active_users'));
    -- (o resultado fica em variáveis: o RAISE abaixo desfaz tudo o que foi gravado dentro do bloco)
    _ok := (SELECT bool_and(NOT relrowsecurity) FROM pg_class WHERE oid IN ('public.profiles'::regclass,
              'public.user_roles'::regclass, 'public.teams'::regclass, 'public.organization_members'::regclass));
    _info := CASE WHEN _ok THEN 'rls_off ' ELSE 'rls_on! ' END
        || (SELECT string_agg(k || '=' || jsonb_array_length(v), ' ') FROM jsonb_each(r2) x(k, v))
        || ' de_B_ou_outra_org=' || (SELECT count(*) FROM jsonb_each(r2) x(k, v), jsonb_array_elements_text(v) y(pessoa)
                                    WHERE y.pessoa LIKE 'outro:%' OR y.pessoa IN ('BA', 'CB', 'GB', 'LB', 'NB'));
    _ok := _ok AND r2 = r AND NOT (r2::text LIKE '%outro:%') AND NOT (r2::text ~ '"(BA|CB|GB|LB|NB)"');
    RAISE EXCEPTION 'desfaz_rls';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  INSERT INTO _t (nome, ok, info) VALUES (_px || '2 orgs + RLS desligada (profiles, user_roles, teams, members): admin de A sem B e = lista com RLS',
    _ok, _info);
  -- Visitante multiunidade: MU tem organization_id = A, vínculo ATIVO em B e (só neste bloco desfeito) papel de
  -- gestor em B (além do papel corretor que já tem) e liderança de uma equipe de B. A RLS de profiles deixa o admin de B enxergá-lo
  -- (controle), mas o filtro D10 estrito o tira das 4 listas, com a RLS ligada e com ela desligada.
  DECLARE _on jsonb; _off jsonb; _vis boolean; _rls boolean;
  BEGIN
    INSERT INTO public.user_roles (user_id, role, organization_id)
      VALUES (pg_temp.id('MU'), 'gestor', pg_temp.id('B'));  -- (user_id, role) é único: o papel corretor dele é o de A
    INSERT INTO public.teams (id, nome, lider_id, organization_id)
      VALUES (gen_random_uuid(), 'Equipe Ficticia MU-B', pg_temp.id('MU'), pg_temp.id('B'));
    _vis := (pg_temp.rpc('BA', format('SELECT to_jsonb(count(*) = 1) FROM public.profiles WHERE id = %L', pg_temp.id('MU'))))::text = 'true';
    _on := jsonb_build_object('corretores', pg_temp.lista('BA', 'list_active_corretores'),
                              'gestores', pg_temp.lista('BA', 'list_active_gestores'),
                              'team_leaders', pg_temp.lista('BA', 'list_active_team_leaders'),
                              'users', pg_temp.lista('BA', 'list_active_users'));
    ALTER TABLE public.profiles DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.user_roles DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.teams DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.organization_members DISABLE ROW LEVEL SECURITY;
    _rls := (SELECT bool_and(NOT relrowsecurity) FROM pg_class WHERE oid IN ('public.profiles'::regclass,
              'public.user_roles'::regclass, 'public.teams'::regclass, 'public.organization_members'::regclass));
    _off := jsonb_build_object('corretores', pg_temp.lista('BA', 'list_active_corretores'),
                               'gestores', pg_temp.lista('BA', 'list_active_gestores'),
                               'team_leaders', pg_temp.lista('BA', 'list_active_team_leaders'),
                               'users', pg_temp.lista('BA', 'list_active_users'));
    RAISE EXCEPTION 'desfaz_mu';
  EXCEPTION WHEN raise_exception THEN
    INSERT INTO _t (nome, ok, info) VALUES ('controle: admin de B enxerga o perfil do MU pela RLS (visitante multiunidade ativo)',
      _vis, _vis::text);
    INSERT INTO _t (nome, ok, info) VALUES (_px || 'D10 multiunidade (RLS ligada): MU (org A, vinculo ativo e papeis em B) fora das 4 listas de B',
      NOT (_on::text LIKE '%"MU"%') AND NOT (_on ? 'erro'), _on::text);
    INSERT INTO _t (nome, ok, info) VALUES (_px || 'D10 multiunidade + RLS desligada: 4 listas de B so com organization_id = B',
      _rls AND _off = '{"corretores":["CB"],"gestores":["GB"],"team_leaders":["LB"],"users":["BA","CB","GB","LB"]}',
      CASE WHEN _rls THEN 'rls_off ' ELSE 'rls_on! ' END || _off::text);
  END;
  INSERT INTO _t (nome, ok, info) SELECT 'controle: RLS de profiles/user_roles/teams/members religada (' || _fase || ')',
    bool_and(relrowsecurity), count(*)::text FROM pg_class
   WHERE oid IN ('public.profiles'::regclass, 'public.user_roles'::regclass, 'public.teams'::regclass, 'public.organization_members'::regclass);
  IF _fase = 'depois' THEN
    INSERT INTO _t (nome, ok, info) VALUES ('D10: listas exatas do admin de A (conta de teste TT fora)',
      r = '{"corretores":["C1","C2","IN","MU","SE"],"gestores":["G1"],"team_leaders":["L1","L2"],
            "users":["AA","C1","C2","CO","G1","IN","L1","L2","LA","MU","SE"]}', r::text);
    r2 := jsonb_build_object('corretores', pg_temp.lista('BA', 'list_active_corretores'),
                             'gestores', pg_temp.lista('BA', 'list_active_gestores'),
                             'team_leaders', pg_temp.lista('BA', 'list_active_team_leaders'),
                             'users', pg_temp.lista('BA', 'list_active_users'));
    -- D10 estrito: MU (organization_id = A, vínculo ativo em B) NÃO entra em nenhuma lista de B; só B.
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de B ve so pessoas com organization_id = B (MU de A fora)',
      r2 = '{"corretores":["CB"],"gestores":["GB"],"team_leaders":["LB"],"users":["BA","CB","GB","LB"]}', r2::text);
    r2 := jsonb_build_object('corretores', pg_temp.lista('CB', 'list_active_corretores'), 'users', pg_temp.lista('CB', 'list_active_users'));
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: corretor de B ve so B (MU de A fora)',
      r2 = '{"corretores":["CB"],"users":["BA","CB","GB","LB"]}', r2::text);
    r2 := pg_temp.lista('TT', 'list_active_corretores');
    INSERT INTO _t (nome, ok, info) VALUES ('conta de teste: TT logado ve a lista de A sem ele mesmo', r2 = '["C1","C2","IN","MU","SE"]', r2::text);
    r2 := jsonb_build_object('c', pg_temp.lista('LA', 'list_active_corretores'), 'u', pg_temp.lista('LA', 'list_active_users'));
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: so-Locacao nao ve as listas (vazias)', r2 = '{"c":[],"u":[]}', r2::text);
    -- anon: sem EXECUTE
    PERFORM pg_temp.como(NULL); SET LOCAL ROLE anon;
    BEGIN PERFORM public.list_active_users(); _info := 'executou';
    EXCEPTION WHEN insufficient_privilege THEN _info := '42501'; WHEN OTHERS THEN _info := SQLSTATE; END;
    RESET ROLE;
    INSERT INTO _t (nome, ok, info) VALUES ('matriz: anon sem permissao em list_active_users (42501)', _info = '42501', _info);

    -- Novo dado em B não altera A; B vê o novo.
    SET LOCAL session_replication_role = replica;
    INSERT INTO _ids VALUES ('NB', 'b2c00000-0000-4000-8000-0000000000ff');
    INSERT INTO auth.users (id) VALUES (pg_temp.id('NB'));
    INSERT INTO public.profiles (id, nome, email, ativo, organization_id)
      VALUES (pg_temp.id('NB'), 'Pessoa Ficticia NB', 'producao-nb@exemplo.test', true, pg_temp.id('B'));
    INSERT INTO public.organization_members (organization_id, user_id, ativo) VALUES (pg_temp.id('B'), pg_temp.id('NB'), true);
    INSERT INTO public.user_roles (user_id, role, organization_id) VALUES (pg_temp.id('NB'), 'corretor', pg_temp.id('B')),
      (pg_temp.id('NB'), 'gestor', pg_temp.id('B'));
    INSERT INTO public.teams (id, nome, lider_id, organization_id) VALUES (gen_random_uuid(), 'Equipe Ficticia NB', pg_temp.id('NB'), pg_temp.id('B'));
    SET LOCAL session_replication_role = origin;
    r2 := jsonb_build_object('corretores', pg_temp.lista('AA', 'list_active_corretores'),
                             'gestores', pg_temp.lista('AA', 'list_active_gestores'),
                             'team_leaders', pg_temp.lista('AA', 'list_active_team_leaders'),
                             'users', pg_temp.lista('AA', 'list_active_users'));
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de A identico depois da pessoa nova em B (corretor+gestor+lider)', r2 = r, r2::text);
    r2 := pg_temp.lista('BA', 'list_active_corretores');
    INSERT INTO _t (nome, ok, info) VALUES ('2 orgs: admin de B ve a pessoa nova de B', r2 = '["CB","NB"]', r2::text);
  END IF;
END $$;
