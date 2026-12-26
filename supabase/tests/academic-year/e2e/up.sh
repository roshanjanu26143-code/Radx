#!/usr/bin/env bash
# Local end-to-end stack for the Academic Year: real Postgres + PostgREST + the real academic-archive and transport-api functions, and a
# stand-in for Cloudflare R2. Nothing here touches the live project.
# Needs PGHOST/PGUSER/PGPASSWORD of a local Postgres and TOOLS, a folder with deno and postgrest.   TOOLS=/opt/t e2e/up.sh   stays in the foreground
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../../../.." && pwd)"; T="${TOOLS:?}"; W="${WORK:-/tmp/year-e2e}"
rm -rf "$W"; mkdir -p "$W/files" "$W/r2"; export DB=year_e2e SELF=http://127.0.0.1:54321 JWT_SECRET=local-test-secret-that-is-long-enough-000
trap 'kill $(jobs -p) 2>/dev/null' EXIT
psql -d postgres -qc "drop database if exists $DB with (force)" -c "create database $DB"
psql -d "$DB" -qc "alter database $DB set jit = off"
"$here/../setup.sh" "$DB" >/dev/null; psql -d "$DB" -q -v ON_ERROR_STOP=1 -f "$here/seed.sql" >/dev/null
# the files behind the documents of the seed
psql -d "$DB" -Atc "select replace(bucket_id||'/'||name,'/','_') from storage.objects" | while read -r f; do head -c 90000 /dev/urandom > "$W/files/$f"; done
tok() { python3 -c "import hmac,hashlib,base64,json,sys;b=lambda x:base64.urlsafe_b64encode(x).decode().rstrip('=');m=b(b'{\"alg\":\"HS256\",\"typ\":\"JWT\"}')+'.'+b(json.dumps({'role':sys.argv[1],'exp':4102444800}).encode());print(m+'.'+b(hmac.new(b'$JWT_SECRET',m.encode(),hashlib.sha256).digest()))" "$1"; }
export SUPABASE_URL=$SELF SUPABASE_ANON_KEY="$(tok anon)" SUPABASE_SERVICE_ROLE_KEY="$(tok service_role)" REST_URL=http://127.0.0.1:54322 FILES="$W/files" DENO_TLS_CA_STORE=system PARENT_PORTAL_ORIGINS="${PARENT_PORTAL_ORIGINS:-http://localhost:4180}"
export ARCHIVE_S3_ENDPOINT=http://127.0.0.1:54340 ARCHIVE_S3_BUCKET=school-archives ARCHIVE_S3_ACCESS_KEY_ID=test-key ARCHIVE_S3_SECRET_ACCESS_KEY=test-secret
printf '%s' "$SUPABASE_ANON_KEY" > "$W/anon"
USERS="$(psql -d "$DB" -Atc "select json_object_agg(email,id) from auth.users")"; export USERS
PGRST_DB_URI="postgres://$PGUSER:$PGPASSWORD@$PGHOST/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET=$JWT_SECRET PGRST_SERVER_PORT=54322 PGRST_LOG_LEVEL=error "$T/postgrest" > "$W/rest.log" 2>&1 &
cp -r "$repo/supabase/functions" "$here/../../campus-safety/e2e/serve.ts" "$here/../../campus-safety/e2e/stack.ts" "$here/s3.ts" "$W/"; echo 'export {};' > "$W/empty.ts"
echo '{"nodeModulesDir":"none","imports":{"https://esm.sh/@supabase/supabase-js@2":"npm:@supabase/supabase-js@2","jsr:@supabase/functions-js/edge-runtime.d.ts":"./empty.ts"}}' > "$W/deno.json"
cd "$W"; export FUNCTIONS='{"transport-api":"http://127.0.0.1:54331","academic-archive":"http://127.0.0.1:54332"}'
"$T/deno" run -A serve.ts 54331 functions/transport-api/index.ts > "$W/api.log" 2>&1 &
"$T/deno" run -A serve.ts 54332 functions/academic-archive/index.ts > "$W/archive.log" 2>&1 &
"$T/deno" run -A s3.ts 54340 "$W/r2" test-key test-secret > "$W/r2.log" 2>&1 &
"$T/deno" run -A stack.ts > "$W/stack.log" 2>&1 &
echo "ready: $SELF"; wait
