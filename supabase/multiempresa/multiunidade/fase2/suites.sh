#!/usr/bin/env bash
# Roda todas as suítes antigas + multiunidade (Fase 1 e 2) na cópia adm-fase2. Saída sem PII.
cd "$(dirname "$0")"
T=multiempresa/tests
{
  TO=900 bash s1.sh $T/isolation_2b.sql $T/isolation_2c.sql $T/isolation_2d.sql $T/isolation_2e.sql $T/isolation_2f.sql \
    $T/isolation_2g.sql $T/isolation_2h.sql $T/isolation_leitor_amplo.sql $T/isolation_modulos.sql $T/isolation_pc.sql \
    $T/isolation_vendas_ultima_assinatura.sql \
    tests/admin_principal_aprova_venda.sql tests/admin_todos_botoes_venda.sql tests/agency_rooms_future_reservations.sql \
    tests/mural_conquistas_isolamento.sql tests/oportunidades_isolamento.sql tests/default_privileges_anon.sql
  SEED=1 TO=900 bash s1.sh $T/isolation_1b.sql $T/isolation_1c.sql $T/isolation_1d.sql $T/isolation_1e.sql
  TO=1500 bash s1.sh $T/isolation_multiunidade.sql $T/isolation_multiunidade_fase2.sql
} 2>&1
