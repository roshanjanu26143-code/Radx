#!/usr/bin/env bash
# Clicks through Software Updates on this computer. Needs a local Postgres, deno, a Chromium (CHROMIUM=<path>) and playwright-core.
#   SHOTS=<folder> ./run.sh [updates|phones]        never point it at the live project
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$dir/../../../.." && pwd)"; db=software_e2e; cd "$root"
export VITE_SUPABASE_URL=http://127.0.0.1:54400 VITE_SUPABASE_PUBLISHABLE_KEY=test DENO_NO_PACKAGE_JSON=1
if [ -z "${SKIP_BUILD:-}" ]; then      # SKIP_BUILD=1 uses the builds of the last run
rm -rf dist-portals
( npx vite build >/dev/null 2>&1 ) & b=$!
( cd apps/control-center && npm run build >/dev/null ) & c=$!
for n in 1 2 3 4; do for p in parent_portal bus_portal; do PRODUCT=$p BUILD=${n}aaaaaa-$n npx vite build -c vite.portals.config.ts --outDir "dist-portals/$n/$p" >/dev/null 2>&1; done; done
wait $b; wait $c
fi
# each part starts with a fresh database; the ports are fixed, so they run one after the other
for part in ${1:-updates phones}; do
psql -d postgres -qc "drop database if exists $db with (force)" -c "create database $db"
"$dir/../../transport-2/setup.sh" "$db" >/dev/null && psql -d "$db" -qf "$dir/seed.sql"
${DENO:-deno} run -A --no-config "$dir/serve.ts" "$db" & server=$!
trap 'kill $server 2>/dev/null' EXIT
for _ in $(seq 60); do curl -sf http://127.0.0.1:4900/ >/dev/null && break; sleep 1; done
node "$dir/$part.mjs"
kill $server; wait $server 2>/dev/null || true
done
