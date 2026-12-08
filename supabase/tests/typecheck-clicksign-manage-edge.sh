#!/usr/bin/env bash
# Checagem de tipos da edge clicksign-manage (index.ts + core.ts + cancel-adapter.ts) sem Deno (t_56fe674e).
# Pega erro de contrato entre o adaptador real e o core (ex.: TS2322 por created_at ausente).
# Uso: bash supabase/tests/typecheck-clicksign-manage-edge.sh   (na raiz do repo, com node_modules)
# Arquivos temporários ficam em node_modules/.cache/edge-typecheck (sobrescritos a cada execução).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$ROOT/node_modules/.cache/edge-typecheck"
mkdir -p "$DIR"
cat > "$DIR/deno.d.ts" <<'D'
declare const Deno: {
  serve(h: (req: Request) => Response | Promise<Response>): void;
  env: { get(k: string): string | undefined };
};
D
cat > "$DIR/tsconfig.json" <<J
{ "compilerOptions": { "target": "ES2022", "module": "ESNext", "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM", "DOM.Iterable"], "strict": true, "noEmit": true, "skipLibCheck": true,
    "allowImportingTsExtensions": true, "types": [], "baseUrl": "$ROOT",
    "paths": { "https://esm.sh/@supabase/supabase-js@2": ["node_modules/@supabase/supabase-js"] } },
  "files": ["$DIR/deno.d.ts", "$ROOT/supabase/functions/clicksign-manage/index.ts"] }
J
cd "$ROOT" && npx tsc -p "$DIR/tsconfig.json"
echo "typecheck clicksign-manage: ok"
