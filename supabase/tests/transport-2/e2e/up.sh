#!/usr/bin/env bash
# Local end-to-end stack for Transport 2.0: real Postgres + PostgREST + the real transport-api function. Nothing here touches the live project.
# Needs PGHOST/PGUSER/PGPASSWORD of a local Postgres and TOOLS, a folder with deno and postgrest.   TOOLS=/opt/t e2e/up.sh   stays in the foreground
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../../.." && pwd)"; T="${TOOLS:?}"; W="${WORK:-/tmp/transport-e2e}"
rm -rf "$W"; mkdir -p "$W/files"; export DB=transport2_e2e SELF=http://127.0.0.1:54321 JWT_SECRET=local-test-secret-that-is-long-enough-000
trap 'kill $(jobs -p) 2>/dev/null' EXIT
psql -d postgres -qc "drop database if exists $DB with (force)" -c "create database $DB"
"$here/../setup.sh" "$DB" >/dev/null; psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$here/seed.sql" >/dev/null
[ -z "${MORE_SEED:-}" ] || psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$MORE_SEED" >/dev/null
export GEOAPIFY_KEY=test GEOAPIFY_URL=http://127.0.0.1:54399   # ui.mjs answers there in place of the routing service
export PARENT_PORTAL_ORIGINS="${PARENT_PORTAL_ORIGINS:-http://localhost:4180}"   # fingerprint unlock needs a name, not an IP address
tok() { python3 -c "import hmac,hashlib,base64,json,sys;b=lambda x:base64.urlsafe_b64encode(x).decode().rstrip('=');m=b(b'{\"alg\":\"HS256\",\"typ\":\"JWT\"}')+'.'+b(json.dumps({'role':sys.argv[1],'exp':4102444800}).encode());print(m+'.'+b(hmac.new(b'$JWT_SECRET',m.encode(),hashlib.sha256).digest()))" "$1"; }
export SUPABASE_URL=$SELF SUPABASE_ANON_KEY="$(tok anon)" SUPABASE_SERVICE_ROLE_KEY="$(tok service_role)" REST_URL=http://127.0.0.1:54322 FILES="$W/files" DENO_TLS_CA_STORE=system
printf '%s' "$SUPABASE_ANON_KEY" > "$W/anon"
USERS="$(psql -d "$DB" -Atc "select json_object_agg(email,id) from auth.users")"; export USERS
PGRST_DB_URI="postgres://$PGUSER:$PGPASSWORD@$PGHOST/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET=$JWT_SECRET PGRST_SERVER_PORT=54322 PGRST_LOG_LEVEL=error "$T/postgrest" > "$W/rest.log" 2>&1 &
cp -r "$repo/supabase/functions" "$here/../../campus-safety/e2e/serve.ts" "$here/../../campus-safety/e2e/stack.ts" "$W/"; echo 'export {};' > "$W/empty.ts"
echo '{"nodeModulesDir":"none","imports":{"https://esm.sh/@supabase/supabase-js@2":"npm:@supabase/supabase-js@2","jsr:@supabase/functions-js/edge-runtime.d.ts":"./empty.ts"}}' > "$W/deno.json"
cd "$W"; export FUNCTIONS='{"transport-api":"http://127.0.0.1:54331"}'
"$T/deno" run -A serve.ts 54331 functions/transport-api/index.ts > "$W/api.log" 2>&1 &
"$T/deno" run -A stack.ts > "$W/stack.log" 2>&1 &
# pg_cron does not run here: the minute job is started by hand
( while sleep 20; do psql -d "$DB" -qAtc 'select private.tp_tick()' > /dev/null 2>> "$W/tick.log" || true; done ) &
echo "ready: $SELF"; wait
