#!/usr/bin/env bash
# Suíte SQL da caução no Pós-assinatura (t_1700b91e): contêiner novo, sem rede, memória limitada; remove ao fim.
# Uso (da raiz do checkout): bash supabase/tests/run-locacao-caucao-pos-assinatura.sh [--sem-migration]
set -euo pipefail
cd "$(dirname "$0")/../.."
exec python3 -I supabase/tests/locacao-caucao-pos/testar.py "$@"
