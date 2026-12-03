\pset format unaligned
\pset tuples_only on
\pset fieldsep ' '
-- 1 ator real por (unidade ativa × papel), com perfil e vínculo ativos. Saída: uid org papel (UUIDs, sem nomes).
SELECT DISTINCT ON (m.organization_id, r.role) m.user_id, m.organization_id, r.role
  FROM public.organization_members m
  JOIN public.profiles p ON p.id = m.user_id AND p.ativo
  JOIN public.user_roles r ON r.user_id = m.user_id AND r.organization_id = m.organization_id
  JOIN public.organizations o ON o.id = m.organization_id AND o.status = 'ativa'
 WHERE m.ativo
 ORDER BY m.organization_id, r.role, m.user_id;
