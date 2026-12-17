-- Protocolo modelo-suite.sql, sem alteração no runner.
CREATE TEMP TABLE r(ok bool, msg text);
GRANT ALL ON r TO authenticated;
CREATE FUNCTION pg_temp.ok(_ok bool, _msg text) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO r VALUES (coalesce(_ok, false), _msg) $$;   -- NULL conta como FALHA
-- Executa um comando e devolve só o SQLSTATE do erro (ou NULL se passou). Nunca devolve a mensagem.
CREATE FUNCTION pg_temp.err(_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN NULL; EXCEPTION WHEN others THEN RETURN SQLSTATE; END $$;
-- Conta linhas visíveis de uma consulta (para "vê / não vê" sem imprimir dados).
CREATE FUNCTION pg_temp.n(_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE 'SELECT count(*) FROM (' || _sql || ') x' INTO c; RETURN c; END $$;
-- Age como um usuário logado (mesmo efeito do JWT no PostgREST).
CREATE FUNCTION pg_temp.as_user(_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', _uid::text, true),
         set_config('role', 'authenticated', true) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ok(bool, text), pg_temp.err(text), pg_temp.n(text) TO authenticated;

CREATE TEMP TABLE matriz(linha int, acesso text);
INSERT INTO matriz VALUES
(1,'VVVVVVNVVVVNNNNNNN'),
(2,'VVVVVVVVVVVNNNNNNN'),
(3,'PPPPPPPPPPPNNNNNNN'),
(4,'PPPPPPPPPPPNNNNNNN'),
(5,'PPPPPPPPPPPNNNNNNN'),
(6,'NNNNVVNNVVNNNNNNNN'),
(7,'NNNNVVNNVVNNNNNNNN'),
(8,'NNNNNNNNVVVNNNNNNN'),
(9,'NNNNNNNNVVNNNNNNNN'),
(10,'PPPPPPPPPPPNNNNNNN'),
(11,'PPPPNPNPPPPNNNNNNN'),
(12,'NNNNVVNNNNNNNNNNNN'),
(13,'NNNNVVNNVVNNNNNNNN'),
(14,'PPPPVVNPVVPNNNNNNN'),
(15,'NNNNVVNNVVNNNNNNNN'),
(16,'NNNNVVNNVVNNNNNNNN'),
(17,'NNNNNNNNVVVNNNNNNN'),
(18,'NNNNNNNNNNNNNNNNNN'),
(19,'PPPPVVPPVVVNNNNNNN'),
(20,'PPPPPPPPVVVNNNNNNN');
