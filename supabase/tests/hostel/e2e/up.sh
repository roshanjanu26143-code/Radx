#!/usr/bin/env bash
# Local end-to-end stack for the hostel module: real Postgres + PostgREST. Nothing here touches the live project.
# Needs PGHOST/PGUSER/PGPASSWORD of a local Postgres and TOOLS, a folder with deno and postgrest.   TOOLS=/opt/t e2e/up.sh   stays in the foreground
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../../.." && pwd)"; T="${TOOLS:?}"; W="${WORK:-/tmp/hostel-e2e}"
rm -rf "$W"; mkdir -p "$W/files"; export DB=hostel_e2e SELF=http://127.0.0.1:54321 JWT_SECRET=local-test-secret-that-is-long-enough-000
trap 'kill $(jobs -p) 2>/dev/null' EXIT
psql -d postgres -qc "drop database if exists $DB with (force)" -c "create database $DB"
psql -d "$DB" -qc "alter database $DB set jit = off"   # as on Supabase: compiling the many storage policies takes longer than running them
"$here/../setup.sh" "$DB" >/dev/null; psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$here/seed.sql" >/dev/null
tok() { python3 -c "import hmac,hashlib,base64,json,sys;b=lambda x:base64.urlsafe_b64encode(x).decode().rstrip('=');m=b(b'{\"alg\":\"HS256\",\"typ\":\"JWT\"}')+'.'+b(json.dumps({'role':sys.argv[1],'exp':4102444800}).encode());print(m+'.'+b(hmac.new(b'$JWT_SECRET',m.encode(),hashlib.sha256).digest()))" "$1"; }
export SUPABASE_URL=$SELF SUPABASE_ANON_KEY="$(tok anon)" SUPABASE_SERVICE_ROLE_KEY="$(tok service_role)" REST_URL=http://127.0.0.1:54322 FILES="$W/files"
printf '%s' "$SUPABASE_ANON_KEY" > "$W/anon"
USERS="$(psql -d "$DB" -Atc "select json_object_agg(email,id) from auth.users")"; export USERS
PGRST_DB_URI="postgres://$PGUSER:$PGPASSWORD@$PGHOST/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET=$JWT_SECRET PGRST_SERVER_PORT=54322 PGRST_LOG_LEVEL=error "$T/postgrest" > "$W/rest.log" 2>&1 &
cp "$here/../../campus-safety/e2e/stack.ts" "$W/"; cd "$W"; export FUNCTIONS='{}'
"$T/deno" run -A stack.ts > "$W/stack.log" 2>&1 &
echo "ready: $SELF"; wait
