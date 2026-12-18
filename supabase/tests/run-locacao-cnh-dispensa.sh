#!/usr/bin/env bash
# Suíte SQL da CNH que dispensa CPF/RG (t_cf31351f): contêiner novo, sem rede, memória limitada; remove ao fim.
# Uso (da raiz do checkout): bash supabase/tests/run-locacao-cnh-dispensa.sh [--sem-migration]
set -euo pipefail
cd "$(dirname "$0")/../.."
exec python3 -I supabase/tests/locacao-cnh-dispensa/testar.py "$@"
